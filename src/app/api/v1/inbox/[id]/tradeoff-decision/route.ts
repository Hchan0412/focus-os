import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { inboxTradeoffDecision } from "@/contracts/inbox-followup";
import { handleApi } from "@/lib/api/handler";
import {
  idempotencyKeyHeader,
  jsonBody,
  parseInput,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { decideInboxTradeoff } from "@/server/services/inbox-followups";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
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

    const inboxId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(inboxTradeoffDecision, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const result = await decideInboxTradeoff(authenticated.client, {
      inboxId,
      optionId: input.optionId,
      expectedVersion: input.expectedVersion,
      mutationId: key,
    });
    return apiSuccess(result, { requestId: currentRequestId });
  });
}
