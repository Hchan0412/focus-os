begin;

create type public.calendar_connection_status as enum (
  'connected',
  'reauthorization_required',
  'revoked'
);

create type public.calendar_source_status as enum (
  'healthy',
  'stale',
  'error'
);

create type public.calendar_sync_run_status as enum (
  'running',
  'completed',
  'partial',
  'failed'
);

create table public.calendar_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default 'google',
  external_account_ref text not null,
  granted_scopes text[] not null,
  token_ciphertext text not null,
  token_iv text not null,
  token_tag text not null,
  key_version text not null,
  access_token_expires_at timestamptz,
  status public.calendar_connection_status not null default 'connected',
  last_refreshed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint calendar_connections_user_provider_unique unique (
    user_id,
    provider
  ),
  constraint calendar_connections_user_id_id_unique unique (user_id, id),
  constraint calendar_connections_provider check (provider = 'google'),
  constraint calendar_connections_scope_count check (
    cardinality(granted_scopes) between 1 and 20
  ),
  constraint calendar_connections_token_lengths check (
    char_length(token_ciphertext) between 1 and 20000
    and char_length(token_iv) between 1 and 200
    and char_length(token_tag) between 1 and 200
    and char_length(key_version) between 1 and 40
  ),
  constraint calendar_connections_version_positive check (version > 0)
);

create table public.calendar_oauth_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  state_hash text not null unique,
  verifier_ciphertext text not null,
  verifier_iv text not null,
  verifier_tag text not null,
  key_version text not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint calendar_oauth_states_hash_format check (
    state_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint calendar_oauth_states_expiry check (
    expires_at > created_at
  ),
  constraint calendar_oauth_states_cipher_lengths check (
    char_length(verifier_ciphertext) between 1 and 2000
    and char_length(verifier_iv) between 1 and 200
    and char_length(verifier_tag) between 1 and 200
    and char_length(key_version) between 1 and 40
  )
);

create table public.calendar_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null,
  provider text not null default 'google',
  external_calendar_id text not null,
  display_name text not null,
  timezone text,
  access_role text,
  is_selected boolean not null default false,
  status public.calendar_source_status not null default 'healthy',
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  coverage_start timestamptz,
  coverage_end timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint calendar_sources_user_id_id_unique unique (user_id, id),
  constraint calendar_sources_connection_same_user
    foreign key (user_id, connection_id)
    references public.calendar_connections(user_id, id)
    on delete cascade,
  constraint calendar_sources_external_unique unique (
    user_id,
    provider,
    external_calendar_id
  ),
  constraint calendar_sources_external_id_length check (
    char_length(external_calendar_id) between 1 and 1024
  ),
  constraint calendar_sources_display_name_length check (
    char_length(display_name) between 1 and 300
  ),
  constraint calendar_sources_error_length check (
    error_code is null or char_length(error_code) between 1 and 120
  ),
  constraint calendar_sources_coverage_order check (
    coverage_start is null
    or coverage_end is null
    or coverage_start < coverage_end
  ),
  constraint calendar_sources_version_positive check (version > 0)
);

create table public.calendar_sync_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  connection_id uuid not null,
  status public.calendar_sync_run_status not null default 'running',
  coverage_start timestamptz not null,
  coverage_end timestamptz not null,
  source_count integer not null default 0,
  success_count integer not null default 0,
  failure_count integer not null default 0,
  error_code text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint calendar_sync_runs_user_id_id_unique unique (user_id, id),
  constraint calendar_sync_runs_connection_same_user
    foreign key (user_id, connection_id)
    references public.calendar_connections(user_id, id)
    on delete cascade,
  constraint calendar_sync_runs_coverage_order check (
    coverage_start < coverage_end
  ),
  constraint calendar_sync_runs_counts check (
    source_count between 0 and 500
    and success_count between 0 and 500
    and failure_count between 0 and 500
    and success_count + failure_count <= source_count
  ),
  constraint calendar_sync_runs_error_length check (
    error_code is null or char_length(error_code) between 1 and 120
  )
);

create table public.calendar_busy_intervals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id uuid not null,
  snapshot_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  all_day boolean,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint calendar_busy_intervals_source_same_user
    foreign key (user_id, source_id)
    references public.calendar_sources(user_id, id)
    on delete cascade,
  constraint calendar_busy_intervals_range check (starts_at < ends_at),
  constraint calendar_busy_intervals_no_invented_all_day check (all_day is null)
);

create unique index calendar_sync_runs_one_running_per_user
  on public.calendar_sync_runs (user_id)
  where status = 'running';
create index calendar_sources_user_selected_idx
  on public.calendar_sources (user_id, is_selected);
create index calendar_busy_intervals_user_range_idx
  on public.calendar_busy_intervals (user_id, starts_at, ends_at);
create index calendar_busy_intervals_source_idx
  on public.calendar_busy_intervals (user_id, source_id);
create index calendar_oauth_states_expiry_idx
  on public.calendar_oauth_states (expires_at)
  where consumed_at is null;

create trigger calendar_connections_insert_metadata
before insert on public.calendar_connections
for each row execute function public.set_private_row_metadata();
create trigger calendar_connections_touch_updated
before update on public.calendar_connections
for each row execute function public.touch_private_row();
create trigger calendar_sources_insert_metadata
before insert on public.calendar_sources
for each row execute function public.set_private_row_metadata();
create trigger calendar_sources_touch_updated
before update on public.calendar_sources
for each row execute function public.touch_private_row();

alter table public.calendar_connections enable row level security;
alter table public.calendar_oauth_states enable row level security;
alter table public.calendar_sources enable row level security;
alter table public.calendar_sync_runs enable row level security;
alter table public.calendar_busy_intervals enable row level security;

create policy calendar_connections_select_own
on public.calendar_connections
for select to authenticated using ((select auth.uid()) = user_id);
create policy calendar_oauth_states_select_own
on public.calendar_oauth_states
for select to authenticated using ((select auth.uid()) = user_id);
create policy calendar_sources_select_own
on public.calendar_sources
for select to authenticated using ((select auth.uid()) = user_id);
create policy calendar_sync_runs_select_own
on public.calendar_sync_runs
for select to authenticated using ((select auth.uid()) = user_id);
create policy calendar_busy_intervals_select_own
on public.calendar_busy_intervals
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.calendar_connections from anon, authenticated;
revoke all on table public.calendar_oauth_states from anon, authenticated;
revoke all on table public.calendar_sources from anon, authenticated;
revoke all on table public.calendar_sync_runs from anon, authenticated;
revoke all on table public.calendar_busy_intervals from anon, authenticated;
grant select on public.calendar_connections to authenticated;
grant select on public.calendar_sources to authenticated;
grant select on public.calendar_sync_runs to authenticated;
grant select on public.calendar_busy_intervals to authenticated;

create function public.begin_google_oauth_state(
  p_state_hash text,
  p_user_id uuid,
  p_verifier_ciphertext text,
  p_verifier_iv text,
  p_verifier_tag text,
  p_key_version text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  created_state public.calendar_oauth_states%rowtype;
begin
  if current_user_id is null or current_user_id <> p_user_id then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_expires_at <= clock_timestamp()
    or p_expires_at > clock_timestamp() + interval '15 minutes' then
    raise exception 'INVALID_OAUTH_EXPIRY' using errcode = '22023';
  end if;
  if p_state_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'INVALID_OAUTH_STATE' using errcode = '22023';
  end if;

  delete from public.calendar_oauth_states
  where user_id = current_user_id
    and (expires_at <= clock_timestamp() or consumed_at is not null);

  insert into public.calendar_oauth_states (
    user_id,
    state_hash,
    verifier_ciphertext,
    verifier_iv,
    verifier_tag,
    key_version,
    expires_at
  )
  values (
    current_user_id,
    p_state_hash,
    p_verifier_ciphertext,
    p_verifier_iv,
    p_verifier_tag,
    p_key_version,
    p_expires_at
  )
  returning * into created_state;

  return jsonb_build_object(
    'id', created_state.id,
    'expiresAt', created_state.expires_at
  );
end;
$$;

create function public.complete_google_oauth_connection(
  p_state_hash text,
  p_token_ciphertext text,
  p_token_iv text,
  p_token_tag text,
  p_key_version text,
  p_granted_scopes text[],
  p_sources jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  oauth_state public.calendar_oauth_states%rowtype;
  saved_connection public.calendar_connections%rowtype;
  source_value jsonb;
  source_selected boolean;
  source_id uuid;
begin
  if p_state_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_sources) <> 'array'
    or jsonb_array_length(p_sources) > 500 then
    raise exception 'INVALID_OAUTH_COMPLETION' using errcode = '22023';
  end if;

  select *
  into oauth_state
  from public.calendar_oauth_states
  where state_hash = p_state_hash
  for update;

  if not found or oauth_state.consumed_at is not null then
    raise exception 'INVALID_OAUTH_STATE' using errcode = 'P0001';
  end if;
  if oauth_state.expires_at <= clock_timestamp() then
    raise exception 'OAUTH_STATE_EXPIRED' using errcode = 'P0001';
  end if;

  insert into public.calendar_connections (
    user_id,
    provider,
    external_account_ref,
    granted_scopes,
    token_ciphertext,
    token_iv,
    token_tag,
    key_version,
    status,
    last_refreshed_at,
    revoked_at
  )
  values (
    oauth_state.user_id,
    'google',
    'google-owner-' || substr(oauth_state.user_id::text, 1, 8),
    p_granted_scopes,
    p_token_ciphertext,
    p_token_iv,
    p_token_tag,
    p_key_version,
    'connected',
    clock_timestamp(),
    null
  )
  on conflict (user_id, provider) do update
  set
    granted_scopes = excluded.granted_scopes,
    token_ciphertext = excluded.token_ciphertext,
    token_iv = excluded.token_iv,
    token_tag = excluded.token_tag,
    key_version = excluded.key_version,
    status = 'connected',
    last_refreshed_at = clock_timestamp(),
    revoked_at = null
  returning * into saved_connection;

  for source_value in
    select value from jsonb_array_elements(p_sources)
  loop
    if jsonb_typeof(source_value) <> 'object'
      or jsonb_typeof(source_value -> 'externalCalendarId') <> 'string'
      or jsonb_typeof(source_value -> 'displayName') <> 'string'
      or jsonb_typeof(source_value -> 'selected') <> 'boolean' then
      raise exception 'INVALID_CALENDAR_SOURCE' using errcode = '22023';
    end if;
    source_selected := (source_value ->> 'selected')::boolean;

    insert into public.calendar_sources (
      user_id,
      connection_id,
      provider,
      external_calendar_id,
      display_name,
      timezone,
      access_role,
      is_selected
    )
    values (
      oauth_state.user_id,
      saved_connection.id,
      'google',
      source_value ->> 'externalCalendarId',
      source_value ->> 'displayName',
      nullif(btrim(source_value ->> 'timezone'), ''),
      nullif(btrim(source_value ->> 'accessRole'), ''),
      source_selected
    )
    on conflict (user_id, provider, external_calendar_id) do update
    set
      connection_id = excluded.connection_id,
      display_name = excluded.display_name,
      timezone = excluded.timezone,
      access_role = excluded.access_role,
      is_selected = excluded.is_selected
    returning id into source_id;
  end loop;

  update public.calendar_oauth_states
  set consumed_at = clock_timestamp()
  where id = oauth_state.id;

  return jsonb_build_object(
    'ok', true,
    'userId', oauth_state.user_id,
    'connectionId', saved_connection.id
  );
end;
$$;

create function public.update_google_calendar_sources_versioned(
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

  select count(*)
  into selected_count
  from public.calendar_sources
  where user_id = current_user_id
    and connection_id = current_connection.id
    and id = any(p_selected_source_ids);
  if selected_count <> cardinality(p_selected_source_ids) then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_SOURCE',
      'latestVersion', current_connection.version
    );
  end if;

  update public.calendar_sources
  set is_selected = id = any(p_selected_source_ids)
  where user_id = current_user_id
    and connection_id = current_connection.id;

  update public.calendar_connections
  set status = 'connected'
  where user_id = current_user_id
    and id = current_connection.id
  returning * into saved_connection;

  response := jsonb_build_object(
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
    response
  );
  return response;
end;
$$;

create function public.begin_calendar_sync(
  p_coverage_start timestamptz,
  p_coverage_end timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_connection public.calendar_connections%rowtype;
  current_run public.calendar_sync_runs%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_coverage_start >= p_coverage_end
    or p_coverage_end > p_coverage_start + interval '100 days' then
    raise exception 'INVALID_CALENDAR_COVERAGE' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':calendar-sync', 0)
  );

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

  update public.calendar_sync_runs
  set
    status = 'failed',
    completed_at = clock_timestamp(),
    error_code = 'SYNC_TIMEOUT'
  where user_id = current_user_id
    and status = 'running'
    and started_at < clock_timestamp() - interval '2 minutes';

  select *
  into current_run
  from public.calendar_sync_runs
  where user_id = current_user_id
    and status = 'running'
  order by started_at desc
  limit 1;
  if found then
    return jsonb_build_object(
      'ok', true,
      'started', false,
      'runId', current_run.id,
      'status', current_run.status
    );
  end if;

  insert into public.calendar_sync_runs (
    user_id,
    connection_id,
    coverage_start,
    coverage_end
  )
  values (
    current_user_id,
    current_connection.id,
    p_coverage_start,
    p_coverage_end
  )
  returning * into current_run;

  return jsonb_build_object(
    'ok', true,
    'started', true,
    'runId', current_run.id,
    'status', current_run.status,
    'connectionId', current_connection.id
  );
end;
$$;

create function public.complete_calendar_sync(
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

create function public.mark_google_calendar_reauth_required()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  saved_connection public.calendar_connections%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  update public.calendar_connections
  set status = 'reauthorization_required'
  where user_id = current_user_id
    and provider = 'google'
  returning * into saved_connection;
  if saved_connection.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  return jsonb_build_object('ok', true, 'connection', to_jsonb(saved_connection));
end;
$$;

revoke all on function public.begin_google_oauth_state(
  text, uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
revoke all on function public.complete_google_oauth_connection(
  text, text, text, text, text, text[], jsonb
) from public, anon, authenticated;
revoke all on function public.update_google_calendar_sources_versioned(
  uuid, uuid[], integer, uuid, text
) from public, anon, authenticated;
revoke all on function public.begin_calendar_sync(
  timestamptz, timestamptz
) from public, anon, authenticated;
revoke all on function public.complete_calendar_sync(
  uuid, public.calendar_sync_run_status, text, jsonb
) from public, anon, authenticated;
revoke all on function public.mark_google_calendar_reauth_required()
  from public, anon, authenticated;

grant execute on function public.begin_google_oauth_state(
  text, uuid, text, text, text, text, timestamptz
) to authenticated;
grant execute on function public.complete_google_oauth_connection(
  text, text, text, text, text, text[], jsonb
) to anon;
grant execute on function public.update_google_calendar_sources_versioned(
  uuid, uuid[], integer, uuid, text
) to authenticated;
grant execute on function public.begin_calendar_sync(
  timestamptz, timestamptz
) to authenticated;
grant execute on function public.complete_calendar_sync(
  uuid, public.calendar_sync_run_status, text, jsonb
) to authenticated;
grant execute on function public.mark_google_calendar_reauth_required()
  to authenticated;

commit;
