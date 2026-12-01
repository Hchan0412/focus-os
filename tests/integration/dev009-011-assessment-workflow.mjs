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

function assessmentArguments({
  localDate,
  snapshotHash,
  mutationId,
  requestHash,
  selectedTaskId,
}) {
  return {
    p_local_date: localDate,
    p_timezone: "Asia/Hong_Kong",
    p_trigger: "daily_open",
    p_snapshot_hash: snapshotHash,
    p_capacity_summary: {
      state: "known",
      availableMinutes: 120,
      source: "manual",
      confidence: "confirmed",
    },
    p_risk_summary: {
      deadlineRisks: [{ taskId: selectedTaskId, risk: "high" }],
    },
    p_candidate_summary: {
      candidates: [{ taskId: selectedTaskId, eligible: true }],
    },
    p_result_kind: "recommendation",
    p_selected_task_id: selectedTaskId,
    p_explanation: "真實期限風險較高，先完成一個小步驟。",
    p_result_payload: {
      kind: "recommendation",
      capacity: {
        state: "known",
        availableMinutes: 120,
        source: "manual",
        confidence: "confirmed",
      },
      deadlineRisks: [{ taskId: selectedTaskId, risk: "high" }],
      candidates: [{ taskId: selectedTaskId, eligible: true }],
      recommendation: {
        taskId: selectedTaskId,
        taskTitle: "測試功課",
        nextAction: "完成第一題",
        suggestedMinutes: 30,
        completionCriteria: "第一題已保存",
        reason: "期限較近",
        nudge: "喂，期限就到，快啲做第一題啦！",
        riskLevel: "high",
        source: "deterministic",
        assumptions: [],
        microActions: [],
      },
    },
    p_source: "deterministic",
    p_expires_at: "2026-12-20T15:59:59.000Z",
    p_mutation_id: mutationId,
    p_request_hash: requestHash,
  };
}

const owner = await createUser("dev011-owner");
const other = await createUser("dev011-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-009–011 shares one daily decision and isolates accounts", async () => {
  const inserted = await ownerClient
    .from("tasks")
    .insert({
      user_id: owner.id,
      title: "測試功課",
      status: "ready",
      commitment: "committed",
      deadline_kind: "hard",
      deadline_local_date: "2026-12-20",
      deadline_timezone: "Asia/Hong_Kong",
      remaining_min: 120,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    })
    .select("id")
    .single();
  assert.equal(inserted.error, null);
  const taskId = inserted.data.id;

  const firstMutation = randomUUID();
  const firstHash = "a".repeat(64);
  const secondMutation = randomUUID();
  const secondHash = "b".repeat(64);
  const [first, second] = await Promise.all([
    ownerClient.rpc(
      "save_daily_assessment",
      assessmentArguments({
        localDate: "2026-12-20",
        snapshotHash: "1".repeat(64),
        mutationId: firstMutation,
        requestHash: firstHash,
        selectedTaskId: taskId,
      }),
    ),
    ownerClient.rpc(
      "save_daily_assessment",
      assessmentArguments({
        localDate: "2026-12-20",
        snapshotHash: "1".repeat(64),
        mutationId: secondMutation,
        requestHash: secondHash,
        selectedTaskId: taskId,
      }),
    ),
  ]);
  assert.equal(first.error, null);
  assert.equal(second.error, null);
  assert.equal(first.data.decision.id, second.data.decision.id);
  assert.equal(first.data.assessment.id, second.data.assessment.id);
  assert.deepEqual(
    [first.data.createdDecision, second.data.createdDecision].sort(),
    [false, true],
  );

  const rows = await ownerClient
    .from("daily_assessments")
    .select("id, decision_id, version")
    .eq("local_date", "2026-12-20");
  assert.equal(rows.error, null);
  assert.equal(rows.data.length, 1);
  assert.equal(rows.data[0].decision_id, first.data.decision.id);

  const replay = await ownerClient.rpc(
    "save_daily_assessment",
    assessmentArguments({
      localDate: "2026-12-20",
      snapshotHash: "1".repeat(64),
      mutationId: firstMutation,
      requestHash: firstHash,
      selectedTaskId: taskId,
    }),
  );
  assert.equal(replay.error, null);
  assert.deepEqual(
    replay.data,
    first.data.createdDecision ? first.data : second.data,
  );

  const changed = await ownerClient.rpc(
    "save_daily_assessment",
    assessmentArguments({
      localDate: "2026-12-20",
      snapshotHash: "2".repeat(64),
      mutationId: randomUUID(),
      requestHash: "c".repeat(64),
      selectedTaskId: taskId,
    }),
  );
  assert.equal(changed.error, null);
  assert.equal(changed.data.createdDecision, true);
  assert.equal(changed.data.assessment.id, first.data.assessment.id);
  assert.notEqual(changed.data.decision.id, first.data.decision.id);

  const updatedRows = await ownerClient
    .from("daily_assessments")
    .select("id, decision_id, version")
    .eq("local_date", "2026-12-20");
  assert.equal(updatedRows.error, null);
  assert.equal(updatedRows.data.length, 1);
  assert.equal(updatedRows.data[0].decision_id, changed.data.decision.id);
  assert.equal(updatedRows.data[0].version, 2);

  const hiddenAssessment = await otherClient
    .from("daily_assessments")
    .select("id")
    .eq("id", changed.data.assessment.id);
  assert.equal(hiddenAssessment.error, null);
  assert.deepEqual(hiddenAssessment.data, []);

  const hiddenDecision = await otherClient
    .from("decisions")
    .select("id")
    .eq("id", changed.data.decision.id);
  assert.equal(hiddenDecision.error, null);
  assert.deepEqual(hiddenDecision.data, []);
});
