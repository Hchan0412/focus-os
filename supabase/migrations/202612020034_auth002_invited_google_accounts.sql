begin;

create table public.account_invites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  status text not null default 'pending',
  accepted_user_id uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint account_invites_owner_email_unique unique (user_id, email),
  constraint account_invites_email_normalized check (
    email = lower(btrim(email))
    and char_length(email) between 3 and 254
  ),
  constraint account_invites_status check (
    status in ('pending', 'accepted', 'revoked')
  ),
  constraint account_invites_state_consistent check (
    (
      status = 'pending'
      and accepted_user_id is null
      and accepted_at is null
      and revoked_at is null
    )
    or (
      status = 'accepted'
      and accepted_user_id is not null
      and accepted_at is not null
      and revoked_at is null
    )
    or (
      status = 'revoked'
      and accepted_user_id is null
      and accepted_at is null
      and revoked_at is not null
    )
  ),
  constraint account_invites_version_positive check (version > 0)
);

create unique index account_invites_one_user
  on public.account_invites (accepted_user_id)
  where accepted_user_id is not null;
create index account_invites_email_idx
  on public.account_invites (email, status);

create trigger account_invites_insert_metadata
before insert on public.account_invites
for each row execute function public.set_private_row_metadata();
create trigger account_invites_touch_updated
before update on public.account_invites
for each row execute function public.touch_private_row();

alter table public.account_invites enable row level security;

create policy account_invites_select_inviter
on public.account_invites
for select to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.account_invites from anon, authenticated;
grant select on public.account_invites to authenticated;

create function public.claim_account_invite()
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
