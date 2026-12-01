begin;

create function public.resolve_tradeoff_proposal(
  p_proposal_id uuid,
  p_expected_version integer,
  p_action text,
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
  existing_hash text;
  existing_response jsonb;
  next_status public.tradeoff_proposal_status;
  response jsonb;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;
  if p_action not in ('resolve', 'dismiss') then
    raise exception 'INVALID_TRADEOFF_ACTION' using errcode = '22023';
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

  next_status := case
    when p_action = 'resolve' then 'resolved'::public.tradeoff_proposal_status
    else 'dismissed'::public.tradeoff_proposal_status
  end;

  update public.tradeoff_proposals
  set
    status = next_status,
    resolved_at = clock_timestamp()
  where user_id = current_user_id
    and id = current_proposal.id
  returning * into saved_proposal;

  response := jsonb_build_object(
    'ok', true,
    'proposalId', saved_proposal.id,
    'status', saved_proposal.status,
    'resolvedAt', saved_proposal.resolved_at,
    'version', saved_proposal.version,
    'note', case
      when p_action = 'resolve'
        then '已標記為完成確認；任務與容量仍以你實際儲存的內容為準。'
      else '已取消這個待確認方案；任務與容量沒有改變。'
    end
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

revoke all on function public.resolve_tradeoff_proposal(
  uuid, integer, text, uuid, text
) from public, anon, authenticated;
grant execute on function public.resolve_tradeoff_proposal(
  uuid, integer, text, uuid, text
) to authenticated;

commit;
