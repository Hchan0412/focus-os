import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { sessionStart } from "@/contracts/session";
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
import {
  buildDecisionSnapshot,
  snapshotHash,
} from "@/server/services/assessments";
import {
  loadSessionView,
  requireSessionMutation,
} from "@/server/services/sessions";

export async function POST(request: NextRequest) {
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

    const input = parseInput(sessionStart, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const profileResult = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profileResult.error) throw databaseProblem(profileResult.error);
    const snapshot = await buildDecisionSnapshot(authenticated.client, {
      device: input.deviceType,
      timezone: profileResult.data.timezone,
    });
    const currentSnapshot = snapshotHash(snapshot);
    if (currentSnapshot !== input.expectedSnapshot)
      throw new RequestProblem(
        409,
        "SNAPSHOT_CHANGED",
        "任務或日曆已更新，請重新取得推薦",
        { latestSnapshotHash: currentSnapshot },
      );

    const decisionResult = await authenticated.client
      .from("decisions")
      .select("id, selected_task_id")
      .eq("id", input.decisionId)
      .maybeSingle();
    if (decisionResult.error) throw databaseProblem(decisionResult.error);
    if (
      !decisionResult.data ||
      decisionResult.data.selected_task_id !== input.taskId
    )
      throw new RequestProblem(
        409,
        "INVALID_DECISION",
        "推薦已過期或與所選任務不一致，請重新整理",
      );

    const task = snapshot.tasks.find((item) => item.id === input.taskId);
    const candidate = decide(snapshot).candidates.find(
      (item) => item.taskId === input.taskId,
    );
    if (!task || !candidate?.eligible)
      throw new RequestProblem(
        409,
        "TASK_NOT_ELIGIBLE",
        "這項任務目前不符合開始條件，請重新整理",
        { eligibilityReasons: candidate?.eligibilityReasons ?? [] },
      );
    if (!task.allowedDevices.includes(input.deviceType))
      throw new RequestProblem(
        409,
        "DEVICE_NOT_ALLOWED",
        "這項工作未允許在目前裝置執行",
      );

    if (snapshot.runtimeAvailability?.state !== "available")
      throw new RequestProblem(
        409,
        "CALENDAR_BUSY",
        "日曆顯示目前沒有可工作的空檔",
        { availability: snapshot.runtimeAvailability },
      );
    const suggestedMinutes = Math.max(
      1,
      Math.min(
        45,
        task.remainingMin ?? 30,
        snapshot.runtimeAvailability.availableMinutes,
      ),
    );
    const hash = mutationHash("POST /api/v1/sessions/start", input);
    const response = requireSessionMutation(
      await callMutation(
        authenticated.client,
        "start_work_session",
        {
          p_decision_id: input.decisionId,
          p_task_id: input.taskId,
          p_device_id: input.deviceId,
          p_device_type: input.deviceType,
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
      throw new RequestProblem(
        503,
        "DATABASE_UNAVAILABLE",
        "資料服務回傳了無法辨識的工作階段",
      );
    return apiSuccess(
      {
        created: response.created === true,
        requiresTakeover: response.requiresTakeover === true,
        session: await loadSessionView(
          authenticated.client,
          session.id,
          input.deviceId,
        ),
      },
      {
        status: response.created === true ? 201 : 200,
        requestId: currentRequestId,
      },
    );
  });
}
