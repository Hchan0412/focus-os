begin;

update public.tasks as tasks
set
  status = 'ready',
  commitment = 'personal'
from public.inbox_items as items
where items.user_id = tasks.user_id
  and items.linked_task_id = tasks.id
  and items.kind = 'work'
  and tasks.status = 'inbox'
  and tasks.commitment = 'unaccepted';

commit;
