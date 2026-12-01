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

const admin = createClient(
  url.href,
  local.SECRET_KEY || local.SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const password = randomUUID();
const userIds = [];

async function createUser(prefix) {
  const { data, error } = await admin.auth.admin.createUser({
    email: `${prefix}-${randomUUID()}@example.test`,
    password,
    email_confirm: true,
    user_metadata: { timezone: "Asia/Hong_Kong" },
  });
  assert.equal(error, null);
  userIds.push(data.user.id);
  return data.user;
}

async function authenticatedClient(email) {
  const client = createClient(
    url.href,
    local.PUBLISHABLE_KEY || local.ANON_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.equal(error, null);
  return client;
}

function metadata(source = "deterministic") {
  return {
    requested: source === "ai",
    used: source === "ai",
    model: source === "ai" ? "deepseek-flash" : null,
    promptVersion: source === "ai" ? "dev013-parse-v1" : null,
    latencyMs: source === "ai" ? 120 : null,
    usage:
      source === "ai"
        ? { inputTokens: 80, outputTokens: 20, totalTokens: 100 }
        : null,
    fallbackReason: source === "ai" ? null : "AI 關閉，使用本地解析。",
  };
}

function parsedDraft() {
  return {
    schemaVersion: 1,
    title: "提交測試報告",
    description: null,
    category: "學業",
    kind: "work",
    commitmentDraft: "unaccepted",
    deadlineKind: "hard",
    deadlineLocalDate: "2026-12-11",
    targetDate: null,
    originalEstimateMin: 120,
    dateEvidence: "下星期五",
    assumptions: ["請確認這是你真正不可移動的期限。"],
    source: "deterministic",
    ai: metadata(),
  };
}

const owner = await createUser("dev012-owner");
const other = await createUser("dev012-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-012-014 saves an editable draft and isolates AI usage", async () => {
  const inbox = await ownerClient
    .from("inbox_items")
    .insert({
      user_id: owner.id,
      raw_text: "下星期五交測試報告，預計 2 小時",
      kind: "unsorted",
      client_mutation_id: randomUUID(),
    })
    .select("id, version")
    .single();
  assert.equal(inbox.error, null);

  const draft = parsedDraft();
  const mutationId = randomUUID();
  const hash = "a".repeat(64);
  const parsed = await ownerClient.rpc("save_inbox_parse_draft_versioned", {
    p_inbox_id: inbox.data.id,
    p_expected_version: inbox.data.version,
    p_kind: draft.kind,
    p_parsed_draft: draft,
    p_mutation_id: mutationId,
    p_request_hash: hash,
  });
  assert.equal(parsed.error, null);
  assert.equal(parsed.data.status, "parsed");
  assert.equal(parsed.data.kind, "work");
  assert.equal(parsed.data.parsed_draft.deadline_local_date, undefined);
  assert.equal(parsed.data.parsed_draft.deadlineLocalDate, "2026-12-11");

  const replay = await ownerClient.rpc("save_inbox_parse_draft_versioned", {
    p_inbox_id: inbox.data.id,
    p_expected_version: inbox.data.version,
    p_kind: draft.kind,
    p_parsed_draft: draft,
    p_mutation_id: mutationId,
    p_request_hash: hash,
  });
  assert.equal(replay.error, null);
  assert.deepEqual(replay.data, parsed.data);

  const hidden = await otherClient
    .from("inbox_items")
    .select("id")
    .eq("id", inbox.data.id);
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);

  const confirmed = await ownerClient.rpc("confirm_inbox_item_as_task", {
    p_inbox_id: inbox.data.id,
    p_expected_version: parsed.data.version,
    p_mutation_id: randomUUID(),
    p_request_hash: "b".repeat(64),
    p_task: {
      title: "提交測試報告",
      description: null,
      category: "學業",
      status: "inbox",
      commitment: "unaccepted",
      deadline_kind: "hard",
      deadline_at: null,
      deadline_local_date: "2026-12-11",
      deadline_timezone: "Asia/Hong_Kong",
      target_date: null,
      original_estimate_min: 120,
      adjusted_estimate_min: 180,
      remaining_min: 120,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    },
  });
  assert.equal(confirmed.error, null);
  const savedTask = await ownerClient
    .from("tasks")
    .select(
      "title, commitment, deadline_kind, deadline_local_date, deadline_timezone, target_date, original_estimate_min",
    )
    .eq("id", confirmed.data.task.id)
    .single();
  assert.equal(savedTask.error, null);
  assert.deepEqual(savedTask.data, {
    title: "提交測試報告",
    commitment: "unaccepted",
    deadline_kind: "hard",
    deadline_local_date: "2026-12-11",
    deadline_timezone: "Asia/Hong_Kong",
    target_date: null,
    original_estimate_min: 120,
  });

  const firstReservation = await ownerClient.rpc("reserve_ai_usage", {
    p_request_id: randomUUID(),
    p_operation: "parseTask",
    p_model: "deepseek-flash",
    p_prompt_version: "dev013-parse-v1",
    p_local_date: "2026-12-20",
    p_reserved_tokens: 80,
    p_daily_token_limit: 100,
    p_rate_limit_per_minute: 10,
  });
  assert.equal(firstReservation.error, null);
  assert.equal(firstReservation.data.ok, true);

  const overLimit = await ownerClient.rpc("reserve_ai_usage", {
    p_request_id: randomUUID(),
    p_operation: "recommend",
    p_model: "deepseek-flash",
    p_prompt_version: "dev014-recommend-v1",
    p_local_date: "2026-12-20",
    p_reserved_tokens: 30,
    p_daily_token_limit: 100,
    p_rate_limit_per_minute: 10,
  });
  assert.equal(overLimit.error, null);
  assert.equal(overLimit.data.ok, false);
  assert.equal(overLimit.data.code, "AI_DAILY_LIMIT");

  const finished = await ownerClient.rpc("finish_ai_usage", {
    p_request_id: firstReservation.data.requestId,
    p_status: "completed",
    p_input_tokens: 30,
    p_output_tokens: 20,
    p_latency_ms: 900,
    p_fallback_reason: null,
    p_decision_id: null,
  });
  assert.equal(finished.error, null);
  assert.equal(finished.data.ok, true);

  const afterActualUsage = await ownerClient.rpc("reserve_ai_usage", {
    p_request_id: randomUUID(),
    p_operation: "decompose",
    p_model: "deepseek-flash",
    p_prompt_version: "dev014-decompose-v1",
    p_local_date: "2026-12-20",
    p_reserved_tokens: 40,
    p_daily_token_limit: 100,
    p_rate_limit_per_minute: 10,
  });
  assert.equal(afterActualUsage.error, null);
  assert.equal(afterActualUsage.data.ok, true);

  const otherUsage = await otherClient
    .from("ai_usage_events")
    .select("id")
    .eq("user_id", owner.id);
  assert.equal(otherUsage.error, null);
  assert.deepEqual(otherUsage.data, []);

  const focusTask = await ownerClient
    .from("tasks")
    .insert({
      user_id: owner.id,
      title: "Focus outcome task",
      status: "ready",
      commitment: "personal",
      deadline_kind: "none",
      remaining_min: 30,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    })
    .select("id, version")
    .single();
  assert.equal(focusTask.error, null);

  const progressMutation = randomUUID();
  const progressHash = "c".repeat(64);
  const progress = await ownerClient.rpc("record_focus_outcome", {
    p_task_id: focusTask.data.id,
    p_completed: false,
    p_progress_note: "已完成報告大綱",
    p_mutation_id: progressMutation,
    p_request_hash: progressHash,
  });
  assert.equal(progress.error, null);
  assert.equal(progress.data.task.status, "ready");
  assert.equal(progress.data.progressNote.note, "已完成報告大綱");

  const progressReplay = await ownerClient.rpc("record_focus_outcome", {
    p_task_id: focusTask.data.id,
    p_completed: false,
    p_progress_note: "已完成報告大綱",
    p_mutation_id: progressMutation,
    p_request_hash: progressHash,
  });
  assert.equal(progressReplay.error, null);
  assert.deepEqual(progressReplay.data, progress.data);

  const completed = await ownerClient.rpc("record_focus_outcome", {
    p_task_id: focusTask.data.id,
    p_completed: true,
    p_progress_note: null,
    p_mutation_id: randomUUID(),
    p_request_hash: "d".repeat(64),
  });
  assert.equal(completed.error, null);
  assert.equal(completed.data.task.status, "completed");
  assert.equal(completed.data.task.remaining_min, 0);

  const notes = await ownerClient
    .from("task_progress_notes")
    .select("task_id, note")
    .eq("task_id", focusTask.data.id);
  assert.equal(notes.error, null);
  assert.deepEqual(notes.data, [
    { task_id: focusTask.data.id, note: "已完成報告大綱" },
  ]);

  const hiddenNotes = await otherClient
    .from("task_progress_notes")
    .select("id")
    .eq("task_id", focusTask.data.id);
  assert.equal(hiddenNotes.error, null);
  assert.deepEqual(hiddenNotes.data, []);
});
