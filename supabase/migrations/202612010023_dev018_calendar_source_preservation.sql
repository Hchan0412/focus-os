begin;

create or replace function public.complete_google_oauth_connection(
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
      (source_value ->> 'selected')::boolean
    )
    on conflict (user_id, provider, external_calendar_id) do update
    set
      connection_id = excluded.connection_id,
      display_name = excluded.display_name,
      timezone = excluded.timezone,
      access_role = excluded.access_role;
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

create function public.cache_google_calendar_sources(
  p_connection_id uuid,
  p_sources jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  source_value jsonb;
  current_connection public.calendar_connections%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_sources) <> 'array'
    or jsonb_array_length(p_sources) > 500 then
    raise exception 'INVALID_CALENDAR_SOURCES' using errcode = '22023';
  end if;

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

  for source_value in
    select value from jsonb_array_elements(p_sources)
  loop
    if jsonb_typeof(source_value -> 'externalCalendarId') <> 'string'
      or jsonb_typeof(source_value -> 'displayName') <> 'string' then
      raise exception 'INVALID_CALENDAR_SOURCES' using errcode = '22023';
    end if;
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
      current_user_id,
      current_connection.id,
      'google',
      source_value ->> 'externalCalendarId',
      source_value ->> 'displayName',
      nullif(btrim(source_value ->> 'timezone'), ''),
      nullif(btrim(source_value ->> 'accessRole'), ''),
      false
    )
    on conflict (user_id, provider, external_calendar_id) do update
    set
      connection_id = excluded.connection_id,
      display_name = excluded.display_name,
      timezone = excluded.timezone,
      access_role = excluded.access_role;
  end loop;

  return jsonb_build_object('ok', true);
end;
$$;

create function public.revoke_google_calendar_connection()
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

  select id
  into target_connection_id
  from public.calendar_connections
  where user_id = current_user_id
    and provider = 'google'
  for update;
  if target_connection_id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  delete from public.calendar_busy_intervals
  where user_id = current_user_id;
  update public.calendar_sources
  set
    is_selected = false,
    status = 'stale',
    error_code = 'connection_revoked'
  where user_id = current_user_id
    and connection_id = target_connection_id;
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

revoke all on function public.complete_google_oauth_connection(
  text, text, text, text, text, text[], jsonb
) from public, anon, authenticated;
revoke all on function public.cache_google_calendar_sources(uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.revoke_google_calendar_connection()
  from public, anon, authenticated;

grant execute on function public.complete_google_oauth_connection(
  text, text, text, text, text, text[], jsonb
) to anon;
grant execute on function public.cache_google_calendar_sources(uuid, jsonb)
  to authenticated;
grant execute on function public.revoke_google_calendar_connection()
  to authenticated;

commit;
