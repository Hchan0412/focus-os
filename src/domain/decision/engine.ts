import { pendingDependencyIds, simulateDeadlines } from "./risk";
import type {
  CandidateSummary,
  CapacitySummary,
  DecisionResult,
  DecisionSnapshot,
  DecisionTask,
  EligibilityReason,
  Recommendation,
  RiskLevel,
} from "./types";

const riskPriority: Record<RiskLevel, number> = {
  overdue: 5,
  high: 4,
  unknown: 3,
  medium: 2,
  low: 1,
};

function todayCapacity(snapshot: DecisionSnapshot): CapacitySummary {
  const capacity = snapshot.capacityDays.find(
    (day) => day.localDate === snapshot.localDate,
  );
  if (!capacity || capacity.effectiveMinutes == null)
    return {
      state: "unknown",
      availableMinutes: null,
      source: capacity?.source ?? "none",
      confidence: capacity?.confidence ?? "unknown",
      calendarState: capacity?.calendarState,
      assumption:
        "容量未知；這不代表 0 分鐘，也不代表日曆空白就是 24 小時可工作。",
    };
  if (capacity.effectiveMinutes === 0)
    return {
      state: "zero",
      availableMinutes: 0,
      source: capacity.source,
      confidence: capacity.confidence,
      calendarState: capacity.calendarState,
      assumption: "使用者明確表示今天沒有可工作容量。",
    };
  const calendarCaveat =
    capacity.calendarState === "incomplete"
      ? " 部分日曆同步失敗，容量可能仍被高估。"
      : capacity.calendarState === "stale"
        ? " 日曆資料已過期，容量為估計值。"
        : capacity.calendarState === "reauthorization_required"
          ? " Google 授權已失效，已改用手動容量。"
          : "";
  return {
    state: "known",
    availableMinutes: capacity.effectiveMinutes,
    source: capacity.source,
    confidence: capacity.confidence,
    calendarState: capacity.calendarState,
    assumption:
      capacity.confidence === "confirmed"
        ? `依使用者確認的容量與已知忙碌時段計算。${calendarCaveat}`
        : `容量為估計值，完成時間仍可能改變。${calendarCaveat}`,
  };
}

function eligibilityReasons(
  task: DecisionTask,
  snapshot: DecisionSnapshot,
  tasksById: Map<string, DecisionTask>,
) {
  const reasons: EligibilityReason[] = [];
  if (task.archivedAt) reasons.push("ARCHIVED");
  if (task.status === "completed") reasons.push("COMPLETED");
  if (task.status === "cancelled") reasons.push("CANCELLED");
  if (task.commitment === "unaccepted") reasons.push("UNACCEPTED");
  if (task.status === "inbox") reasons.push("INBOX");
  if (task.status === "blocked") reasons.push("BLOCKED");
  if (
    pendingDependencyIds(task.id, snapshot.dependencies, tasksById).length > 0
  )
    reasons.push("DEPENDENCY_PENDING");
  if (
    task.earliestStartAt &&
    Date.parse(task.earliestStartAt) > Date.parse(snapshot.now)
  )
    reasons.push("BEFORE_EARLIEST_START");
  if (
    task.status === "paused" &&
    task.reviewAt &&
    Date.parse(task.reviewAt) > Date.parse(snapshot.now)
  )
    reasons.push("PAUSED_UNTIL_REVIEW");
  if (!task.allowedDevices.includes(snapshot.device))
    reasons.push("DEVICE_NOT_ALLOWED");
  if (task.remainingMin === 0) reasons.push("REMAINING_ZERO");
  const capacity = todayCapacity(snapshot);
  if (
    capacity.availableMinutes != null &&
    capacity.availableMinutes < task.minChunkMin
  )
    reasons.push("INSUFFICIENT_TIME");
  return reasons;
}

function targetRisk(task: DecisionTask, localDate: string): number {
  if (!task.targetDate) return 20;
  const days =
    (Date.parse(`${task.targetDate}T00:00:00Z`) -
      Date.parse(`${localDate}T00:00:00Z`)) /
    86_400_000;
  if (days <= 1) return 40;
  if (days <= 3) return 35;
  if (days <= 7) return 30;
  return 20;
}

function priorityScore(task: DecisionTask, risk: RiskLevel, localDate: string) {
  const urgency =
    task.deadlineKind === "none"
      ? targetRisk(task, localDate)
      : risk === "overdue"
        ? 100
        : risk === "high"
          ? 95
          : risk === "medium"
            ? 65
            : risk === "low"
              ? 25
              : 50;
  return (
    0.35 * urgency +
    0.2 * (task.consequence ?? 50) +
    0.2 * (task.importance ?? 50) +
    0.15 * (task.responsibility ?? 50) +
    0.05 * (task.longTermValue ?? 50) +
    0.05 * (task.interest ?? 0)
  );
}

function deadlineSortValue(
  task: DecisionTask,
  deadlineRisks: ReturnType<typeof simulateDeadlines>["risks"],
) {
  return deadlineRisks.get(task.id)?.deadlineAt
    ? Date.parse(deadlineRisks.get(task.id)?.deadlineAt ?? "")
    : Number.POSITIVE_INFINITY;
}

function hasSafetyImpact(
  task: DecisionTask,
  base: ReturnType<typeof simulateDeadlines>,
  forced: ReturnType<typeof simulateDeadlines>,
) {
  for (const [taskId] of base.risks) {
    if (taskId === task.id) continue;
    const nextRisk = forced.risks.get(taskId);
    const affected = base.risks.get(taskId);
    const protectedTask =
      affected?.risk === "low" || affected?.risk === "medium";
    if (
      nextRisk &&
      protectedTask &&
      (nextRisk.risk === "high" || nextRisk.risk === "overdue")
    )
      return true;
  }
  return false;
}

function recommendationText(risk: RiskLevel, capacity: CapacitySummary) {
  const deadlineText =
    risk === "overdue"
      ? "期限已過，先完成最小的可交付部分。"
      : risk === "high"
        ? "期限很近，先推進最重要的一部分。"
        : risk === "unknown"
          ? "容量未定，先做可中斷的小步驟。"
          : "風險可控，先完成清楚的下一步。";
  return capacity.state === "unknown"
    ? `${deadlineText} 今日容量尚未確認。`
    : deadlineText;
}

function cantoneseNudge(
  task: DecisionTask,
  risk: RiskLevel,
  capacity: CapacitySummary,
  candidateCount: number,
) {
  if (risk === "overdue")
    return `喂，期限都過咗啦，仲等？快啲埋咗「${task.title}」佢！`;
  if (risk === "high")
    return `喂，個期限殺到埋身啦，唔好再滑手機，先做「${task.title}」！`;
  if (capacity.state === "unknown")
    return `日曆唔會幫你交貨㗎，先開「${task.title}」做五分鐘先講！`;
  if (candidateCount > 1)
    return `喂，仲有 ${candidateCount} 單等緊你，唔好扮忙，先做「${task.title}」啦！`;
  return `喂，唔好再拖啦，做住「${task.title}」一小步，好過不停換清單！`;
}

function suggestedMinutes(task: DecisionTask, capacity: CapacitySummary) {
  const minimum = Math.max(1, task.minChunkMin);
  if (task.remainingMin != null && task.remainingMin <= 15)
    return Math.max(minimum, task.remainingMin);
  if (capacity.availableMinutes == null)
    return Math.min(30, Math.max(minimum, task.interruptible ? 15 : 25));
  return Math.max(
    minimum,
    Math.min(45, capacity.availableMinutes, task.remainingMin ?? 45),
  );
}

function recommendation(
  task: DecisionTask,
  risk: RiskLevel,
  capacity: CapacitySummary,
  candidateCount: number,
): Recommendation {
  const minutes = suggestedMinutes(task, capacity);
  return {
    taskId: task.id,
    taskTitle: task.title,
    nextAction: `打開「${task.title}」，先完成一個可交付的小步驟。`,
    suggestedMinutes: minutes,
    completionCriteria:
      "這個小步驟已保存或可展示；不需要在本次時段完成整項工作。",
    reason: recommendationText(risk, capacity),
    nudge: cantoneseNudge(task, risk, capacity, candidateCount),
    riskLevel: risk,
    source: "deterministic",
    assumptions: [
      capacity.assumption,
      "下一步由本地規則產生，不需要 AI API key。",
    ],
    microActions: [
      {
        text: `打開「${task.title}」並找到第一個具體步驟`,
        estimatedMinutes: 1,
        completionCriteria: "已找到下一個可立即開始的具體步驟。",
      },
    ],
  };
}

function candidateOrder(
  left: CandidateSummary,
  right: CandidateSummary,
  tasksById: Map<string, DecisionTask>,
  deadlineRisks: ReturnType<typeof simulateDeadlines>["risks"],
) {
  const riskOrder = riskPriority[right.risk] - riskPriority[left.risk];
  if (riskOrder !== 0) return riskOrder;
  const scoreOrder = right.score - left.score;
  if (scoreOrder !== 0) return scoreOrder;
  const leftTask = tasksById.get(left.taskId);
  const rightTask = tasksById.get(right.taskId);
  if (!leftTask || !rightTask) return left.taskId.localeCompare(right.taskId);
  const deadlineOrder =
    deadlineSortValue(leftTask, deadlineRisks) -
    deadlineSortValue(rightTask, deadlineRisks);
  if (deadlineOrder !== 0) return deadlineOrder;
  const createdOrder = leftTask.createdAt.localeCompare(rightTask.createdAt);
  return createdOrder !== 0
    ? createdOrder
    : leftTask.id.localeCompare(rightTask.id);
}

export function decide(snapshot: DecisionSnapshot): DecisionResult {
  const capacity = todayCapacity(snapshot);
  const tasksById = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const base = simulateDeadlines(snapshot);
  const deadlineRisks = [...base.risks.values()].sort((left, right) => {
    const riskOrder = riskPriority[right.risk] - riskPriority[left.risk];
    return riskOrder !== 0
      ? riskOrder
      : left.deadlineDate.localeCompare(right.deadlineDate);
  });

  const candidates = snapshot.tasks.map((task): CandidateSummary => {
    const reasons = eligibilityReasons(task, snapshot, tasksById);
    const risk = base.risks.get(task.id)?.risk ?? "low";
    const score = priorityScore(task, risk, snapshot.localDate);
    const chunkMinutes = Math.max(
      task.minChunkMin,
      Math.min(45, task.remainingMin ?? 45),
    );
    const protectedDeadlineImpact =
      reasons.length === 0 &&
      hasSafetyImpact(
        task,
        base,
        simulateDeadlines(snapshot, {
          taskId: task.id,
          minutes: chunkMinutes,
        }),
      );
    return {
      taskId: task.id,
      title: task.title,
      eligible: reasons.length === 0 && !protectedDeadlineImpact,
      eligibilityReasons: reasons,
      risk,
      score: Math.round(score * 100) / 100,
      deadlineDate:
        base.risks.get(task.id)?.deadlineDate ?? task.targetDate ?? null,
      protectedDeadlineImpact,
    };
  });

  const baseResult = {
    localDate: snapshot.localDate,
    capacity,
    deadlineRisks,
    candidates,
  };

  if (snapshot.tasks.length === 0)
    return {
      ...baseResult,
      kind: "no_action",
      reason: "目前沒有任何已記錄任務，因此不虛構工作。",
    };

  if (capacity.state === "zero")
    return {
      ...baseResult,
      kind: "no_action",
      reason: "今天明確為 0 分鐘可用容量，先休息或由你調整容量。",
    };

  const orderedCandidates = candidates
    .filter((candidate) => candidate.eligible)
    .sort((left, right) => candidateOrder(left, right, tasksById, base.risks));
  const selectedSummary = orderedCandidates[0];
  if (!selectedSummary) {
    const unsafe = candidates.filter(
      (candidate) =>
        candidate.eligibilityReasons.length === 0 &&
        candidate.protectedDeadlineImpact,
    );
    if (unsafe.length > 0)
      return {
        ...baseResult,
        kind: "tradeoffs",
        reason:
          "先做任何目前的候選工作，都會令另一項重要承諾由可行變成高風險。",
        options: unsafe.map((candidate) => ({
          id: `protect-${candidate.taskId}`,
          title: `先保護其他期限，再做「${candidate.title}」`,
          summary: "目前未自動修改任何期限或承諾。",
          affectedTaskIds: [candidate.taskId],
          requiredChange: "由你確認是否縮減範圍或調整容量。",
        })),
      };
    const eligibleButUnknownRemaining = candidates.some(
      (candidate) =>
        candidate.eligibilityReasons.length === 0 &&
        snapshot.tasks.find((task) => task.id === candidate.taskId)
          ?.remainingMin == null,
    );
    if (eligibleButUnknownRemaining)
      return {
        ...baseResult,
        kind: "needs_context",
        reason: "有可承諾任務，但剩餘工時未知，無法安全判斷先做哪一項。",
        question: "這項工作還需要多少分鐘？",
        missingField: "remainingMinutes",
      };
    const blockedCount = candidates.filter((candidate) =>
      candidate.eligibilityReasons.includes("BLOCKED"),
    ).length;
    const dependencyCount = candidates.filter((candidate) =>
      candidate.eligibilityReasons.includes("DEPENDENCY_PENDING"),
    ).length;
    const pendingConfirmationCount = candidates.filter(
      (candidate) =>
        candidate.eligibilityReasons.includes("UNACCEPTED") ||
        candidate.eligibilityReasons.includes("INBOX"),
    ).length;
    const detail = [
      pendingConfirmationCount
        ? `${pendingConfirmationCount} 項尚未確認承諾或仍在待整理`
        : "",
      blockedCount ? `${blockedCount} 項受阻` : "",
      dependencyCount ? `${dependencyCount} 項等待前置工作` : "",
      capacity.state === "unknown" ? "今日容量未知" : "",
    ].filter(Boolean);
    return {
      ...baseResult,
      kind: "no_action",
      reason: `目前沒有符合條件的下一步${detail.length ? `（${detail.join("、")}）` : ""}。${
        pendingConfirmationCount
          ? "請到任務頁把要執行的工作設為個人承諾及可開始狀態。"
          : ""
      }`,
    };
  }

  const selected = tasksById.get(selectedSummary.taskId);
  if (!selected) {
    return {
      ...baseResult,
      kind: "no_action",
      reason: "推薦任務已不在目前快照，請重新重新整理。",
    };
  }
  return {
    ...baseResult,
    kind: "recommendation",
    recommendation: recommendation(
      selected,
      selectedSummary.risk,
      capacity,
      orderedCandidates.length,
    ),
  };
}
