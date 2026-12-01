import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  SessionInterval,
  SessionOutcome,
  SessionStatus,
} from "@/contracts/session";
import { activeSecondsAt, suggestedTimeReached } from "@/domain/sessions/time";
import { RequestProblem } from "@/lib/api/request";
import { databaseProblem } from "@/server/repositories/mutations";

type DatabaseRow = Record<string, unknown>;

export type SessionView = {
  id: string;
  taskId: string;
  taskTitle: string;
  decisionId: string;
  deviceId: string;
  deviceType: "mac" | "iphone" | "ipad";
  status: SessionStatus;
  suggestedMinutes: number;
  outcome: SessionOutcome | null;
  remainingMinutes: number | null;
  progressNote: string | null;
  startedAt: string;
  finishedAt: string | null;
  actualActiveSeconds: number;
  activeSeconds: number;
  suggestedReached: boolean;
  requiresTakeover: boolean;
  longGapAcknowledged: boolean;
  serverNow: string;
  intervals: SessionInterval[];
  version: number;
};

function value<T>(row: DatabaseRow, key: string) {
  return row[key] as T;
}

export function sessionIntervalDto(row: DatabaseRow): SessionInterval {
  return {
    id: value<string>(row, "id"),
    startedAt: value<string>(row, "started_at"),
    endedAt: value<string | null>(row, "ended_at"),
  };
}

export function sessionView(
  sessionRow: DatabaseRow,
  taskTitle: string,
  intervalRows: DatabaseRow[],
  options: {
    viewerDeviceId?: string | null;
    now?: Date;
  } = {},
): SessionView {
  const now = options.now ?? new Date();
  const intervals = intervalRows.map(sessionIntervalDto);
  const status = value<SessionStatus>(sessionRow, "status");
  const activeSeconds = activeSecondsAt(intervals, now.getTime());
  const suggestedMinutes = value<number>(sessionRow, "suggested_minutes");
  const deviceId = value<string>(sessionRow, "device_id");
  return {
    id: value<string>(sessionRow, "id"),
    taskId: value<string>(sessionRow, "task_id"),
    taskTitle,
    decisionId: value<string>(sessionRow, "decision_id"),
    deviceId,
    deviceType: value<"mac" | "iphone" | "ipad">(sessionRow, "device_type"),
    status,
    suggestedMinutes,
    outcome: value<SessionOutcome | null>(sessionRow, "outcome"),
    remainingMinutes: value<number | null>(sessionRow, "remaining_minutes"),
    progressNote: value<string | null>(sessionRow, "progress_note"),
    startedAt: value<string>(sessionRow, "started_at"),
    finishedAt: value<string | null>(sessionRow, "finished_at"),
    actualActiveSeconds: value<number>(sessionRow, "actual_active_seconds"),
    activeSeconds,
    suggestedReached: suggestedTimeReached(activeSeconds, suggestedMinutes),
    requiresTakeover: Boolean(
      options.viewerDeviceId && options.viewerDeviceId !== deviceId,
    ),
    longGapAcknowledged: value<boolean>(sessionRow, "long_gap_acknowledged"),
    serverNow: now.toISOString(),
    intervals,
    version: value<number>(sessionRow, "version"),
  };
}

export async function loadSessionView(
  client: SupabaseClient,
  sessionId: string,
  viewerDeviceId?: string | null,
) {
  const sessionResult = await client
    .from("work_sessions")
    .select("*")
    .eq("id", sessionId)
    .maybeSingle();
  if (sessionResult.error) throw databaseProblem(sessionResult.error);
  if (!sessionResult.data)
    throw new RequestProblem(404, "NOT_FOUND", "找不到工作階段");

  const [taskResult, intervalResult] = await Promise.all([
    client
      .from("tasks")
      .select("id, title")
      .eq("id", sessionResult.data.task_id)
      .maybeSingle(),
    client
      .from("work_session_intervals")
      .select("id, started_at, ended_at")
      .eq("session_id", sessionId)
      .order("started_at", { ascending: true }),
  ]);
  const error = taskResult.error || intervalResult.error;
  if (error) throw databaseProblem(error);
  if (!taskResult.data)
    throw new RequestProblem(404, "NOT_FOUND", "找不到工作階段任務");
  return sessionView(
    sessionResult.data,
    taskResult.data.title,
    intervalResult.data ?? [],
    { viewerDeviceId },
  );
}

export async function activeSessionView(
  client: SupabaseClient,
  viewerDeviceId?: string | null,
) {
  const { data, error } = await client
    .from("work_sessions")
    .select("*")
    .in("status", ["active", "paused"])
    .maybeSingle();
  if (error) throw databaseProblem(error);
  return data ? loadSessionView(client, data.id, viewerDeviceId) : null;
}

export function requireSessionMutation(response: Record<string, unknown>) {
  if (response.ok !== false) return response;
  const latestVersion =
    typeof response.latestVersion === "number"
      ? response.latestVersion
      : undefined;
  const details = latestVersion === undefined ? undefined : { latestVersion };
  if (response.code === "TAKEOVER_REQUIRED")
    throw new RequestProblem(
      409,
      "SESSION_TAKEOVER_REQUIRED",
      "這個工作階段已由另一部裝置使用，請先明確接管",
      { ...details, requiresTakeover: true },
    );
  if (response.code === "NOT_FOUND")
    throw new RequestProblem(404, "NOT_FOUND", "找不到工作階段", details);
  if (response.code === "INVALID_DECISION")
    throw new RequestProblem(
      409,
      "INVALID_DECISION",
      "推薦已過期或與所選任務不一致，請重新整理",
      details,
    );
  if (response.code === "DEVICE_NOT_ALLOWED")
    throw new RequestProblem(
      409,
      "DEVICE_NOT_ALLOWED",
      "這項工作未允許在目前裝置執行",
      details,
    );
  if (response.code === "PROGRESS_NOTE_REQUIRED")
    throw new RequestProblem(
      422,
      "PROGRESS_NOTE_REQUIRED",
      "請先記錄本次進度",
      details,
    );
  if (response.code === "REMAINING_MINUTES_REQUIRED")
    throw new RequestProblem(
      422,
      "REMAINING_MINUTES_REQUIRED",
      "請確認更新後的剩餘工時",
      details,
    );
  if (response.code === "LONG_GAP_CONFIRMATION_REQUIRED")
    throw new RequestProblem(
      409,
      "LONG_GAP_CONFIRMATION_REQUIRED",
      "這段工作跨越很長時間，請確認計時結果後再結束",
      {
        ...details,
        longestIntervalSeconds: response.longestIntervalSeconds,
      },
    );
  if (response.code === "INVALID_STATE")
    throw new RequestProblem(
      409,
      "INVALID_STATE",
      "工作階段狀態已改變，請重新整理",
      details,
    );
  throw new RequestProblem(
    409,
    "VERSION_CONFLICT",
    "工作階段已在另一部裝置更新，請重新整理",
    details,
  );
}
