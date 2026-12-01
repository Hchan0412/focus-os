import type { NextRequest } from "next/server";
import { accountDeleteInput } from "@/contracts/data-control";
import { handleApi } from "@/lib/api/handler";
import {
  jsonBody,
  parseInput,
  RequestProblem,
  requireJson,
  requireSameOrigin,
} from "@/lib/api/request";
import { apiError, apiSuccess } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";
import { disconnectGoogleCalendar } from "@/server/calendar/google-calendar-service";
import { databaseProblem } from "@/server/repositories/mutations";

export async function DELETE(request: NextRequest) {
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
    const input = parseInput(accountDeleteInput, await jsonBody(request));
    if (!authenticated.user.email)
      throw new RequestProblem(
        409,
        "EMAIL_REQUIRED",
        "此帳戶沒有可用電郵，無法重新驗證。",
      );
    const reauthentication = await authenticated.client.auth.signInWithPassword(
      {
        email: authenticated.user.email,
        password: input.password,
      },
    );
    if (reauthentication.error)
      throw new RequestProblem(
        401,
        "REAUTHENTICATION_FAILED",
        "密碼不正確，帳戶尚未刪除。",
      );

    let googleRevocation: "not_connected" | "revoked" = "not_connected";
    try {
      await disconnectGoogleCalendar(authenticated.client, {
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

    const { data, error } = await authenticated.client.rpc(
      "delete_current_account",
    );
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
    await authenticated.client.auth.signOut({ scope: "local" });
    return apiSuccess(
      {
        deleted: true,
        googleRevocation,
        localCache: "client_requested_clear",
        deletedAt: new Date().toISOString(),
      },
      { requestId: currentRequestId },
    );
  });
}
