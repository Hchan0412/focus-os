import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { resourceId } from "@/contracts/api";
import { focusNudgeRequest } from "@/contracts/focus";
import { decide } from "@/domain/decision/engine";
import { handleApi } from "@/lib/api/handler";
import {
  jsonBody,
  parseInput,
  RequestProblem,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { aiRuntime } from "@/server/ai/runtime";
import { generateNudge } from "@/server/ai/service";
import { apiUser } from "@/server/auth/api";
import { databaseProblem } from "@/server/repositories/mutations";
import { profileDto } from "@/server/repositories/rows";
import {
  buildDecisionSnapshot,
  deviceFromUserAgent,
} from "@/server/services/assessments";

type NudgeRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: NudgeRouteContext) {
  return handleApi(async (currentRequestId) => {
    requireSameOrigin(request);
    requireJson(request);
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const decisionId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(focusNudgeRequest, await jsonBody(request));
    const [decisionResult, profileResult] = await Promise.all([
      authenticated.client
        .from("decisions")
        .select("id, selected_task_id")
        .eq("id", decisionId)
        .maybeSingle(),
      authenticated.client.from("profiles").select("*").single(),
    ]);
    const error = decisionResult.error || profileResult.error;
    if (error) throw databaseProblem(error);
    if (!decisionResult.data)
      return apiError(404, "NOT_FOUND", "找不到目前的推薦", {
        requestId: currentRequestId,
      });
    if (!decisionResult.data.selected_task_id)
      throw new RequestProblem(
        409,
        "NO_SELECTED_TASK",
        "目前推薦沒有可提醒的任務",
      );
    const selectedTaskId = decisionResult.data.selected_task_id;

    const profile = profileDto(profileResult.data);
    const snapshot = await buildDecisionSnapshot(authenticated.client, {
      device: deviceFromUserAgent(request.headers.get("user-agent")),
      timezone: profile.timezone,
    });
    const current = decide(snapshot);
    const selectedTask = snapshot.tasks.find(
      (task) => task.id === selectedTaskId,
    );
    const selectedCandidate = current.candidates.find(
      (candidate) => candidate.taskId === selectedTaskId,
    );
    if (!selectedTask || !selectedCandidate?.eligible)
      throw new RequestProblem(
        409,
        "TASK_NOT_ELIGIBLE",
        "這項任務目前不符合推薦條件，請重新整理",
      );
    const eligibleCandidates = current.candidates.filter(
      (candidate) => candidate.eligible,
    );
    const nearestDeadline =
      eligibleCandidates
        .map((candidate) => candidate.deadlineDate)
        .filter((date): date is string => date !== null)
        .sort()[0] ?? null;
    const result = await generateNudge(authenticated.client, {
      input: {
        taskTitle: selectedTask.title,
        category: selectedTask.category,
        risk: selectedCandidate.risk,
        remainingMinutes: selectedTask.remainingMin,
        availableMinutes:
          snapshot.runtimeAvailability?.state === "available"
            ? snapshot.runtimeAvailability.availableMinutes
            : (snapshot.runtimeAvailability?.availableMinutes ?? null),
        candidateCount: eligibleCandidates.length,
        nearestDeadline,
        previousNudge: input.previousNudge,
        variationSeed: randomUUID(),
      },
      profile,
      runtime: aiRuntime(),
    });
    return apiSuccess(result, { requestId: currentRequestId });
  });
}
