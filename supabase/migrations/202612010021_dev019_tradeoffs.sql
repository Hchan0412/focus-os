begin;

create type public.tradeoff_proposal_status as enum (
  'pending_confirmation',
  'resolved',
  'dismissed'
);

create table public.tradeoff_proposals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  decision_id uuid,
  snapshot_hash text not null,
  options jsonb not null,
  selected_option_id text not null,
  status public.tradeoff_proposal_status not null default 'pending_confirmation',
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  constraint tradeoff_proposals_user_id_id_unique unique (user_id, id),
  constraint tradeoff_proposals_decision_same_user
    foreign key (user_id, decision_id)
    references public.decisions(user_id, id)
    on delete set null (decision_id),
  constraint tradeoff_proposals_snapshot_hash_format check (
    snapshot_hash ~ '^[a-f0-9]{64}$'
  ),
  constraint tradeoff_proposals_options_array check (
    jsonb_typeof(options) = 'array'
    and jsonb_array_length(options) between 1 and 3
  ),
  constraint tradeoff_proposals_selected_length check (
    char_length(selected_option_id) between 1 and 120
  ),
  constraint tradeoff_proposals_version_positive check (version > 0)
);

create trigger tradeoff_proposals_insert_metadata
before insert on public.tradeoff_proposals
for each row execute function public.set_private_row_metadata();
create trigger tradeoff_proposals_touch_updated
before update on public.tradeoff_proposals
for each row execute function public.touch_private_row();

create index tradeoff_proposals_user_created_idx
  on public.tradeoff_proposals (user_id, created_at desc);
create index tradeoff_proposals_snapshot_idx
  on public.tradeoff_proposals (user_id, snapshot_hash);

alter table public.tradeoff_proposals enable row level security;
create policy tradeoff_proposals_select_own
on public.tradeoff_proposals
for select to authenticated using ((select auth.uid()) = user_id);

revoke all on table public.tradeoff_proposals from anon, authenticated;
grant select on public.tradeoff_proposals to authenticated;

create function public.select_tradeoff_option(
  p_snapshot_hash text,
  p_option_id text,
  p_options jsonb,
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
  saved_proposal public.tradeoff_proposals%rowtype;
  selected_option jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_snapshot_hash !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_options) <> 'array'
    or jsonb_array_length(p_options) not between 1 and 3 then
    raise exception 'INVALID_TRADEOFF_SELECTION' using errcode = '22023';
  end if;

  select value
  into selected_option
  from jsonb_array_elements(p_options)
  where value ->> 'id' = p_option_id;
  if selected_option is null then
    raise exception 'INVALID_TRADEOFF_OPTION' using errcode = '22023';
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

  insert into public.tradeoff_proposals (
    user_id,
    snapshot_hash,
    options,
    selected_option_id,
    status
  )
  values (
    current_user_id,
    p_snapshot_hash,
    p_options,
    p_option_id,
    'pending_confirmation'
  )
  returning * into saved_proposal;

  existing_response := jsonb_build_object(
    'ok', true,
    'proposalId', saved_proposal.id,
    'snapshotHash', saved_proposal.snapshot_hash,
    'selectedOptionId', saved_proposal.selected_option_id,
    'status', saved_proposal.status,
    'selectedOption', selected_option,
    'createdAt', saved_proposal.created_at,
    'note', '只建立待確認行動；沒有修改任務期限、承諾或容量。'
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
    existing_response
  );
  return existing_response;
end;
$$;

revoke all on function public.select_tradeoff_option(
  text, text, jsonb, uuid, text
)
from public, anon, authenticated;
grant execute on function public.select_tradeoff_option(
  text, text, jsonb, uuid, text
)
to authenticated;

commit;
