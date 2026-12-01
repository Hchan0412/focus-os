begin;

create function public.take_over_work_session(
  p_session_id uuid,
  p_expected_version integer,
  p_device_id text,
  p_device_type text,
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
  current_session public.work_sessions%rowtype;
  saved_session public.work_sessions%rowtype;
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

  select *
  into current_session
  from public.work_sessions
  where user_id = current_user_id
    and id = p_session_id
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;
  if current_session.status = 'finished' then
    return jsonb_build_object(
      'ok', false,
      'code', 'INVALID_STATE',
      'latestVersion', current_session.version
    );
  end if;
  if current_session.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_session.version
    );
  end if;
  if not (
    p_device_type = any(
      (
        select tasks.allowed_devices
        from public.tasks
        where tasks.user_id = current_user_id
          and tasks.id = current_session.task_id
      )
    )
  ) then
    return jsonb_build_object(
      'ok', false,
      'code', 'DEVICE_NOT_ALLOWED',
      'latestVersion', current_session.version
    );
  end if;

  update public.work_sessions
  set
    device_id = p_device_id,
    device_type = p_device_type
  where user_id = current_user_id
    and id = p_session_id
    and version = p_expected_version
  returning * into saved_session;

  response := jsonb_build_object(
    'ok', true,
    'session', to_jsonb(saved_session)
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

revoke all on function public.take_over_work_session(
  uuid,
  integer,
  text,
  text,
  uuid,
  text
) from public, anon, authenticated;
grant execute on function public.take_over_work_session(
  uuid,
  integer,
  text,
  text,
  uuid,
  text
) to authenticated;

commit;
