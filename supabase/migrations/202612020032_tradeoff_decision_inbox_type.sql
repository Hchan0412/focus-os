begin;

alter type public.inbox_item_type
  add value if not exists 'tradeoff_decision';

commit;
