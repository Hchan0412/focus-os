begin;

create or replace function public.update_google_calendar_sources_versioned(
  p_connection_id uuid,
  p_selected_source_ids uuid[],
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
  selected_count integer;
  saved_response jsonb;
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

  select count(*)
  into selected_count
  from public.calendar_sources as sources
  where sources.user_id = current_user_id
    and sources.connection_id = current_connection.id
    and sources.id = any(p_selected_source_ids);
  if selected_count <> cardinality(p_selected_source_ids) then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_SOURCE',
      'latestVersion', current_connection.version
    );
  end if;

  update public.calendar_sources as sources
  set is_selected = sources.id = any(p_selected_source_ids)
  where sources.user_id = current_user_id
    and sources.connection_id = current_connection.id;

  update public.calendar_connections
  set status = 'connected'
  where user_id = current_user_id
    and id = current_connection.id
  returning * into saved_connection;

  saved_response := jsonb_build_object(
    'ok', true,
    'connection', to_jsonb(saved_connection),
    'selectedSourceIds', p_selected_source_ids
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
    saved_response
  );
  return saved_response;
end;
$$;

create or replace function public.complete_calendar_sync(
  p_run_id uuid,
  p_status public.calendar_sync_run_status,
  p_error_code text,
  p_source_results jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_run public.calendar_sync_runs%rowtype;
  source_result jsonb;
  interval_value jsonb;
  current_source public.calendar_sources%rowtype;
  saved_source public.calendar_sources%rowtype;
  source_status text;
  source_error text;
  saved_success_count integer := 0;
  saved_failure_count integer := 0;
  last_success timestamptz;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_status = 'running'
    or jsonb_typeof(p_source_results) <> 'array'
    or jsonb_array_length(p_source_results) > 50 then
    raise exception 'INVALID_CALENDAR_SYNC_COMPLETION' using errcode = '22023';
  end if;

  select *
  into current_run
  from public.calendar_sync_runs
  where user_id = current_user_id
    and id = p_run_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_run.status <> 'running' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'status', current_run.status
    );
  end if;

  for source_result in
    select value from jsonb_array_elements(p_source_results)
  loop
    if jsonb_typeof(source_result -> 'sourceId') <> 'string'
      or jsonb_typeof(source_result -> 'status') <> 'string' then
      raise exception 'INVALID_CALENDAR_SOURCE_RESULT' using errcode = '22023';
    end if;

    select *
    into current_source
    from public.calendar_sources
    where user_id = current_user_id
      and id = (source_result ->> 'sourceId')::uuid
      and connection_id = current_run.connection_id
    for update;
    if not found then
      raise exception 'INVALID_CALENDAR_SOURCE_RESULT' using errcode = '22023';
    end if;

    source_status := source_result ->> 'status';
    source_error := nullif(btrim(source_result ->> 'errorCode'), '');
    if source_status = 'success' then
      if jsonb_typeof(source_result -> 'intervals') <> 'array'
        or jsonb_array_length(source_result -> 'intervals') > 5000 then
        raise exception 'INVALID_CALENDAR_INTERVALS' using errcode = '22023';
      end if;

      delete from public.calendar_busy_intervals
      where user_id = current_user_id
        and source_id = current_source.id;

      for interval_value in
        select value from jsonb_array_elements(source_result -> 'intervals')
      loop
        if jsonb_typeof(interval_value -> 'start') <> 'string'
          or jsonb_typeof(interval_value -> 'end') <> 'string' then
          raise exception 'INVALID_CALENDAR_INTERVALS' using errcode = '22023';
        end if;
        insert into public.calendar_busy_intervals (
          user_id,
          source_id,
          snapshot_id,
          starts_at,
          ends_at,
          all_day,
          fetched_at
        )
        values (
          current_user_id,
          current_source.id,
          current_run.id,
          (interval_value ->> 'start')::timestamptz,
          (interval_value ->> 'end')::timestamptz,
          null,
          clock_timestamp()
        );
      end loop;

      update public.calendar_sources
      set
        status = 'healthy',
        last_success_at = clock_timestamp(),
        last_attempt_at = clock_timestamp(),
        coverage_start = current_run.coverage_start,
        coverage_end = current_run.coverage_end,
        error_code = null
      where user_id = current_user_id
        and id = current_source.id
      returning * into saved_source;
      saved_success_count := saved_success_count + 1;
      last_success := greatest(
        coalesce(last_success, saved_source.last_success_at),
        saved_source.last_success_at
      );
    elsif source_status = 'failure' then
      update public.calendar_sources
      set
        status = case
          when last_success_at is null then 'error'::public.calendar_source_status
          else 'stale'::public.calendar_source_status
        end,
        last_attempt_at = clock_timestamp(),
        error_code = coalesce(source_error, 'google_calendar_error')
      where user_id = current_user_id
        and id = current_source.id;
      saved_failure_count := saved_failure_count + 1;
    else
      raise exception 'INVALID_CALENDAR_SOURCE_RESULT' using errcode = '22023';
    end if;
  end loop;

  update public.calendar_connections
  set last_refreshed_at = clock_timestamp()
  where user_id = current_user_id
    and id = current_run.connection_id;

  update public.calendar_sync_runs
  set
    status = p_status,
    source_count = saved_success_count + saved_failure_count,
    success_count = saved_success_count,
    failure_count = saved_failure_count,
    error_code = nullif(btrim(p_error_code), ''),
    completed_at = clock_timestamp()
  where user_id = current_user_id
    and id = current_run.id
  returning * into current_run;

  return jsonb_build_object(
    'ok', true,
    'run', to_jsonb(current_run),
    'lastSuccessAt', last_success
  );
end;
$$;

create or replace function public.revoke_google_calendar_connection()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  saved_connection public.calendar_connections%rowtype;
  target_connection_id uuid;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select connections.id
  into target_connection_id
  from public.calendar_connections as connections
  where connections.user_id = current_user_id
    and connections.provider = 'google'
  for update;
  if target_connection_id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  delete from public.calendar_busy_intervals
  where user_id = current_user_id;
  update public.calendar_sources as sources
  set
    is_selected = false,
    status = 'stale',
    error_code = 'connection_revoked'
  where sources.user_id = current_user_id
    and sources.connection_id = target_connection_id;
  update public.calendar_connections
  set
    token_ciphertext = 'revoked',
    token_iv = 'revoked',
    token_tag = 'revoked',
    status = 'revoked',
    revoked_at = clock_timestamp()
  where user_id = current_user_id
    and id = target_connection_id
  returning * into saved_connection;

  return jsonb_build_object(
    'ok', true,
    'connection', to_jsonb(saved_connection)
  );
end;
$$;

revoke all on function public.update_google_calendar_sources_versioned(
  uuid, uuid[], integer, uuid, text
) from public, anon, authenticated;
revoke all on function public.complete_calendar_sync(
  uuid, public.calendar_sync_run_status, text, jsonb
) from public, anon, authenticated;
revoke all on function public.revoke_google_calendar_connection()
  from public, anon, authenticated;

grant execute on function public.update_google_calendar_sources_versioned(
  uuid, uuid[], integer, uuid, text
) to authenticated;
grant execute on function public.complete_calendar_sync(
  uuid, public.calendar_sync_run_status, text, jsonb
) to authenticated;
grant execute on function public.revoke_google_calendar_connection()
  to authenticated;

commit;
