begin;

create function public.delete_current_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := auth.uid();
  deleted_rows integer;
begin
  if current_user_id is null then
    raise exception 'UNAUTHENTICATED' using errcode = '42501';
  end if;

  delete from auth.users
  where id = current_user_id;
  get diagnostics deleted_rows = row_count;

  if deleted_rows <> 1 then
    return jsonb_build_object(
      'ok', false,
      'code', 'ACCOUNT_NOT_FOUND'
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'deleted', true,
    'deletedAt', clock_timestamp()
  );
end;
$$;

revoke all on function public.delete_current_account()
from public, anon, authenticated;
grant execute on function public.delete_current_account()
to authenticated;

commit;
