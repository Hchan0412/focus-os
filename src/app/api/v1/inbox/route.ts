import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { inboxCreate } from "@/contracts/domain";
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
import { callMutation } from "@/server/repositories/mutations";
import { inboxDto } from "@/server/repositories/rows";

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

    const input = parseInput(inboxCreate, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash("POST /api/v1/inbox", input);
    const created = await callMutation(
      authenticated.client,
      "create_inbox_item",
      {
        p_mutation_id: key,
        p_request_hash: hash,
        p_raw_text: input.rawText,
        p_kind: input.kind,
      },
      key,
      hash,
    );

    return apiSuccess(inboxDto(created), {
      status: 201,
      requestId: currentRequestId,
    });
  });
}
