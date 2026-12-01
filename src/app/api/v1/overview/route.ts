import { headers } from "next/headers";
import { handleApi } from "@/lib/api/handler";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { databaseProblem } from "@/server/repositories/mutations";
import { deviceFromUserAgent } from "@/server/services/assessments";
import { buildOverview } from "@/server/services/overview";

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
    const profile = await authenticated.client
      .from("profiles")
      .select("timezone")
      .single();
    if (profile.error) throw databaseProblem(profile.error);
    const requestHeaders = await headers();
    const overview = await buildOverview(authenticated.client, {
      timezone: profile.data.timezone,
      device: deviceFromUserAgent(requestHeaders.get("user-agent")),
    });
    return apiSuccess(overview, { requestId: currentRequestId });
  });
}
