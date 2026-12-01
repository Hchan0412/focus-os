import type { AssessmentEnvelope } from "@/server/services/assessments";

export const privateCacheVersion = 1;

type CachedBase = {
  schemaVersion: typeof privateCacheVersion;
  userId: string;
  savedAt: string;
  calendarState: string | null;
};

export type CachedRecommendation = CachedBase &
  (
    | {
        kind: "recommendation";
        taskId: string;
        taskTitle: string;
        reason: string;
        suggestedMinutes: number;
        nudge: string;
        decisionId: string;
        snapshotHash: string;
      }
    | {
        kind: "no_action";
        reason: string;
      }
    | {
        kind: "needs_context";
        reason: string;
        question: string;
      }
    | {
        kind: "tradeoffs";
        reason: string;
        options: Array<{
          id: string;
          title: string;
          summary: string;
          requiredChange: string;
        }>;
      }
  );

export function buildCachedRecommendation(
  assessment: AssessmentEnvelope,
  userId: string,
  savedAt = new Date(),
): CachedRecommendation {
  const base = {
    schemaVersion: privateCacheVersion,
    userId,
    savedAt: savedAt.toISOString(),
    calendarState: assessment.calendar?.state ?? null,
  } as const;
  const { result } = assessment;
  if (result.kind === "recommendation")
    return {
      ...base,
      kind: "recommendation",
      taskId: result.recommendation.taskId,
      taskTitle: result.recommendation.taskTitle,
      reason: result.recommendation.reason,
      suggestedMinutes: result.recommendation.suggestedMinutes,
      nudge: result.recommendation.nudge,
      decisionId: result.decisionId,
      snapshotHash: result.snapshotHash,
    };
  if (result.kind === "no_action")
    return { ...base, kind: "no_action", reason: result.reason };
  if (result.kind === "needs_context")
    return {
      ...base,
      kind: "needs_context",
      reason: result.reason,
      question: result.question,
    };
  return {
    ...base,
    kind: "tradeoffs",
    reason: result.reason,
    options: result.options.map((option) => ({
      id: option.id,
      title: option.title,
      summary: option.summary,
      requiredChange: option.requiredChange,
    })),
  };
}
