begin;

create type public.task_calendar_event_status as enum (
  'pending',
  'synced',
  'needs_reauth',
  'error'
);

alter table public.tasks
  add column calendar_start_at timestamptz,
  add column calendar_end_at timestamptz,
  add constraint tasks_calendar_schedule_pair check (
    (calendar_start_at is null and calendar_end_at is null)
    or (
      calendar_start_at is not null
      and calendar_end_at is not null
      and calendar_start_at < calendar_end_at
    )
  );

alter table public.calendar_connections
  add column task_sync_source_id uuid;

alter table public.calendar_connections
  add constraint calendar_connections_task_sync_source_same_user
  foreign key (user_id, task_sync_source_id)
  references public.calendar_sources(user_id, id)
  on delete set null (task_sync_source_id);

create table public.task_calendar_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  source_id uuid not null,
  external_event_id text,
  external_event_url text,
  event_etag text,
  status public.task_calendar_event_status not null default 'pending',
  synced_task_version integer not null,
  last_synced_at timestamptz,
  last_attempt_at timestamptz not null default now(),
  error_code text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint task_calendar_events_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint task_calendar_events_source_same_user
    foreign key (user_id, source_id)
    references public.calendar_sources(user_id, id)
    on delete cascade,
  constraint task_calendar_events_task_unique unique (user_id, task_id),
  constraint task_calendar_events_external_id_length check (
    external_event_id is null
    or char_length(external_event_id) between 1 and 1024
  ),
  constraint task_calendar_events_external_url_length check (
    external_event_url is null
    or char_length(external_event_url) between 1 and 2048
  ),
  constraint task_calendar_events_etag_length check (
    event_etag is null or char_length(event_etag) between 1 and 1024
  ),
  constraint task_calendar_events_error_length check (
    error_code is null or char_length(error_code) between 1 and 120
  ),
  constraint task_calendar_events_synced_version_positive check (
    synced_task_version > 0
  ),
  constraint task_calendar_events_version_positive check (version > 0),
  constraint task_calendar_events_synced_identity check (
    status <> 'synced' or external_event_id is not null
  )
);

create index task_calendar_events_user_status_idx
  on public.task_calendar_events (user_id, status);
create index task_calendar_events_source_idx
  on public.task_calendar_events (user_id, source_id);

create trigger task_calendar_events_insert_metadata
before insert on public.task_calendar_events
for each row execute function public.set_private_row_metadata();
create trigger task_calendar_events_touch_updated
before update on public.task_calendar_events
for each row execute function public.touch_private_row();

alter table public.task_calendar_events enable row level security;

create policy task_calendar_events_select_own
on public.task_calendar_events
for select to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.task_calendar_events from anon, authenticated;
grant select on public.task_calendar_events to authenticated;

create or replace function public.save_task_management_versioned(
  p_task_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_patch jsonb,
  p_depends_on_task_ids uuid[]
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_task public.tasks%rowtype;
  merged_task public.tasks%rowtype;
  updated_response jsonb;
  saved_dependencies jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'INVALID_TASK_PATCH' using errcode = '22023';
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

  if current_task.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  if current_task.archived_at is not null then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_DEPENDENCY',
      'latestVersion', current_task.version
    );
  end if;

  if p_depends_on_task_ids is not null then
    if cardinality(p_depends_on_task_ids) > 50
      or p_task_id = any(p_depends_on_task_ids)
      or exists (
        select 1
        from unnest(p_depends_on_task_ids) as dependencies(dependency_id)
        where dependency_id is null
      )
      or exists (
        select 1
        from unnest(p_depends_on_task_ids) as dependencies(dependency_id)
        where not exists (
          select 1
          from public.tasks
          where user_id = current_user_id
            and id = dependency_id
            and archived_at is null
        )
      ) then
      return jsonb_build_object(
        'ok', false,
        'code', 'INVALID_DEPENDENCY',
        'latestVersion', current_task.version
      );
    end if;
  end if;

  select *
  into merged_task
  from jsonb_populate_record(
    null::public.tasks,
    to_jsonb(current_task) || p_patch
  );

  update public.tasks
  set
    title = merged_task.title,
    description = merged_task.description,
    category = merged_task.category,
    status = merged_task.status,
    commitment = merged_task.commitment,
    deadline_kind = merged_task.deadline_kind,
    deadline_at = merged_task.deadline_at,
    deadline_local_date = merged_task.deadline_local_date,
    deadline_timezone = merged_task.deadline_timezone,
    target_date = merged_task.target_date,
    earliest_start_at = merged_task.earliest_start_at,
    review_at = merged_task.review_at,
    calendar_start_at = merged_task.calendar_start_at,
    calendar_end_at = merged_task.calendar_end_at,
    original_estimate_min = merged_task.original_estimate_min,
    adjusted_estimate_min = merged_task.adjusted_estimate_min,
    remaining_min = merged_task.remaining_min,
    importance = merged_task.importance,
    consequence = merged_task.consequence,
    responsibility = merged_task.responsibility,
    long_term_value = merged_task.long_term_value,
    interest = merged_task.interest,
    financial_amount = merged_task.financial_amount,
    currency = merged_task.currency,
    allowed_devices = merged_task.allowed_devices,
    min_chunk_min = merged_task.min_chunk_min,
    interruptible = merged_task.interruptible,
    block_reason = merged_task.block_reason
  where user_id = current_user_id
    and id = p_task_id
    and version = p_expected_version
  returning to_jsonb(tasks.*) into updated_response;

  if updated_response is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  if p_depends_on_task_ids is not null then
    delete from public.task_dependencies
    where user_id = current_user_id
      and task_id = p_task_id;

    insert into public.task_dependencies (
      user_id,
      task_id,
      depends_on_task_id
    )
    select distinct
      current_user_id,
      p_task_id,
      dependency_id
    from unnest(p_depends_on_task_ids) as dependencies(dependency_id);
  end if;

  select coalesce(jsonb_agg(depends_on_task_id order by created_at), '[]'::jsonb)
  into saved_dependencies
  from public.task_dependencies
  where user_id = current_user_id
    and task_id = p_task_id;

  updated_response := updated_response
    || jsonb_build_object('dependencyIds', saved_dependencies);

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
    updated_response
  );

  return updated_response;
end;
$$;

create or replace function public.update_task_versioned(
  p_task_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_patch jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_task public.tasks%rowtype;
  merged_task public.tasks%rowtype;
  updated_response jsonb;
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

  select *
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_task.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  select *
  into merged_task
  from jsonb_populate_record(
    null::public.tasks,
    to_jsonb(current_task) || p_patch
  );

  update public.tasks
  set
    title = merged_task.title,
    description = merged_task.description,
    category = merged_task.category,
    status = merged_task.status,
    commitment = merged_task.commitment,
    deadline_kind = merged_task.deadline_kind,
    deadline_at = merged_task.deadline_at,
    deadline_local_date = merged_task.deadline_local_date,
    deadline_timezone = merged_task.deadline_timezone,
    target_date = merged_task.target_date,
    earliest_start_at = merged_task.earliest_start_at,
    review_at = merged_task.review_at,
    calendar_start_at = merged_task.calendar_start_at,
    calendar_end_at = merged_task.calendar_end_at,
    original_estimate_min = merged_task.original_estimate_min,
    adjusted_estimate_min = merged_task.adjusted_estimate_min,
    remaining_min = merged_task.remaining_min,
    importance = merged_task.importance,
    consequence = merged_task.consequence,
    responsibility = merged_task.responsibility,
    long_term_value = merged_task.long_term_value,
    interest = merged_task.interest,
    financial_amount = merged_task.financial_amount,
    currency = merged_task.currency,
    allowed_devices = merged_task.allowed_devices,
    min_chunk_min = merged_task.min_chunk_min,
    interruptible = merged_task.interruptible,
    block_reason = merged_task.block_reason
  where user_id = current_user_id
    and id = p_task_id
    and version = p_expected_version
  returning to_jsonb(tasks.*) into updated_response;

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
    updated_response
  );

  return updated_response;
end;
$$;

create function public.set_google_task_calendar_destination(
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

  select request_hash, response
  into existing_hash, existing_response
  from public.mutation_receipts
  where user_id = current_user_id
    and mutation_id = p_mutation_id;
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

create function public.begin_task_google_calendar_sync(
  p_task_id uuid,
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
  current_task public.tasks%rowtype;
  current_connection public.calendar_connections%rowtype;
  current_source public.calendar_sources%rowtype;
  current_event public.task_calendar_events%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select request_hash, response
  into existing_hash, existing_response
  from public.mutation_receipts
  where user_id = current_user_id
    and mutation_id = p_mutation_id;
  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return jsonb_build_object(
      'ok', true,
      'completed', true,
      'result', existing_response
    );
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':task-calendar:' || p_task_id::text, 0)
  );

  select *
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_task.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;
  if current_task.archived_at is not null then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_task.version
    );
  end if;
  if current_task.calendar_start_at is null
    or current_task.calendar_end_at is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'CALENDAR_SCHEDULE_REQUIRED',
      'latestVersion', current_task.version
    );
  end if;

  select *
  into current_connection
  from public.calendar_connections
  where user_id = current_user_id
    and provider = 'google'
    and status = 'connected'
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_CONNECTED');
  end if;
  if current_connection.task_sync_source_id is null then
    return jsonb_build_object('ok', false, 'code', 'DESTINATION_REQUIRED');
  end if;

  select *
  into current_source
  from public.calendar_sources
  where user_id = current_user_id
    and connection_id = current_connection.id
    and id = current_connection.task_sync_source_id;
  if not found or current_source.access_role not in ('owner', 'writer') then
    return jsonb_build_object('ok', false, 'code', 'DESTINATION_REQUIRED');
  end if;

  select *
  into current_event
  from public.task_calendar_events
  where user_id = current_user_id
    and task_id = current_task.id;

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
    current_source.id,
    current_event.external_event_id,
    current_event.external_event_url,
    current_event.event_etag,
    'pending',
    coalesce(current_event.synced_task_version, current_task.version),
    current_event.last_synced_at,
    clock_timestamp(),
    null
  )
  on conflict (user_id, task_id) do update
  set
    status = 'pending',
    last_attempt_at = clock_timestamp(),
    error_code = null;

  return jsonb_build_object(
    'ok', true,
    'completed', false,
    'task', to_jsonb(current_task),
    'connectionId', current_connection.id,
    'sourceId', current_source.id,
    'externalCalendarId', current_source.external_calendar_id,
    'existingEvent', case
      when current_event.id is null then null
      else jsonb_build_object(
        'sourceId', current_event.source_id,
        'externalEventId', current_event.external_event_id,
        'eventEtag', current_event.event_etag
      )
    end
  );
end;
$$;

create function public.complete_task_google_calendar_sync(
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

  select request_hash, response
  into existing_hash, existing_response
  from public.mutation_receipts
  where user_id = current_user_id
    and mutation_id = p_mutation_id;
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
revoke all on function public.begin_task_google_calendar_sync(
  uuid, integer, uuid, text
) from public, anon, authenticated;
revoke all on function public.complete_task_google_calendar_sync(
  uuid, integer, uuid, text, uuid, text, text, text,
  public.task_calendar_event_status, text
) from public, anon, authenticated;

grant execute on function public.set_google_task_calendar_destination(
  uuid, uuid, integer, uuid, text
) to authenticated;
grant execute on function public.begin_task_google_calendar_sync(
  uuid, integer, uuid, text
) to authenticated;
grant execute on function public.complete_task_google_calendar_sync(
  uuid, integer, uuid, text, uuid, text, text, text,
  public.task_calendar_event_status, text
) to authenticated;

commit;
