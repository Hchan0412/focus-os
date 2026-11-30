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

async function createTask(client, title, hashCharacter) {
  const { data, error } = await client.rpc("create_task", {
    p_mutation_id: randomUUID(),
    p_request_hash: hashCharacter.repeat(64),
    p_task: {
      title,
      status: "ready",
      commitment: "personal",
      deadline_kind: "none",
      original_estimate_min: 60,
      adjusted_estimate_min: 90,
      remaining_min: 60,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    },
  });
  assert.equal(error, null);
  return data;
}

const owner = await createUser("dev007-owner");
const other = await createUser("dev007-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of users) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-007 edits task details and dependencies atomically", async () => {
  const first = await createTask(ownerClient, "整理專案需求", "1");
  const second = await createTask(ownerClient, "完成資料表設計", "2");
  const otherTask = await createTask(otherClient, "另一個帳戶的任務", "3");

  const mutation = randomUUID();
  const hash = "a".repeat(64);
  const saved = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: first.id,
    p_expected_version: 1,
    p_mutation_id: mutation,
    p_request_hash: hash,
    p_patch: {
      title: "整理並確認專案需求",
      commitment: "committed",
      deadline_kind: "hard",
      deadline_local_date: "2026-12-06",
      deadline_timezone: "Asia/Hong_Kong",
      target_date: "2026-12-04",
      remaining_min: 45,
    },
    p_depends_on_task_ids: [second.id],
  });
  assert.equal(saved.error, null);
  assert.equal(saved.data.version, 2);
  assert.equal(saved.data.commitment, "committed");
  assert.equal(saved.data.deadline_local_date, "2026-12-06");
  assert.equal(saved.data.target_date, "2026-12-04");
  assert.deepEqual(saved.data.dependencyIds, [second.id]);

  const replay = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: first.id,
    p_expected_version: 1,
    p_mutation_id: mutation,
    p_request_hash: hash,
    p_patch: {
      title: "整理並確認專案需求",
      commitment: "committed",
      deadline_kind: "hard",
      deadline_local_date: "2026-12-06",
      deadline_timezone: "Asia/Hong_Kong",
      target_date: "2026-12-04",
      remaining_min: 45,
    },
    p_depends_on_task_ids: [second.id],
  });
  assert.equal(replay.error, null);
  assert.equal(replay.data.version, 2);
  assert.deepEqual(replay.data.dependencyIds, [second.id]);

  const dependencies = await ownerClient
    .from("task_dependencies")
    .select("task_id, depends_on_task_id")
    .eq("task_id", first.id);
  assert.equal(dependencies.error, null);
  assert.equal(dependencies.data.length, 1);
  assert.equal(dependencies.data[0].depends_on_task_id, second.id);

  const stale = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: first.id,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "b".repeat(64),
    p_patch: { title: "不應覆寫" },
    p_depends_on_task_ids: [],
  });
  assert.equal(stale.error, null);
  assert.equal(stale.data.code, "VERSION_CONFLICT");
  assert.equal(stale.data.latestVersion, 2);

  const crossAccount = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: second.id,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "c".repeat(64),
    p_patch: {},
    p_depends_on_task_ids: [otherTask.id],
  });
  assert.equal(crossAccount.error, null);
  assert.equal(crossAccount.data.code, "INVALID_DEPENDENCY");

  const cycle = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: second.id,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "d".repeat(64),
    p_patch: {},
    p_depends_on_task_ids: [first.id],
  });
  assert.equal(cycle.error?.code, "23514");
  assert.match(cycle.error?.message ?? "", /TASK_DEPENDENCY_CYCLE/);

  const secondAfterCycle = await ownerClient
    .from("tasks")
    .select("version")
    .eq("id", second.id)
    .single();
  assert.equal(secondAfterCycle.error, null);
  assert.equal(secondAfterCycle.data.version, 1);
});

test("DEV-007 archives without deleting history or dependencies", async () => {
  const parent = await createTask(ownerClient, "保留歷史的任務", "4");
  const dependency = await createTask(ownerClient, "歷史依賴", "5");
  const archiveKey = randomUUID();
  const archiveHash = "e".repeat(64);

  const saved = await ownerClient.rpc("save_task_management_versioned", {
    p_task_id: parent.id,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "f".repeat(64),
    p_patch: { remaining_min: 20 },
    p_depends_on_task_ids: [dependency.id],
  });
  assert.equal(saved.error, null);
  assert.equal(saved.data.version, 2);

  const archived = await ownerClient.rpc("archive_task_versioned", {
    p_task_id: parent.id,
    p_expected_version: 2,
    p_mutation_id: archiveKey,
    p_request_hash: archiveHash,
  });
  assert.equal(archived.error, null);
  assert.ok(archived.data.archived_at);
  assert.equal(archived.data.id, parent.id);
  assert.equal(archived.data.version, 3);

  const replay = await ownerClient.rpc("archive_task_versioned", {
    p_task_id: parent.id,
    p_expected_version: 2,
    p_mutation_id: archiveKey,
    p_request_hash: archiveHash,
  });
  assert.equal(replay.error, null);
  assert.equal(replay.data.archived_at, archived.data.archived_at);

  const history = await ownerClient
    .from("tasks")
    .select("id, archived_at")
    .eq("id", parent.id)
    .single();
  assert.equal(history.error, null);
  assert.ok(history.data.archived_at);

  const retainedDependency = await ownerClient
    .from("task_dependencies")
    .select("depends_on_task_id")
    .eq("task_id", parent.id);
  assert.equal(retainedDependency.error, null);
  assert.deepEqual(
    retainedDependency.data.map((item) => item.depends_on_task_id),
    [dependency.id],
  );

  const hidden = await otherClient
    .from("tasks")
    .select("id")
    .eq("id", parent.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
});
