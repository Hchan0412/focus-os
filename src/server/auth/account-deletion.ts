import type { SupabaseClient } from "@supabase/supabase-js";
import { RequestProblem } from "@/lib/api/request";
import { disconnectGoogleCalendar } from "@/server/calendar/google-calendar-service";
import { databaseProblem } from "@/server/repositories/mutations";

export async function deleteOwnerAccount(client: SupabaseClient) {
  let googleRevocation: "not_connected" | "revoked" = "not_connected";
  try {
    await disconnectGoogleCalendar(client, {
      failOnRevocationError: true,
    });
    googleRevocation = "revoked";
  } catch (error) {
    if (
      error instanceof RequestProblem &&
      error.code === "NOT_FOUND" &&
      error.message.includes("Google Calendar")
    ) {
      googleRevocation = "not_connected";
    } else {
      throw error;
    }
  }

  const { data, error } = await client.rpc("delete_current_account");
  if (error) throw databaseProblem(error);
  if (
    !data ||
    typeof data !== "object" ||
    data.ok !== true ||
    data.deleted !== true
  )
    throw new RequestProblem(
      409,
      "ACCOUNT_DELETE_FAILED",
      "帳戶資料未能完成刪除，請重新登入後再試。",
    );

  await client.auth.signOut({ scope: "local" });
  return {
    deleted: true as const,
    googleRevocation,
    localCache: "client_requested_clear" as const,
    deletedAt: new Date().toISOString(),
  };
}
