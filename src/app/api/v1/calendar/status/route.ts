import { handleApi } from "@/lib/api/handler";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { getGoogleCalendarStatus } from "@/server/calendar/google-calendar-service";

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
    return apiSuccess(await getGoogleCalendarStatus(authenticated.client), {
      requestId: currentRequestId,
    });
  });
}
