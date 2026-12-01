import { headers } from "next/headers";
import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { tradeoffSelection } from "@/contracts/overview";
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
import { databaseProblem } from "@/server/repositories/mutations";
import { deviceFromUserAgent } from "@/server/services/assessments";
import { selectTradeoffOption } from "@/server/services/overview";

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
    const input = parseInput(tradeoffSelection, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const { id } = await params;
    if (id.length === 0 || id.length > 120)
      return apiError(404, "NOT_FOUND", "找不到取捨方案", {
        requestId: currentRequestId,
      });
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const requestHeaders = await headers();
    const proposal = await selectTradeoffOption(authenticated.client, {
      optionId: decodeURIComponent(id),
      expectedSnapshot: input.expectedSnapshot,
      mutationId: key,
      timezone: profile.data.timezone,
      device: deviceFromUserAgent(requestHeaders.get("user-agent")),
    });
    return apiSuccess(proposal, {
      status: 201,
      requestId: currentRequestId,
    });
  });
}
