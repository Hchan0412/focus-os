begin;

create type public.work_session_feedback_action as enum (
  'continued',
  'partially_completed',
  'blocked',
  'estimate_changed',
  'switched'
);

create table public.work_session_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  task_id uuid not null,
  to_task_id uuid,
  action public.work_session_feedback_action not null,
  remaining_minutes integer,
  note text,
  reason_code text,
  created_at timestamptz not null default now(),
  constraint work_session_feedback_session_same_user
    foreign key (user_id, session_id)
    references public.work_sessions(user_id, id)
    on delete cascade,
  constraint work_session_feedback_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint work_session_feedback_to_task_same_user
    foreign key (user_id, to_task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint work_session_feedback_remaining_minutes check (
    remaining_minutes is null or remaining_minutes between 0 and 1000000
  ),
  constraint work_session_feedback_note_length check (
    note is null or char_length(note) between 1 and 2000
  ),
  constraint work_session_feedback_reason_length check (
    reason_code is null or char_length(reason_code) between 1 and 40
  )
);

create function public.set_work_session_feedback_metadata()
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

create trigger work_session_feedback_insert_metadata
before insert on public.work_session_feedback
for each row execute function public.set_work_session_feedback_metadata();

create index work_session_feedback_session_idx
  on public.work_session_feedback (user_id, session_id, created_at);

alter table public.work_session_feedback enable row level security;
create policy work_session_feedback_select_own
on public.work_session_feedback
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.work_session_feedback from anon, authenticated;
grant select on public.work_session_feedback to authenticated;

create function public.record_work_session_feedback(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
  p_action public.work_session_feedback_action,
  p_remaining_minutes integer,
  p_note text,
  p_mutation_id uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_session public.work_sessions%rowtype;
  saved_session public.work_sessions%rowtype;
  saved_feedback jsonb;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select receipts.request_hash, receipts.response
  into existing_hash, existing_response
  from public.mutation_receipts as receipts
  where receipts.user_id = current_user_id
    and receipts.mutation_id = p_mutation_id;
  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return existing_response;
  end if;

  select *
  into current_session
  from public.work_sessions
  where user_id = current_user_id
    and id = p_session_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_session.device_id <> p_device_id then
    return jsonb_build_object(
      'ok', false,
      'code', 'TAKEOVER_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.status = 'finished' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;
  if p_action = 'switched' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;
  if p_action in ('blocked', 'partially_completed')
    and (
      p_note is null
      or char_length(btrim(p_note)) = 0
    ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'PROGRESS_NOTE_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;
  if p_action = 'partially_completed'
    and p_remaining_minutes is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'REMAINING_MINUTES_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;

  if p_remaining_minutes is not null then
    update public.tasks
    set remaining_min = p_remaining_minutes
    where user_id = current_user_id
      and id = current_session.task_id;
  end if;
  if p_action = 'blocked' then
    update public.tasks
    set block_reason = btrim(p_note)
    where user_id = current_user_id
      and id = current_session.task_id;
  end if;

  insert into public.work_session_feedback (
    user_id,
    session_id,
    task_id,
    action,
    remaining_minutes,
    note
  )
  values (
    current_user_id,
    p_session_id,
    current_session.task_id,
    p_action,
    p_remaining_minutes,
    nullif(btrim(p_note), '')
  )
  returning to_jsonb(work_session_feedback.*) into saved_feedback;

  update public.work_sessions
  set remaining_minutes = coalesce(
    p_remaining_minutes,
    current_session.remaining_minutes
  )
  where user_id = current_user_id
    and id = p_session_id
  returning * into saved_session;

  response := jsonb_build_object(
    'ok', true,
    'session', to_jsonb(saved_session),
    'feedback', saved_feedback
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
    response
  );
  return response;
end;
$$;

create function public.switch_work_session(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
  p_to_task_id uuid,
  p_to_decision_id uuid,
  p_reason_code text,
  p_note text,
  p_remaining_minutes integer,
  p_suggested_minutes integer,
  p_mutation_id uuid,
  p_request_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  existing_hash text;
  existing_response jsonb;
  current_session public.work_sessions%rowtype;
  target_decision public.decisions%rowtype;
  target_task public.tasks%rowtype;
  finished_session public.work_sessions%rowtype;
  new_session public.work_sessions%rowtype;
  stopped_at timestamptz := clock_timestamp();
  saved_feedback jsonb;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  select receipts.request_hash, receipts.response
  into existing_hash, existing_response
  from public.mutation_receipts as receipts
  where receipts.user_id = current_user_id
    and receipts.mutation_id = p_mutation_id;
  if found then
    if existing_hash <> p_request_hash then
      raise exception 'IDEMPOTENCY_CONFLICT' using errcode = 'P0001';
    end if;
    return existing_response;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':work-session', 0)
  );

  select *
  into current_session
  from public.work_sessions
  where user_id = current_user_id
    and id = p_session_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_session.device_id <> p_device_id then
    return jsonb_build_object(
      'ok', false,
      'code', 'TAKEOVER_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.status = 'finished' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.task_id = p_to_task_id then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;

  select *
  into target_decision
  from public.decisions
  where user_id = current_user_id
    and id = p_to_decision_id;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'INVALID_DECISION');
  end if;

  select *
  into target_task
  from public.tasks
  where user_id = current_user_id
    and id = p_to_task_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if target_task.archived_at is not null
    or target_task.status in ('completed', 'cancelled', 'inbox')
    or target_task.commitment = 'unaccepted' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', target_task.version
    );
  end if;

  update public.work_session_intervals
  set ended_at = stopped_at
  where user_id = current_user_id
    and session_id = p_session_id
    and ended_at is null;

  update public.work_sessions
  set
    status = 'finished',
    outcome = 'switched',
    remaining_minutes = coalesce(
      p_remaining_minutes,
      current_session.remaining_minutes
    ),
    progress_note = nullif(btrim(p_note), ''),
    finished_at = stopped_at,
    actual_active_seconds = public.calculate_session_active_seconds(
      p_session_id,
      stopped_at
    )
  where user_id = current_user_id
    and id = p_session_id
  returning * into finished_session;

  update public.tasks
  set status = 'paused'
  where user_id = current_user_id
    and id = current_session.task_id;

  insert into public.work_session_feedback (
    user_id,
    session_id,
    task_id,
    to_task_id,
    action,
    remaining_minutes,
    note,
    reason_code
  )
  values (
    current_user_id,
    p_session_id,
    current_session.task_id,
    p_to_task_id,
    'switched',
    p_remaining_minutes,
    nullif(btrim(p_note), ''),
    p_reason_code
  )
  returning to_jsonb(work_session_feedback.*) into saved_feedback;

  insert into public.work_sessions (
    user_id,
    task_id,
    decision_id,
    device_id,
    device_type,
    status,
    suggested_minutes,
    started_at
  )
  values (
    current_user_id,
    p_to_task_id,
    p_to_decision_id,
    current_session.device_id,
    current_session.device_type,
    'active',
    p_suggested_minutes,
    stopped_at
  )
  returning * into new_session;

  insert into public.work_session_intervals (
    user_id,
    session_id,
    started_at
  )
  values (
    current_user_id,
    new_session.id,
    stopped_at
  );

  update public.tasks
  set status = 'in_progress'
  where user_id = current_user_id
    and id = p_to_task_id;

  response := jsonb_build_object(
    'ok', true,
    'previousSession', to_jsonb(finished_session),
    'session', to_jsonb(new_session),
    'feedback', saved_feedback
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
    response
  );
  return response;
end;
$$;

revoke all on function public.record_work_session_feedback(
  uuid,
  integer,
  text,
  public.work_session_feedback_action,
  integer,
  text,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.switch_work_session(
  uuid,
  integer,
  text,
  uuid,
  uuid,
  text,
  text,
  integer,
  integer,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.set_work_session_feedback_metadata()
  from public, anon, authenticated;

grant execute on function public.record_work_session_feedback(
  uuid,
  integer,
  text,
  public.work_session_feedback_action,
  integer,
  text,
  uuid,
  text
) to authenticated;
grant execute on function public.switch_work_session(
  uuid,
  integer,
  text,
  uuid,
  uuid,
  text,
  text,
  integer,
  integer,
  uuid,
  text
) to authenticated;

commit;
