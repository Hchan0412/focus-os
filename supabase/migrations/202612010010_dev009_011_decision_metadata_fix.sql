begin;

alter table public.decisions
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists version integer not null default 1;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'decisions_version_positive'
      and conrelid = 'public.decisions'::regclass
  ) then
    alter table public.decisions
      add constraint decisions_version_positive check (version > 0);
  end if;
end;
$$;

commit;
