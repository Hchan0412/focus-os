import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  StatisticsEventInput,
  StatisticsSessionEvent,
} from "@/contracts/statistics";
import { buildStatisticsPeriods } from "@/domain/statistics/aggregate";
import { databaseProblem } from "@/server/repositories/mutations";

const BROAD_HISTORY_DAYS = 380;

export async function buildStatisticsView(
  client: SupabaseClient,
  options: { timezone: string; now?: Date },
) {
  const now = options.now ?? new Date();
  const broadStart = new Date(
    now.getTime() - BROAD_HISTORY_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  const boundary = now.toISOString();
  const sessionResult = await client
    .from("work_sessions")
    .select("id, task_id, finished_at, actual_active_seconds, outcome, status")
    .eq("status", "finished")
    .gte("finished_at", broadStart)
    .lte("finished_at", boundary)
    .order("finished_at", { ascending: false });
  if (sessionResult.error) throw databaseProblem(sessionResult.error);

  const sessionRows = sessionResult.data ?? [];
  const taskIds = [
    ...new Set(
      sessionRows
        .map((session) => session.task_id)
        .filter((taskId): taskId is string => typeof taskId === "string"),
    ),
  ];
  const [taskResult, completedResult] = await Promise.all([
    taskIds.length
      ? client.from("tasks").select("id, title").in("id", taskIds)
      : Promise.resolve({ data: [], error: null }),
    client
      .from("tasks")
      .select("id, title, category, completed_at")
      .not("completed_at", "is", null)
      .gte("completed_at", broadStart)
      .lte("completed_at", boundary)
      .order("completed_at", { ascending: false }),
  ]);
  if (taskResult.error) throw databaseProblem(taskResult.error);
  if (completedResult.error) throw databaseProblem(completedResult.error);

  const titles = new Map(
    (taskResult.data ?? []).map((task) => [task.id, task.title]),
  );
  const input: StatisticsEventInput = {
    sessions: sessionRows
      .filter(
        (session) =>
          typeof session.finished_at === "string" &&
          typeof session.outcome === "string",
      )
      .map((session) => ({
        id: session.id,
        taskTitle: titles.get(session.task_id) ?? "已封存的工作",
        finishedAt: session.finished_at,
        durationSeconds: Math.max(
          0,
          Number(session.actual_active_seconds) || 0,
        ),
        outcome: session.outcome as StatisticsSessionEvent["outcome"],
      })),
    completedTasks: (completedResult.data ?? [])
      .filter((task) => typeof task.completed_at === "string")
      .map((task) => ({
        id: task.id,
        title: task.title,
        category: task.category,
        completedAt: task.completed_at,
      })),
  };

  return {
    timezone: options.timezone,
    generatedAt: boundary,
    periods: buildStatisticsPeriods(input, { timezone: options.timezone, now }),
  };
}
