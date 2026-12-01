import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { tradeoffResolution } from "@/contracts/overview";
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
import { requireSuccessfulMutation } from "@/server/repositories/mutations";
import { resolveTradeoffProposal } from "@/server/services/overview";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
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
    const proposalId = parseInput(resourceId, (await params).id);
    const input = parseInput(tradeoffResolution, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const response = requireSuccessfulMutation(
      await resolveTradeoffProposal(authenticated.client, {
        proposalId,
        expectedVersion: input.expectedVersion,
        action: input.action,
        mutationId: key,
      }),
    );
    return apiSuccess(response, { requestId: currentRequestId });
  });
}
