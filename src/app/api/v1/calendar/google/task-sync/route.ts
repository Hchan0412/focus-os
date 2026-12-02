import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { mutationId } from "@/contracts/api";
import { calendarTaskSyncDestination } from "@/contracts/task-calendar-sync";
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
  updateGoogleTaskCalendarDestination,
} from "@/server/calendar/google-calendar-service";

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

    const input = parseInput(
      calendarTaskSyncDestination,
      await jsonBody(request),
    );
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const status = await getGoogleCalendarStatus(authenticated.client);
    if (!status.connectionId)
      return apiError(409, "NOT_CONNECTED", "請先連接 Google Calendar", {
        requestId: currentRequestId,
      });

    const requestHash = createHash("sha256")
      .update(
        mutationHash("PUT /api/v1/calendar/google/task-sync", {
          connectionId: status.connectionId,
          expectedVersion: input.expectedVersion,
          destinationSourceId: input.destinationSourceId,
        }),
      )
      .digest("hex");
    const updated = await updateGoogleTaskCalendarDestination(
      authenticated.client,
      {
        connectionId: status.connectionId,
        expectedVersion: input.expectedVersion,
        destinationSourceId: input.destinationSourceId,
        mutationId: key,
        requestHash,
      },
    );
    return apiSuccess(updated, { requestId: currentRequestId });
  });
}
