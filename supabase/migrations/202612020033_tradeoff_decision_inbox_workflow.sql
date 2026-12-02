begin;

alter table public.inbox_items
  drop constraint inbox_followup_state;

alter table public.inbox_items
  add constraint inbox_followup_state check (
    (
      item_type = 'capture'
      and attention_status is null
      and question is null
    )
    or (
      item_type in (
        'tradeoff_decision',
        'tradeoff_follow_up',
        'clarification'
      )
      and attention_status is not null
      and question is not null
      and linked_task_id is not null
    )
  );

create unique index inbox_items_one_tradeoff_decision_per_snapshot
  on public.inbox_items (
    user_id,
    (followup_context ->> 'snapshotHash')
  )
  where item_type = 'tradeoff_decision';

create function public.ensure_tradeoff_decision_inbox(
  p_snapshot_hash text,
  p_options jsonb,
  p_question text,
  p_linked_task_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  saved_item public.inbox_items%rowtype;
  created boolean := false;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_snapshot_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_options) <> 'array'
    or jsonb_array_length(p_options) not between 1 and 3
    or char_length(btrim(p_question)) not between 1 and 1000
    or p_linked_task_id is null then
    raise exception 'INVALID_TRADEOFF_DECISION' using errcode = '22023';
  end if;
  if not exists (
    select 1
    from public.tasks
    where user_id = current_user_id
      and id = p_linked_task_id
      and archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TASK');
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':tradeoff-decision', 0)
  );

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
    left(btrim(p_question), 10000),
    'work',
    'captured',
    'tradeoff_decision',
    'open',
    left(btrim(p_question), 1000),
    p_linked_task_id,
    jsonb_build_object(
      'snapshotHash', p_snapshot_hash,
      'options', p_options
    ),
    gen_random_uuid()
  )
  on conflict (
    user_id,
    (followup_context ->> 'snapshotHash')
  )
    where item_type = 'tradeoff_decision'
    do nothing
  returning * into saved_item;

  if saved_item.id is not null then
    created := true;
  else
    select *
    into saved_item
    from public.inbox_items
    where user_id = current_user_id
      and item_type = 'tradeoff_decision'
      and followup_context ->> 'snapshotHash' = p_snapshot_hash;
  end if;

  return jsonb_build_object(
    'ok', true,
    'created', created,
    'inboxItem', to_jsonb(saved_item)
  );
end;
$$;

create function public.select_inbox_tradeoff_decision(
  p_inbox_id uuid,
  p_option_id text,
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
  current_item public.inbox_items%rowtype;
  saved_decision public.inbox_items%rowtype;
  selected_option jsonb;
  options jsonb;
  affected_task_id uuid;
  saved_proposal public.tradeoff_proposals%rowtype;
  follow_up_item public.inbox_items%rowtype;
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
    hashtextextended(current_user_id::text || ':tradeoff-decision', 0)
  );

  select *
  into current_item
  from public.inbox_items
  where user_id = current_user_id
    and id = p_inbox_id
    and item_type = 'tradeoff_decision'
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_item.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_item.version
    );
  end if;
  if current_item.attention_status <> 'open' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_item.version
    );
  end if;

  options := current_item.followup_context -> 'options';
  select value
  into selected_option
  from jsonb_array_elements(options)
  where value ->> 'id' = p_option_id;
  if selected_option is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_OPTION');
  end if;

  affected_task_id :=
    (selected_option -> 'affectedTaskIds' ->> 0)::uuid;
  if affected_task_id is null or not exists (
    select 1
    from public.tasks
    where user_id = current_user_id
      and id = affected_task_id
      and archived_at is null
  ) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_TASK');
  end if;

  insert into public.tradeoff_proposals (
    user_id,
    snapshot_hash,
    options,
    selected_option_id,
    status
  )
  values (
    current_user_id,
    current_item.followup_context ->> 'snapshotHash',
    options,
    p_option_id,
    'pending_confirmation'
  )
  returning * into saved_proposal;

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
    left(
      '取捨方案：'
        || coalesce(selected_option ->> 'title', '待確認方案'),
      10000
    ),
    'work',
    'captured',
    'tradeoff_follow_up',
    'open',
    left(
      '請更新進度：'
        || coalesce(
          selected_option ->> 'nextAction',
          '這項方案的實際進展是甚麼？'
        ),
      1000
    ),
    affected_task_id,
    jsonb_build_object(
      'proposalId', saved_proposal.id,
      'snapshotHash', saved_proposal.snapshot_hash,
      'selectedOption', selected_option
    ),
    gen_random_uuid()
  )
  returning * into follow_up_item;

  update public.tradeoff_proposals
  set
    status = 'resolved',
    resolved_at = clock_timestamp(),
    inbox_item_id = follow_up_item.id
  where user_id = current_user_id
    and id = saved_proposal.id
  returning * into saved_proposal;

  update public.inbox_items
  set
    attention_status = 'applied',
    latest_response = left(
      '已選擇：' || coalesce(selected_option ->> 'title', p_option_id),
      10000
    ),
    ai_update = jsonb_build_object(
      'source', 'deterministic',
      'summary',
        '已記錄你的取捨選擇，並建立待跟進行動；任務欄位沒有自動修改。',
      'changes', jsonb_build_array(
        '需要你確認：' || coalesce(selected_option ->> 'requiredChange', ''),
        '下一步：' || coalesce(selected_option ->> 'nextAction', '')
      ),
      'nextQuestion', null,
      'ai', jsonb_build_object(
        'requested', false,
        'used', false,
        'model', null,
        'promptVersion', null,
        'latencyMs', null,
        'fallbackReason', null
      )
    ),
    followup_context = current_item.followup_context
      || jsonb_build_object(
        'proposalId', saved_proposal.id,
        'selectedOption', selected_option
      ),
    resolved_at = clock_timestamp()
  where user_id = current_user_id
    and id = current_item.id
    and version = p_expected_version
  returning * into saved_decision;
  if saved_decision.id is null then
    raise exception 'INBOX_VERSION_CHANGED' using errcode = '40001';
  end if;

  response := jsonb_build_object(
    'ok', true,
    'decisionItem', to_jsonb(saved_decision),
    'followUpItem', to_jsonb(follow_up_item),
    'proposalId', saved_proposal.id,
    'selectedOption', selected_option,
    'note',
      '已記錄取捨選擇；沒有修改期限、承諾、容量或工時。新的跟進行動已留在收件箱。'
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

revoke all on function public.ensure_tradeoff_decision_inbox(
  text, jsonb, text, uuid
) from public, anon, authenticated;
revoke all on function public.select_inbox_tradeoff_decision(
  uuid, text, integer, uuid, text
) from public, anon, authenticated;

grant execute on function public.ensure_tradeoff_decision_inbox(
  text, jsonb, text, uuid
) to authenticated;
grant execute on function public.select_inbox_tradeoff_decision(
  uuid, text, integer, uuid, text
) to authenticated;

commit;
