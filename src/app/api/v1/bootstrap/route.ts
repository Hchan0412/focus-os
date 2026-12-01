import { handleApi } from "@/lib/api/handler";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { databaseProblem } from "@/server/repositories/mutations";
import { profileDto } from "@/server/repositories/rows";
import { activeSessionView } from "@/server/services/sessions";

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

    const [profileResult, taskCountResult, inboxCountResult, activeSession] =
      await Promise.all([
        authenticated.client.from("profiles").select("*").single(),
        authenticated.client
          .from("tasks")
          .select("id", { count: "exact", head: true })
          .is("archived_at", null),
        authenticated.client
          .from("inbox_items")
          .select("id", { count: "exact", head: true }),
        activeSessionView(authenticated.client),
      ]);
    const error =
      profileResult.error || taskCountResult.error || inboxCountResult.error;
    if (error) throw databaseProblem(error);

    return apiSuccess(
      {
        schemaVersion: 1,
        profile: profileDto(profileResult.data),
        activeSession,
        todayAssessment: null,
        snapshot: {
          activeTaskCount: taskCountResult.count ?? 0,
          inboxCount: inboxCountResult.count ?? 0,
          generatedAt: new Date().toISOString(),
        },
      },
      { requestId: currentRequestId },
    );
  });
}
