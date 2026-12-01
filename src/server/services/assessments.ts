import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type AiMetadata, aiMetadata } from "@/contracts/ai";
import type { AssessmentRefresh } from "@/contracts/assessment";
import type { Device } from "@/contracts/domain";
import {
  calendarDerivedCapacity,
  calendarRuntimeAvailability,
  formatDateInTimeZone,
  localDateTimeToIso,
} from "@/domain/availability";
import { decide } from "@/domain/decision/engine";
import type {
  CapacityDay,
  DecisionResult,
  DecisionSnapshot,
  DecisionTask,
  TaskDependency,
} from "@/domain/decision/types";
import { RequestProblem } from "@/lib/api/request";
import { aiRuntime } from "@/server/ai/runtime";
import { enhanceRecommendation } from "@/server/ai/service";
import {
  calendarSnapshotData,
  ensureDailyGoogleCalendarSync,
} from "@/server/calendar/google-calendar-service";
import { callMutation } from "@/server/repositories/mutations";
import { profileDto, taskDto } from "@/server/repositories/rows";

const algorithmVersion = "dde-1.0.0";
const maximumHorizonDays = 90;

function disabledAiMetadata(reason: string): AiMetadata {
  return {
    requested: false,
    used: false,
    model: null,
    promptVersion: null,
    latencyMs: null,
    usage: null,
    fallbackReason: reason,
  };
}

export type AssessmentResult = DecisionResult & {
  decisionId: string;
  snapshotHash: string;
  generatedAt: string;
  expiresAt: string | null;
};

export type AssessmentEnvelope = {
  createdDecision: boolean;
  ai: AiMetadata;
  calendar: NonNullable<DecisionSnapshot["calendar"]>;
  availability: NonNullable<DecisionSnapshot["runtimeAvailability"]>;
  assessment: {
    id: string;
    localDate: string;
    generatedAt: string;
    version: number;
  };
  decision: {
    id: string;
    snapshotHash: string;
    resultKind: DecisionResult["kind"];
    createdAt: string;
    expiresAt: string | null;
  };
  result: AssessmentResult;
};

type AssessmentOptions = {
  trigger: AssessmentRefresh["trigger"];
  device: Device;
  timezone: string;
  energy?: "low" | "normal" | "high" | null;
  idempotencyKey?: string;
  expectedSnapshot?: string;
  now?: Date;
};

type DatabaseRow = Record<string, unknown>;

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function dateRange(startsAt: string, endsAt: string) {
  const dates: string[] = [];
  for (
    let date = startsAt;
    date.localeCompare(endsAt) <= 0;
    date = addDays(date, 1)
  )
    dates.push(date);
  return dates;
}

function capacityFromCalendar(
  localDate: string,
  timezone: string,
  now: Date,
  calendarBusyIntervals: Parameters<
    typeof calendarDerivedCapacity
  >[0]["busyIntervals"],
  calendarState: string | undefined,
  calendarConnected: boolean,
): CapacityDay {
  const derived = calendarDerivedCapacity({
    localDate,
    timezone,
    now,
    busyIntervals: calendarBusyIntervals,
  });
  return {
    localDate,
    effectiveMinutes: derived.effectiveMinutes,
    plannedMinutes: null,
    source: calendarConnected ? "calendar" : "open_day",
    confidence: "estimated",
    calendarState,
    freeWindows: derived.freeWindows,
  };
}

function stableSnapshot(snapshot: DecisionSnapshot) {
  const {
    now: _now,
    runtimeAvailability: _runtimeAvailability,
    ...stable
  } = snapshot;
  return {
    ...stable,
    tasks: [...snapshot.tasks].sort((left, right) =>
      left.id.localeCompare(right.id),
    ),
    dependencies: [...snapshot.dependencies].sort(
      (left, right) =>
        left.taskId.localeCompare(right.taskId) ||
        left.dependsOnTaskId.localeCompare(right.dependsOnTaskId),
    ),
    capacityDays: [...snapshot.capacityDays].sort((left, right) =>
      left.localDate.localeCompare(right.localDate),
    ),
  };
}

export function snapshotHash(snapshot: DecisionSnapshot) {
  return createHash("sha256")
    .update(JSON.stringify(stableSnapshot(snapshot)))
    .digest("hex");
}

export async function buildDecisionSnapshot(
  client: SupabaseClient,
  options: {
    device: Device;
    timezone: string;
    now?: Date;
  },
) {
  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.timezone);
  const horizonEnd = addDays(localDate, maximumHorizonDays);
  const horizonEndIso =
    localDateTimeToIso(horizonEnd, "00:00", options.timezone) ??
    new Date(now.getTime() + maximumHorizonDays * 86_400_000).toISOString();
  const [profileResult, taskResult, dependencyResult, calendarData] =
    await Promise.all([
      client.from("profiles").select("*").single(),
      client
        .from("tasks")
        .select("*")
        .is("archived_at", null)
        .order("created_at", { ascending: true })
        .limit(500),
      client
        .from("task_dependencies")
        .select("task_id, depends_on_task_id")
        .order("created_at", { ascending: true })
        .limit(2_000),
      calendarSnapshotData(client, {
        now,
        coverageEnd: horizonEndIso,
      }),
    ]);
  const error =
    profileResult.error || taskResult.error || dependencyResult.error;
  if (error) throw error;

  const profile = profileDto(profileResult.data);
  const tasks = (taskResult.data ?? []).map(
    (row) => taskDto(row) as DecisionTask,
  );
  const dependencies = (dependencyResult.data ?? []).map(
    (row): TaskDependency => ({
      taskId: row.task_id,
      dependsOnTaskId: row.depends_on_task_id,
    }),
  );
  const capacityDays = dateRange(localDate, horizonEnd).map((date) =>
    capacityFromCalendar(
      date,
      options.timezone,
      now,
      calendarData.busyIntervals,
      calendarData.status.state,
      calendarData.status.selectedSourceCount > 0,
    ),
  );
  const runtimeAvailability = calendarRuntimeAvailability({
    timezone: options.timezone,
    now,
    busyIntervals: calendarData.busyIntervals,
  });
  return {
    schemaVersion: 1,
    algorithmVersion,
    localDate,
    timezone: options.timezone,
    now: now.toISOString(),
    device: options.device,
    tasks,
    dependencies,
    capacityDays,
    runtimeAvailability,
    calendar: {
      state: calendarData.status.state,
      lastSuccessAt: calendarData.status.lastSuccessAt,
      coverageStart: calendarData.status.coverageStart,
      coverageEnd: calendarData.status.coverageEnd,
      stale: calendarData.status.stale,
      coverageIncomplete: calendarData.status.coverageIncomplete,
      reauthorizationRequired: calendarData.status.reauthorizationRequired,
      sourceErrorCount: calendarData.status.sources.filter(
        (source) => source.selected && source.status !== "healthy",
      ).length,
    },
    profile: {
      defaultDailyWorkMinutes: profile.defaultDailyWorkMinutes,
      capacityBuffer: profile.capacityBuffer,
      aiConsent: profile.aiConsent,
      aiAvailable: aiRuntime().configured,
    },
  } satisfies DecisionSnapshot;
}

function resultExplanation(result: DecisionResult) {
  if (result.kind === "recommendation") return result.recommendation.reason;
  return result.reason;
}

export async function evaluateDailyAssessment(
  client: SupabaseClient,
  options: AssessmentOptions,
) {
  if (
    options.trigger === "daily_open" ||
    options.trigger === "calendar_changed"
  )
    await ensureDailyGoogleCalendarSync(client, {
      timezone: options.timezone,
      now: options.now,
    });
  const snapshot = await buildDecisionSnapshot(client, options);
  const runtimeAvailability = snapshot.runtimeAvailability;
  if (!runtimeAvailability)
    throw new RequestProblem(
      503,
      "CALENDAR_AVAILABILITY_UNAVAILABLE",
      "暫時無法判斷目前日曆空檔",
    );
  const hash = snapshotHash(snapshot);
  if (options.expectedSnapshot && options.expectedSnapshot !== hash)
    throw new RequestProblem(
      409,
      "SNAPSHOT_CHANGED",
      "任務或日曆已更新，請使用最新推薦",
      { latestSnapshotHash: hash },
    );
  const existing = await client
    .from("daily_assessments")
    .select("snapshot_hash, result_payload, decision_id")
    .eq("local_date", snapshot.localDate)
    .maybeSingle();
  if (existing.error) throw existing.error;
  const existingDecision =
    existing.data?.snapshot_hash === hash
      ? await client
          .from("decisions")
          .select("candidate_summary")
          .eq("id", existing.data.decision_id)
          .maybeSingle()
      : null;
  if (existingDecision?.error) throw existingDecision.error;
  const storedAi = aiMetadata.safeParse(
    (
      existingDecision?.data?.candidate_summary as
        | { ai?: unknown }
        | null
        | undefined
    )?.ai,
  );
  let result: DecisionResult;
  let currentAi: AiMetadata;
  if (existing.data?.result_payload && existing.data.snapshot_hash === hash) {
    result = existing.data.result_payload as DecisionResult;
    currentAi = storedAi.success
      ? storedAi.data
      : disabledAiMetadata("已重用今日相同快照的本地推薦。");
  } else {
    const deterministic = decide(snapshot);
    if (deterministic.kind === "recommendation") {
      const enhanced = await enhanceRecommendation(client, {
        result: deterministic,
        snapshot,
        profile: {
          aiConsent: snapshot.profile.aiConsent,
          timezone: snapshot.timezone,
        },
        runtime: aiRuntime(),
        energy: options.energy,
      });
      result = enhanced.result;
      currentAi = enhanced.ai;
    } else {
      result = deterministic;
      currentAi = disabledAiMetadata("目前結果不需要 AI 選擇，沿用本地決策。");
    }
  }
  const idempotencyKey = options.idempotencyKey ?? randomUUID();
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        localDate: snapshot.localDate,
        snapshotHash: hash,
        trigger: options.trigger,
        result,
        ai: currentAi,
      }),
    )
    .digest("hex");
  const expiresAt = new Date(
    Math.min(
      Date.parse(snapshot.now) + 30 * 60_000,
      Date.parse(
        localDateTimeToIso(
          addDays(snapshot.localDate, 1),
          "00:00",
          snapshot.timezone,
        ) ?? new Date(Date.parse(snapshot.now) + 30 * 60_000).toISOString(),
      ) - 1,
    ),
  ).toISOString();
  const selectedTaskId =
    result.kind === "recommendation" ? result.recommendation.taskId : null;
  const response = await callMutation(
    client,
    "save_daily_assessment",
    {
      p_local_date: snapshot.localDate,
      p_timezone: snapshot.timezone,
      p_trigger: options.trigger,
      p_snapshot_hash: hash,
      p_capacity_summary: result.capacity,
      p_risk_summary: {
        deadlineRisks: result.deadlineRisks,
      },
      p_candidate_summary: {
        candidates: result.candidates,
        ai: currentAi,
      },
      p_result_kind: result.kind,
      p_selected_task_id: selectedTaskId,
      p_explanation: resultExplanation(result),
      p_result_payload: result,
      p_source:
        result.kind === "recommendation" &&
        result.recommendation.source === "ai"
          ? "ai"
          : "deterministic",
      p_expires_at: expiresAt,
      p_mutation_id: idempotencyKey,
      p_request_hash: requestHash,
    },
    idempotencyKey,
    requestHash,
  );
  const assessment = response.assessment as DatabaseRow;
  const decision = response.decision as DatabaseRow;
  const storedResponseAi = aiMetadata.safeParse(
    ((decision.candidate_summary as { ai?: unknown } | null) ?? undefined)?.ai,
  );
  return {
    createdDecision: response.createdDecision === true,
    ai: storedResponseAi.success ? storedResponseAi.data : currentAi,
    calendar: snapshot.calendar,
    availability: runtimeAvailability,
    assessment: {
      id: assessment.id as string,
      localDate: assessment.local_date as string,
      generatedAt: assessment.generated_at as string,
      version: assessment.version as number,
    },
    decision: {
      id: decision.id as string,
      snapshotHash: decision.snapshot_hash as string,
      resultKind: decision.result_kind as DecisionResult["kind"],
      createdAt: decision.created_at as string,
      expiresAt: (decision.expires_at as string | null) ?? null,
    },
    result: response.result as AssessmentResult,
  } satisfies AssessmentEnvelope;
}

export function deviceFromUserAgent(userAgent: string | null): Device {
  if (/iPhone/i.test(userAgent ?? "")) return "iphone";
  if (/iPad/i.test(userAgent ?? "")) return "ipad";
  return "mac";
}
