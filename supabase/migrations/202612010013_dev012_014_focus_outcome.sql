begin;

create table public.task_progress_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  note text not null,
  created_at timestamptz not null default now(),
  constraint task_progress_notes_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint task_progress_notes_note_length check (
    char_length(note) between 1 and 2000
    and char_length(btrim(note)) > 0
  )
);

create function public.set_task_progress_note_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := gen_random_uuid();
  new.created_at := clock_timestamp();
  return new;
end;
$$;

create trigger task_progress_notes_insert_metadata
before insert on public.task_progress_notes
for each row execute function public.set_task_progress_note_metadata();

create index task_progress_notes_task_created_idx
  on public.task_progress_notes (user_id, task_id, created_at desc);

alter table public.task_progress_notes enable row level security;

create policy task_progress_notes_select_own
on public.task_progress_notes
for select to authenticated
using ((select auth.uid()) = user_id);

revoke all on table public.task_progress_notes from anon, authenticated;
grant select on public.task_progress_notes to authenticated;

create function public.record_focus_outcome(
  p_task_id uuid,
  p_completed boolean,
  p_progress_note text,
  p_mutation_id uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_task public.tasks%rowtype;
  updated_task jsonb;
  saved_note jsonb;
  saved_response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select request_hash, response
  into existing_hash, existing_response
  from public.mutation_receipts
  where user_id = current_user_id
    and mutation_id = p_mutation_id;

  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return existing_response;
  end if;

  if not p_completed
    and (
      p_progress_note is null
      or char_length(btrim(p_progress_note)) = 0
    ) then
    raise exception 'PROGRESS_NOTE_REQUIRED' using errcode = '23514';
  end if;

  if p_progress_note is not null
    and char_length(p_progress_note) > 2000 then
    raise exception 'PROGRESS_NOTE_TOO_LONG' using errcode = '23514';
  end if;

  select *
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if current_task.archived_at is not null
    or current_task.status in ('cancelled', 'inbox') then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_task.version
    );
  end if;

  if p_completed and current_task.status <> 'completed' then
    update public.tasks
    set
      status = 'completed',
      remaining_min = 0
    where user_id = current_user_id
      and id = p_task_id
    returning to_jsonb(tasks.*) into updated_task;
  else
    updated_task := to_jsonb(current_task);
  end if;

  if p_progress_note is not null
    and char_length(btrim(p_progress_note)) > 0 then
    insert into public.task_progress_notes (
      user_id,
      task_id,
      note
    )
    values (
      current_user_id,
      p_task_id,
      btrim(p_progress_note)
    )
    returning to_jsonb(task_progress_notes.*) into saved_note;
  end if;

  saved_response := jsonb_build_object(
    'task', updated_task,
    'progressNote', saved_note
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
    saved_response
  );

  return saved_response;
end;
$$;

revoke all on function public.record_focus_outcome(
  uuid,
  boolean,
  text,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.set_task_progress_note_metadata()
  from public, anon, authenticated;

grant execute on function public.record_focus_outcome(
  uuid,
  boolean,
  text,
  uuid,
  text
) to authenticated;

commit;
