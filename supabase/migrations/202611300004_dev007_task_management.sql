begin;

create function public.save_task_management_versioned(
  p_task_id uuid,
  p_expected_version integer,
  p_mutation_id uuid,
  p_request_hash text,
  p_patch jsonb,
  p_depends_on_task_ids uuid[]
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
  saved_dependencies jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'INVALID_TASK_PATCH' using errcode = '22023';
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
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  if current_task.archived_at is not null then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_DEPENDENCY',
      'latestVersion', current_task.version
    );
  end if;

  if p_depends_on_task_ids is not null then
    if cardinality(p_depends_on_task_ids) > 50
      or p_task_id = any(p_depends_on_task_ids)
      or exists (
        select 1
        from unnest(p_depends_on_task_ids) as dependencies(dependency_id)
        where dependency_id is null
      )
      or exists (
        select 1
        from unnest(p_depends_on_task_ids) as dependencies(dependency_id)
        where not exists (
          select 1
          from public.tasks
          where user_id = current_user_id
            and id = dependency_id
            and archived_at is null
        )
      ) then
      return jsonb_build_object(
        'ok', false,
        'code', 'INVALID_DEPENDENCY',
        'latestVersion', current_task.version
      );
    end if;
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

  if updated_response is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_task.version
    );
  end if;

  if p_depends_on_task_ids is not null then
    delete from public.task_dependencies
    where user_id = current_user_id
      and task_id = p_task_id;

    insert into public.task_dependencies (
      user_id,
      task_id,
      depends_on_task_id
    )
    select distinct
      current_user_id,
      p_task_id,
      dependency_id
    from unnest(p_depends_on_task_ids) as dependencies(dependency_id);
  end if;

  select coalesce(jsonb_agg(depends_on_task_id order by created_at), '[]'::jsonb)
  into saved_dependencies
  from public.task_dependencies
  where user_id = current_user_id
    and task_id = p_task_id;

  updated_response := updated_response
    || jsonb_build_object('dependencyIds', saved_dependencies);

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

revoke all on function public.save_task_management_versioned(
  uuid,
  integer,
  uuid,
  text,
  jsonb,
  uuid[]
) from public, anon, authenticated;

grant execute on function public.save_task_management_versioned(
  uuid,
  integer,
  uuid,
  text,
  jsonb,
  uuid[]
) to authenticated;

commit;
