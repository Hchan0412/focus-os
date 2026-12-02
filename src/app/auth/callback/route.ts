import { cookies } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { timezone } from "@/contracts/auth";
import { accountAccess } from "@/server/auth/access";
import { deleteOwnerAccount } from "@/server/auth/account-deletion";
import { postAuthenticationPath } from "@/server/auth/methods";
import {
  ACCOUNT_REAUTH_COOKIE,
  openAccountReauthIntent,
} from "@/server/auth/reauth";
import { sessionClient } from "@/server/auth/session";

type CallbackIntent = "signin" | "link" | "delete-account";

function callbackIntent(value: string | null): CallbackIntent {
  if (value === "link" || value === "delete-account") return value;
  return "signin";
}

function redirect(request: NextRequest, path: string) {
  return NextResponse.redirect(new URL(path, request.url), 303);
}

function failurePath(intent: CallbackIntent, status: string) {
  if (intent === "link") return `/settings?google=${status}`;
  if (intent === "delete-account")
    return `/settings?account=${status}#data-controls`;
  return `/login?status=${status}`;
}

export async function GET(request: NextRequest) {
  const intent = callbackIntent(request.nextUrl.searchParams.get("intent"));
  const oauthError = request.nextUrl.searchParams.get("error");
  if (oauthError)
    return redirect(
      request,
      failurePath(
        intent,
        oauthError === "access_denied" ? "oauth_denied" : "oauth_failed",
      ),
    );

  const code = request.nextUrl.searchParams.get("code");
  if (!code) return redirect(request, failurePath(intent, "oauth_failed"));

  const client = await sessionClient(true);
  if (!client) return redirect(request, failurePath(intent, "config"));
  const flowId = request.nextUrl.searchParams.get("sb_flow_id");
  const exchanged = await client.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined,
  );
  if (exchanged.error)
    return redirect(request, failurePath(intent, "oauth_failed"));

  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) {
    await client.auth.signOut({ scope: "local" });
    return redirect(request, "/login?status=denied");
  }
  const access = await accountAccess(client, user);
  if (!access.allowed) {
    await client.auth.signOut({ scope: "local" });
    return redirect(
      request,
      access.code === "UNAVAILABLE"
        ? "/login?status=access_unavailable"
        : access.code === "GOOGLE_IDENTITY_REQUIRED"
          ? "/login?status=google_identity_required"
          : "/login?status=invite_required",
    );
  }

  if (intent === "delete-account") {
    const cookieStore = await cookies();
    const sealedIntent = cookieStore.get(ACCOUNT_REAUTH_COOKIE)?.value;
    const reauth = sealedIntent ? openAccountReauthIntent(sealedIntent) : null;
    if (!reauth || reauth.userId !== user.id) {
      await client.auth.signOut({ scope: "local" });
      cookieStore.delete(ACCOUNT_REAUTH_COOKIE);
      return redirect(request, failurePath(intent, "google_reauth_failed"));
    }
    try {
      await deleteOwnerAccount(client);
      cookieStore.delete(ACCOUNT_REAUTH_COOKIE);
      return redirect(request, "/login?status=deleted");
    } catch {
      cookieStore.delete(ACCOUNT_REAUTH_COOKIE);
      return redirect(request, failurePath(intent, "delete_failed"));
    }
  }

  if (intent === "link") {
    const linked = user.identities?.some(
      (identity) => identity.provider === "google",
    );
    return redirect(
      request,
      `/settings?google=${linked ? "linked" : "link_failed"}`,
    );
  }

  const timezoneConfirmed = timezone.safeParse(
    user.user_metadata.timezone,
  ).success;
  return redirect(
    request,
    postAuthenticationPath({
      timezoneConfirmed,
      calendarOnboardingCompleted:
        user.user_metadata.calendar_onboarding_completed === true,
    }),
  );
}
