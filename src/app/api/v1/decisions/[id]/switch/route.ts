import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { sessionSwitch } from "@/contracts/session";
import { decide } from "@/domain/decision/engine";
import { handleApi } from "@/lib/api/handler";
import {
  idempotencyKeyHeader,
  jsonBody,
  mutationHash,
  parseInput,
  RequestProblem,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { callMutation, databaseProblem } from "@/server/repositories/mutations";
import { buildDecisionSnapshot } from "@/server/services/assessments";
import {
  activeSessionView,
  loadSessionView,
  requireSessionMutation,
} from "@/server/services/sessions";

type SwitchRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: SwitchRouteContext) {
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
    const input = parseInput(sessionSwitch, await jsonBody(request));
    const [decisionResult, activeSession, profileResult] = await Promise.all([
      authenticated.client
        .from("decisions")
        .select("id")
        .eq("id", decisionId)
        .maybeSingle(),
      activeSessionView(authenticated.client, input.deviceId),
      authenticated.client.from("profiles").select("timezone").single(),
    ]);
    if (decisionResult.error) throw databaseProblem(decisionResult.error);
    if (profileResult.error) throw databaseProblem(profileResult.error);
    if (!decisionResult.data)
      throw new RequestProblem(404, "NOT_FOUND", "找不到目前的推薦");
    if (!activeSession)
      throw new RequestProblem(
        409,
        "NO_ACTIVE_SESSION",
        "目前沒有可切換的工作階段",
      );
    if (activeSession.requiresTakeover)
      throw new RequestProblem(
        409,
        "SESSION_TAKEOVER_REQUIRED",
        "請先接管這個工作階段",
        { latestVersion: activeSession.version, requiresTakeover: true },
      );
    if (activeSession.version !== input.expectedSessionVersion)
      throw new RequestProblem(
        409,
        "VERSION_CONFLICT",
        "工作階段已在另一部裝置更新，請重新整理",
        { latestVersion: activeSession.version },
      );

    const snapshot = await buildDecisionSnapshot(authenticated.client, {
      device: activeSession.deviceType,
      timezone: profileResult.data.timezone,
    });
    const current = decide(snapshot);
    const eligible = current.candidates.filter(
      (candidate) =>
        candidate.eligible && candidate.taskId !== activeSession.taskId,
    );
    const proposed = input.requestedTaskId
      ? eligible.find((candidate) => candidate.taskId === input.requestedTaskId)
      : eligible[0];
    if (!proposed)
      throw new RequestProblem(
        409,
        "NO_SWITCH_CANDIDATE",
        input.requestedTaskId
          ? "所選任務目前不符合切換條件"
          : "目前沒有其他符合條件的工作可切換",
      );
    const proposedTask = snapshot.tasks.find(
      (task) => task.id === proposed.taskId,
    );
    if (!proposedTask)
      throw new RequestProblem(
        409,
        "NO_SWITCH_CANDIDATE",
        "切換候選已不存在，請重新整理",
      );
    const availableMinutes =
      snapshot.runtimeAvailability?.state === "available"
        ? snapshot.runtimeAvailability.availableMinutes
        : null;

    if (!input.confirm)
      return apiSuccess(
        {
          confirmed: false,
          current: {
            sessionId: activeSession.id,
            taskId: activeSession.taskId,
            taskTitle: activeSession.taskTitle,
          },
          proposed: {
            taskId: proposed.taskId,
            taskTitle: proposedTask.title,
            riskLevel: proposed.risk,
            deadlineDate: proposed.deadlineDate,
            suggestedMinutes: Math.max(
              1,
              Math.min(
                45,
                proposedTask.remainingMin ?? 30,
                availableMinutes ?? proposedTask.remainingMin ?? 30,
              ),
            ),
          },
          reasonCode: input.reasonCode,
          note: input.note,
        },
        { requestId: currentRequestId },
      );

    if (availableMinutes == null)
      throw new RequestProblem(
        409,
        "CALENDAR_BUSY",
        "日曆顯示目前沒有可工作的空檔",
        { availability: snapshot.runtimeAvailability },
      );
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const suggestedMinutes = Math.max(
      1,
      Math.min(45, proposedTask.remainingMin ?? 30, availableMinutes),
    );
    const hash = mutationHash(
      `POST /api/v1/decisions/${decisionId}/switch`,
      input,
    );
    const response = requireSessionMutation(
      await callMutation(
        authenticated.client,
        "switch_work_session",
        {
          p_session_id: activeSession.id,
          p_expected_version: input.expectedSessionVersion,
          p_device_id: input.deviceId,
          p_to_task_id: proposedTask.id,
          p_to_decision_id: decisionId,
          p_reason_code: input.reasonCode,
          p_note: input.note,
          p_remaining_minutes: input.remainingMinutes ?? null,
          p_suggested_minutes: suggestedMinutes,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    const session = response.session as Record<string, unknown> | undefined;
    if (!session || typeof session.id !== "string")
      throw new RequestProblem(503, "DATABASE_UNAVAILABLE", "未能完成工作切換");
    return apiSuccess(
      {
        confirmed: true,
        previous: {
          sessionId: activeSession.id,
          taskId: activeSession.taskId,
          taskTitle: activeSession.taskTitle,
        },
        session: await loadSessionView(
          authenticated.client,
          session.id,
          input.deviceId,
        ),
      },
      { requestId: currentRequestId },
    );
  });
}
