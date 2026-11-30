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

async function createUser() {
  const { data, error } = await admin.auth.admin.createUser({
    email: `dev005-${randomUUID()}@example.test`,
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

const owner = await createUser();
const other = await createUser();
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of users) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-005 creates profiles and isolates reads between two accounts", async () => {
  const { data: ownProfile, error: ownError } = await ownerClient
    .from("profiles")
    .select("*")
    .single();
  assert.equal(ownError, null);
  assert.equal(ownProfile.user_id, owner.id);
  assert.equal(ownProfile.timezone, "Asia/Hong_Kong");

  const { data: leakedProfile, error: leakedError } = await ownerClient
    .from("profiles")
    .select("id")
    .eq("user_id", other.id);
  assert.equal(leakedError, null);
  assert.deepEqual(leakedProfile, []);

  const { error: forgedInsert } = await otherClient.from("tasks").insert({
    user_id: owner.id,
    title: "cross-account insert",
  });
  assert.equal(forgedInsert?.code, "42501");
});

test("DEV-005 returns the same inbox result for a replayed request", async () => {
  const mutation = randomUUID();
  const hash = "a".repeat(64);
  const first = await ownerClient.rpc("create_inbox_item", {
    p_mutation_id: mutation,
    p_request_hash: hash,
    p_raw_text: "原文先保存，不能依賴 AI",
    p_kind: "work",
  });
  const replay = await ownerClient.rpc("create_inbox_item", {
    p_mutation_id: mutation,
    p_request_hash: hash,
    p_raw_text: "原文先保存，不能依賴 AI",
    p_kind: "work",
  });
  assert.equal(first.error, null);
  assert.equal(replay.error, null);
  assert.equal(first.data.id, replay.data.id);

  const { count, error: countError } = await ownerClient
    .from("inbox_items")
    .select("id", { count: "exact", head: true })
    .eq("client_mutation_id", mutation);
  assert.equal(countError, null);
  assert.equal(count, 1);

  const conflict = await ownerClient.rpc("create_inbox_item", {
    p_mutation_id: mutation,
    p_request_hash: "b".repeat(64),
    p_raw_text: "不同內容",
    p_kind: "work",
  });
  assert.match(conflict.error?.message ?? "", /IDEMPOTENCY_CONFLICT/);
});

test("DEV-005 rejects stale task versions and hides another account's task", async () => {
  const createMutation = randomUUID();
  const { data: task, error: createError } = await ownerClient.rpc(
    "create_task",
    {
      p_mutation_id: createMutation,
      p_request_hash: "c".repeat(64),
      p_task: {
        title: "版本控制測試",
        status: "ready",
        commitment: "personal",
        deadline_kind: "none",
        original_estimate_min: 30,
        adjusted_estimate_min: 45,
        remaining_min: 45,
        allowed_devices: ["mac", "iphone", "ipad"],
        min_chunk_min: 5,
        interruptible: true,
      },
    },
  );
  assert.equal(createError, null);
  assert.equal(task.version, 1);

  const updateMutation = randomUUID();
  const firstUpdate = await ownerClient.rpc("update_task_versioned", {
    p_task_id: task.id,
    p_expected_version: 1,
    p_mutation_id: updateMutation,
    p_request_hash: "d".repeat(64),
    p_patch: { title: "版本控制測試（已更新）" },
  });
  assert.equal(firstUpdate.error, null);
  assert.equal(firstUpdate.data.version, 2);

  const staleUpdate = await ownerClient.rpc("update_task_versioned", {
    p_task_id: task.id,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "e".repeat(64),
    p_patch: { title: "不應覆寫" },
  });
  assert.equal(staleUpdate.error, null);
  assert.equal(staleUpdate.data.code, "VERSION_CONFLICT");
  assert.equal(staleUpdate.data.latestVersion, 2);

  const replay = await ownerClient.rpc("update_task_versioned", {
    p_task_id: task.id,
    p_expected_version: 1,
    p_mutation_id: updateMutation,
    p_request_hash: "d".repeat(64),
    p_patch: { title: "版本控制測試（已更新）" },
  });
  assert.equal(replay.error, null);
  assert.equal(replay.data.version, 2);

  const { data: hiddenTask, error: hiddenError } = await otherClient
    .from("tasks")
    .select("id")
    .eq("id", task.id);
  assert.equal(hiddenError, null);
  assert.deepEqual(hiddenTask, []);
});

test("DEV-005 preserves zero capacity and blocks dependency cycles", async () => {
  const availabilityMutation = randomUUID();
  const { data: availability, error } = await ownerClient.rpc(
    "upsert_availability_day",
    {
      p_local_date: "2026-12-01",
      p_timezone: "Asia/Hong_Kong",
      p_planned_minutes: 0,
      p_windows: null,
      p_expected_version: null,
      p_mutation_id: availabilityMutation,
      p_request_hash: "f".repeat(64),
    },
  );
  assert.equal(error, null);
  assert.equal(availability.planned_minutes, 0);

  async function task(title, suffix) {
    const { data, error: taskError } = await ownerClient.rpc("create_task", {
      p_mutation_id: randomUUID(),
      p_request_hash: suffix.repeat(64),
      p_task: {
        title,
        status: "ready",
        commitment: "personal",
        deadline_kind: "none",
        allowed_devices: ["mac"],
        min_chunk_min: 5,
        interruptible: true,
      },
    });
    assert.equal(taskError, null);
    return data;
  }

  const first = await task("依賴 A", "1");
  const second = await task("依賴 B", "2");
  const firstDependency = await ownerClient.from("task_dependencies").insert({
    user_id: owner.id,
    task_id: second.id,
    depends_on_task_id: first.id,
  });
  assert.equal(firstDependency.error, null);

  const cycle = await ownerClient.from("task_dependencies").insert({
    user_id: owner.id,
    task_id: first.id,
    depends_on_task_id: second.id,
  });
  assert.equal(cycle.error?.code, "23514");

  const crossUserDependency = await otherClient
    .from("task_dependencies")
    .insert({
      user_id: other.id,
      task_id: first.id,
      depends_on_task_id: first.id,
    });
  assert.ok(crossUserDependency.error);
});
