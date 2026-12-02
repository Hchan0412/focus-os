begin;

alter table public.account_invites
  drop constraint account_invites_accepted_user_id_fkey;

alter table public.account_invites
  add constraint account_invites_accepted_user_id_fkey
  foreign key (accepted_user_id)
  references auth.users(id)
  on delete cascade;

commit;
