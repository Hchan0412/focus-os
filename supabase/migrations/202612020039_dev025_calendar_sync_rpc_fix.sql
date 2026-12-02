begin;

create or replace function public.set_google_task_calendar_destination(
  p_connection_id uuid,
  p_destination_source_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_connection public.calendar_connections%rowtype;
  saved_connection public.calendar_connections%rowtype;
  destination_role text;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select receipts.request_hash, receipts.response
  into existing_hash, existing_response
  from public.mutation_receipts as receipts
  where receipts.user_id = current_user_id
    and receipts.mutation_id = p_mutation_id;
  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return existing_response;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':google-calendar', 0)
  );

  select *
  into current_connection
  from public.calendar_connections
  where user_id = current_user_id
    and id = p_connection_id
    and provider = 'google'
    and status = 'connected'
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_connection.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_connection.version
    );
  end if;

  if p_destination_source_id is not null then
    select sources.access_role
    into destination_role
    from public.calendar_sources as sources
    where sources.user_id = current_user_id
      and sources.connection_id = current_connection.id
      and sources.id = p_destination_source_id;
    if not found or destination_role not in ('owner', 'writer') then
      return jsonb_build_object(
        'ok', false,
        'code', 'INVALID_SOURCE',
        'latestVersion', current_connection.version
      );
    end if;
  end if;

  update public.calendar_connections
  set task_sync_source_id = p_destination_source_id
  where user_id = current_user_id
    and id = current_connection.id
  returning * into saved_connection;

  response := jsonb_build_object(
    'ok', true,
    'connection', to_jsonb(saved_connection)
  );
  insert into public.mutation_receipts (
    user_id,
    mutation_id,
    request_hash,
    response
  )
  values (
    current_user_id,
    p_mutation_id,
    p_request_hash,
    response
  );
  return response;
end;
$$;

create or replace function public.complete_task_google_calendar_sync(
  p_task_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_source_id uuid,
  p_external_event_id text,
  p_external_event_url text,
  p_event_etag text,
  p_status public.task_calendar_event_status,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_task public.tasks%rowtype;
  current_connection public.calendar_connections%rowtype;
  saved_event public.task_calendar_events%rowtype;
  current_version integer;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_status = 'pending'
    or (p_status = 'synced' and nullif(btrim(p_external_event_id), '') is null) then
    raise exception 'INVALID_TASK_CALENDAR_COMPLETION' using errcode = '22023';
  end if;

  select receipts.request_hash, receipts.response
  into existing_hash, existing_response
  from public.mutation_receipts as receipts
  where receipts.user_id = current_user_id
    and receipts.mutation_id = p_mutation_id;
  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return existing_response;
  end if;

  select *
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  select *
  into current_connection
  from public.calendar_connections
  where user_id = current_user_id
    and provider = 'google'
  for update;
  if not found
    or current_connection.task_sync_source_id is distinct from p_source_id then
    return jsonb_build_object('ok', false, 'code', 'INVALID_SOURCE');
  end if;

  insert into public.task_calendar_events (
    user_id,
    task_id,
    source_id,
    external_event_id,
    external_event_url,
    event_etag,
    status,
    synced_task_version,
    last_synced_at,
    last_attempt_at,
    error_code
  )
  values (
    current_user_id,
    current_task.id,
    p_source_id,
    nullif(btrim(p_external_event_id), ''),
    nullif(btrim(p_external_event_url), ''),
    nullif(btrim(p_event_etag), ''),
    p_status,
    p_expected_version,
    case when p_status = 'synced' then clock_timestamp() else null end,
    clock_timestamp(),
    nullif(btrim(p_error_code), '')
  )
  on conflict (user_id, task_id) do update
  set
    source_id = excluded.source_id,
    external_event_id = coalesce(
      excluded.external_event_id,
      task_calendar_events.external_event_id
    ),
    external_event_url = coalesce(
      excluded.external_event_url,
      task_calendar_events.external_event_url
    ),
    event_etag = coalesce(
      excluded.event_etag,
      task_calendar_events.event_etag
    ),
    status = excluded.status,
    synced_task_version = case
      when excluded.status = 'synced' then p_expected_version
      else task_calendar_events.synced_task_version
    end,
    last_synced_at = case
      when excluded.status = 'synced' then clock_timestamp()
      else task_calendar_events.last_synced_at
    end,
    last_attempt_at = clock_timestamp(),
    error_code = excluded.error_code
  returning * into saved_event;

  current_version := current_task.version;
  response := jsonb_build_object(
    'ok', true,
    'task', to_jsonb(current_task),
    'calendarSync', jsonb_build_object(
      'sourceId', saved_event.source_id,
      'externalEventId', saved_event.external_event_id,
      'externalEventUrl', saved_event.external_event_url,
      'status', saved_event.status,
      'syncedTaskVersion', saved_event.synced_task_version,
      'lastSyncedAt', saved_event.last_synced_at,
      'lastAttemptAt', saved_event.last_attempt_at,
      'errorCode', saved_event.error_code,
      'taskVersion', current_version
    )
  );

  if p_status = 'synced' then
    insert into public.mutation_receipts (
      user_id,
      mutation_id,
      request_hash,
      response
    )
    values (
      current_user_id,
      p_mutation_id,
      p_request_hash,
      response
    );
  end if;

  return response;
end;
$$;

revoke all on function public.set_google_task_calendar_destination(
  uuid, uuid, integer, uuid, text
) from public, anon, authenticated;
revoke all on function public.complete_task_google_calendar_sync(
  uuid, integer, uuid, text, uuid, text, text, text,
  public.task_calendar_event_status, text
) from public, anon, authenticated;

grant execute on function public.set_google_task_calendar_destination(
  uuid, uuid, integer, uuid, text
) to authenticated;
grant execute on function public.complete_task_google_calendar_sync(
  uuid, integer, uuid, text, uuid, text, text, text,
  public.task_calendar_event_status, text
) to authenticated;

commit;
