// Provision disposable users only in the running local Supabase project.
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
async function createUser(attempt = 0) {
  const email = `dev002-${randomUUID()}@example.test`;
  const { data, error } = await admin.auth.admin
    .createUser({
      email,
      password,
      email_confirm: true,
    })
    .catch((cause) => ({ data: { user: null }, error: cause }));
  if (error) {
    if (attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      return createUser(attempt + 1);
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
    (argument) => !argument.includes("account-delete.spec.ts"),
  );
  const shouldRunGeneral = requested.length === 0 || generalArgs.length > 0;
  const shouldRunAccountDeletion =
    requested.length === 0 ||
    requested.some((argument) => argument.includes("account-delete.spec.ts"));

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
          NEXT_PUBLIC_SUPABASE_URL: url.origin,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
            local.PUBLISHABLE_KEY || local.ANON_KEY,
          SUPABASE_SECRET_KEY: local.SECRET_KEY || local.SERVICE_ROLE_KEY,
          E2E_PORT: port,
          FOCUS_OWNER_ID: deleteOwner.id,
          E2E_OWNER_ID: deleteOwner.id,
          E2E_OWNER_EMAIL: deleteOwner.email,
          E2E_PASSWORD: password,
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
} finally {
  for (const id of ids) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error && !error.message.toLowerCase().includes("not found")) {
      console.error("Failed to remove a temporary test account");
      process.exitCode = 1;
    }
  }
}
