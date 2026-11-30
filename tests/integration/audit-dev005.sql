select
  class.relname as table_name,
  class.relrowsecurity as rls_enabled,
  count(policy.policyname) as policy_count
from pg_class as class
join pg_namespace as namespace on namespace.oid = class.relnamespace
left join pg_policies as policy
  on policy.schemaname = namespace.nspname
  and policy.tablename = class.relname
where namespace.nspname = 'public'
  and class.relname = any (
    array[
      'profiles',
      'inbox_items',
      'tasks',
      'task_dependencies',
      'availability_days',
      'mutation_receipts'
    ]::text[]
  )
group by class.relname, class.relrowsecurity
order by class.relname;
