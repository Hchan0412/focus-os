begin;

create function public.export_account_data()
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with current_account as (
    select auth.uid() as user_id
  )
  select jsonb_build_object(
    'schemaVersion', 1,
    'exportedAt', clock_timestamp(),
    'retention', jsonb_build_object(
      'activeData', '保留至使用者刪除帳戶；MVP 沒有自動到期刪除。',
      'mutationReceipts', '30 日後可由清理工作移除；目前沒有排程清理。',
      'backups', '正式環境目標為最多 7 日；供應商實際期限須在部署驗證時記錄。',
      'deletedBackups', '刪除請求會立即移除線上資料；備份中的副本不會即時消失。'
    ),
    'data', jsonb_build_object(
      'profiles', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.profiles
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'tasks', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.tasks
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'inboxItems', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.inbox_items
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'taskDependencies', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.task_dependencies
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'availabilityDays', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.local_date)
        from (
          select * from public.availability_days
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'decisions', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.decisions
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'dailyAssessments', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.daily_assessments
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'aiUsageEvents', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.ai_usage_events
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'taskProgressNotes', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.task_progress_notes
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'workSessions', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.started_at)
        from (
          select * from public.work_sessions
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'workSessionIntervals', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.started_at)
        from (
          select * from public.work_session_intervals
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'workSessionFeedback', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.work_session_feedback
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'calendarConnections', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'id', rows.id,
            'provider', rows.provider,
            'externalAccountRef', rows.external_account_ref,
            'grantedScopes', rows.granted_scopes,
            'status', rows.status,
            'lastRefreshedAt', rows.last_refreshed_at,
            'revokedAt', rows.revoked_at,
            'createdAt', rows.created_at,
            'updatedAt', rows.updated_at,
            'version', rows.version
          )
          order by rows.created_at
        )
        from (
          select * from public.calendar_connections
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'calendarSources', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.calendar_sources
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'calendarSyncRuns', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.started_at)
        from (
          select * from public.calendar_sync_runs
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'calendarBusyIntervals', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.starts_at)
        from (
          select * from public.calendar_busy_intervals
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'tradeoffProposals', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.tradeoff_proposals
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'estimationProfiles', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.category)
        from (
          select * from public.estimation_profiles
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb),
      'inboxFollowupUpdates', coalesce((
        select jsonb_agg(to_jsonb(rows) order by rows.created_at)
        from (
          select * from public.inbox_followup_updates
          where user_id = (select user_id from current_account)
        ) rows
      ), '[]'::jsonb)
    )
  )
  where (select user_id from current_account) is not null;
$$;

revoke all on function public.export_account_data()
from public, anon, authenticated;
grant execute on function public.export_account_data()
to authenticated;

commit;
