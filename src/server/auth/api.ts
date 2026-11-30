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
  if (user.id !== process.env.FOCUS_OWNER_ID)
    return {
      ok: false as const,
      status: 403,
      code: "FORBIDDEN",
      message: "此帳戶無權使用 FOCUS OS",
    };

  return { ok: true as const, client, user };
}
