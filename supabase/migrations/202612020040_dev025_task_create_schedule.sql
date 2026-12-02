begin;

create or replace function public.create_task(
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
    calendar_start_at,
    calendar_end_at,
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
    parsed.calendar_start_at,
    parsed.calendar_end_at,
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

revoke all on function public.create_task(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_task(uuid, text, jsonb)
  to authenticated;

commit;
