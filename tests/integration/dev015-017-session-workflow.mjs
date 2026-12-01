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

async function createTask(client, userId, title, remainingMin = 45) {
  const { data, error } = await client
    .from("tasks")
    .insert({
      user_id: userId,
      title,
      status: "ready",
      commitment: "personal",
      deadline_kind: "none",
      remaining_min: remainingMin,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    })
    .select("*")
    .single();
  assert.equal(error, null);
  return data;
}

async function createDecision(client, userId, taskId, suffix) {
  const { data, error } = await client
    .from("decisions")
    .insert({
      user_id: userId,
      trigger: "integration_test",
      snapshot_hash: suffix.repeat(64).slice(0, 64),
      algorithm_version: "dde-1.0.0",
      selected_task_id: taskId,
      result_kind: "recommendation",
      explanation: "測試推薦",
      risk_summary: {},
      candidate_summary: {},
      source: "deterministic",
    })
    .select("*")
    .single();
  assert.equal(error, null);
  return data;
}

function rpcArgs(prefix, extras) {
  return {
    p_mutation_id: randomUUID(),
    p_request_hash: prefix.repeat(64).slice(0, 64),
    ...extras,
  };
}

const owner = await createUser("dev015-owner");
const other = await createUser("dev015-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);

after(async () => {
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-015–017 serializes start, records time once, and scopes sessions", async () => {
  const firstTask = await createTask(ownerClient, owner.id, "第一個專注任務");
  const secondTask = await createTask(
    ownerClient,
    owner.id,
    "切換後的任務",
    25,
  );
  const firstDecision = await createDecision(
    ownerClient,
    owner.id,
    firstTask.id,
    "a",
  );
  const secondDecision = await createDecision(
    ownerClient,
    owner.id,
    secondTask.id,
    "b",
  );
  const deviceA = "device-mac-integration-a";
  const deviceB = "device-iphone-integration-b";

  const [startA, startB] = await Promise.all([
    ownerClient.rpc(
      "start_work_session",
      rpcArgs("c", {
        p_decision_id: firstDecision.id,
        p_task_id: firstTask.id,
        p_device_id: deviceA,
        p_device_type: "mac",
        p_suggested_minutes: 5,
      }),
    ),
    ownerClient.rpc(
      "start_work_session",
      rpcArgs("d", {
        p_decision_id: firstDecision.id,
        p_task_id: firstTask.id,
        p_device_id: deviceB,
        p_device_type: "iphone",
        p_suggested_minutes: 5,
      }),
    ),
  ]);
  assert.equal(startA.error, null);
  assert.equal(startB.error, null);
  const sessions = await ownerClient
    .from("work_sessions")
    .select("*")
    .eq("user_id", owner.id);
  assert.equal(sessions.error, null);
  assert.equal(sessions.data.length, 1);
  const session = sessions.data[0];
  const owningDevice =
    startA.data.created && !startB.data.created ? deviceA : deviceB;
  const otherDevice = owningDevice === deviceA ? deviceB : deviceA;
  assert.equal(
    startA.data.requiresTakeover || startB.data.requiresTakeover,
    true,
  );

  const pauseArgs = rpcArgs("e", {
    p_session_id: session.id,
    p_expected_version: session.version,
    p_device_id: owningDevice,
  });
  const paused = await ownerClient.rpc("pause_work_session", pauseArgs);
  assert.equal(paused.error, null);
  assert.equal(paused.data.session.status, "paused");

  const foreignResume = await ownerClient.rpc(
    "resume_work_session",
    rpcArgs("f", {
      p_session_id: session.id,
      p_expected_version: paused.data.session.version,
      p_device_id: otherDevice,
    }),
  );
  assert.equal(foreignResume.error, null);
  assert.equal(foreignResume.data.code, "TAKEOVER_REQUIRED");

  const takeover = await ownerClient.rpc(
    "take_over_work_session",
    rpcArgs("1", {
      p_session_id: session.id,
      p_expected_version: paused.data.session.version,
      p_device_id: otherDevice,
      p_device_type: otherDevice === deviceA ? "mac" : "iphone",
    }),
  );
  assert.equal(takeover.error, null);
  assert.equal(takeover.data.ok, true);
  assert.equal(takeover.data.session.device_id, otherDevice);

  const stalePause = await ownerClient.rpc(
    "pause_work_session",
    rpcArgs("2", {
      p_session_id: session.id,
      p_expected_version: paused.data.session.version,
      p_device_id: owningDevice,
    }),
  );
  assert.equal(stalePause.error, null);
  assert.equal(stalePause.data.code, "TAKEOVER_REQUIRED");

  const resumed = await ownerClient.rpc(
    "resume_work_session",
    rpcArgs("3", {
      p_session_id: session.id,
      p_expected_version: takeover.data.session.version,
      p_device_id: otherDevice,
    }),
  );
  assert.equal(resumed.error, null);
  assert.equal(resumed.data.session.status, "active");

  const feedback = await ownerClient.rpc(
    "record_work_session_feedback",
    rpcArgs("4", {
      p_session_id: session.id,
      p_expected_version: resumed.data.session.version,
      p_device_id: otherDevice,
      p_action: "estimate_changed",
      p_remaining_minutes: 30,
      p_note: "範圍比預期大",
    }),
  );
  assert.equal(feedback.error, null);
  assert.equal(feedback.data.ok, true);

  const finishArgs = rpcArgs("5", {
    p_session_id: session.id,
    p_expected_version: feedback.data.session.version,
    p_device_id: otherDevice,
    p_outcome: "partially_completed",
    p_remaining_minutes: 20,
    p_progress_note: "已完成大綱",
    p_long_gap_acknowledged: false,
  });
  const finished = await ownerClient.rpc("finish_work_session", finishArgs);
  assert.equal(finished.error, null);
  assert.equal(finished.data.session.status, "finished");
  assert.equal(finished.data.task.status, "ready");
  assert.equal(finished.data.task.remaining_min, 20);
  assert.ok(finished.data.session.actual_active_seconds >= 0);

  const replay = await ownerClient.rpc("finish_work_session", finishArgs);
  assert.equal(replay.error, null);
  assert.deepEqual(replay.data, finished.data);
  const finishedCount = await ownerClient
    .from("work_sessions")
    .select("id", { count: "exact" })
    .eq("id", session.id)
    .eq("status", "finished");
  assert.equal(finishedCount.count, 1);

  const hiddenSessions = await otherClient
    .from("work_sessions")
    .select("id")
    .eq("user_id", owner.id);
  assert.equal(hiddenSessions.error, null);
  assert.deepEqual(hiddenSessions.data, []);

  const switchSource = await ownerClient.rpc(
    "start_work_session",
    rpcArgs("6", {
      p_decision_id: secondDecision.id,
      p_task_id: secondTask.id,
      p_device_id: otherDevice,
      p_device_type: otherDevice === deviceA ? "mac" : "iphone",
      p_suggested_minutes: 5,
    }),
  );
  assert.equal(switchSource.error, null);
  assert.equal(switchSource.data.ok, true);

  const switched = await ownerClient.rpc(
    "switch_work_session",
    rpcArgs("7", {
      p_session_id: switchSource.data.session.id,
      p_expected_version: switchSource.data.session.version,
      p_device_id: otherDevice,
      p_to_task_id: firstTask.id,
      p_to_decision_id: firstDecision.id,
      p_reason_code: "urgent",
      p_note: "先處理較急的工作",
      p_remaining_minutes: 35,
      p_suggested_minutes: 5,
    }),
  );
  assert.equal(switched.error, null);
  assert.equal(switched.data.previousSession.outcome, "switched");
  assert.equal(switched.data.session.status, "active");
  assert.notEqual(switched.data.session.id, switchSource.data.session.id);

  const switchEvents = await ownerClient
    .from("work_session_feedback")
    .select("action, reason_code, to_task_id")
    .eq("session_id", switchSource.data.session.id)
    .eq("action", "switched");
  assert.equal(switchEvents.error, null);
  assert.deepEqual(switchEvents.data, [
    {
      action: "switched",
      reason_code: "urgent",
      to_task_id: firstTask.id,
    },
  ]);

  await admin
    .from("work_session_intervals")
    .update({
      started_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    })
    .eq("session_id", switched.data.session.id)
    .is("ended_at", null);
  const longFinishArgs = rpcArgs("8", {
    p_session_id: switched.data.session.id,
    p_expected_version: switched.data.session.version,
    p_device_id: otherDevice,
    p_outcome: "completed",
    p_remaining_minutes: null,
    p_progress_note: null,
    p_long_gap_acknowledged: false,
  });
  const longIntervalFinish = await ownerClient.rpc(
    "finish_work_session",
    longFinishArgs,
  );
  assert.equal(longIntervalFinish.error, null);
  assert.equal(longIntervalFinish.data.session.status, "finished");
  assert.equal(longIntervalFinish.data.session.long_gap_acknowledged, true);
  assert.ok(longIntervalFinish.data.session.actual_active_seconds >= 10_800);
});
