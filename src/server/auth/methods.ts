import { z } from "zod";

const appOriginSchema = z.url({ protocol: /^https?$/ });

export type AuthIntent = "signin" | "link" | "delete-account";

export function authMethods(
  env: Record<string, string | undefined> = process.env,
) {
  return {
    google: env.AUTH_GOOGLE_ENABLED === "true",
    password: env.AUTH_PASSWORD_FALLBACK_ENABLED === "true",
  };
}

export function authCallbackUrl(
  intent: AuthIntent,
  env: Record<string, string | undefined> = process.env,
) {
  const origin = appOriginSchema.safeParse(env.APP_ORIGIN);
  if (!origin.success) return null;
  const callback = new URL("/auth/callback", origin.data);
  callback.searchParams.set("intent", intent);
  return callback.toString();
}

export function postAuthenticationPath(input: {
  timezoneConfirmed: boolean;
  calendarOnboardingCompleted: boolean;
}) {
  if (!input.timezoneConfirmed) return "/settings?welcome=1";
  if (!input.calendarOnboardingCompleted) return "/onboarding/calendar";
  return "/focus";
}
