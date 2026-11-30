-- Apply once to the dedicated DEV-004 Supabase test database.
begin;
create table public.dev004_snapshot (
  singleton boolean primary key default true check (singleton),
  snapshot jsonb,
  window_start timestamptz not null default now(),
  writes integer not null default 0
);
alter table public.dev004_snapshot enable row level security;
revoke all on public.dev004_snapshot from public, anon, authenticated;
grant select, update on public.dev004_snapshot to service_role;
insert into public.dev004_snapshot (singleton) values (true);

create function public.dev004_ingest(payload jsonb) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  current_row public.dev004_snapshot;
  prior jsonb;
begin
  select * into strict current_row from public.dev004_snapshot where singleton for update;
  prior := current_row.snapshot;
  if current_row.window_start <= now() - interval '1 minute' then
    update public.dev004_snapshot set window_start = now(), writes = 1 where singleton;
  elsif current_row.writes >= 60 then
    return 429;
  else
    update public.dev004_snapshot set writes = writes + 1 where singleton;
  end if;
  if payload = prior then return 200; end if;
  if prior is not null and (
    prior->>'snapshotId' = payload->>'snapshotId' or
    (prior->>'generatedAt')::timestamptz >= (payload->>'generatedAt')::timestamptz or
    (prior->>'coverageStart')::timestamptz <> (payload->>'coverageStart')::timestamptz or
    (prior->>'coverageEnd')::timestamptz <> (payload->>'coverageEnd')::timestamptz
  ) then return 409; end if;
  update public.dev004_snapshot set snapshot = payload where singleton;
  return 200;
end $$;
revoke all on function public.dev004_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.dev004_ingest(jsonb) to service_role;
commit;
