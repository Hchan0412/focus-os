"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { credentials, timezone } from "@/contracts/auth";
import { inviteEmail, inviteId } from "@/contracts/auth-invite";
import {
  accountDeleteInput,
  accountDeletePhrase,
} from "@/contracts/data-control";
import { accountAccess } from "./access";
import { deleteOwnerAccount } from "./account-deletion";
import { accountAdminClient } from "./admin";
import {
  authCallbackUrl,
  authMethods,
  postAuthenticationPath,
} from "./methods";
import {
  ACCOUNT_REAUTH_COOKIE,
  googleReauthenticationConfigured,
  sealAccountReauthIntent,
} from "./reauth";
import { requireOwner, requireUser, sessionClient } from "./session";

function landingPath(user: { user_metadata: Record<string, unknown> }) {
  return postAuthenticationPath({
    timezoneConfirmed: timezone.safeParse(user.user_metadata.timezone).success,
    calendarOnboardingCompleted:
      user.user_metadata.calendar_onboarding_completed === true,
  });
}

export async function signInWithGoogle() {
  if (!authMethods().google) redirect("/login?status=google_disabled");
  const client = await sessionClient(true);
  if (!client) redirect("/login?status=config");
  const callbackUrl = authCallbackUrl("signin");
  if (!callbackUrl) redirect("/login?status=config");
  const { data, error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl,
      queryParams: { prompt: "select_account" },
      skipBrowserRedirect: true,
    },
  });
  if (error || !data.url) redirect("/login?status=oauth_failed");
  redirect(data.url);
}

export async function signIn(form: FormData) {
  if (!authMethods().password) redirect("/login?status=password_disabled");
  const input = credentials.safeParse({
    email: form.get("email"),
    password: form.get("password"),
  });
  if (!input.success) redirect("/login?status=denied");
  const client = await sessionClient(true);
  if (!client) redirect("/login?status=config");
  const { data, error } = await client.auth.signInWithPassword(input.data);
  if (error)
    redirect(
      error.status && error.status < 500
        ? "/login?status=denied"
        : "/login?status=unavailable",
    );
  if (!data.user) {
    await client.auth.signOut({ scope: "local" });
    redirect("/login?status=denied");
  }
  const access = await accountAccess(client, data.user);
  if (!access.allowed) {
    await client.auth.signOut({ scope: "local" });
    redirect(
      access.code === "UNAVAILABLE"
        ? "/login?status=access_unavailable"
        : access.code === "GOOGLE_IDENTITY_REQUIRED"
          ? "/login?status=google_identity_required"
          : "/login?status=invite_required",
    );
  }
  redirect(landingPath(data.user));
}

export async function signOut() {
  const { client } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) redirect("/settings?status=logout");
  redirect("/login");
}

export async function confirmTimezone(form: FormData) {
  const { client, user } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const value = timezone.safeParse(form.get("timezone"));
  if (!value.success) redirect("/settings?status=invalid");
  const { error: profileError } = await client
    .from("profiles")
    .update({ timezone: value.data })
    .eq("user_id", user.id);
  if (profileError) redirect("/settings?status=failed");
  const { error } = await client.auth.updateUser({
    data: { timezone: value.data },
  });
  if (error) redirect("/settings?status=failed");
  redirect(
    postAuthenticationPath({
      timezoneConfirmed: true,
      calendarOnboardingCompleted:
        user.user_metadata.calendar_onboarding_completed === true,
    }),
  );
}

export async function linkGoogleIdentity() {
  if (!authMethods().google) redirect("/settings?google=google_disabled");
  const { client } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const callbackUrl = authCallbackUrl("link");
  if (!callbackUrl) redirect("/settings?google=config");
  const { data, error } = await client.auth.linkIdentity({
    provider: "google",
    options: {
      redirectTo: callbackUrl,
      queryParams: { prompt: "select_account" },
      skipBrowserRedirect: true,
    },
  });
  if (error || !data.url) redirect("/settings?google=link_failed");
  redirect(data.url);
}

export async function completeCalendarOnboarding() {
  const { client } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const { error } = await client.auth.updateUser({
    data: { calendar_onboarding_completed: true },
  });
  if (error) redirect("/onboarding/calendar?calendar=save_failed");
  redirect("/focus");
}

export async function skipCalendarOnboarding() {
  const { client } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const { error } = await client.auth.updateUser({
    data: { calendar_onboarding_completed: true },
  });
  if (error) redirect("/onboarding/calendar?calendar=save_failed");
  redirect("/focus");
}

export async function deleteAccountWithPassword(formData: FormData) {
  if (!authMethods().password)
    redirect("/settings?account=password_disabled#data-controls");
  const input = accountDeleteInput.safeParse({
    password: formData.get("password"),
    confirmation: formData.get("confirmation"),
  });
  if (!input.success)
    redirect("/settings?account=confirmation_invalid#data-controls");
  const { client, user } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  if (!user.email)
    redirect("/settings?account=password_unavailable#data-controls");
  const reauthentication = await client.auth.signInWithPassword({
    email: user.email,
    password: input.data.password,
  });
  if (reauthentication.error)
    redirect("/settings?account=reauth_failed#data-controls");
  try {
    await deleteOwnerAccount(client);
  } catch {
    redirect("/settings?account=delete_failed#data-controls");
  }
  redirect("/login?status=deleted");
}

export async function deleteAccountWithGoogle(formData: FormData) {
  if (!authMethods().google || !googleReauthenticationConfigured())
    redirect("/settings?account=google_disabled#data-controls");
  const confirmation = accountDeletePhrase.safeParse(
    formData.get("confirmation"),
  );
  if (!confirmation.success)
    redirect("/settings?account=confirmation_invalid#data-controls");
  const { client, user } = await requireUser({
    writable: true,
    allowUnconfirmed: true,
  });
  const googleIdentity = user.identities?.some(
    (identity) => identity.provider === "google",
  );
  if (!googleIdentity)
    redirect("/settings?account=google_unlinked#data-controls");
  const callbackUrl = authCallbackUrl("delete-account");
  const sealedIntent = sealAccountReauthIntent(user.id);
  if (!callbackUrl || !sealedIntent)
    redirect("/settings?account=config#data-controls");

  const cookieStore = await cookies();
  cookieStore.set(ACCOUNT_REAUTH_COOKIE, sealedIntent, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.APP_ORIGIN?.startsWith("https://") ?? false,
    maxAge: 10 * 60,
    path: "/",
  });
  const { data, error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: callbackUrl,
      queryParams: { prompt: "select_account" },
      skipBrowserRedirect: true,
    },
  });
  if (error || !data.url) {
    cookieStore.delete(ACCOUNT_REAUTH_COOKIE);
    redirect("/settings?account=google_reauth_start_failed#data-controls");
  }
  redirect(data.url);
}

export async function createAccountInvite(formData: FormData) {
  const { user } = await requireOwner({ allowUnconfirmed: true });
  const parsedEmail = inviteEmail.safeParse(formData.get("email"));
  if (!parsedEmail.success)
    redirect("/settings?invite=invalid#account-invites");
  const admin = accountAdminClient();
  if (!admin) redirect("/settings?invite=unavailable#account-invites");
  const { error } = await admin.from("account_invites").upsert(
    {
      user_id: user.id,
      email: parsedEmail.data,
      status: "pending",
      accepted_user_id: null,
      accepted_at: null,
      revoked_at: null,
    },
    { onConflict: "user_id,email" },
  );
  if (error) redirect("/settings?invite=failed#account-invites");
  redirect("/settings?invite=created#account-invites");
}

export async function revokeAccountInvite(formData: FormData) {
  const { user } = await requireOwner({ allowUnconfirmed: true });
  const parsedId = inviteId.safeParse(formData.get("inviteId"));
  if (!parsedId.success) redirect("/settings?invite=invalid#account-invites");
  const admin = accountAdminClient();
  if (!admin) redirect("/settings?invite=unavailable#account-invites");
  const { error } = await admin
    .from("account_invites")
    .update({
      status: "revoked",
      accepted_user_id: null,
      accepted_at: null,
      revoked_at: new Date().toISOString(),
    })
    .eq("id", parsedId.data)
    .eq("user_id", user.id);
  if (error) redirect("/settings?invite=failed#account-invites");
  redirect("/settings?invite=revoked#account-invites");
}
