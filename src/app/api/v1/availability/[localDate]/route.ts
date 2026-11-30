import type { NextRequest } from "next/server";
import { isoDate, mutationId } from "@/contracts/api";
import { availabilityUpsert } from "@/contracts/domain";
import { formatDateInTimeZone } from "@/domain/availability";
import { handleApi } from "@/lib/api/handler";
import {
  expectedVersionHeader,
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
import {
  callMutation,
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { availabilityDto } from "@/server/repositories/rows";

type AvailabilityRouteContext = { params: Promise<{ localDate: string }> };

type TimedInterval = {
  startsAt: string;
  endsAt: string;
};

function requireIntervalsOnLocalDate(
  localDate: string,
  timezone: string,
  intervals: TimedInterval[] | null | undefined,
) {
  for (const interval of intervals ?? []) {
    if (
      formatDateInTimeZone(new Date(interval.startsAt), timezone) !==
        localDate ||
      formatDateInTimeZone(new Date(interval.endsAt), timezone) !== localDate
    )
      throw new RequestProblem(
        422,
        "AVAILABILITY_OUTSIDE_DATE",
        "可用時段及忙碌區間必須位於所選工作日期當天",
      );
  }
}

export async function GET(
  _request: NextRequest,
  context: AvailabilityRouteContext,
) {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const localDate = parseInput(isoDate, (await context.params).localDate);
    const { data, error } = await authenticated.client
      .from("availability_days")
      .select("*")
      .eq("local_date", localDate)
      .maybeSingle();
    if (error) throw databaseProblem(error);

    return apiSuccess(
      {
        localDate,
        availability: data ? availabilityDto(data) : null,
      },
      { requestId: currentRequestId },
    );
  });
}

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
    requireIntervalsOnLocalDate(localDate, input.timezone, input.windows);
    requireIntervalsOnLocalDate(
      localDate,
      input.timezone,
      input.manualBusyIntervals,
    );
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`PUT /api/v1/availability/${localDate}`, input);
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "save_availability_day_versioned",
        {
          p_local_date: localDate,
          p_timezone: input.timezone,
          p_planned_minutes: input.plannedMinutes,
          p_windows: input.windows,
          p_manual_busy_intervals: input.manualBusyIntervals,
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

export async function DELETE(
  request: NextRequest,
  context: AvailabilityRouteContext,
) {
  return handleApi(async (currentRequestId) => {
    requireSameOrigin(request);
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );

    const localDate = parseInput(isoDate, (await context.params).localDate);
    const expectedVersion = expectedVersionHeader(request);
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const hash = mutationHash(`DELETE /api/v1/availability/${localDate}`, {
      expectedVersion,
    });
    const response = requireSuccessfulMutation(
      await callMutation(
        authenticated.client,
        "clear_availability_day_versioned",
        {
          p_local_date: localDate,
          p_expected_version: expectedVersion,
          p_mutation_id: key,
          p_request_hash: hash,
        },
        key,
        hash,
      ),
    );
    return apiSuccess(
      {
        localDate,
        cleared: response.cleared === true,
        deletedVersion: response.deletedVersion,
      },
      { requestId: currentRequestId },
    );
  });
}
