begin;

alter function public.valid_manual_busy_intervals(jsonb)
  stable;

alter function public.clear_availability_day_versioned(
  date,
  integer,
  uuid,
  text
) security definer;

commit;
