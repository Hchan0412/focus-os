begin;

alter function public.record_focus_outcome(
  uuid,
  boolean,
  text,
  uuid,
  text
) security definer;

commit;
