begin;

create or replace function public.begin_google_oauth_state(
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

revoke all on function public.begin_google_oauth_state(
  text, uuid, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.begin_google_oauth_state(
  text, uuid, text, text, text, text, timestamptz
) to authenticated;

commit;
