// Provision disposable users only in the running local Supabase project.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";

const output = execFileSync(
  "pnpm",
  ["exec", "supabase", "status", "--env", "--agent", "no"],
  {
    encoding: "utf8",
    env: {
      ...process.env,
      AUTH_GOOGLE_LOGIN_CLIENT_ID:
        process.env.AUTH_GOOGLE_LOGIN_CLIENT_ID ?? "test-google-client-id",
      AUTH_GOOGLE_LOGIN_CLIENT_SECRET:
        process.env.AUTH_GOOGLE_LOGIN_CLIENT_SECRET ??
        "test-google-login-client-secret",
      SUPABASE_EXPERIMENTAL_STACK: "1",
      SUPABASE_AGENT: "no",
    },
  },
);
const local = parseEnv(output);
const url = new URL(local.API_URL);
if (
  url.protocol !== "http:" ||
  !["localhost", "127.0.0.1"].includes(url.hostname)
)
  throw new Error("Auth integration tests require a loopback Supabase stack");

const admin = createClient(
  url.href,
  local.SECRET_KEY || local.SERVICE_ROLE_KEY,
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);
const ids = [];
const password = randomUUID();
const reauthSecret = randomBytes(32).toString("base64");
async function createUser(attempt = 0, onboardingCompleted = true) {
  const email = `dev002-${randomUUID()}@example.test`;
  const { data, error } = await admin.auth.admin
    .createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        calendar_onboarding_completed: onboardingCompleted,
      },
    })
    .catch((cause) => ({ data: { user: null }, error: cause }));
  if (error) {
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return createUser(attempt + 1, onboardingCompleted);
    }
    throw error;
  }
  if (!data.user) throw new Error("Temporary user creation returned no user");
  ids.push(data.user.id);
  return data.user;
}
try {
  const owner = await createUser();
  const other = await createUser();
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = String(probe.address().port);
  probe.close();
  await once(probe, "close");
  const requested = process.argv.slice(2);
  const generalArgs = requested.filter(
    (argument) =>
      !argument.includes("account-delete.spec.ts") &&
      !argument.includes("google-login-onboarding.spec.ts"),
  );
  const shouldRunGeneral = requested.length === 0 || generalArgs.length > 0;
  const shouldRunAccountDeletion =
    requested.length === 0 ||
    requested.some((argument) => argument.includes("account-delete.spec.ts"));
  const shouldRunOnboarding =
    requested.length === 0 ||
    requested.some((argument) =>
      argument.includes("google-login-onboarding.spec.ts"),
    );

  if (shouldRunGeneral) {
    const run = spawnSync(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        "--grep-invert",
        "@account-delete",
        ...generalArgs,
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          APP_ORIGIN: `http://127.0.0.1:${port}`,
          NEXT_PUBLIC_SUPABASE_URL: url.origin,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
            local.PUBLISHABLE_KEY || local.ANON_KEY,
          SUPABASE_SECRET_KEY: local.SECRET_KEY || local.SERVICE_ROLE_KEY,
          E2E_PORT: port,
          FOCUS_OWNER_ID: owner.id,
          E2E_OWNER_ID: owner.id,
          E2E_OWNER_EMAIL: owner.email,
          E2E_OTHER_EMAIL: other.email,
          E2E_PASSWORD: password,
          AUTH_GOOGLE_ENABLED: "true",
          AUTH_PASSWORD_FALLBACK_ENABLED: "true",
          AUTH_REAUTH_SECRET: reauthSecret,
          AI_ENABLED: "false",
          AI_DAILY_TOKEN_LIMIT: "50000",
          AI_RATE_LIMIT_PER_MINUTE: "6",
          GOOGLE_CALENDAR_POC_ENABLED: "true",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          GOOGLE_OAUTH_REDIRECT_URI: "",
        },
      },
    );
    if (run.status !== 0) process.exitCode = run.status ?? 1;
  }

  if (shouldRunAccountDeletion) {
    const deleteOwner = await createUser();
    const deletionRun = spawnSync(
      "pnpm",
      ["exec", "playwright", "test", "tests/e2e/account-delete.spec.ts"],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          APP_ORIGIN: `http://127.0.0.1:${port}`,
          NEXT_PUBLIC_SUPABASE_URL: url.origin,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
            local.PUBLISHABLE_KEY || local.ANON_KEY,
          SUPABASE_SECRET_KEY: local.SECRET_KEY || local.SERVICE_ROLE_KEY,
          E2E_PORT: port,
          FOCUS_OWNER_ID: deleteOwner.id,
          E2E_OWNER_ID: deleteOwner.id,
          E2E_OWNER_EMAIL: deleteOwner.email,
          E2E_PASSWORD: password,
          AUTH_GOOGLE_ENABLED: "true",
          AUTH_PASSWORD_FALLBACK_ENABLED: "true",
          AUTH_REAUTH_SECRET: reauthSecret,
          AI_ENABLED: "false",
          GOOGLE_CALENDAR_POC_ENABLED: "false",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          GOOGLE_OAUTH_REDIRECT_URI: "",
        },
      },
    );
    if (deletionRun.status !== 0) process.exitCode = deletionRun.status ?? 1;
  }

  if (shouldRunOnboarding) {
    const onboardingOwner = await createUser(0, false);
    const onboardingRun = spawnSync(
      "pnpm",
      [
        "exec",
        "playwright",
        "test",
        "tests/e2e/google-login-onboarding.spec.ts",
      ],
      {
        stdio: "inherit",
        env: {
          ...process.env,
          APP_ORIGIN: `http://127.0.0.1:${port}`,
          NEXT_PUBLIC_SUPABASE_URL: url.origin,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
            local.PUBLISHABLE_KEY || local.ANON_KEY,
          SUPABASE_SECRET_KEY: local.SECRET_KEY || local.SERVICE_ROLE_KEY,
          E2E_PORT: port,
          FOCUS_OWNER_ID: onboardingOwner.id,
          E2E_OWNER_ID: onboardingOwner.id,
          E2E_OWNER_EMAIL: onboardingOwner.email,
          E2E_PASSWORD: password,
          AUTH_GOOGLE_ENABLED: "true",
          AUTH_PASSWORD_FALLBACK_ENABLED: "true",
          AUTH_REAUTH_SECRET: reauthSecret,
          AI_ENABLED: "false",
          GOOGLE_CALENDAR_POC_ENABLED: "false",
          GOOGLE_CLIENT_ID: "",
          GOOGLE_CLIENT_SECRET: "",
          GOOGLE_OAUTH_REDIRECT_URI: "",
        },
      },
    );
    if (onboardingRun.status !== 0)
      process.exitCode = onboardingRun.status ?? 1;
  }
} finally {
  for (const id of ids) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && !error.message.toLowerCase().includes("not found")) {
      console.error("Failed to remove a temporary test account");
      process.exitCode = 1;
    }
  }
}
