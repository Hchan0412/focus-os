begin;

create or replace function public.finish_work_session(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
  p_outcome public.work_session_outcome,
  p_remaining_minutes integer,
  p_progress_note text,
  p_long_gap_acknowledged boolean,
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
  saved_task jsonb;
  saved_note jsonb;
  stopped_at timestamptz := clock_timestamp();
  calculated_seconds integer;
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
  if current_session.status = 'finished' then
    response := jsonb_build_object(
      'ok', true,
      'alreadyFinished', true,
      'session', to_jsonb(current_session)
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
  if p_outcome <> 'completed'
    and (
      p_progress_note is null
      or char_length(btrim(p_progress_note)) = 0
    ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'PROGRESS_NOTE_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;

  update public.work_session_intervals
  set ended_at = stopped_at
  where user_id = current_user_id
    and session_id = p_session_id
    and ended_at is null;

  calculated_seconds := public.calculate_session_active_seconds(
    p_session_id,
    stopped_at
  );

  update public.work_sessions
  set
    status = 'finished',
    outcome = p_outcome,
    remaining_minutes = case
      when p_outcome = 'completed' then 0
      else p_remaining_minutes
    end,
    progress_note = nullif(btrim(p_progress_note), ''),
    finished_at = stopped_at,
    actual_active_seconds = calculated_seconds,
    long_gap_acknowledged = true
  where user_id = current_user_id
    and id = p_session_id
  returning * into saved_session;

  if p_outcome = 'completed' then
    update public.tasks
    set
      status = 'completed',
      remaining_min = 0,
      block_reason = null
    where user_id = current_user_id
      and id = current_session.task_id
    returning to_jsonb(tasks.*) into saved_task;
  elsif p_outcome = 'blocked' then
    update public.tasks
    set
      status = 'blocked',
      remaining_min = coalesce(p_remaining_minutes, remaining_min),
      block_reason = btrim(p_progress_note)
    where user_id = current_user_id
      and id = current_session.task_id
    returning to_jsonb(tasks.*) into saved_task;
  else
    update public.tasks
    set
      status = 'ready',
      remaining_min = coalesce(p_remaining_minutes, remaining_min),
      block_reason = null
    where user_id = current_user_id
      and id = current_session.task_id
    returning to_jsonb(tasks.*) into saved_task;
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
      current_session.task_id,
      btrim(p_progress_note)
    )
    returning to_jsonb(task_progress_notes.*) into saved_note;
  end if;

  response := jsonb_build_object(
    'ok', true,
    'alreadyFinished', false,
    'session', to_jsonb(saved_session),
    'task', saved_task,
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
    response
  );
  return response;
end;
$$;

revoke all on function public.finish_work_session(
  uuid,
  integer,
  text,
  public.work_session_outcome,
  integer,
  text,
  boolean,
  uuid,
  text
) from public, anon, authenticated;
grant execute on function public.finish_work_session(
  uuid,
  integer,
  text,
  public.work_session_outcome,
  integer,
  text,
  boolean,
  uuid,
  text
) to authenticated;

commit;
