import {
  type TaskDependencyView,
  TasksWorkspace,
} from "@/features/tasks/tasks-workspace";
import { requireOwner } from "@/server/auth/session";
import { taskDto } from "@/server/repositories/rows";

export default async function Tasks({
  searchParams,
}: {
  searchParams: Promise<{ taskId?: string | string[] }>;
}) {
  const { client, timezone } = await requireOwner();
  const requestedTaskId = (await searchParams).taskId;
  const [taskResult, dependencyResult] = await Promise.all([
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
  ]);

  const tasks = (taskResult.data ?? []).map(taskDto);
  const dependencies: TaskDependencyView[] = (dependencyResult.data ?? []).map(
    (dependency) => ({
      taskId: dependency.task_id,
      dependsOnTaskId: dependency.depends_on_task_id,
    }),
  );
  const initialLoadError =
    taskResult.error || dependencyResult.error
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
        timezone={timezone ?? "UTC"}
      />
    </>
  );
}
