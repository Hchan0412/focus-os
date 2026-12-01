import type { NextRequest } from "next/server";
import { handleApi } from "@/lib/api/handler";
import { requireSameOrigin } from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { disconnectGoogleCalendar } from "@/server/calendar/google-calendar-service";

export async function DELETE(request: NextRequest) {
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
    const status = await disconnectGoogleCalendar(authenticated.client);
    return apiSuccess(status, { requestId: currentRequestId });
  });
}
