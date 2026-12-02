import { expect, it } from "vitest";
import { authConfig, timezone } from "../../src/contracts/auth";
import { inviteEmail } from "../../src/contracts/auth-invite";
import {
  authCallbackUrl,
  authMethods,
  postAuthenticationPath,
} from "../../src/server/auth/methods";
import {
  openAccountReauthIntent,
  sealAccountReauthIntent,
} from "../../src/server/auth/reauth";

it("DEV-002 requires an explicit owner ID", () => {
  expect(
    authConfig.safeParse({ url: "http://localhost", key: "test" }).success,
  ).toBe(false);
});

it("DEV-002 accepts IANA zones and rejects offsets and unknown zones", () => {
  for (const value of ["UTC", "Asia/Hong_Kong", "America/New_York"])
    expect(timezone.safeParse(value).success).toBe(true);
  for (const value of ["", null, "+08:00", "Mars/Olympus"])
    expect(timezone.safeParse(value).success).toBe(false);
});

it("DEV-002 accepts the local Supabase endpoint", () => {
  expect(
    authConfig.safeParse({
      url: "http://127.0.0.1:54321",
      key: "test",
      ownerId: crypto.randomUUID(),
    }).success,
  ).toBe(true);
});

it("AUTH-001 keeps Google primary and password fallback explicit", () => {
  expect(authMethods({})).toEqual({ google: false, password: false });
  expect(
    authMethods({
      AUTH_GOOGLE_ENABLED: "true",
      AUTH_PASSWORD_FALLBACK_ENABLED: "false",
    }),
  ).toEqual({ google: true, password: false });
  expect(
    authMethods({
      AUTH_GOOGLE_ENABLED: "true",
      AUTH_PASSWORD_FALLBACK_ENABLED: "true",
    }),
  ).toEqual({ google: true, password: true });
});

it("AUTH-001 routes first login through timezone and optional calendar onboarding", () => {
  expect(
    postAuthenticationPath({
      timezoneConfirmed: false,
      calendarOnboardingCompleted: false,
    }),
  ).toBe("/settings?welcome=1");
  expect(
    postAuthenticationPath({
      timezoneConfirmed: true,
      calendarOnboardingCompleted: false,
    }),
  ).toBe("/onboarding/calendar");
  expect(
    postAuthenticationPath({
      timezoneConfirmed: true,
      calendarOnboardingCompleted: true,
    }),
  ).toBe("/focus");
});

it("AUTH-001 builds internal OAuth callbacks only from APP_ORIGIN", () => {
  expect(
    authCallbackUrl("signin", {
      APP_ORIGIN: "https://focus.example",
    }),
  ).toBe("https://focus.example/auth/callback?intent=signin");
  expect(authCallbackUrl("signin", { APP_ORIGIN: "javascript:alert(1)" })).toBe(
    null,
  );
});

it("AUTH-002 normalizes invitation emails", () => {
  expect(inviteEmail.parse("  Friend@Example.COM ")).toBe("friend@example.com");
  expect(inviteEmail.safeParse("not-an-email").success).toBe(false);
});

it("AUTH-001 seals short-lived account reauthentication intent", () => {
  const env = {
    AUTH_REAUTH_SECRET: Buffer.alloc(32, 7).toString("base64"),
  };
  const userId = crypto.randomUUID();
  const sealed = sealAccountReauthIntent(userId, {
    env,
    now: 1_000,
  });
  expect(sealed).toBeTruthy();
  expect(
    openAccountReauthIntent(sealed ?? "", {
      env,
      now: 2_000,
    }),
  ).toMatchObject({ purpose: "delete-account", userId });
  expect(
    openAccountReauthIntent(sealed ?? "", {
      env,
      now: 1_000 + 10 * 60_000,
    }),
  ).toBeNull();
  const tampered = (sealed ?? "").split(".");
  tampered[1] = `${tampered[1]?.[0] === "A" ? "B" : "A"}${tampered[1]?.slice(1)}`;
  expect(
    openAccountReauthIntent(tampered.join("."), {
      env,
      now: 2_000,
    }),
  ).toBeNull();
});
