begin;

create type public.task_status as enum (
  'inbox',
  'ready',
  'in_progress',
  'blocked',
  'paused',
  'completed',
  'cancelled'
);

create type public.task_commitment as enum (
  'unaccepted',
  'personal',
  'committed'
);

create type public.deadline_kind as enum ('hard', 'soft', 'none');
create type public.inbox_kind as enum (
  'work',
  'invitation',
  'inspiration',
  'unsorted'
);
create type public.inbox_status as enum (
  'captured',
  'parsed',
  'confirmed',
  'archived'
);
create type public.availability_source as enum ('manual', 'calendar', 'history');
create type public.availability_confidence as enum (
  'unknown',
  'estimated',
  'confirmed'
);

create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  timezone text not null default 'UTC',
  locale text not null default 'zh-Hant',
  default_daily_work_minutes integer,
  estimation_factor numeric(4, 2) not null default 1.50,
  capacity_buffer numeric(4, 2) not null default 0.20,
  ai_consent boolean not null default false,
  preferences jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint profiles_timezone_length check (
    char_length(btrim(timezone)) between 1 and 100
  ),
  constraint profiles_locale_length check (
    char_length(btrim(locale)) between 2 and 35
  ),
  constraint profiles_daily_minutes check (
    default_daily_work_minutes is null
    or default_daily_work_minutes between 0 and 1440
  ),
  constraint profiles_estimation_factor check (
    estimation_factor between 1 and 3
  ),
  constraint profiles_capacity_buffer check (capacity_buffer between 0 and 1),
  constraint profiles_preferences_object check (jsonb_typeof(preferences) = 'object'),
  constraint profiles_version_positive check (version > 0)
);

create table public.inbox_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  raw_text text not null,
  kind public.inbox_kind not null default 'unsorted',
  status public.inbox_status not null default 'captured',
  parsed_draft jsonb,
  linked_task_id uuid,
  client_mutation_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint inbox_raw_text_length check (
    char_length(raw_text) between 1 and 10000
    and char_length(btrim(raw_text)) > 0
  ),
  constraint inbox_parsed_draft_object check (
    parsed_draft is null or jsonb_typeof(parsed_draft) = 'object'
  ),
  constraint inbox_version_positive check (version > 0),
  constraint inbox_client_mutation_unique unique (user_id, client_mutation_id)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text,
  category text,
  status public.task_status not null default 'ready',
  commitment public.task_commitment not null default 'unaccepted',
  deadline_kind public.deadline_kind not null default 'none',
  deadline_at timestamptz,
  deadline_local_date date,
  deadline_timezone text,
  target_date date,
  earliest_start_at timestamptz,
  review_at timestamptz,
  original_estimate_min integer,
  adjusted_estimate_min integer,
  remaining_min integer,
  importance smallint,
  consequence smallint,
  responsibility smallint,
  long_term_value smallint,
  interest smallint,
  financial_amount numeric(14, 2),
  currency text,
  allowed_devices text[] not null default array['mac', 'iphone', 'ipad']::text[],
  min_chunk_min integer not null default 5,
  interruptible boolean not null default true,
  block_reason text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint tasks_user_id_id_unique unique (user_id, id),
  constraint tasks_title_length check (
    char_length(title) between 1 and 200
    and title = btrim(title)
  ),
  constraint tasks_description_length check (
    description is null or char_length(description) <= 10000
  ),
  constraint tasks_category_length check (
    category is null or char_length(category) <= 80
  ),
  constraint tasks_deadline_consistency check (
    (
      deadline_kind = 'none'
      and deadline_at is null
      and deadline_local_date is null
      and deadline_timezone is null
    )
    or (
      deadline_kind in ('hard', 'soft')
      and (deadline_at is not null or deadline_local_date is not null)
    )
  ),
  constraint tasks_deadline_timezone_consistency check (
    (deadline_local_date is null and deadline_timezone is null)
    or (deadline_local_date is not null and deadline_timezone is not null)
  ),
  constraint tasks_estimates_nonnegative check (
    (original_estimate_min is null or original_estimate_min >= 0)
    and (adjusted_estimate_min is null or adjusted_estimate_min >= 0)
    and (remaining_min is null or remaining_min >= 0)
  ),
  constraint tasks_scores_range check (
    (importance is null or importance between 0 and 100)
    and (consequence is null or consequence between 0 and 100)
    and (responsibility is null or responsibility between 0 and 100)
    and (long_term_value is null or long_term_value between 0 and 100)
    and (interest is null or interest between 0 and 100)
  ),
  constraint tasks_financial_pair check (
    (financial_amount is null and currency is null)
    or (
      financial_amount is not null
      and financial_amount >= 0
      and currency ~ '^[A-Z]{3}$'
    )
  ),
  constraint tasks_allowed_devices check (
    cardinality(allowed_devices) between 1 and 3
    and allowed_devices <@ array['mac', 'iphone', 'ipad']::text[]
  ),
  constraint tasks_min_chunk check (min_chunk_min between 1 and 1440),
  constraint tasks_block_reason check (
    status <> 'blocked'
    or (block_reason is not null and char_length(btrim(block_reason)) > 0)
  ),
  constraint tasks_version_positive check (version > 0)
);

alter table public.inbox_items
  add constraint inbox_linked_task_same_user
  foreign key (user_id, linked_task_id)
  references public.tasks(user_id, id)
  on delete set null (linked_task_id);

create table public.task_dependencies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  depends_on_task_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint task_dependencies_not_self check (task_id <> depends_on_task_id),
  constraint task_dependencies_pair_unique unique (
    user_id,
    task_id,
    depends_on_task_id
  ),
  constraint task_dependencies_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint task_dependencies_parent_same_user
    foreign key (user_id, depends_on_task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint task_dependencies_version_positive check (version > 0)
);

create table public.availability_days (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  timezone text not null,
  planned_minutes integer,
  available_windows jsonb,
  source public.availability_source not null default 'manual',
  confidence public.availability_confidence not null default 'unknown',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint availability_user_date_unique unique (user_id, local_date),
  constraint availability_planned_minutes check (
    planned_minutes is null or planned_minutes between 0 and 1440
  ),
  constraint availability_windows_array check (
    available_windows is null or jsonb_typeof(available_windows) = 'array'
  ),
  constraint availability_timezone_length check (
    char_length(btrim(timezone)) between 1 and 100
  ),
  constraint availability_version_positive check (version > 0)
);

create table public.mutation_receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  mutation_id uuid not null,
  request_hash text not null,
  response jsonb not null,
  expires_at timestamptz not null default (now() + interval '30 days'),
  created_at timestamptz not null default now(),
  constraint mutation_receipts_user_mutation_unique unique (user_id, mutation_id),
  constraint mutation_receipts_hash_format check (
    request_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint mutation_receipts_response_object check (
    jsonb_typeof(response) = 'object'
  )
);

create index inbox_items_user_created_idx
  on public.inbox_items (user_id, created_at desc);
create index tasks_user_created_idx
  on public.tasks (user_id, created_at desc);
create index tasks_user_status_idx
  on public.tasks (user_id, status)
  where archived_at is null;
create index task_dependencies_task_idx
  on public.task_dependencies (user_id, task_id);
create index task_dependencies_parent_idx
  on public.task_dependencies (user_id, depends_on_task_id);
create index mutation_receipts_expiry_idx
  on public.mutation_receipts (expires_at);

create function public.set_private_row_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.id := gen_random_uuid();
    new.created_at := clock_timestamp();
    new.updated_at := new.created_at;
    new.version := 1;
  else
    new.id := old.id;
    new.user_id := old.user_id;
    new.created_at := old.created_at;
    new.updated_at := clock_timestamp();
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

create function public.touch_private_row()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := old.id;
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  new.updated_at := clock_timestamp();
  new.version := old.version + 1;
  return new;
end;
$$;

create trigger profiles_insert_metadata
before insert on public.profiles
for each row execute function public.set_private_row_metadata();
create trigger profiles_touch_updated
before update on public.profiles
for each row execute function public.touch_private_row();
create trigger inbox_items_insert_metadata
before insert on public.inbox_items
for each row execute function public.set_private_row_metadata();
create trigger inbox_items_touch_updated
before update on public.inbox_items
for each row execute function public.touch_private_row();
create trigger tasks_insert_metadata
before insert on public.tasks
for each row execute function public.set_private_row_metadata();
create trigger tasks_touch_updated
before update on public.tasks
for each row execute function public.touch_private_row();
create trigger task_dependencies_insert_metadata
before insert on public.task_dependencies
for each row execute function public.set_private_row_metadata();
create trigger task_dependencies_touch_updated
before update on public.task_dependencies
for each row execute function public.touch_private_row();
create trigger availability_days_insert_metadata
before insert on public.availability_days
for each row execute function public.set_private_row_metadata();
create trigger availability_days_touch_updated
before update on public.availability_days
for each row execute function public.touch_private_row();

create function public.handle_new_focus_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile_timezone text;
begin
  profile_timezone := new.raw_user_meta_data ->> 'timezone';
  if profile_timezone is null
    or char_length(profile_timezone) < 1
    or char_length(profile_timezone) > 100 then
    profile_timezone := 'UTC';
  end if;

  insert into public.profiles (user_id, timezone)
  values (new.id, profile_timezone)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created_create_focus_profile
after insert on auth.users
for each row execute function public.handle_new_focus_user();

insert into public.profiles (user_id, timezone)
select
  users.id,
  case
    when char_length(users.raw_user_meta_data ->> 'timezone') between 1 and 100
      then users.raw_user_meta_data ->> 'timezone'
    else 'UTC'
  end
from auth.users
on conflict (user_id) do nothing;

create function public.reject_task_dependency_cycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    with recursive dependency_chain(task_id) as (
      select new.depends_on_task_id
      union
      select dependencies.depends_on_task_id
      from public.task_dependencies as dependencies
      join dependency_chain
        on dependencies.task_id = dependency_chain.task_id
      where dependencies.user_id = new.user_id
    )
    select 1
    from dependency_chain
    where task_id = new.task_id
  ) then
    raise exception 'TASK_DEPENDENCY_CYCLE'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger task_dependencies_reject_cycle
before insert or update on public.task_dependencies
for each row execute function public.reject_task_dependency_cycle();

alter table public.profiles enable row level security;
alter table public.inbox_items enable row level security;
alter table public.tasks enable row level security;
alter table public.task_dependencies enable row level security;
alter table public.availability_days enable row level security;
alter table public.mutation_receipts enable row level security;

create policy profiles_select_own on public.profiles
for select to authenticated using ((select auth.uid()) = user_id);
create policy profiles_update_own on public.profiles
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy inbox_items_select_own on public.inbox_items
for select to authenticated using ((select auth.uid()) = user_id);
create policy inbox_items_insert_own on public.inbox_items
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy inbox_items_update_own on public.inbox_items
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy tasks_select_own on public.tasks
for select to authenticated using ((select auth.uid()) = user_id);
create policy tasks_insert_own on public.tasks
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy tasks_update_own on public.tasks
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy task_dependencies_select_own on public.task_dependencies
for select to authenticated using ((select auth.uid()) = user_id);
create policy task_dependencies_insert_own on public.task_dependencies
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy task_dependencies_update_own on public.task_dependencies
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
create policy task_dependencies_delete_own on public.task_dependencies
for delete to authenticated using ((select auth.uid()) = user_id);

create policy availability_days_select_own on public.availability_days
for select to authenticated using ((select auth.uid()) = user_id);
create policy availability_days_insert_own on public.availability_days
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy availability_days_update_own on public.availability_days
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create policy mutation_receipts_select_own on public.mutation_receipts
for select to authenticated using ((select auth.uid()) = user_id);
create policy mutation_receipts_insert_own on public.mutation_receipts
for insert to authenticated with check ((select auth.uid()) = user_id);

revoke all on table public.profiles from anon, authenticated;
revoke all on table public.inbox_items from anon, authenticated;
revoke all on table public.tasks from anon, authenticated;
revoke all on table public.task_dependencies from anon, authenticated;
revoke all on table public.availability_days from anon, authenticated;
revoke all on table public.mutation_receipts from anon, authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert, update on public.inbox_items to authenticated;
grant select, insert, update on public.tasks to authenticated;
grant select, insert, update, delete on public.task_dependencies to authenticated;
grant select, insert, update on public.availability_days to authenticated;
grant select, insert on public.mutation_receipts to authenticated;

revoke all on function public.set_private_row_metadata() from public, anon, authenticated;
revoke all on function public.touch_private_row() from public, anon, authenticated;
revoke all on function public.handle_new_focus_user() from public, anon, authenticated;
revoke all on function public.reject_task_dependency_cycle() from public, anon, authenticated;

commit;
