begin;

alter table public.availability_days
  add column manual_busy_intervals jsonb;

create function public.valid_manual_busy_intervals(p_intervals jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  interval_value jsonb;
  starts_at timestamptz;
  ends_at timestamptz;
  label_value text;
begin
  if p_intervals is null then
    return true;
  end if;

  if jsonb_typeof(p_intervals) <> 'array'
    or jsonb_array_length(p_intervals) > 48 then
    return false;
  end if;

  for interval_value in
    select value from jsonb_array_elements(p_intervals)
  loop
    if jsonb_typeof(interval_value) <> 'object'
      or jsonb_typeof(interval_value -> 'startsAt') <> 'string'
      or jsonb_typeof(interval_value -> 'endsAt') <> 'string' then
      return false;
    end if;

    begin
      starts_at := (interval_value ->> 'startsAt')::timestamptz;
      ends_at := (interval_value ->> 'endsAt')::timestamptz;
    exception when others then
      return false;
    end;

    if ends_at <= starts_at then
      return false;
    end if;

    if interval_value ? 'label' then
      if jsonb_typeof(interval_value -> 'label') not in ('string', 'null') then
        return false;
      end if;
      label_value := btrim(interval_value ->> 'label');
      if char_length(label_value) > 100 then
        return false;
      end if;
    end if;
  end loop;

  return true;
end;
$$;

alter table public.availability_days
  add constraint availability_manual_busy_intervals_valid check (
    public.valid_manual_busy_intervals(manual_busy_intervals)
  );

create function public.save_availability_day_versioned(
  p_local_date date,
  p_timezone text,
  p_planned_minutes integer,
  p_windows jsonb,
  p_manual_busy_intervals jsonb,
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

  if p_windows is not null
    and (
      jsonb_typeof(p_windows) <> 'array'
      or jsonb_array_length(p_windows) > 48
    ) then
    raise exception 'INVALID_AVAILABILITY_WINDOWS'
      using errcode = '23514';
  end if;

  if not public.valid_manual_busy_intervals(p_manual_busy_intervals) then
    raise exception 'INVALID_MANUAL_BUSY_INTERVALS'
      using errcode = '23514';
  end if;

  if p_planned_minutes is null
    and coalesce(jsonb_array_length(p_windows), 0) = 0
    and coalesce(jsonb_array_length(p_manual_busy_intervals), 0) = 0 then
    raise exception 'EMPTY_AVAILABILITY' using errcode = '23514';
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

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':' || p_local_date::text, 0)
  );

  select version
  into current_version
  from public.availability_days
  where user_id = current_user_id
    and local_date = p_local_date
  for update;

  if found then
    if p_expected_version is null or current_version <> p_expected_version then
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
      manual_busy_intervals = p_manual_busy_intervals,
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
      manual_busy_intervals,
      source,
      confidence
    )
    values (
      current_user_id,
      p_local_date,
      p_timezone,
      p_planned_minutes,
      p_windows,
      p_manual_busy_intervals,
      'manual',
      'confirmed'
    )
    returning to_jsonb(availability_days.*) into saved_response;
  end if;

  if saved_response is null then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_version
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
    saved_response
  );

  return saved_response;
end;
$$;

create function public.clear_availability_day_versioned(
  p_local_date date,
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
  current_record public.availability_days%rowtype;
  cleared_response jsonb;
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

  perform pg_advisory_xact_lock(
    hashtextextended(current_user_id::text || ':' || p_local_date::text, 0)
  );

  select *
  into current_record
  from public.availability_days
  where user_id = current_user_id
    and local_date = p_local_date
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'NOT_FOUND');
  end if;

  if current_record.version <> p_expected_version then
    return jsonb_build_object(
      'ok', false,
      'code', 'VERSION_CONFLICT',
      'latestVersion', current_record.version
    );
  end if;

  delete from public.availability_days
  where user_id = current_user_id
    and local_date = p_local_date
    and version = p_expected_version;

  cleared_response := jsonb_build_object(
    'cleared', true,
    'localDate', p_local_date,
    'deletedId', current_record.id,
    'deletedVersion', current_record.version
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
    cleared_response
  );

  return cleared_response;
end;
$$;

revoke all on function public.valid_manual_busy_intervals(jsonb)
  from public, anon, authenticated;
revoke all on function public.save_availability_day_versioned(
  date,
  text,
  integer,
  jsonb,
  jsonb,
  integer,
  uuid,
  text
) from public, anon, authenticated;
revoke all on function public.clear_availability_day_versioned(
  date,
  integer,
  uuid,
  text
) from public, anon, authenticated;

grant execute on function public.save_availability_day_versioned(
  date,
  text,
  integer,
  jsonb,
  jsonb,
  integer,
  uuid,
  text
) to authenticated;
grant execute on function public.clear_availability_day_versioned(
  date,
  integer,
  uuid,
  text
) to authenticated;

commit;
