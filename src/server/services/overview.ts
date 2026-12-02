import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Device } from "@/contracts/domain";
import type {
  OverviewCommitment,
  OverviewOption,
  PendingTradeoffProposal,
} from "@/contracts/overview";
import { simulateDeadlines } from "@/domain/decision/risk";
import { proposeTradeoffs } from "@/domain/risk/tradeoffs";
import { RequestProblem } from "@/lib/api/request";
import { formatDuration } from "@/lib/time/duration";
import { databaseProblem } from "@/server/repositories/mutations";
import {
  buildDecisionSnapshot,
  snapshotHash,
} from "@/server/services/assessments";

export type OverviewView = {
  snapshotHash: string;
  localDate: string;
  generatedAt: string;
  capacity: {
    effectiveMinutes: number | null;
    confidence: "unknown" | "estimated" | "confirmed";
    calendarState: string | null;
  };
  commitments: OverviewCommitment[];
  totalShortfallMin: number;
  affectedCount: number;
  options: OverviewOption[];
  calibration: Array<{
    category: string;
    sampleCount: number;
    factor: number;
    calculatedAt: string;
  }>;
  uncertainty: string[];
  latestPendingProposal: PendingTradeoffProposal | null;
};

export async function buildOverview(
  client: SupabaseClient,
  options: {
    timezone: string;
    device: Device;
    now?: Date;
  },
): Promise<OverviewView> {
  const snapshot = await buildDecisionSnapshot(client, options);
  const simulation = simulateDeadlines(snapshot);
  const commitments = [...simulation.risks.values()]
    .filter((risk) => risk.risk !== "low" || risk.shortfallMin > 0)
    .map<OverviewCommitment>((risk) => ({
      taskId: risk.taskId,
      title: risk.title,
      risk: risk.risk,
      deadlineDate: risk.deadlineDate,
      deadlineAt: risk.deadlineAt,
      remainingMin: risk.remainingMin,
      shortfallMin: risk.shortfallMin,
      uncertain: risk.uncertain,
      reason: risk.reason,
    }))
    .sort(
      (left, right) =>
        right.shortfallMin - left.shortfallMin ||
        left.deadlineDate.localeCompare(right.deadlineDate),
    );
  const [profileResult, proposalResult] = await Promise.all([
    client
      .from("estimation_profiles")
      .select("*")
      .order("sample_count", { ascending: false }),
    client
      .from("tradeoff_proposals")
      .select(
        "id, version, snapshot_hash, options, selected_option_id, created_at",
      )
      .eq("status", "pending_confirmation")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const error = profileResult.error || proposalResult.error;
  if (error) throw databaseProblem(error);
  const calendar = snapshot.calendar;
  const currentSnapshotHash = snapshotHash(snapshot);
  const pendingOptions = (proposalResult.data?.options ??
    []) as OverviewOption[];
  const pendingOption = pendingOptions.find(
    (option) => option.id === proposalResult.data?.selected_option_id,
  );
  const uncertainty = [
    snapshot.capacityDays[0]?.effectiveMinutes == null
      ? "今日空檔未知；未知不會當作 0 分鐘或全日空閒。"
      : "",
    calendar?.stale ? "Google Calendar 資料已過期。" : "",
    calendar?.coverageIncomplete
      ? "部分日曆來源失敗；失敗來源不會被視為空閒。"
      : "",
    calendar?.reauthorizationRequired
      ? "Google 授權需要重新連接；目前按未列入日曆的時間估算。"
      : "",
    commitments.some((commitment) => commitment.uncertain)
      ? "部分期限仍有未知空檔或剩餘工時，不能宣稱一定可完成。"
      : "",
  ].filter(Boolean);
  return {
    snapshotHash: currentSnapshotHash,
    localDate: snapshot.localDate,
    generatedAt: snapshot.now,
    capacity: {
      effectiveMinutes: snapshot.capacityDays[0]?.effectiveMinutes ?? null,
      confidence: snapshot.capacityDays[0]?.confidence ?? "unknown",
      calendarState: calendar?.state ?? null,
    },
    commitments,
    totalShortfallMin: commitments.reduce(
      (total, commitment) => total + commitment.shortfallMin,
      0,
    ),
    affectedCount: commitments.filter(
      (commitment) => commitment.shortfallMin > 0,
    ).length,
    options: proposeTradeoffs(commitments),
    calibration: (profileResult.data ?? []).map((profile) => ({
      category: profile.category,
      sampleCount: profile.sample_count,
      factor: Number(profile.factor),
      calculatedAt: profile.calculated_at,
    })),
    uncertainty,
    latestPendingProposal:
      proposalResult.data && pendingOption
        ? {
            id: proposalResult.data.id,
            version: proposalResult.data.version,
            snapshotHash: proposalResult.data.snapshot_hash,
            snapshotChanged:
              proposalResult.data.snapshot_hash !== currentSnapshotHash,
            selectedOptionId: proposalResult.data.selected_option_id,
            selectedOption: pendingOption,
            createdAt: proposalResult.data.created_at,
          }
        : null,
  };
}

export async function prepareTradeoffDecisionInbox(
  client: SupabaseClient,
  overview: OverviewView,
) {
  if (overview.options.length === 0) return null;
  const linkedTaskId = overview.options
    .flatMap((option) => option.affectedTaskIds)
    .find(Boolean);
  if (!linkedTaskId) return null;
  const shortfall = Math.max(
    ...overview.options.map((option) => option.currentShortfallMin),
    0,
  );
  const question = `目前有 ${formatDuration(shortfall)} 的承諾缺口。請在收件箱比較方案，決定接下來如何處理。`;
  const { data, error } = await client.rpc("ensure_tradeoff_decision_inbox", {
    p_snapshot_hash: overview.snapshotHash,
    p_options: overview.options,
    p_question: question,
    p_linked_task_id: linkedTaskId,
  });
  if (error) throw databaseProblem(error);
  const response = data as {
    ok?: boolean;
    inboxItem?: Record<string, unknown>;
  };
  if (response.ok === false)
    throw new RequestProblem(
      409,
      "TRADEOFF_DECISION_UNAVAILABLE",
      "暫時未能把取捨問題送到收件箱",
    );
  return response.inboxItem ?? null;
}

export async function countOpenTradeoffDecisions(client: SupabaseClient) {
  const { count, error } = await client
    .from("inbox_items")
    .select("id", { count: "exact", head: true })
    .eq("item_type", "tradeoff_decision")
    .eq("attention_status", "open");
  if (error) throw databaseProblem(error);
  return count ?? 0;
}

export async function selectTradeoffOption(
  client: SupabaseClient,
  input: {
    optionId: string;
    expectedSnapshot: string;
    mutationId: string;
    timezone: string;
    device: Device;
  },
) {
  const overview = await buildOverview(client, input);
  if (overview.snapshotHash !== input.expectedSnapshot)
    throw new RequestProblem(
      409,
      "SNAPSHOT_CHANGED",
      "任務或日曆已更新，請重新查看取捨方案",
      { latestSnapshotHash: overview.snapshotHash },
    );
  const option = overview.options.find(
    (candidate) => candidate.id === input.optionId,
  );
  if (!option)
    throw new RequestProblem(
      404,
      "TRADEOFF_OPTION_NOT_FOUND",
      "這個取捨方案已不適用，請重新整理",
    );
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        snapshotHash: overview.snapshotHash,
        option,
      }),
    )
    .digest("hex");
  const { data, error } = await client.rpc("select_tradeoff_option", {
    p_snapshot_hash: overview.snapshotHash,
    p_option_id: option.id,
    p_options: overview.options,
    p_mutation_id: input.mutationId,
    p_request_hash: requestHash,
  });
  if (error) throw databaseProblem(error);
  return data as Record<string, unknown>;
}

export async function resolveTradeoffProposal(
  client: SupabaseClient,
  input: {
    proposalId: string;
    expectedVersion: number;
    action: "resolve" | "dismiss" | "inbox";
    mutationId: string;
  },
) {
  const requestHash = createHash("sha256")
    .update(
      JSON.stringify({
        proposalId: input.proposalId,
        expectedVersion: input.expectedVersion,
        action: input.action,
      }),
    )
    .digest("hex");
  const { data, error } =
    input.action === "inbox"
      ? await client.rpc("move_tradeoff_proposal_to_inbox", {
          p_proposal_id: input.proposalId,
          p_expected_version: input.expectedVersion,
          p_mutation_id: input.mutationId,
          p_request_hash: requestHash,
        })
      : await client.rpc("resolve_tradeoff_proposal", {
          p_proposal_id: input.proposalId,
          p_expected_version: input.expectedVersion,
          p_action: input.action,
          p_mutation_id: input.mutationId,
          p_request_hash: requestHash,
        });
  if (error) throw databaseProblem(error);
  return data as Record<string, unknown>;
}
