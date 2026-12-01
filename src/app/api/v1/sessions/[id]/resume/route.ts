import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { sessionAction } from "@/contracts/session";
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
import { callMutation } from "@/server/repositories/mutations";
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
    const input = parseInput(sessionAction, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(
      `POST /api/v1/sessions/${sessionId}/resume`,
      input,
    );
    const response = requireSessionMutation(
      await callMutation(
        authenticated.client,
        "resume_work_session",
        {
          p_session_id: sessionId,
          p_expected_version: input.expectedVersion,
          p_device_id: input.deviceId,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    if (response.ok !== true)
      throw new RequestProblem(503, "DATABASE_UNAVAILABLE", "未能恢復工作階段");
    return apiSuccess(
      {
        session: await loadSessionView(
          authenticated.client,
          sessionId,
          input.deviceId,
        ),
      },
      { requestId: currentRequestId },
    );
  });
}
