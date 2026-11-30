import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { inboxUpdate } from "@/contracts/domain";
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
import {
  callMutation,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { inboxDto } from "@/server/repositories/rows";

type InboxRouteContext = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, context: InboxRouteContext) {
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
    const input = parseInput(inboxUpdate, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`PATCH /api/v1/inbox/${inboxId}`, input);
    const updated = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "update_inbox_item_versioned",
        {
          p_inbox_id: inboxId,
          p_expected_version: input.expectedVersion,
          p_kind: input.kind,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );

    return apiSuccess(inboxDto(updated), { requestId: currentRequestId });
  });
}
