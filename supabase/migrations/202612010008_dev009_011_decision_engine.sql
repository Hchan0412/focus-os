begin;

create type public.decision_result_kind as enum (
  'recommendation',
  'no_action',
  'needs_context',
  'tradeoffs',
  'active_session'
);

create table public.decisions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trigger text not null,
  snapshot_hash text not null,
  algorithm_version text not null,
  prompt_version text,
  selected_task_id uuid,
  result_kind public.decision_result_kind not null,
  explanation text not null,
  risk_summary jsonb not null default '{}'::jsonb,
  candidate_summary jsonb not null default '{}'::jsonb,
  source text not null default 'deterministic',
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint decisions_user_id_id_unique unique (user_id, id),
  constraint decisions_trigger_length check (
    char_length(btrim(trigger)) between 1 and 80
  ),
  constraint decisions_snapshot_hash_format check (
    snapshot_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint decisions_algorithm_version_length check (
    char_length(btrim(algorithm_version)) between 1 and 80
  ),
  constraint decisions_explanation_length check (
    char_length(explanation) between 1 and 1000
  ),
  constraint decisions_risk_summary_object check (
    jsonb_typeof(risk_summary) = 'object'
  ),
  constraint decisions_candidate_summary_object check (
    jsonb_typeof(candidate_summary) = 'object'
  ),
  constraint decisions_source_length check (
    char_length(btrim(source)) between 1 and 40
  ),
  constraint decisions_version_positive check (version > 0),
  constraint decisions_selected_task_same_user
    foreign key (user_id, selected_task_id)
    references public.tasks(user_id, id)
    on delete set null (selected_task_id)
);

create table public.daily_assessments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  local_date date not null,
  timezone text not null,
  snapshot_hash text not null,
  capacity_summary jsonb not null default '{}'::jsonb,
  risk_summary jsonb not null default '{}'::jsonb,
  result_kind public.decision_result_kind not null,
  result_payload jsonb not null,
  decision_id uuid not null,
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint daily_assessments_user_date_unique unique (user_id, local_date),
  constraint daily_assessments_user_id_id_unique unique (user_id, id),
  constraint daily_assessments_timezone_length check (
    char_length(btrim(timezone)) between 1 and 100
  ),
  constraint daily_assessments_snapshot_hash_format check (
    snapshot_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint daily_assessments_capacity_object check (
    jsonb_typeof(capacity_summary) = 'object'
  ),
  constraint daily_assessments_risk_object check (
    jsonb_typeof(risk_summary) = 'object'
  ),
  constraint daily_assessments_result_object check (
    jsonb_typeof(result_payload) = 'object'
  ),
  constraint daily_assessments_version_positive check (version > 0),
  constraint daily_assessments_decision_same_user
    foreign key (user_id, decision_id)
    references public.decisions(user_id, id)
    on delete cascade
);

create trigger decisions_insert_metadata
before insert on public.decisions
for each row execute function public.set_private_row_metadata();
create trigger daily_assessments_insert_metadata
before insert on public.daily_assessments
for each row execute function public.set_private_row_metadata();
create trigger daily_assessments_touch_updated
before update on public.daily_assessments
for each row execute function public.touch_private_row();

create index decisions_user_created_idx
  on public.decisions (user_id, created_at desc);
create index decisions_snapshot_idx
  on public.decisions (user_id, snapshot_hash);
create index daily_assessments_generated_idx
  on public.daily_assessments (user_id, generated_at desc);

alter table public.decisions enable row level security;
alter table public.daily_assessments enable row level security;

create policy decisions_select_own on public.decisions
for select to authenticated using ((select auth.uid()) = user_id);
create policy decisions_insert_own on public.decisions
for insert to authenticated with check ((select auth.uid()) = user_id);

create policy daily_assessments_select_own on public.daily_assessments
for select to authenticated using ((select auth.uid()) = user_id);
create policy daily_assessments_insert_own on public.daily_assessments
for insert to authenticated with check ((select auth.uid()) = user_id);
create policy daily_assessments_update_own on public.daily_assessments
for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

revoke all on table public.decisions from anon, authenticated;
revoke all on table public.daily_assessments from anon, authenticated;
grant select, insert on public.decisions to authenticated;
grant select, insert, update on public.daily_assessments to authenticated;

create function public.save_daily_assessment(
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
  where user_id = current_user_id
    and mutation_id = p_mutation_id;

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
