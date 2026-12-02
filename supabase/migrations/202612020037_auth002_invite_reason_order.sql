begin;

create or replace function public.claim_account_invite()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_email text;
  current_confirmed_at timestamptz;
  current_invite public.account_invites%rowtype;
begin
  if current_user_id is null then
    return jsonb_build_object('ok', false, 'code', 'UNAUTHENTICATED');
  end if;

  select lower(users.email), users.email_confirmed_at
  into current_email, current_confirmed_at
  from auth.users as users
  where users.id = current_user_id;

  select *
  into current_invite
  from public.account_invites
  where accepted_user_id = current_user_id
    and status = 'accepted'
  limit 1;

  if current_invite.id is not null then
    return jsonb_build_object(
      'ok', true,
      'role', 'member',
      'inviteId', current_invite.id,
      'alreadyAccepted', true
    );
  end if;

  if current_email is null or current_confirmed_at is null then
    return jsonb_build_object('ok', false, 'code', 'VERIFIED_EMAIL_REQUIRED');
  end if;

  select *
  into current_invite
  from public.account_invites
  where email = current_email
    and status = 'pending'
  order by created_at asc
  limit 1
  for update;

  if current_invite.id is null then
    return jsonb_build_object('ok', false, 'code', 'INVITE_REQUIRED');
  end if;

  if not exists (
    select 1
    from auth.identities as identities
    where identities.user_id = current_user_id
      and identities.provider = 'google'
  ) then
    return jsonb_build_object('ok', false, 'code', 'GOOGLE_IDENTITY_REQUIRED');
  end if;

  update public.account_invites
  set
    status = 'accepted',
    accepted_user_id = current_user_id,
    accepted_at = clock_timestamp(),
    revoked_at = null
  where id = current_invite.id
  returning * into current_invite;

  return jsonb_build_object(
    'ok', true,
    'role', 'member',
    'inviteId', current_invite.id,
    'alreadyAccepted', false
  );
exception
  when unique_violation then
    return jsonb_build_object('ok', false, 'code', 'INVITE_ALREADY_ACCEPTED');
end;
$$;

revoke all on function public.claim_account_invite()
from public, anon, authenticated;
grant execute on function public.claim_account_invite()
to authenticated;

commit;
