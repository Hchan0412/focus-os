import type { NextRequest } from "next/server";
import { isoDate, mutationId } from "@/contracts/api";
import { availabilityUpsert } from "@/contracts/domain";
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
import { availabilityDto } from "@/server/repositories/rows";

type AvailabilityRouteContext = { params: Promise<{ localDate: string }> };

export async function PUT(
  request: NextRequest,
  context: AvailabilityRouteContext,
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

    const localDate = parseInput(isoDate, (await context.params).localDate);
    const input = parseInput(availabilityUpsert, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`PUT /api/v1/availability/${localDate}`, input);
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "upsert_availability_day",
        {
          p_local_date: localDate,
          p_timezone: input.timezone,
          p_planned_minutes: input.plannedMinutes,
          p_windows: input.windows,
          p_expected_version: input.expectedVersion ?? null,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(availabilityDto(response), {
      requestId: currentRequestId,
    });
  });
}
