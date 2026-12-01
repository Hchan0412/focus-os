import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { calendarSourceSelection } from "@/contracts/calendar-integration";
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
  getGoogleCalendarStatus,
  refreshGoogleCalendarSourceCatalog,
  updateGoogleCalendarSources,
} from "@/server/calendar/google-calendar-service";

export async function GET(request: NextRequest) {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );
    const refresh = request.nextUrl.searchParams.get("refresh") === "true";
    const status = refresh
      ? await refreshGoogleCalendarSourceCatalog(authenticated.client)
      : await getGoogleCalendarStatus(authenticated.client);
    return apiSuccess(
      {
        connectionId: status.connectionId,
        connectionVersion: status.connectionVersion,
        sources: status.sources,
      },
      { requestId: currentRequestId },
    );
  });
}

export async function PUT(request: NextRequest) {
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
    const input = parseInput(calendarSourceSelection, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const status = await getGoogleCalendarStatus(authenticated.client);
    if (!status.connectionId)
      return apiError(409, "NOT_CONNECTED", "請先連接 Google Calendar", {
        requestId: currentRequestId,
      });
    const requestHash = createHash("sha256")
      .update(
        mutationHash("PUT /api/v1/calendar/google/sources", {
          connectionId: status.connectionId,
          expectedVersion: input.expectedVersion,
          selectedSourceIds: [...input.selectedSourceIds].sort(),
        }),
      )
      .digest("hex");
    const updated = await updateGoogleCalendarSources(authenticated.client, {
      connectionId: status.connectionId,
      expectedVersion: input.expectedVersion,
      selectedSourceIds: input.selectedSourceIds,
      mutationId: key,
      requestHash,
    });
    return apiSuccess(updated, { requestId: currentRequestId });
  });
}
