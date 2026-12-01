import type { NextRequest } from "next/server";
import { deviceId } from "@/contracts/session";
import { handleApi } from "@/lib/api/handler";
import { parseInput } from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { activeSessionView } from "@/server/services/sessions";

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
    const rawDeviceId = request.nextUrl.searchParams.get("deviceId");
    const viewerDeviceId = rawDeviceId
      ? parseInput(deviceId, rawDeviceId)
      : undefined;
    return apiSuccess(
      {
        session: await activeSessionView(authenticated.client, viewerDeviceId),
      },
      { requestId: currentRequestId },
    );
  });
}
