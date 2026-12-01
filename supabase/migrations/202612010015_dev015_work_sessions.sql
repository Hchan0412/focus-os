begin;

create type public.work_session_status as enum (
  'active',
  'paused',
  'finished'
);

create type public.work_session_outcome as enum (
  'completed',
  'partially_completed',
  'blocked',
  'switched'
);

create table public.work_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid not null,
  decision_id uuid not null,
  device_id text not null,
  device_type text not null,
  status public.work_session_status not null default 'active',
  suggested_minutes integer not null,
  outcome public.work_session_outcome,
  remaining_minutes integer,
  progress_note text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  actual_active_seconds integer not null default 0,
  long_gap_acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint work_sessions_user_id_id_unique unique (user_id, id),
  constraint work_sessions_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint work_sessions_decision_same_user
    foreign key (user_id, decision_id)
    references public.decisions(user_id, id)
    on delete cascade,
  constraint work_sessions_device_id_length check (
    char_length(device_id) between 1 and 120
  ),
  constraint work_sessions_device_type check (
    device_type in ('mac', 'iphone', 'ipad')
  ),
  constraint work_sessions_suggested_minutes check (
    suggested_minutes between 1 and 1440
  ),
  constraint work_sessions_remaining_minutes check (
    remaining_minutes is null or remaining_minutes between 0 and 1000000
  ),
  constraint work_sessions_progress_note_length check (
    progress_note is null or char_length(progress_note) between 1 and 2000
  ),
  constraint work_sessions_finished_consistency check (
    (
      status = 'finished'
      and finished_at is not null
      and outcome is not null
    )
    or (
      status <> 'finished'
      and finished_at is null
      and outcome is null
    )
  ),
  constraint work_sessions_active_seconds_nonnegative check (
    actual_active_seconds >= 0
  ),
  constraint work_sessions_version_positive check (version > 0)
);

create table public.work_session_intervals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  constraint work_session_intervals_session_same_user
    foreign key (user_id, session_id)
    references public.work_sessions(user_id, id)
    on delete cascade,
  constraint work_session_intervals_range check (
    ended_at is null or ended_at > started_at
  )
);

create unique index work_sessions_one_unfinished_per_user
  on public.work_sessions (user_id)
  where status in ('active', 'paused');
create unique index work_session_intervals_one_open
  on public.work_session_intervals (session_id)
  where ended_at is null;
create index work_sessions_user_started_idx
  on public.work_sessions (user_id, started_at desc);
create index work_sessions_task_idx
  on public.work_sessions (user_id, task_id, started_at desc);
create index work_session_intervals_session_idx
  on public.work_session_intervals (user_id, session_id, started_at);

create trigger work_sessions_insert_metadata
before insert on public.work_sessions
for each row execute function public.set_private_row_metadata();
create trigger work_sessions_touch_updated
before update on public.work_sessions
for each row execute function public.touch_private_row();

create function public.set_work_session_interval_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.id := gen_random_uuid();
  new.created_at := clock_timestamp();
  if new.started_at is null then
    new.started_at := clock_timestamp();
  end if;
  return new;
end;
$$;

create trigger work_session_intervals_insert_metadata
before insert on public.work_session_intervals
for each row execute function public.set_work_session_interval_metadata();

alter table public.work_sessions enable row level security;
alter table public.work_session_intervals enable row level security;

create policy work_sessions_select_own on public.work_sessions
for select to authenticated using ((select auth.uid()) = user_id);
create policy work_session_intervals_select_own
on public.work_session_intervals
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.work_sessions from anon, authenticated;
revoke all on table public.work_session_intervals from anon, authenticated;
grant select on public.work_sessions to authenticated;
grant select on public.work_session_intervals to authenticated;

create function public.calculate_session_active_seconds(
  p_session_id uuid,
  p_at timestamptz
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    sum(
      greatest(
        0,
        floor(
          extract(
            epoch from (
              coalesce(intervals.ended_at, p_at) - intervals.started_at
            )
          )
        )::integer
      )
    ),
    0
  )::integer
  from public.work_session_intervals as intervals
  where intervals.session_id = p_session_id;
$$;

create function public.start_work_session(
  p_decision_id uuid,
  p_task_id uuid,
  p_device_id text,
  p_device_type text,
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
  selected_decision public.decisions%rowtype;
  current_task public.tasks%rowtype;
  current_session public.work_sessions%rowtype;
  created_session public.work_sessions%rowtype;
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
    and status in ('active', 'paused')
  for update;

  if found then
    response := jsonb_build_object(
      'ok', true,
      'created', false,
      'requiresTakeover', current_session.device_id <> p_device_id,
      'session', to_jsonb(current_session)
    );
  else
    select *
    into selected_decision
    from public.decisions
    where user_id = current_user_id
      and id = p_decision_id
      and selected_task_id = p_task_id;

    if not found then
      return jsonb_build_object('ok', false, 'code', 'INVALID_DECISION');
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
      or current_task.status in ('completed', 'cancelled', 'inbox')
      or current_task.commitment = 'unaccepted' then
      return jsonb_build_object(
        'ok', false,
        'code', 'INVALID_STATE',
        'latestVersion', current_task.version
      );
    end if;
    if not (p_device_type = any(current_task.allowed_devices)) then
      return jsonb_build_object(
        'ok', false,
        'code', 'DEVICE_NOT_ALLOWED',
        'latestVersion', current_task.version
      );
    end if;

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
      p_task_id,
      p_decision_id,
      p_device_id,
      p_device_type,
      'active',
      p_suggested_minutes,
      clock_timestamp()
    )
    returning * into created_session;

    insert into public.work_session_intervals (
      user_id,
      session_id,
      started_at
    )
    values (
      current_user_id,
      created_session.id,
      created_session.started_at
    );

    update public.tasks
    set status = 'in_progress'
    where user_id = current_user_id
      and id = p_task_id;

    response := jsonb_build_object(
      'ok', true,
      'created', true,
      'requiresTakeover', false,
      'session', to_jsonb(created_session)
    );
  end if;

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

create function public.pause_work_session(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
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
  stopped_at timestamptz := clock_timestamp();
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
  if current_session.status <> 'active' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;

  update public.work_session_intervals
  set ended_at = stopped_at
  where user_id = current_user_id
    and session_id = p_session_id
    and ended_at is null;

  update public.work_sessions
  set
    status = 'paused',
    actual_active_seconds = public.calculate_session_active_seconds(
      p_session_id,
      stopped_at
    )
  where user_id = current_user_id
    and id = p_session_id
  returning * into saved_session;

  update public.tasks
  set status = 'paused'
  where user_id = current_user_id
    and id = current_session.task_id;

  response := jsonb_build_object(
    'ok', true,
    'session', to_jsonb(saved_session)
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

create function public.resume_work_session(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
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
  resumed_at timestamptz := clock_timestamp();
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
  if current_session.status <> 'paused' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;

  insert into public.work_session_intervals (
    user_id,
    session_id,
    started_at
  )
  values (
    current_user_id,
    p_session_id,
    resumed_at
  );

  update public.work_sessions
  set status = 'active'
  where user_id = current_user_id
    and id = p_session_id
  returning * into saved_session;

  update public.tasks
  set status = 'in_progress'
  where user_id = current_user_id
    and id = current_session.task_id;

  response := jsonb_build_object(
    'ok', true,
    'session', to_jsonb(saved_session)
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

create function public.finish_work_session(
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
  longest_interval_seconds integer;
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
  if current_session.device_id <> p_device_id then
    return jsonb_build_object(
      'ok', false,
      'code', 'TAKEOVER_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.status <> 'finished'
    and current_session.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_session.version
    );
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
  if p_outcome = 'partially_completed'
    and p_remaining_minutes is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'REMAINING_MINUTES_REQUIRED',
      'latestVersion', current_session.version
    );
  end if;

  select coalesce(
    max(
      greatest(
        0,
        floor(
          extract(
            epoch from (coalesce(ended_at, stopped_at) - started_at)
          )
        )::integer
      )
    ),
    0
  )::integer
  into longest_interval_seconds
  from public.work_session_intervals
  where user_id = current_user_id
    and session_id = p_session_id;

  if longest_interval_seconds >= 7200
    and not p_long_gap_acknowledged then
    return jsonb_build_object(
      'ok', false,
      'code', 'LONG_GAP_CONFIRMATION_REQUIRED',
      'latestVersion', current_session.version,
      'longestIntervalSeconds', longest_interval_seconds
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
    long_gap_acknowledged = p_long_gap_acknowledged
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

revoke all on function public.calculate_session_active_seconds(uuid, timestamptz)
  from public, anon, authenticated;
revoke all on function public.start_work_session(
  uuid,
  uuid,
  text,
  text,
  integer,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.pause_work_session(
  uuid,
  integer,
  text,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.resume_work_session(
  uuid,
  integer,
  text,
  uuid,
  text
) from public, anon, authenticated;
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

grant execute on function public.start_work_session(
  uuid,
  uuid,
  text,
  text,
  integer,
  uuid,
  text
) to authenticated;
grant execute on function public.pause_work_session(
  uuid,
  integer,
  text,
  uuid,
  text
) to authenticated;
grant execute on function public.resume_work_session(
  uuid,
  integer,
  text,
  uuid,
  text
) to authenticated;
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
