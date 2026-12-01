import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { sessionFinish } from "@/contracts/session";
import { handleApi } from "@/lib/api/handler";
import {
  idempotencyKeyHeader,
  jsonBody,
  mutationHash,
  parseInput,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { callMutation, databaseProblem } from "@/server/repositories/mutations";
import { taskDto } from "@/server/repositories/rows";
import { refreshEstimationProfiles } from "@/server/services/estimation";
import {
  loadSessionView,
  requireSessionMutation,
} from "@/server/services/sessions";

type SessionRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: SessionRouteContext) {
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
    const sessionId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(sessionFinish, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(
      `POST /api/v1/sessions/${sessionId}/finish`,
      input,
    );
    const existingSession = await authenticated.client
      .from("work_sessions")
      .select("status")
      .eq("id", sessionId)
      .maybeSingle();
    if (existingSession.error) throw databaseProblem(existingSession.error);
    if (existingSession.data?.status === "finished")
      return apiSuccess(
        {
          alreadyFinished: true,
          session: await loadSessionView(
            authenticated.client,
            sessionId,
            input.deviceId,
          ),
          task: null,
        },
        { requestId: currentRequestId },
      );

    let response = await callMutation(
      authenticated.client,
      "finish_work_session",
      {
        p_session_id: sessionId,
        p_expected_version: input.expectedVersion,
        p_device_id: input.deviceId,
        p_outcome: input.outcome,
        p_remaining_minutes: input.remainingMinutes ?? null,
        p_progress_note: input.progressNote,
        p_long_gap_acknowledged: true,
        p_mutation_id: key,
        p_request_hash: hash,
      },
      key,
      hash,
    );
    if (response.ok === false && response.code === "TAKEOVER_REQUIRED") {
      const latest = await authenticated.client
        .from("work_sessions")
        .select("status")
        .eq("id", sessionId)
        .maybeSingle();
      if (latest.error) throw databaseProblem(latest.error);
      if (latest.data?.status === "finished")
        return apiSuccess(
          {
            alreadyFinished: true,
            session: await loadSessionView(
              authenticated.client,
              sessionId,
              input.deviceId,
            ),
            task: null,
          },
          { requestId: currentRequestId },
        );
    }
    response = requireSessionMutation(response);
    if (response.ok === true && response.alreadyFinished !== true) {
      try {
        await refreshEstimationProfiles(authenticated.client);
      } catch {
        // A failed recalculation must not roll back a committed focus outcome.
      }
    }
    return apiSuccess(
      {
        alreadyFinished: response.alreadyFinished === true,
        session: await loadSessionView(
          authenticated.client,
          sessionId,
          input.deviceId,
        ),
        task:
          response.task && typeof response.task === "object"
            ? taskDto(response.task as Record<string, unknown>)
            : null,
      },
      { requestId: currentRequestId },
    );
  });
}
