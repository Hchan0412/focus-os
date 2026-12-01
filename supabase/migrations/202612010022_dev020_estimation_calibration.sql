begin;

create table public.estimation_profiles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  sample_count integer not null,
  factor numeric(4, 2) not null,
  calculated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint estimation_profiles_user_category_unique unique (
    user_id,
    category
  ),
  constraint estimation_profiles_category_length check (
    char_length(category) between 1 and 80
  ),
  constraint estimation_profiles_sample_count check (sample_count >= 5),
  constraint estimation_profiles_factor check (factor between 1 and 3),
  constraint estimation_profiles_version_positive check (version > 0)
);

create trigger estimation_profiles_insert_metadata
before insert on public.estimation_profiles
for each row execute function public.set_private_row_metadata();
create trigger estimation_profiles_touch_updated
before update on public.estimation_profiles
for each row execute function public.touch_private_row();

alter table public.estimation_profiles enable row level security;
create policy estimation_profiles_select_own
on public.estimation_profiles
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.estimation_profiles from anon, authenticated;
grant select on public.estimation_profiles to authenticated;

create function public.refresh_estimation_profiles()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  refreshed_profiles jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  with eligible_samples as (
    select
      lower(btrim(tasks.category)) as category,
      sessions.finished_at,
      sessions.actual_active_seconds::numeric / 60
        / tasks.original_estimate_min::numeric as ratio
    from public.work_sessions as sessions
    join public.tasks as tasks
      on tasks.user_id = sessions.user_id
      and tasks.id = sessions.task_id
    where sessions.user_id = current_user_id
      and sessions.status = 'finished'
      and sessions.outcome = 'completed'
      and sessions.actual_active_seconds > 0
      and tasks.original_estimate_min is not null
      and tasks.original_estimate_min > 0
      and tasks.category is not null
      and char_length(btrim(tasks.category)) between 1 and 80
      and tasks.status <> 'cancelled'
      and not exists (
        select 1
        from public.work_session_feedback as feedback
        where feedback.user_id = sessions.user_id
          and feedback.session_id = sessions.id
          and feedback.action in ('estimate_changed', 'switched')
      )
  ),
  recent_samples as (
    select
      category,
      ratio,
      row_number() over (
        partition by category
        order by finished_at desc
      ) as sample_order
    from eligible_samples
  ),
  category_factors as (
    select
      category,
      count(*)::integer as sample_count,
      least(
        3::numeric,
        greatest(
          1::numeric,
          percentile_cont(0.5) within group (order by ratio)
        )
      )::numeric(4, 2) as factor
    from recent_samples
    where sample_order <= 20
    group by category
    having count(*) >= 5
  )
  insert into public.estimation_profiles (
    user_id,
    category,
    sample_count,
    factor,
    calculated_at
  )
  select
    current_user_id,
    category,
    sample_count,
    factor,
    clock_timestamp()
  from category_factors
  on conflict (user_id, category) do update
  set
    sample_count = excluded.sample_count,
    factor = excluded.factor,
    calculated_at = excluded.calculated_at;

  select coalesce(jsonb_agg(to_jsonb(profiles) order by profiles.category), '[]')
  into refreshed_profiles
  from public.estimation_profiles as profiles
  where profiles.user_id = current_user_id;

  return jsonb_build_object(
    'ok', true,
    'profiles', refreshed_profiles
  );
end;
$$;

revoke all on function public.refresh_estimation_profiles()
  from public, anon, authenticated;
grant execute on function public.refresh_estimation_profiles()
  to authenticated;

commit;
