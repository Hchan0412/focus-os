begin;

create type public.ai_usage_status as enum ('reserved', 'completed', 'failed');

create table public.ai_usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_id uuid not null,
  operation text not null,
  model text not null,
  prompt_version text not null,
  local_date date not null,
  status public.ai_usage_status not null default 'reserved',
  reserved_tokens integer not null,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  fallback_reason text,
  decision_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint ai_usage_events_user_request_unique unique (user_id, request_id),
  constraint ai_usage_events_operation_length check (
    char_length(btrim(operation)) between 1 and 80
  ),
  constraint ai_usage_events_model_length check (
    char_length(btrim(model)) between 1 and 120
  ),
  constraint ai_usage_events_prompt_version_length check (
    char_length(btrim(prompt_version)) between 1 and 80
  ),
  constraint ai_usage_events_reserved_tokens check (reserved_tokens > 0),
  constraint ai_usage_events_input_tokens check (
    input_tokens is null or input_tokens >= 0
  ),
  constraint ai_usage_events_output_tokens check (
    output_tokens is null or output_tokens >= 0
  ),
  constraint ai_usage_events_latency check (
    latency_ms is null or latency_ms >= 0
  ),
  constraint ai_usage_events_fallback_reason_length check (
    fallback_reason is null or char_length(fallback_reason) <= 200
  ),
  constraint ai_usage_events_version_positive check (version > 0),
  constraint ai_usage_events_decision_same_user
    foreign key (user_id, decision_id)
    references public.decisions(user_id, id)
    on delete set null (decision_id)
);

create trigger ai_usage_events_insert_metadata
before insert on public.ai_usage_events
for each row execute function public.set_private_row_metadata();

create trigger ai_usage_events_touch_updated
before update on public.ai_usage_events
for each row execute function public.touch_private_row();

create index ai_usage_events_user_date_idx
  on public.ai_usage_events (user_id, local_date, created_at desc);

alter table public.ai_usage_events enable row level security;

create policy ai_usage_events_select_own on public.ai_usage_events
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.ai_usage_events from anon, authenticated;
grant select on public.ai_usage_events to authenticated;

create function public.reserve_ai_usage(
  p_request_id uuid,
  p_operation text,
  p_model text,
  p_prompt_version text,
  p_local_date date,
  p_reserved_tokens integer,
  p_daily_token_limit integer,
  p_rate_limit_per_minute integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  current_event public.ai_usage_events%rowtype;
  used_tokens integer;
  recent_requests integer;
  remaining_tokens integer;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  if p_reserved_tokens <= 0
    or p_daily_token_limit <= 0
    or p_rate_limit_per_minute <= 0 then
    raise exception 'INVALID_AI_LIMIT' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('ai:' || current_user_id::text, 0)
  );

  select *
  into current_event
  from public.ai_usage_events
  where user_id = current_user_id
    and request_id = p_request_id;

  if current_event.id is not null then
    return jsonb_build_object(
      'ok', true,
      'replayed', true,
      'requestId', current_event.request_id
    );
  end if;

  select coalesce(
    sum(
      case
        when status = 'reserved'
          and created_at >= clock_timestamp() - interval '10 minutes'
          then reserved_tokens
        when status <> 'reserved'
          then coalesce(input_tokens, 0) + coalesce(output_tokens, 0)
        else 0
      end
    ),
    0
  )
  into used_tokens
  from public.ai_usage_events
  where user_id = current_user_id
    and local_date = p_local_date;

  select count(*)
  into recent_requests
  from public.ai_usage_events
  where user_id = current_user_id
    and created_at >= clock_timestamp() - interval '1 minute';

  if recent_requests >= p_rate_limit_per_minute then
    return jsonb_build_object(
      'ok', false,
      'code', 'AI_RATE_LIMIT',
      'retryAfterSeconds', 60
    );
  end if;

  if used_tokens + p_reserved_tokens > p_daily_token_limit then
    return jsonb_build_object(
      'ok', false,
      'code', 'AI_DAILY_LIMIT',
      'remainingTokens', greatest(0, p_daily_token_limit - used_tokens)
    );
  end if;

  insert into public.ai_usage_events (
    user_id,
    request_id,
    operation,
    model,
    prompt_version,
    local_date,
    status,
    reserved_tokens
  )
  values (
    current_user_id,
    p_request_id,
    p_operation,
    p_model,
    p_prompt_version,
    p_local_date,
    'reserved',
    p_reserved_tokens
  );

  remaining_tokens := greatest(
    0,
    p_daily_token_limit - used_tokens - p_reserved_tokens
  );

  return jsonb_build_object(
    'ok', true,
    'replayed', false,
    'requestId', p_request_id,
    'remainingTokens', remaining_tokens
  );
end;
$$;

create function public.finish_ai_usage(
  p_request_id uuid,
  p_status public.ai_usage_status,
  p_input_tokens integer,
  p_output_tokens integer,
  p_latency_ms integer,
  p_fallback_reason text,
  p_decision_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  updated_event public.ai_usage_events%rowtype;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  if p_status = 'reserved' then
    raise exception 'INVALID_AI_COMPLETION' using errcode = '22023';
  end if;

  update public.ai_usage_events
  set
    status = p_status,
    input_tokens = greatest(coalesce(p_input_tokens, 0), 0),
    output_tokens = greatest(coalesce(p_output_tokens, 0), 0),
    latency_ms = greatest(coalesce(p_latency_ms, 0), 0),
    fallback_reason = nullif(btrim(p_fallback_reason), ''),
    decision_id = p_decision_id
  where user_id = current_user_id
    and request_id = p_request_id
  returning * into updated_event;

  if updated_event.id is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  return jsonb_build_object(
    'ok', true,
    'requestId', updated_event.request_id,
    'status', updated_event.status
  );
end;
$$;

create function public.save_inbox_parse_draft_versioned(
  p_inbox_id uuid,
  p_expected_version integer,
  p_kind public.inbox_kind,
  p_parsed_draft jsonb,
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

  if p_parsed_draft is null
    or jsonb_typeof(p_parsed_draft) <> 'object' then
    raise exception 'INVALID_PARSED_DRAFT' using errcode = '22023';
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
  set
    kind = p_kind,
    status = 'parsed',
    parsed_draft = p_parsed_draft
  where user_id = current_user_id
    and id = p_inbox_id
    and version = p_expected_version
  returning to_jsonb(inbox_items.*) into updated_response;

  if updated_response is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_item.version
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
    updated_response
  );

  return updated_response;
end;
$$;

revoke all on function public.reserve_ai_usage(
  uuid,
  text,
  text,
  text,
  date,
  integer,
  integer,
  integer
) from public, anon, authenticated;
revoke all on function public.finish_ai_usage(
  uuid,
  public.ai_usage_status,
  integer,
  integer,
  integer,
  text,
  uuid
) from public, anon, authenticated;
revoke all on function public.save_inbox_parse_draft_versioned(
  uuid,
  integer,
  public.inbox_kind,
  jsonb,
  uuid,
  text
) from public, anon, authenticated;

grant execute on function public.reserve_ai_usage(
  uuid,
  text,
  text,
  text,
  date,
  integer,
  integer,
  integer
) to authenticated;
grant execute on function public.finish_ai_usage(
  uuid,
  public.ai_usage_status,
  integer,
  integer,
  integer,
  text,
  uuid
) to authenticated;
grant execute on function public.save_inbox_parse_draft_versioned(
  uuid,
  integer,
  public.inbox_kind,
  jsonb,
  uuid,
  text
) to authenticated;

commit;
