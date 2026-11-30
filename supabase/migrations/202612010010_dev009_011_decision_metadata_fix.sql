begin;

alter table public.decisions
  add column updated_at timestamptz not null default now(),
  add column version integer not null default 1;

alter table public.decisions
  add constraint decisions_version_positive check (version > 0);

commit;
