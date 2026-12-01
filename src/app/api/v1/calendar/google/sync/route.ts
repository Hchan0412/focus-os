import type { NextRequest } from "next/server";
import { calendarSyncRequest } from "@/contracts/calendar-integration";
import { handleApi } from "@/lib/api/handler";
import {
  jsonBody,
  parseInput,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { syncGoogleCalendar } from "@/server/calendar/google-calendar-service";
import { databaseProblem } from "@/server/repositories/mutations";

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
    const input = parseInput(calendarSyncRequest, await jsonBody(request));
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const result = await syncGoogleCalendar(authenticated.client, {
      userId: authenticated.user.id,
      timezone: profile.data.timezone,
      trigger: input.trigger,
    });
    return apiSuccess(result, { requestId: currentRequestId });
  });
}
