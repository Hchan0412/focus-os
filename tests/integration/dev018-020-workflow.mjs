import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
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

function supabaseClient() {
  return createClient(url.href, local.PUBLISHABLE_KEY || local.ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function authenticatedClient(email) {
  const client = supabaseClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  assert.equal(error, null);
  return client;
}

function hash(value) {
  return createHash("sha256").update(value).digest("hex");
}

async function createTask(client, userId, input) {
  const { data, error } = await client
    .from("tasks")
    .insert({
      user_id: userId,
      title: input.title,
      category: input.category ?? null,
      status: input.status ?? "ready",
      commitment: "personal",
      deadline_kind: input.deadline ? "hard" : "none",
      deadline_local_date: input.deadline ?? null,
      deadline_timezone: input.deadline ? "Asia/Hong_Kong" : null,
      original_estimate_min: input.originalEstimateMin ?? null,
      adjusted_estimate_min: input.originalEstimateMin ?? null,
      remaining_min: input.remainingMin ?? 60,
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
      explanation: "DEV-018–020 integration fixture",
      risk_summary: {},
      candidate_summary: {},
      source: "deterministic",
    })
    .select("*")
    .single();
  assert.equal(error, null);
  return data;
}

const owner = await createUser("dev018-owner");
const other = await createUser("dev018-other");
const ownerClient = await authenticatedClient(owner.email);
const otherClient = await authenticatedClient(other.email);
const anonymousClient = supabaseClient();

after(async () => {
  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    assert.equal(error, null);
  }
});

test("DEV-018 persists encrypted Google connection, selected sources and partial sync", async () => {
  const oauthState = randomUUID();
  const stateHash = hash(oauthState);
  const startedState = await ownerClient.rpc("begin_google_oauth_state", {
    p_state_hash: stateHash,
    p_user_id: owner.id,
    p_verifier_ciphertext: "encrypted-verifier",
    p_verifier_iv: "encrypted-iv",
    p_verifier_tag: "encrypted-tag",
    p_key_version: "v1",
    p_expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
  });
  assert.equal(startedState.error, null);

  const completedOAuth = await anonymousClient.rpc(
    "complete_google_oauth_connection",
    {
      p_state_hash: stateHash,
      p_token_ciphertext: "encrypted-refresh-token",
      p_token_iv: "encrypted-refresh-iv",
      p_token_tag: "encrypted-refresh-tag",
      p_key_version: "v1",
      p_granted_scopes: [
        "https://www.googleapis.com/auth/calendar.freebusy",
        "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      ],
      p_sources: [
        {
          externalCalendarId: "primary",
          displayName: "Personal",
          timezone: "Asia/Hong_Kong",
          accessRole: "owner",
          selected: false,
        },
        {
          externalCalendarId: "team@example.test",
          displayName: "Team",
          timezone: "Asia/Hong_Kong",
          accessRole: "reader",
          selected: false,
        },
      ],
    },
  );
  assert.equal(completedOAuth.error, null);
  assert.equal(completedOAuth.data.ok, true);

  const replay = await anonymousClient.rpc("complete_google_oauth_connection", {
    p_state_hash: stateHash,
    p_token_ciphertext: "another-token",
    p_token_iv: "another-iv",
    p_token_tag: "another-tag",
    p_key_version: "v1",
    p_granted_scopes: ["https://www.googleapis.com/auth/calendar.freebusy"],
    p_sources: [],
  });
  assert.match(replay.error?.message ?? "", /INVALID_OAUTH_STATE/);

  const connection = await ownerClient
    .from("calendar_connections")
    .select("*")
    .single();
  assert.equal(connection.error, null);
  assert.notEqual(connection.data.token_ciphertext, "refresh-token");
  const sources = await ownerClient.from("calendar_sources").select("*");
  assert.equal(sources.error, null);
  assert.equal(sources.data.length, 2);
  const sourceIds = sources.data.map((source) => source.id);

  const selected = await ownerClient.rpc(
    "update_google_calendar_sources_versioned",
    {
      p_connection_id: connection.data.id,
      p_selected_source_ids: sourceIds,
      p_expected_version: connection.data.version,
      p_mutation_id: randomUUID(),
      p_request_hash: "a".repeat(64),
    },
  );
  assert.equal(selected.error, null);
  assert.equal(selected.data.ok, true);
  const rotatedToken = await ownerClient.rpc(
    "rotate_google_calendar_refresh_token",
    {
      p_connection_id: connection.data.id,
      p_expected_version: selected.data.connection.version,
      p_token_ciphertext: "rotated-encrypted-refresh",
      p_token_iv: "rotated-encrypted-iv",
      p_token_tag: "rotated-encrypted-tag",
      p_key_version: "v1",
    },
  );
  assert.equal(rotatedToken.error, null);
  assert.equal(rotatedToken.data.ok, true);

  const hidden = await otherClient.from("calendar_connections").select("id");
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);

  const coverageStart = "2026-12-01T00:00:00.000Z";
  const coverageEnd = "2026-12-15T00:00:00.000Z";
  const [run, duplicateRun] = await Promise.all([
    ownerClient.rpc("begin_calendar_sync", {
      p_coverage_start: coverageStart,
      p_coverage_end: coverageEnd,
    }),
    ownerClient.rpc("begin_calendar_sync", {
      p_coverage_start: coverageStart,
      p_coverage_end: coverageEnd,
    }),
  ]);
  assert.equal(run.error, null);
  assert.equal(duplicateRun.error, null);
  assert.equal(
    [run.data.started, duplicateRun.data.started].filter(Boolean).length,
    1,
  );
  const runId = run.data.started ? run.data.runId : duplicateRun.data.runId;

  const primaryId = sources.data.find(
    (source) => source.external_calendar_id === "primary",
  ).id;
  const teamId = sources.data.find(
    (source) => source.external_calendar_id === "team@example.test",
  ).id;
  const completedSync = await ownerClient.rpc("complete_calendar_sync", {
    p_run_id: runId,
    p_status: "partial",
    p_error_code: "notFound",
    p_source_results: [
      {
        sourceId: primaryId,
        status: "success",
        intervals: [
          {
            start: "2026-12-02T01:00:00.000Z",
            end: "2026-12-02T02:00:00.000Z",
          },
        ],
        errorCode: null,
      },
      {
        sourceId: teamId,
        status: "failure",
        intervals: [],
        errorCode: "notFound",
      },
    ],
  });
  assert.equal(completedSync.error, null);
  assert.equal(completedSync.data.run.success_count, 1);
  assert.equal(completedSync.data.run.failure_count, 1);
  const intervals = await ownerClient
    .from("calendar_busy_intervals")
    .select("starts_at, ends_at, all_day");
  assert.equal(intervals.error, null);
  assert.equal(intervals.data.length, 1);
  assert.equal(intervals.data[0].all_day, null);
  const syncedSources = await ownerClient
    .from("calendar_sources")
    .select("id, status, error_code");
  assert.equal(syncedSources.error, null);
  assert.equal(
    syncedSources.data.find((source) => source.id === primaryId).status,
    "healthy",
  );
  assert.equal(
    syncedSources.data.find((source) => source.id === teamId).status,
    "error",
  );
});

test("DEV-019 selection creates a pending action without changing the task", async () => {
  const task = await createTask(ownerClient, owner.id, {
    title: "DEV-019 報告",
    deadline: "2026-12-02",
    remainingMin: 240,
  });
  const options = [
    {
      id: `reduce-scope-${task.id}`,
      kind: "reduce_scope",
      title: "縮減範圍",
      summary: "由使用者確認較小交付",
      affectedTaskIds: [task.id],
      requiredChange: "確認可縮減部分",
      estimatedMinutesSaved: 60,
      currentShortfallMin: 60,
      projectedShortfallMin: 0,
      consequence: "承諾範圍縮小",
      assumptions: ["手動確認"],
      nextAction: "列出可延後範圍",
    },
  ];
  const selected = await ownerClient.rpc("select_tradeoff_option", {
    p_snapshot_hash: "b".repeat(64),
    p_option_id: options[0].id,
    p_options: options,
    p_mutation_id: randomUUID(),
    p_request_hash: "c".repeat(64),
  });
  assert.equal(selected.error, null);
  assert.equal(selected.data.ok, true);
  assert.equal(selected.data.status, "pending_confirmation");
  const unchanged = await ownerClient
    .from("tasks")
    .select("deadline_local_date, remaining_min, status")
    .eq("id", task.id)
    .single();
  assert.equal(unchanged.error, null);
  assert.deepEqual(unchanged.data, {
    deadline_local_date: "2026-12-02",
    remaining_min: 240,
    status: "ready",
  });
  const moved = await ownerClient.rpc("move_tradeoff_proposal_to_inbox", {
    p_proposal_id: selected.data.proposalId,
    p_expected_version: 1,
    p_mutation_id: randomUUID(),
    p_request_hash: "d".repeat(64),
  });
  assert.equal(moved.error, null);
  assert.equal(moved.data.ok, true);
  assert.equal(moved.data.inboxItem.item_type, "tradeoff_follow_up");
  assert.equal(moved.data.inboxItem.attention_status, "open");

  const progressed = await ownerClient.rpc("apply_inbox_followup", {
    p_inbox_id: moved.data.inboxItem.id,
    p_expected_inbox_version: moved.data.inboxItem.version,
    p_expected_task_version: task.version,
    p_task_patch: {
      deadline_kind: "hard",
      deadline_local_date: "2026-12-04",
      deadline_at: null,
      deadline_timezone: "Asia/Hong_Kong",
    },
    p_response_text: "已經跟客戶溝通，同意推遲 2 天交。",
    p_ai_update: {
      source: "deterministic",
      summary: "已把真實期限延後 2 天。",
      changes: ["真實期限延後 2 天"],
      nextQuestion: null,
      ai: {
        requested: false,
        used: false,
        model: null,
        promptVersion: null,
        latencyMs: null,
        fallbackReason: "integration fixture",
      },
    },
    p_next_question: null,
    p_mutation_id: randomUUID(),
    p_request_hash: "e".repeat(64),
  });
  assert.equal(progressed.error, null);
  assert.equal(progressed.data.ok, true);
  assert.equal(progressed.data.inboxItem.attention_status, "applied");
  assert.equal(progressed.data.task.deadline_local_date, "2026-12-04");

  const sourceInbox = await ownerClient
    .from("inbox_items")
    .insert({
      user_id: owner.id,
      raw_text: "客戶報告需要補資料",
      kind: "work",
      status: "confirmed",
      linked_task_id: task.id,
      client_mutation_id: randomUUID(),
    })
    .select("*")
    .single();
  assert.equal(sourceInbox.error, null);
  const questions = [
    {
      field: "estimate",
      question: "這項工作大約需要多少時間？",
    },
    {
      field: "completion",
      question: "完成時具體要交出甚麼？",
    },
  ];
  const clarifications = await ownerClient.rpc("create_task_clarifications", {
    p_source_inbox_id: sourceInbox.data.id,
    p_task_id: task.id,
    p_questions: questions,
  });
  assert.equal(clarifications.error, null);
  assert.equal(clarifications.data.items.length, 2);
  assert.equal(clarifications.data.items[0].item_type, "clarification");
  const replayedClarifications = await ownerClient.rpc(
    "create_task_clarifications",
    {
      p_source_inbox_id: sourceInbox.data.id,
      p_task_id: task.id,
      p_questions: questions,
    },
  );
  assert.equal(replayedClarifications.error, null);
  assert.deepEqual(replayedClarifications.data.items, []);
  const learnedFromAnswer = await ownerClient.rpc("apply_inbox_followup", {
    p_inbox_id: clarifications.data.items[0].id,
    p_expected_inbox_version: clarifications.data.items[0].version,
    p_expected_task_version: progressed.data.task.version,
    p_task_patch: {
      category: "學業",
      commitment: "personal",
      original_estimate_min: 4_320,
      adjusted_estimate_min: 6_480,
      remaining_min: 4_320,
    },
    p_response_text: "這是學校RCM科的Assignment3，我大概需要3天完成",
    p_ai_update: {
      source: "deterministic",
      summary: "已更新學業類別、本人承諾及三日估時。",
      changes: [
        "類別更新為「學業」",
        "承諾更新為「個人承諾」",
        "估時更新為 3 日（4,320 分鐘）",
      ],
      nextQuestion: "請補充實際截止日期。",
      ai: {
        requested: false,
        used: false,
        model: null,
        promptVersion: null,
        latencyMs: null,
        fallbackReason: "integration fixture",
      },
    },
    p_next_question: "請補充實際截止日期。",
    p_mutation_id: randomUUID(),
    p_request_hash: "f".repeat(64),
  });
  assert.equal(learnedFromAnswer.error, null);
  assert.equal(learnedFromAnswer.data.ok, true);
  assert.equal(learnedFromAnswer.data.task.category, "學業");
  assert.equal(learnedFromAnswer.data.task.commitment, "personal");
  assert.equal(learnedFromAnswer.data.task.original_estimate_min, 4_320);
  assert.equal(learnedFromAnswer.data.task.adjusted_estimate_min, 6_480);
  assert.equal(learnedFromAnswer.data.task.remaining_min, 4_320);

  const hidden = await otherClient.from("tradeoff_proposals").select("id");
  assert.equal(hidden.error, null);
  assert.deepEqual(hidden.data, []);
});

test("DEV-020 calibrates from recent reliable samples without rewriting remaining work", async () => {
  const realSamples = [1.5, 1.6, 1.7, 1.8, 1.9];
  const tasks = [];
  for (let index = 0; index < realSamples.length; index += 1) {
    const task = await createTask(ownerClient, owner.id, {
      title: `校準工作 ${index + 1}`,
      category: "工作",
      status: "completed",
      originalEstimateMin: 60,
      remainingMin: 30,
    });
    tasks.push(task);
  }
  const cancelled = await createTask(ownerClient, owner.id, {
    title: "已取消校準樣本",
    category: "工作",
    status: "cancelled",
    originalEstimateMin: 60,
    remainingMin: 30,
  });
  const changed = await createTask(ownerClient, owner.id, {
    title: "範圍變更樣本",
    category: "工作",
    status: "completed",
    originalEstimateMin: 60,
    remainingMin: 30,
  });

  const sessionRows = [];
  for (let index = 0; index < tasks.length; index += 1) {
    const task = tasks[index];
    const decision = await createDecision(
      ownerClient,
      owner.id,
      task.id,
      String(index + 2),
    );
    sessionRows.push({
      task,
      decision,
      actual_active_seconds: Math.round(realSamples[index] * 60 * 60),
    });
  }
  for (const [index, task] of [cancelled, changed].entries()) {
    const decision = await createDecision(
      ownerClient,
      owner.id,
      task.id,
      String(index + 8),
    );
    sessionRows.push({
      task,
      decision,
      actual_active_seconds: 9 * 60 * 60,
    });
  }

  const createdSessions = [];
  for (let index = 0; index < sessionRows.length; index += 1) {
    const row = sessionRows[index];
    const { data, error } = await admin
      .from("work_sessions")
      .insert({
        user_id: owner.id,
        task_id: row.task.id,
        decision_id: row.decision.id,
        device_id: "device-calibration-integration",
        device_type: "mac",
        status: "finished",
        suggested_minutes: 30,
        outcome: "completed",
        remaining_minutes: 0,
        started_at: `2026-11-${String(20 + index).padStart(2, "0")}T09:00:00Z`,
        finished_at: `2026-11-${String(20 + index).padStart(2, "0")}T10:00:00Z`,
        actual_active_seconds: row.actual_active_seconds,
      })
      .select("*")
      .single();
    assert.equal(error, null);
    createdSessions.push(data);
  }

  const { error: feedbackError } = await admin
    .from("work_session_feedback")
    .insert({
      user_id: owner.id,
      session_id: createdSessions.at(-1).id,
      task_id: changed.id,
      action: "estimate_changed",
      remaining_minutes: 90,
      note: "範圍變更，不用於校準",
    });
  assert.equal(feedbackError, null);

  const refreshed = await ownerClient.rpc("refresh_estimation_profiles");
  assert.equal(refreshed.error, null);
  assert.equal(refreshed.data.profiles.length, 1);
  assert.equal(refreshed.data.profiles[0].category, "工作");
  assert.equal(refreshed.data.profiles[0].sample_count, 5);
  assert.equal(Number(refreshed.data.profiles[0].factor), 1.7);

  const remaining = await ownerClient
    .from("tasks")
    .select("remaining_min")
    .in(
      "id",
      tasks.map((task) => task.id),
    );
  assert.equal(remaining.error, null);
  assert.deepEqual(
    remaining.data.map((task) => task.remaining_min),
    [30, 30, 30, 30, 30],
  );
});
