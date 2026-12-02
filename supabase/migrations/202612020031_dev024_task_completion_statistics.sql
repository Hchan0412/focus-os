begin;

alter table public.tasks
  add column completed_at timestamptz;

update public.tasks
set completed_at = updated_at
where status = 'completed'
  and completed_at is null;

create index tasks_user_completed_idx
  on public.tasks (user_id, completed_at desc)
  where status = 'completed';

create function public.set_task_completion_timestamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'completed' then
      new.completed_at := coalesce(new.completed_at, clock_timestamp());
    else
      new.completed_at := null;
    end if;
  elsif new.status = 'completed'
    and old.status is distinct from 'completed' then
    new.completed_at := clock_timestamp();
  elsif new.status <> 'completed' then
    new.completed_at := null;
  else
    new.completed_at := old.completed_at;
  end if;

  return new;
end;
$$;

create trigger tasks_set_completion_timestamp
before insert or update of status on public.tasks
for each row execute function public.set_task_completion_timestamp();

revoke all on function public.set_task_completion_timestamp()
  from public, anon, authenticated;

commit;
