begin;

create type public.inbox_item_type as enum (
  'capture',
  'tradeoff_follow_up',
  'clarification'
);

create type public.inbox_attention_status as enum (
  'open',
  'applied',
  'dismissed'
);

alter table public.inbox_items
  add column item_type public.inbox_item_type not null default 'capture',
  add column attention_status public.inbox_attention_status,
  add column question text,
  add column latest_response text,
  add column ai_update jsonb,
  add column followup_context jsonb,
  add column resolved_at timestamptz,
  add column source_inbox_id uuid;

alter table public.inbox_items
  add constraint inbox_items_user_id_id_unique unique (user_id, id),
  add constraint inbox_question_length check (
    question is null or char_length(question) between 1 and 1000
  ),
  add constraint inbox_latest_response_length check (
    latest_response is null
    or char_length(latest_response) between 1 and 10000
  ),
  add constraint inbox_ai_update_object check (
    ai_update is null or jsonb_typeof(ai_update) = 'object'
  ),
  add constraint inbox_followup_context_object check (
    followup_context is null or jsonb_typeof(followup_context) = 'object'
  ),
  add constraint inbox_followup_state check (
    (
      item_type = 'capture'
      and attention_status is null
      and question is null
    )
    or (
      item_type in ('tradeoff_follow_up', 'clarification')
      and attention_status is not null
      and question is not null
      and linked_task_id is not null
    )
  ),
  add constraint inbox_source_same_user
    foreign key (user_id, source_inbox_id)
    references public.inbox_items(user_id, id)
    on delete set null (source_inbox_id);

create unique index inbox_items_one_clarification_per_task_question
  on public.inbox_items (user_id, linked_task_id, question)
  where item_type = 'clarification';
create index inbox_items_followup_open_idx
  on public.inbox_items (user_id, attention_status, updated_at desc)
  where item_type in ('tradeoff_follow_up', 'clarification');

create table public.inbox_followup_updates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  inbox_item_id uuid not null,
  task_id uuid not null,
  response_text text not null,
  ai_update jsonb not null,
  task_patch jsonb not null,
  task_version_before integer not null,
  task_version_after integer not null,
  created_at timestamptz not null default now(),
  constraint inbox_followup_updates_item_same_user
    foreign key (user_id, inbox_item_id)
    references public.inbox_items(user_id, id)
    on delete cascade,
  constraint inbox_followup_updates_task_same_user
    foreign key (user_id, task_id)
    references public.tasks(user_id, id)
    on delete cascade,
  constraint inbox_followup_updates_response_length check (
    char_length(response_text) between 1 and 10000
  ),
  constraint inbox_followup_updates_ai_object check (
    jsonb_typeof(ai_update) = 'object'
  ),
  constraint inbox_followup_updates_patch_object check (
    jsonb_typeof(task_patch) = 'object'
  )
);

create index inbox_followup_updates_item_idx
  on public.inbox_followup_updates (user_id, inbox_item_id, created_at desc);

alter table public.inbox_followup_updates enable row level security;
create policy inbox_followup_updates_select_own
on public.inbox_followup_updates
for select to authenticated using ((select auth.uid()) = user_id);
revoke all on table public.inbox_followup_updates from anon, authenticated;
grant select on public.inbox_followup_updates to authenticated;

alter table public.tradeoff_proposals
  add column inbox_item_id uuid,
  add constraint tradeoff_proposals_inbox_item_same_user
    foreign key (user_id, inbox_item_id)
    references public.inbox_items(user_id, id)
    on delete set null (inbox_item_id);

create function public.move_tradeoff_proposal_to_inbox(
  p_proposal_id uuid,
  p_expected_version integer,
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
  current_proposal public.tradeoff_proposals%rowtype;
  saved_proposal public.tradeoff_proposals%rowtype;
  selected_option jsonb;
  affected_task_id uuid;
  created_item public.inbox_items%rowtype;
  existing_hash text;
  existing_response jsonb;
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
    hashtextextended(current_user_id::text || ':tradeoff', 0)
  );

  select *
  into current_proposal
  from public.tradeoff_proposals
  where user_id = current_user_id
    and id = p_proposal_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_proposal.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_proposal.version
    );
  end if;
  if current_proposal.status <> 'pending_confirmation' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_proposal.version,
      'status', current_proposal.status
    );
  end if;

  select value
  into selected_option
  from jsonb_array_elements(current_proposal.options)
  where value ->> 'id' = current_proposal.selected_option_id;
  affected_task_id := (selected_option -> 'affectedTaskIds' ->> 0)::uuid;
  if affected_task_id is null or not exists (
    select 1
    from public.tasks
    where user_id = current_user_id
      and id = affected_task_id
      and archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TASK');
  end if;

  insert into public.inbox_items (
    user_id,
    raw_text,
    kind,
    status,
    item_type,
    attention_status,
    question,
    linked_task_id,
    followup_context,
    client_mutation_id
  )
  values (
    current_user_id,
    left('取捨方案：' || coalesce(selected_option ->> 'title', '待確認方案'), 10000),
    'work',
    'captured',
    'tradeoff_follow_up',
    'open',
    left(
      '請更新進度：' || coalesce(selected_option ->> 'nextAction', '這項方案的實際進展是甚麼？'),
      1000
    ),
    affected_task_id,
    jsonb_build_object(
      'proposalId', current_proposal.id,
      'snapshotHash', current_proposal.snapshot_hash,
      'selectedOption', selected_option
    ),
    p_mutation_id
  )
  returning * into created_item;

  update public.tradeoff_proposals
  set
    status = 'resolved',
    resolved_at = clock_timestamp(),
    inbox_item_id = created_item.id
  where user_id = current_user_id
    and id = current_proposal.id
  returning * into saved_proposal;

  response := jsonb_build_object(
    'ok', true,
    'proposalId', saved_proposal.id,
    'proposalStatus', saved_proposal.status,
    'inboxItem', to_jsonb(created_item),
    'note', '方案已轉到收件箱，請在收件箱記錄實際進展。'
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

create function public.create_task_clarifications(
  p_source_inbox_id uuid,
  p_task_id uuid,
  p_questions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  question_value jsonb;
  created_items jsonb := '[]'::jsonb;
  created_item public.inbox_items%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if jsonb_typeof(p_questions) <> 'array'
    or jsonb_array_length(p_questions) > 5 then
    raise exception 'INVALID_CLARIFICATION_QUESTIONS' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.tasks
    where user_id = current_user_id
      and id = p_task_id
  ) or not exists (
    select 1
    from public.inbox_items
    where user_id = current_user_id
      and id = p_source_inbox_id
      and linked_task_id = p_task_id
  ) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_SOURCE');
  end if;

  for question_value in
    select value from jsonb_array_elements(p_questions)
  loop
    if jsonb_typeof(question_value -> 'question') <> 'string' then
      raise exception 'INVALID_CLARIFICATION_QUESTIONS' using errcode = '22023';
    end if;
    insert into public.inbox_items (
      user_id,
      raw_text,
      kind,
      status,
      item_type,
      attention_status,
      question,
      linked_task_id,
      source_inbox_id,
      followup_context,
      client_mutation_id
    )
    values (
      current_user_id,
      left(question_value ->> 'question', 10000),
      'work',
      'captured',
      'clarification',
      'open',
      left(question_value ->> 'question', 1000),
      p_task_id,
      p_source_inbox_id,
      jsonb_build_object(
        'field', coalesce(question_value ->> 'field', 'details')
      ),
      gen_random_uuid()
    )
    on conflict (user_id, linked_task_id, question)
      where item_type = 'clarification'
      do nothing
    returning * into created_item;
    if created_item.id is not null then
      created_items := created_items || jsonb_build_array(to_jsonb(created_item));
      created_item := null;
    end if;
  end loop;

  return jsonb_build_object('ok', true, 'items', created_items);
end;
$$;

create function public.apply_inbox_followup(
  p_inbox_id uuid,
  p_expected_inbox_version integer,
  p_expected_task_version integer,
  p_task_patch jsonb,
  p_response_text text,
  p_ai_update jsonb,
  p_next_question text,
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
  current_item public.inbox_items%rowtype;
  current_task public.tasks%rowtype;
  merged_task public.tasks%rowtype;
  saved_item public.inbox_items%rowtype;
  saved_task jsonb;
  saved_update jsonb;
  existing_hash text;
  existing_response jsonb;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_task_patch is null
    or jsonb_typeof(p_task_patch) <> 'object'
    or p_ai_update is null
    or jsonb_typeof(p_ai_update) <> 'object'
    or char_length(btrim(p_response_text)) not between 1 and 10000 then
    raise exception 'INVALID_FOLLOWUP_UPDATE' using errcode = '22023';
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
    hashtextextended(current_user_id::text || ':inbox-followup', 0)
  );

  select *
  into current_item
  from public.inbox_items
  where user_id = current_user_id
    and id = p_inbox_id
    and item_type in ('tradeoff_follow_up', 'clarification')
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_item.version <> p_expected_inbox_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_item.version
    );
  end if;
  if current_item.attention_status not in ('open', 'applied') then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_item.version
    );
  end if;

  select *
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = current_item.linked_task_id
    and archived_at is null
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TASK');
  end if;
  if current_task.version <> p_expected_task_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'TASK_VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  select *
  into merged_task
  from jsonb_populate_record(
    null::public.tasks,
    to_jsonb(current_task) || p_task_patch
  );

  update public.tasks
  set
    title = merged_task.title,
    description = merged_task.description,
    category = merged_task.category,
    status = merged_task.status,
    commitment = merged_task.commitment,
    deadline_kind = merged_task.deadline_kind,
    deadline_at = merged_task.deadline_at,
    deadline_local_date = merged_task.deadline_local_date,
    deadline_timezone = merged_task.deadline_timezone,
    target_date = merged_task.target_date,
    earliest_start_at = merged_task.earliest_start_at,
    review_at = merged_task.review_at,
    original_estimate_min = merged_task.original_estimate_min,
    adjusted_estimate_min = merged_task.adjusted_estimate_min,
    remaining_min = merged_task.remaining_min,
    importance = merged_task.importance,
    consequence = merged_task.consequence,
    responsibility = merged_task.responsibility,
    long_term_value = merged_task.long_term_value,
    interest = merged_task.interest,
    financial_amount = merged_task.financial_amount,
    currency = merged_task.currency,
    allowed_devices = merged_task.allowed_devices,
    min_chunk_min = merged_task.min_chunk_min,
    interruptible = merged_task.interruptible,
    block_reason = merged_task.block_reason
  where user_id = current_user_id
    and id = current_task.id
    and version = p_expected_task_version
  returning to_jsonb(tasks.*) into saved_task;
  if saved_task is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'TASK_VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  insert into public.task_progress_notes (user_id, task_id, note)
  values (
    current_user_id,
    current_task.id,
    left(btrim(p_response_text), 2000)
  );

  insert into public.inbox_followup_updates (
    user_id,
    inbox_item_id,
    task_id,
    response_text,
    ai_update,
    task_patch,
    task_version_before,
    task_version_after
  )
  values (
    current_user_id,
    current_item.id,
    current_task.id,
    btrim(p_response_text),
    p_ai_update,
    p_task_patch,
    current_task.version,
    (saved_task ->> 'version')::integer
  )
  returning to_jsonb(inbox_followup_updates.*) into saved_update;

  update public.inbox_items
  set
    latest_response = btrim(p_response_text),
    ai_update = p_ai_update,
    question = coalesce(nullif(btrim(p_next_question), ''), question),
    attention_status = case
      when nullif(btrim(p_next_question), '') is null then
        'applied'::public.inbox_attention_status
      else 'open'::public.inbox_attention_status
    end,
    resolved_at = case
      when nullif(btrim(p_next_question), '') is null then clock_timestamp()
      else null
    end
  where user_id = current_user_id
    and id = current_item.id
    and version = p_expected_inbox_version
  returning * into saved_item;
  if saved_item.id is null then
    raise exception 'INBOX_VERSION_CHANGED' using errcode = '40001';
  end if;

  response := jsonb_build_object(
    'ok', true,
    'inboxItem', to_jsonb(saved_item),
    'task', saved_task,
    'update', saved_update,
    'nextQuestion', nullif(btrim(p_next_question), '')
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

revoke all on function public.move_tradeoff_proposal_to_inbox(
  uuid, integer, uuid, text
) from public, anon, authenticated;
revoke all on function public.create_task_clarifications(uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.apply_inbox_followup(
  uuid, integer, integer, jsonb, text, jsonb, text, uuid, text
) from public, anon, authenticated;

grant execute on function public.move_tradeoff_proposal_to_inbox(
  uuid, integer, uuid, text
) to authenticated;
grant execute on function public.create_task_clarifications(uuid, uuid, jsonb)
  to authenticated;
grant execute on function public.apply_inbox_followup(
  uuid, integer, integer, jsonb, text, jsonb, text, uuid, text
) to authenticated;

commit;
