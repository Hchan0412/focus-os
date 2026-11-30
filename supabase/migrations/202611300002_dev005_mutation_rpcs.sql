begin;

create function public.create_inbox_item(
  p_mutation_id uuid,
  p_request_hash text,
  p_raw_text text,
  p_kind public.inbox_kind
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
  created_response jsonb;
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

  insert into public.inbox_items (
    user_id,
    raw_text,
    kind,
    status,
    client_mutation_id
  )
  values (
    current_user_id,
    p_raw_text,
    p_kind,
    'captured',
    p_mutation_id
  )
  returning to_jsonb(inbox_items.*) into created_response;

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
    created_response
  );

  return created_response;
end;
$$;

create function public.create_task(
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
  created_response jsonb;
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
  returning to_jsonb(tasks.*) into created_response;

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
    created_response
  );

  return created_response;
end;
$$;

create function public.update_task_versioned(
  p_task_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_patch jsonb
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
  merged_task public.tasks%rowtype;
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
  into current_task
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if current_task.version <> p_expected_version then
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
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  select *
  into merged_task
  from jsonb_populate_record(
    null::public.tasks,
    to_jsonb(current_task) || p_patch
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
    and id = p_task_id
    and version = p_expected_version
  returning to_jsonb(tasks.*) into updated_response;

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

create function public.archive_task_versioned(
  p_task_id uuid,
  p_expected_version integer,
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
  current_version integer;
  archived_response jsonb;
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

  select version
  into current_version
  from public.tasks
  where user_id = current_user_id
    and id = p_task_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if current_version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_version
    );
  end if;

  update public.tasks
  set archived_at = coalesce(archived_at, clock_timestamp())
  where user_id = current_user_id
    and id = p_task_id
    and version = p_expected_version
  returning to_jsonb(tasks.*) into archived_response;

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
    archived_response
  );

  return archived_response;
end;
$$;

create function public.upsert_availability_day(
  p_local_date date,
  p_timezone text,
  p_planned_minutes integer,
  p_windows jsonb,
  p_expected_version integer,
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
  current_version integer;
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

  select version
  into current_version
  from public.availability_days
  where user_id = current_user_id
    and local_date = p_local_date
  for update;

  if found then
    if p_expected_version is null or current_version <> p_expected_version then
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
      return jsonb_build_object(
        'ok', false,
        'code', 'VERSION_CONFLICT',
        'latestVersion', current_version
      );
    end if;

    update public.availability_days
    set
      timezone = p_timezone,
      planned_minutes = p_planned_minutes,
      available_windows = p_windows,
      source = 'manual',
      confidence = 'confirmed'
    where user_id = current_user_id
      and local_date = p_local_date
      and version = p_expected_version
    returning to_jsonb(availability_days.*) into saved_response;
  else
    if p_expected_version is not null and p_expected_version <> 1 then
      return jsonb_build_object(
        'ok', false,
        'code', 'VERSION_CONFLICT',
        'latestVersion', 0
      );
    end if;

    insert into public.availability_days (
      user_id,
      local_date,
      timezone,
      planned_minutes,
      available_windows,
      source,
      confidence
    )
    values (
      current_user_id,
      p_local_date,
      p_timezone,
      p_planned_minutes,
      p_windows,
      'manual',
      'confirmed'
    )
    returning to_jsonb(availability_days.*) into saved_response;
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
    saved_response
  );

  return saved_response;
end;
$$;

create function public.update_profile_versioned(
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_patch jsonb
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
  current_profile public.profiles%rowtype;
  merged_profile public.profiles%rowtype;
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
  into current_profile
  from public.profiles
  where user_id = current_user_id
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if current_profile.version <> p_expected_version then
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
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_profile.version
    );
  end if;

  select *
  into merged_profile
  from jsonb_populate_record(
    null::public.profiles,
    to_jsonb(current_profile) || p_patch
  );

  update public.profiles
  set
    timezone = merged_profile.timezone,
    locale = merged_profile.locale,
    default_daily_work_minutes = merged_profile.default_daily_work_minutes,
    estimation_factor = merged_profile.estimation_factor,
    capacity_buffer = merged_profile.capacity_buffer,
    ai_consent = merged_profile.ai_consent,
    preferences = merged_profile.preferences
  where user_id = current_user_id
    and version = p_expected_version
  returning to_jsonb(profiles.*) into updated_response;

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

revoke all on function public.create_inbox_item(uuid, text, text, public.inbox_kind)
  from public, anon, authenticated;
revoke all on function public.create_task(uuid, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.update_task_versioned(uuid, integer, uuid, text, jsonb)
  from public, anon, authenticated;
revoke all on function public.archive_task_versioned(uuid, integer, uuid, text)
  from public, anon, authenticated;
revoke all on function public.upsert_availability_day(
  date,
  text,
  integer,
  jsonb,
  integer,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.update_profile_versioned(integer, uuid, text, jsonb)
  from public, anon, authenticated;

grant execute on function public.create_inbox_item(
  uuid,
  text,
  text,
  public.inbox_kind
) to authenticated;
grant execute on function public.create_task(uuid, text, jsonb)
  to authenticated;
grant execute on function public.update_task_versioned(
  uuid,
  integer,
  uuid,
  text,
  jsonb
) to authenticated;
grant execute on function public.archive_task_versioned(
  uuid,
  integer,
  uuid,
  text
) to authenticated;
grant execute on function public.upsert_availability_day(
  date,
  text,
  integer,
  jsonb,
  integer,
  uuid,
  text
) to authenticated;
grant execute on function public.update_profile_versioned(
  integer,
  uuid,
  text,
  jsonb
) to authenticated;

commit;
