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

const owner = await createUser("dev006-owner");
const other = await createUser("dev006-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of users) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-006 classifies and confirms an inbox item atomically", async () => {
  const createMutation = randomUUID();
  const { data: item, error: createError } = await ownerClient.rpc(
    "create_inbox_item",
    {
      p_mutation_id: createMutation,
      p_request_hash: "1".repeat(64),
      p_raw_text: "星期五前交回圖書館借書",
      p_kind: "unsorted",
    },
  );
  assert.equal(createError, null);
  assert.equal(item.version, 1);

  const classifyMutation = randomUUID();
  const classified = await ownerClient.rpc("update_inbox_item_versioned", {
    p_inbox_id: item.id,
    p_expected_version: 1,
    p_kind: "work",
    p_mutation_id: classifyMutation,
    p_request_hash: "2".repeat(64),
  });
  assert.equal(classified.error, null);
  assert.equal(classified.data.kind, "work");
  assert.equal(classified.data.version, 2);

  const stale = await ownerClient.rpc("update_inbox_item_versioned", {
    p_inbox_id: item.id,
    p_expected_version: 1,
    p_kind: "invitation",
    p_mutation_id: randomUUID(),
    p_request_hash: "3".repeat(64),
  });
  assert.equal(stale.error, null);
  assert.equal(stale.data.code, "VERSION_CONFLICT");
  assert.equal(stale.data.latestVersion, 2);

  const confirmMutation = randomUUID();
  const taskPayload = {
    title: "交回圖書館借書",
    status: "inbox",
    commitment: "unaccepted",
    deadline_kind: "none",
    original_estimate_min: 10,
    adjusted_estimate_min: 15,
    remaining_min: 10,
    allowed_devices: ["mac", "iphone", "ipad"],
    min_chunk_min: 5,
    interruptible: true,
  };
  const confirmed = await ownerClient.rpc("confirm_inbox_item_as_task", {
    p_inbox_id: item.id,
    p_expected_version: 2,
    p_mutation_id: confirmMutation,
    p_request_hash: "4".repeat(64),
    p_task: taskPayload,
  });
  assert.equal(confirmed.error, null);
  assert.equal(confirmed.data.inboxItem.status, "confirmed");
  assert.equal(confirmed.data.inboxItem.linked_task_id, confirmed.data.task.id);
  assert.equal(confirmed.data.task.title, taskPayload.title);

  const replay = await ownerClient.rpc("confirm_inbox_item_as_task", {
    p_inbox_id: item.id,
    p_expected_version: 2,
    p_mutation_id: confirmMutation,
    p_request_hash: "4".repeat(64),
    p_task: taskPayload,
  });
  assert.equal(replay.error, null);
  assert.equal(replay.data.task.id, confirmed.data.task.id);

  const { count, error: countError } = await ownerClient
    .from("tasks")
    .select("id", { count: "exact", head: true });
  assert.equal(countError, null);
  assert.equal(count, 1);

  const { data: leakedItems, error: leakedError } = await otherClient
    .from("inbox_items")
    .select("id")
    .eq("id", item.id);
  assert.equal(leakedError, null);
  assert.deepEqual(leakedItems, []);
  const { data: leakedTasks, error: leakedTaskError } = await otherClient
    .from("tasks")
    .select("id")
    .eq("id", confirmed.data.task.id);
  assert.equal(leakedTaskError, null);
  assert.deepEqual(leakedTasks, []);
});
