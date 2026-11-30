begin;

create function public.update_inbox_item_versioned(
  p_inbox_id uuid,
  p_expected_version integer,
  p_kind public.inbox_kind,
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
  current_item public.inbox_items%rowtype;
  updated_response jsonb;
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

  select *
  into current_item
  from public.inbox_items
  where user_id = current_user_id
    and id = p_inbox_id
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

  if current_item.status = 'confirmed' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_item.version
    );
  end if;

  update public.inbox_items
  set kind = p_kind
  where user_id = current_user_id
    and id = p_inbox_id
    and version = p_expected_version
  returning to_jsonb(inbox_items.*) into updated_response;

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
    updated_response
  );

  return updated_response;
end;
$$;

create function public.confirm_inbox_item_as_task(
  p_inbox_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_task jsonb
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
  current_item public.inbox_items%rowtype;
  created_task jsonb;
  updated_inbox jsonb;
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

  select *
  into current_item
  from public.inbox_items
  where user_id = current_user_id
    and id = p_inbox_id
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

  if current_item.status = 'confirmed' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_item.version
    );
  end if;

  insert into public.tasks (
    user_id,
    title,
    description,
    category,
    status,
    commitment,
    deadline_kind,
    deadline_at,
    deadline_local_date,
    deadline_timezone,
    target_date,
    earliest_start_at,
    review_at,
    original_estimate_min,
    adjusted_estimate_min,
    remaining_min,
    importance,
    consequence,
    responsibility,
    long_term_value,
    interest,
    financial_amount,
    currency,
    allowed_devices,
    min_chunk_min,
    interruptible,
    block_reason
  )
  select
    current_user_id,
    parsed.title,
    parsed.description,
    parsed.category,
    parsed.status,
    parsed.commitment,
    parsed.deadline_kind,
    parsed.deadline_at,
    parsed.deadline_local_date,
    parsed.deadline_timezone,
    parsed.target_date,
    parsed.earliest_start_at,
    parsed.review_at,
    parsed.original_estimate_min,
    parsed.adjusted_estimate_min,
    parsed.remaining_min,
    parsed.importance,
    parsed.consequence,
    parsed.responsibility,
    parsed.long_term_value,
    parsed.interest,
    parsed.financial_amount,
    parsed.currency,
    parsed.allowed_devices,
    parsed.min_chunk_min,
    parsed.interruptible,
    parsed.block_reason
  from jsonb_populate_record(null::public.tasks, p_task) as parsed
  returning to_jsonb(tasks.*) into created_task;

  update public.inbox_items
  set
    status = 'confirmed',
    linked_task_id = (created_task ->> 'id')::uuid
  where user_id = current_user_id
    and id = p_inbox_id
    and version = p_expected_version
  returning to_jsonb(inbox_items.*) into updated_inbox;

  if updated_inbox is null then
    raise exception 'INBOX_VERSION_CHANGED' using errcode = '40001';
  end if;

  saved_response := jsonb_build_object(
    'inboxItem', updated_inbox,
    'task', created_task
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

revoke all on function public.update_inbox_item_versioned(
  uuid,
  integer,
  public.inbox_kind,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.confirm_inbox_item_as_task(
  uuid,
  integer,
  uuid,
  text,
  jsonb
) from public, anon, authenticated;

grant execute on function public.update_inbox_item_versioned(
  uuid,
  integer,
  public.inbox_kind,
  uuid,
  text
) to authenticated;
grant execute on function public.confirm_inbox_item_as_task(
  uuid,
  integer,
  uuid,
  text,
  jsonb
) to authenticated;

commit;
