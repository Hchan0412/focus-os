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
async function createUser() {
  const email = `dev002-${randomUUID()}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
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
  const run = spawnSync(
    "pnpm",
    ["exec", "playwright", "test", ...process.argv.slice(2)],
    {
      stdio: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: url.origin,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:
          local.PUBLISHABLE_KEY || local.ANON_KEY,
        E2E_PORT: port,
        FOCUS_OWNER_ID: owner.id,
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
  process.exitCode = run.status ?? 1;
} finally {
  for (const id of ids) {
    const { error } = await admin.auth.admin.deleteUser(id);
    if (error) {
      console.error("Failed to remove a temporary test account");
      process.exitCode = 1;
    }
  }
}
