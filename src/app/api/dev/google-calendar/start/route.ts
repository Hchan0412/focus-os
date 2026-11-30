import { randomBytes } from "node:crypto";
import type { NextRequest } from "next/server";
import { requireOwner } from "@/server/auth/session";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  googleCalendarPocEnabled,
  googleOAuthConfig,
} from "@/server/calendar/google-calendar";
import {
  googlePocEncryptionAvailable,
  sealGooglePocOAuthState,
} from "@/server/calendar/google-poc-crypto";
import { saveOAuthTransaction } from "@/server/calendar/google-poc-store";

const POC_PATH = "/dev/google-calendar-poc";

export async function GET(request: NextRequest) {
  if (!googleCalendarPocEnabled())
    return Response.json(
      { error: "poc_disabled" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    );
  const config = googleOAuthConfig();
  if (!config) {
    const url = new URL(POC_PATH, request.nextUrl.origin);
    url.searchParams.set("status", "configuration");
    return Response.redirect(url, 302);
  }
  const { user } = await requireOwner({ allowUnconfirmed: true });
  const { verifier, challenge } = createPkcePair(randomBytes);
  const transaction = {
    userId: user.id,
    codeVerifier: verifier,
    expiresAtMs: Date.now() + 10 * 60 * 1000,
  };
  const encryptedState = googlePocEncryptionAvailable()
    ? sealGooglePocOAuthState(transaction)
    : null;
  const state = encryptedState;
  if (!state) {
    const randomState = randomBytes(32).toString("base64url");
    saveOAuthTransaction(randomState, transaction);
    return Response.redirect(
      buildGoogleAuthorizationUrl(config, randomState, challenge),
      302,
    );
  }
  return Response.redirect(
    buildGoogleAuthorizationUrl(config, state, challenge),
    302,
  );
}
