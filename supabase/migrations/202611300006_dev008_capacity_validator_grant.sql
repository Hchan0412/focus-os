begin;

grant execute on function public.valid_manual_busy_intervals(jsonb)
  to authenticated;

commit;
