import type { NextRequest } from "next/server";
import { resourceId } from "@/contracts/api";
import { deviceId } from "@/contracts/session";
import { handleApi } from "@/lib/api/handler";
import { parseInput } from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { loadSessionView } from "@/server/services/sessions";

type SessionRouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: SessionRouteContext) {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );
    const sessionId = parseInput(resourceId, (await context.params).id);
    const rawDeviceId = request.nextUrl.searchParams.get("deviceId");
    const viewerDeviceId = rawDeviceId
      ? parseInput(deviceId, rawDeviceId)
      : undefined;
    return apiSuccess(
      {
        session: await loadSessionView(
          authenticated.client,
          sessionId,
          viewerDeviceId,
        ),
      },
      { requestId: currentRequestId },
    );
  });
}
