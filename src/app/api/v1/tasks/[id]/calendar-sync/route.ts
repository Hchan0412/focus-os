import type { NextRequest } from "next/server";
import { mutationId, resourceId } from "@/contracts/api";
import { taskCalendarSyncRequest } from "@/contracts/task-calendar-sync";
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
import { syncTaskToGoogleCalendar } from "@/server/calendar/google-calendar-service";
import { databaseProblem } from "@/server/repositories/mutations";

type TaskRouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: TaskRouteContext) {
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

    const taskId = parseInput(resourceId, (await context.params).id);
    const input = parseInput(taskCalendarSyncRequest, await jsonBody(request));
    const key = parseInput(mutationId, idempotencyKeyHeader(request));
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const requestHash = mutationHash(
      `POST /api/v1/tasks/${taskId}/calendar-sync`,
      input,
    );
    const result = await syncTaskToGoogleCalendar(authenticated.client, {
      taskId,
      expectedVersion: input.expectedVersion,
      mutationId: key,
      requestHash,
      timezone: profile.data.timezone,
    });
    return apiSuccess(result, { requestId: currentRequestId });
  });
}
