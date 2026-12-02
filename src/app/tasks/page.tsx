import type {
  TaskCalendarReadiness,
  TaskCalendarSyncView,
} from "@/contracts/task-calendar-sync";
import {
  type TaskDependencyView,
  TasksWorkspace,
} from "@/features/tasks/tasks-workspace";
import { requireUser } from "@/server/auth/session";
import { getGoogleTaskCalendarReadiness } from "@/server/calendar/google-calendar-service";
import { taskDto } from "@/server/repositories/rows";

export default async function Tasks({
  searchParams,
}: {
  searchParams: Promise<{ taskId?: string | string[] }>;
}) {
  const { client, timezone } = await requireUser();
  const requestedTaskId = (await searchParams).taskId;
  const [taskResult, dependencyResult, calendarEventResult, readiness] =
    await Promise.all([
      client
        .from("tasks")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100),
      client
        .from("task_dependencies")
        .select("task_id, depends_on_task_id")
        .order("created_at", { ascending: true })
        .limit(1_000),
      client
        .from("task_calendar_events")
        .select(
          "task_id, source_id, external_event_id, external_event_url, status, synced_task_version, last_synced_at, last_attempt_at, error_code",
        )
        .limit(100),
      getGoogleTaskCalendarReadiness(client).catch(
        (): TaskCalendarReadiness => ({
          state: "configuration_required",
          destinationSourceId: null,
          destinationName: null,
          message: "暫時未能讀取 Google Calendar 任務同步狀態。",
        }),
      ),
    ]);

  const calendarEvents = new Map<string, TaskCalendarSyncView>(
    (calendarEventResult.data ?? []).map((event) => [
      event.task_id as string,
      {
        sourceId: event.source_id as string,
        externalEventId: event.external_event_id as string | null,
        externalEventUrl: event.external_event_url as string | null,
        status: event.status as TaskCalendarSyncView["status"],
        syncedTaskVersion: event.synced_task_version as number,
        lastSyncedAt: event.last_synced_at as string | null,
        lastAttemptAt: event.last_attempt_at as string,
        errorCode: event.error_code as string | null,
      },
    ]),
  );
  const tasks = (taskResult.data ?? []).map((row) => ({
    ...taskDto(row),
    calendarSync: calendarEvents.get(row.id as string) ?? null,
  }));
  const dependencies: TaskDependencyView[] = (dependencyResult.data ?? []).map(
    (dependency) => ({
      taskId: dependency.task_id,
      dependsOnTaskId: dependency.depends_on_task_id,
    }),
  );
  const initialLoadError =
    taskResult.error || dependencyResult.error || calendarEventResult.error
      ? "暫時無法完整讀取任務或依賴。你仍可重新整理再試。"
      : undefined;

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">管理工作，不管理時間表</p>
        <h1>任務</h1>
        <p className="page-summary">
          把承諾、期限、目標、依賴與剩餘工時整理清楚。封存會保留歷史。
        </p>
      </header>
      <TasksWorkspace
        initialTasks={tasks}
        initialDependencies={dependencies}
        initialLoadError={initialLoadError}
        initialSelectedTaskId={
          typeof requestedTaskId === "string" ? requestedTaskId : undefined
        }
        calendarReadiness={readiness}
        timezone={timezone ?? "UTC"}
      />
    </>
  );
}
