import { accountAccess } from "./access";
import { sessionClient } from "./session";

export async function apiUser() {
  const client = await sessionClient(true);
  if (!client)
    return {
      ok: false as const,
      status: 503,
      code: "AUTH_UNAVAILABLE",
      message: "帳戶服務暫時無法使用",
    };

  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    return {
      ok: false as const,
      status: 401,
      code: "UNAUTHENTICATED",
      message: "請先登入",
    };
  const access = await accountAccess(client, user);
  if (!access.allowed)
    return {
      ok: false as const,
      status: access.code === "UNAVAILABLE" ? 503 : 403,
      code:
        access.code === "UNAVAILABLE"
          ? "ACCESS_UNAVAILABLE"
          : access.code === "GOOGLE_IDENTITY_REQUIRED"
            ? "GOOGLE_IDENTITY_REQUIRED"
            : "INVITE_REQUIRED",
      message:
        access.code === "UNAVAILABLE"
          ? "帳戶存取狀態暫時無法確認"
          : access.code === "GOOGLE_IDENTITY_REQUIRED"
            ? "受邀帳戶必須先使用 Google 登入完成啟用"
            : "此帳戶尚未獲邀使用 FOCUS OS",
    };

  return { ok: true as const, client, user, role: access.role };
}
