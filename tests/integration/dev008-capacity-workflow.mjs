import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";

const status = execFileSync(
  "pnpm",
  ["exec", "supabase", "status", "--env", "--agent", "no"],
  {
    encoding: "utf8",
    env: {
      ...process.env,
      SUPABASE_TELEMETRY_DISABLED: "1",
      SUPABASE_EXPERIMENTAL_STACK: "1",
    },
  },
);
const local = parseEnv(status);
const url = new URL(local.API_URL);
assert.equal(url.protocol, "http:");
assert.ok(["127.0.0.1", "localhost"].includes(url.hostname));

const serviceKey = local.SECRET_KEY || local.SERVICE_ROLE_KEY;
const publishableKey = local.PUBLISHABLE_KEY || local.ANON_KEY;
const admin = createClient(url.href, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const password = randomUUID();
const users = [];

async function createUser(prefix) {
  const { data, error } = await admin.auth.admin.createUser({
    email: `${prefix}-${randomUUID()}@example.test`,
    password,
    email_confirm: true,
    user_metadata: { timezone: "Asia/Hong_Kong" },
  });
  assert.equal(error, null);
  users.push(data.user.id);
  return data.user;
}

async function authenticatedClient(email) {
  const client = createClient(url.href, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.equal(error, null);
  return client;
}

const owner = await createUser("dev008-owner");
const other = await createUser("dev008-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of users) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-008 saves windows and manual busy time idempotently", async () => {
  const mutation = randomUUID();
  const hash = "a".repeat(64);
  const payload = {
    p_local_date: "2026-12-10",
    p_timezone: "Asia/Hong_Kong",
    p_planned_minutes: 240,
    p_windows: [
      {
        startsAt: "2026-12-10T01:00:00Z",
        endsAt: "2026-12-10T04:00:00Z",
      },
      {
        startsAt: "2026-12-10T06:00:00Z",
        endsAt: "2026-12-10T09:00:00Z",
      },
    ],
    p_manual_busy_intervals: [
      {
        startsAt: "2026-12-10T02:00:00Z",
        endsAt: "2026-12-10T02:30:00Z",
        label: "覆診",
      },
    ],
    p_expected_version: null,
    p_mutation_id: mutation,
    p_request_hash: hash,
  };

  const saved = await ownerClient.rpc(
    "save_availability_day_versioned",
    payload,
  );
  assert.equal(saved.error, null);
  assert.equal(saved.data.version, 1);
  assert.equal(saved.data.planned_minutes, 240);
  assert.equal(saved.data.available_windows.length, 2);
  assert.equal(saved.data.manual_busy_intervals[0].label, "覆診");
  assert.equal(saved.data.source, "manual");
  assert.equal(saved.data.confidence, "confirmed");

  const replay = await ownerClient.rpc(
    "save_availability_day_versioned",
    payload,
  );
  assert.equal(replay.error, null);
  assert.equal(replay.data.id, saved.data.id);
  assert.equal(replay.data.version, 1);

  const stale = await ownerClient.rpc("save_availability_day_versioned", {
    ...payload,
    p_mutation_id: randomUUID(),
    p_request_hash: "b".repeat(64),
    p_expected_version: 0,
  });
  assert.equal(stale.error, null);
  assert.equal(stale.data.code, "VERSION_CONFLICT");
  assert.equal(stale.data.latestVersion, 1);

  const hidden = await otherClient
    .from("availability_days")
    .select("id")
    .eq("id", saved.data.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
});

test("DEV-008 distinguishes zero, unknown, invalid and cleared records", async () => {
  const zeroMutation = randomUUID();
  const zero = await ownerClient.rpc("save_availability_day_versioned", {
    p_local_date: "2026-12-11",
    p_timezone: "Asia/Hong_Kong",
    p_planned_minutes: 0,
    p_windows: [],
    p_manual_busy_intervals: [],
    p_expected_version: null,
    p_mutation_id: zeroMutation,
    p_request_hash: "c".repeat(64),
  });
  assert.equal(zero.error, null);
  assert.equal(zero.data.planned_minutes, 0);

  const unknown = await ownerClient
    .from("availability_days")
    .select("id")
    .eq("local_date", "2026-12-12")
    .maybeSingle();
  assert.equal(unknown.error, null);
  assert.equal(unknown.data, null);

  const invalid = await ownerClient.rpc("save_availability_day_versioned", {
    p_local_date: "2026-12-13",
    p_timezone: "Asia/Hong_Kong",
    p_planned_minutes: 120,
    p_windows: [],
    p_manual_busy_intervals: [
      {
        startsAt: "2026-12-13T03:00:00Z",
        endsAt: "2026-12-13T02:00:00Z",
      },
    ],
    p_expected_version: null,
    p_mutation_id: randomUUID(),
    p_request_hash: "d".repeat(64),
  });
  assert.equal(invalid.error?.code, "23514");
  assert.match(invalid.error?.message ?? "", /INVALID_MANUAL_BUSY_INTERVALS/);

  const clearMutation = randomUUID();
  const clearPayload = {
    p_local_date: "2026-12-11",
    p_expected_version: 1,
    p_mutation_id: clearMutation,
    p_request_hash: "e".repeat(64),
  };
  const cleared = await ownerClient.rpc(
    "clear_availability_day_versioned",
    clearPayload,
  );
  assert.equal(cleared.error, null);
  assert.equal(cleared.data.cleared, true);
  assert.equal(cleared.data.localDate, "2026-12-11");

  const clearReplay = await ownerClient.rpc(
    "clear_availability_day_versioned",
    clearPayload,
  );
  assert.equal(clearReplay.error, null);
  assert.deepEqual(clearReplay.data, cleared.data);

  const afterClear = await ownerClient
    .from("availability_days")
    .select("id")
    .eq("local_date", "2026-12-11")
    .maybeSingle();
  assert.equal(afterClear.error, null);
  assert.equal(afterClear.data, null);
});
