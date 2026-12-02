begin;

alter table public.task_calendar_events
  add column version integer not null default 1,
  add constraint task_calendar_events_version_positive check (version > 0);

commit;
