begin;

create function public.rotate_google_calendar_refresh_token(
  p_connection_id uuid,
  p_expected_version integer,
  p_token_ciphertext text,
  p_token_iv text,
  p_token_tag text,
  p_key_version text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_connection public.calendar_connections%rowtype;
  saved_connection public.calendar_connections%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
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

  update public.calendar_connections
  set
    token_ciphertext = p_token_ciphertext,
    token_iv = p_token_iv,
    token_tag = p_token_tag,
    key_version = p_key_version,
    last_refreshed_at = clock_timestamp()
  where user_id = current_user_id
    and id = current_connection.id
  returning * into saved_connection;

  return jsonb_build_object(
    'ok', true,
    'connectionVersion', saved_connection.version,
    'lastRefreshedAt', saved_connection.last_refreshed_at
  );
end;
$$;

revoke all on function public.rotate_google_calendar_refresh_token(
  uuid, integer, text, text, text, text
) from public, anon, authenticated;
grant execute on function public.rotate_google_calendar_refresh_token(
  uuid, integer, text, text, text, text
) to authenticated;

commit;
