begin;

create or replace function public.save_daily_assessment(
  p_local_date date,
  p_timezone text,
  p_trigger text,
  p_snapshot_hash text,
  p_capacity_summary jsonb,
  p_risk_summary jsonb,
  p_candidate_summary jsonb,
  p_result_kind public.decision_result_kind,
  p_selected_task_id uuid,
  p_explanation text,
  p_result_payload jsonb,
  p_source text,
  p_expires_at timestamptz,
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
  current_assessment public.daily_assessments%rowtype;
  current_decision public.decisions%rowtype;
  created_decision public.decisions%rowtype;
  saved_assessment public.daily_assessments%rowtype;
  saved_payload jsonb;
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
    hashtextextended(current_user_id::text || ':' || p_local_date::text, 0)
  );

  select *
  into current_assessment
  from public.daily_assessments
  where user_id = current_user_id
    and local_date = p_local_date
  for update;

  if found and current_assessment.snapshot_hash = p_snapshot_hash then
    select *
    into current_decision
    from public.decisions
    where user_id = current_user_id
      and id = current_assessment.decision_id;

    response := jsonb_build_object(
      'createdDecision', false,
      'assessment', to_jsonb(current_assessment),
      'decision', to_jsonb(current_decision),
      'result', current_assessment.result_payload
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

  insert into public.decisions (
    user_id,
    trigger,
    snapshot_hash,
    algorithm_version,
    prompt_version,
    selected_task_id,
    result_kind,
    explanation,
    risk_summary,
    candidate_summary,
    source,
    expires_at
  )
  values (
    current_user_id,
    p_trigger,
    p_snapshot_hash,
    'dde-1.0.0',
    null,
    p_selected_task_id,
    p_result_kind,
    p_explanation,
    p_risk_summary,
    p_candidate_summary,
    p_source,
    p_expires_at
  )
  returning * into created_decision;

  saved_payload := p_result_payload || jsonb_build_object(
    'decisionId', created_decision.id,
    'snapshotHash', created_decision.snapshot_hash,
    'generatedAt', created_decision.created_at,
    'expiresAt', created_decision.expires_at
  );

  if current_assessment.id is not null then
    update public.daily_assessments
    set
      timezone = p_timezone,
      snapshot_hash = p_snapshot_hash,
      capacity_summary = p_capacity_summary,
      risk_summary = p_risk_summary,
      result_kind = p_result_kind,
      result_payload = saved_payload,
      decision_id = created_decision.id,
      generated_at = clock_timestamp()
    where user_id = current_user_id
      and local_date = p_local_date
    returning * into saved_assessment;
  else
    insert into public.daily_assessments (
      user_id,
      local_date,
      timezone,
      snapshot_hash,
      capacity_summary,
      risk_summary,
      result_kind,
      result_payload,
      decision_id,
      generated_at
    )
    values (
      current_user_id,
      p_local_date,
      p_timezone,
      p_snapshot_hash,
      p_capacity_summary,
      p_risk_summary,
      p_result_kind,
      saved_payload,
      created_decision.id,
      clock_timestamp()
    )
    returning * into saved_assessment;
  end if;

  response := jsonb_build_object(
    'createdDecision', true,
    'assessment', to_jsonb(saved_assessment),
    'decision', to_jsonb(created_decision),
    'result', saved_payload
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

revoke all on function public.save_daily_assessment(
  date,
  text,
  text,
  text,
  jsonb,
  jsonb,
  jsonb,
  public.decision_result_kind,
  uuid,
  text,
  jsonb,
  text,
  timestamptz,
  uuid,
  text
) from public, anon, authenticated;

grant execute on function public.save_daily_assessment(
  date,
  text,
  text,
  text,
  jsonb,
  jsonb,
  jsonb,
  public.decision_result_kind,
  uuid,
  text,
  jsonb,
  text,
  timestamptz,
  uuid,
  text
) to authenticated;

commit;
