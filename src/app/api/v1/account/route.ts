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
import { deleteOwnerAccount } from "@/server/auth/account-deletion";
import { apiUser } from "@/server/auth/api";
import { authMethods } from "@/server/auth/methods";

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
    if (!authMethods().password)
      throw new RequestProblem(
        403,
        "PASSWORD_REAUTH_DISABLED",
        "此環境不提供密碼重新驗證",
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

    return apiSuccess(await deleteOwnerAccount(authenticated.client), {
      requestId: currentRequestId,
    });
  });
}
