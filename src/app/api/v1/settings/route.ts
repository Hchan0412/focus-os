import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { profileUpdate } from "@/contracts/domain";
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
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { profileDto, toDatabasePayload } from "@/server/repositories/rows";

export async function GET() {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const { data, error } = await authenticated.client
      .from("profiles")
      .select("*")
      .single();
    if (error) throw databaseProblem(error);
    return apiSuccess(profileDto(data), { requestId: currentRequestId });
  });
}

export async function PATCH(request: NextRequest) {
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

    const input = parseInput(profileUpdate, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const patch = toDatabasePayload(input.patch);
    const hash = mutationHash("PATCH /api/v1/settings", {
      expectedVersion: input.expectedVersion,
      patch,
    });
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "update_profile_versioned",
        {
          p_expected_version: input.expectedVersion,
          p_mutation_id: key,
          p_request_hash: hash,
          p_patch: patch,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(profileDto(response), {
      requestId: currentRequestId,
    });
  });
}
