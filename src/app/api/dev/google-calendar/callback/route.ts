import { type NextRequest, NextResponse } from "next/server";
import {
  exchangeGoogleAuthorizationCode,
  googleCalendarPocEnabled,
  googleOAuthConfig,
} from "@/server/calendar/google-calendar";
import {
  GOOGLE_POC_REFRESH_COOKIE,
  googlePocEncryptionAvailable,
  openGooglePocOAuthState,
  sealGooglePocRefreshSession,
} from "@/server/calendar/google-poc-crypto";
import {
  consumeOAuthTransaction,
  savePocToken,
} from "@/server/calendar/google-poc-store";

function redirectStatus(request: NextRequest, status: string) {
  const url = new URL("/dev/google-calendar-poc", request.nextUrl.origin);
  url.searchParams.set("status", status);
  return NextResponse.redirect(url, 302);
}

export async function POST(request: NextRequest) {
  if (!googleCalendarPocEnabled())
    return Response.json(
      { error: "poc_disabled" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  const config = googleOAuthConfig();
  if (!config) return redirectStatus(request, "configuration");
  const contentType = request.headers.get("content-type")?.split(";")[0];
  if (contentType !== "application/x-www-form-urlencoded")
    return redirectStatus(request, "invalid_request");
  const params = await request.formData();
  const stateValue = params.get("state");
  const state = typeof stateValue === "string" ? stateValue : null;
  if (!state) return redirectStatus(request, "state");
  const transaction =
    openGooglePocOAuthState(state) ?? consumeOAuthTransaction(state);
  if (!transaction) return redirectStatus(request, "state");
  if (params.get("error")) return redirectStatus(request, "denied");
  const codeValue = params.get("code");
  const code = typeof codeValue === "string" ? codeValue : null;
  if (!code) return redirectStatus(request, "missing_code");
  try {
    const token = await exchangeGoogleAuthorizationCode(config, {
      code,
      codeVerifier: transaction.codeVerifier,
    });
    const encryptedSession = googlePocEncryptionAvailable()
      ? sealGooglePocRefreshSession({
          userId: transaction.userId,
          refreshToken: token.refreshToken ?? "",
        })
      : null;
    if (encryptedSession) {
      const response = redirectStatus(request, "connected");
      response.cookies.set(GOOGLE_POC_REFRESH_COOKIE, encryptedSession, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: 6 * 24 * 60 * 60,
      });
      return response;
    }
    savePocToken(transaction.userId, token);
    return redirectStatus(request, "connected");
  } catch {
    return redirectStatus(request, "oauth_failed");
  }
}
