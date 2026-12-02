import { expect, type Page, test } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/(focus|settings)(?:\?.*)?$/);
  if (page.url().includes("/settings")) {
    await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
    await page.getByRole("button", { name: "確認時區" }).click();
    await page.waitForURL(/\/focus$/);
  }
}

function snapshotHash() {
  return crypto.randomUUID().replaceAll("-", "").repeat(2).slice(0, 64);
}

async function seedCompletedWork(
  admin: SupabaseClient,
  input: {
    userId: string;
    title: string;
    completedDaysAgo: number;
    durationMinutes: number;
  },
) {
  const completedAt = new Date(
    Date.now() - input.completedDaysAgo * 24 * 60 * 60 * 1000,
  ).toISOString();
  const taskResult = await admin
    .from("tasks")
    .insert({
      user_id: input.userId,
      title: input.title,
      category: "統計驗收",
      status: "completed",
      commitment: "personal",
      deadline_kind: "none",
      remaining_min: 0,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    })
    .select("id")
    .single();
  expect(taskResult.error).toBeNull();
  expect(taskResult.data?.id).toBeTruthy();
  const taskId = taskResult.data?.id ?? "";

  const completionTimeResult = await admin
    .from("tasks")
    .update({ completed_at: completedAt })
    .eq("id", taskId);
  expect(completionTimeResult.error).toBeNull();

  const decisionResult = await admin
    .from("decisions")
    .insert({
      user_id: input.userId,
      trigger: "statistics_e2e",
      snapshot_hash: snapshotHash(),
      algorithm_version: "dde-1.0.0",
      selected_task_id: taskId,
      result_kind: "recommendation",
      explanation: "統計驗收工作",
      risk_summary: {},
      candidate_summary: {},
      source: "deterministic",
    })
    .select("id")
    .single();
  expect(decisionResult.error).toBeNull();

  const sessionResult = await admin.from("work_sessions").insert({
    user_id: input.userId,
    task_id: taskId,
    decision_id: decisionResult.data?.id,
    device_id: `stats-${crypto.randomUUID()}`,
    device_type: "mac",
    status: "finished",
    suggested_minutes: input.durationMinutes,
    outcome: "completed",
    remaining_minutes: 0,
    started_at: new Date(
      new Date(completedAt).getTime() - input.durationMinutes * 60 * 1000,
    ).toISOString(),
    finished_at: completedAt,
    actual_active_seconds: input.durationMinutes * 60,
    long_gap_acknowledged: true,
  });
  expect(sessionResult.error).toBeNull();
}

async function assertCompletionTimestampTransition(
  admin: SupabaseClient,
  userId: string,
  title: string,
) {
  const created = await admin
    .from("tasks")
    .insert({
      user_id: userId,
      title,
      status: "ready",
      commitment: "personal",
      deadline_kind: "none",
      remaining_min: 30,
      allowed_devices: ["mac", "iphone", "ipad"],
      min_chunk_min: 5,
      interruptible: true,
    })
    .select("id, completed_at")
    .single();
  expect(created.error).toBeNull();
  expect(created.data?.completed_at).toBeNull();

  const completed = await admin
    .from("tasks")
    .update({ status: "completed", remaining_min: 0 })
    .eq("id", created.data?.id)
    .select("completed_at")
    .single();
  expect(completed.error).toBeNull();
  expect(completed.data?.completed_at).toBeTruthy();

  const reopened = await admin
    .from("tasks")
    .update({ status: "ready" })
    .eq("id", created.data?.id)
    .select("completed_at")
    .single();
  expect(reopened.error).toBeNull();
  expect(reopened.data?.completed_at).toBeNull();
}

test("Extra-003 records work, completed tasks and switches periods", async ({
  page,
}, info) => {
  const userId = process.env.E2E_OWNER_ID ?? "";
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const suffix = info.project.name === "mobile" ? "手機" : "桌面";
  const recentTitle = `近七日統計工作 ${suffix}`;
  const monthTitle = `本月統計工作 ${suffix}`;
  const yearTitle = `年度統計工作 ${suffix}`;
  await assertCompletionTimestampTransition(
    admin,
    userId,
    `完成時間轉換 ${suffix}`,
  );
  await seedCompletedWork(admin, {
    userId,
    title: recentTitle,
    completedDaysAgo: 1,
    durationMinutes: 50,
  });
  await seedCompletedWork(admin, {
    userId,
    title: monthTitle,
    completedDaysAgo: 10,
    durationMinutes: 75,
  });
  await seedCompletedWork(admin, {
    userId,
    title: yearTitle,
    completedDaysAgo: 100,
    durationMinutes: 120,
  });

  await login(page);
  await page.goto("/overview/statistics");
  await expect(page).toHaveURL(/\/overview$/);
  await expect(
    page.getByRole("heading", { name: "總覽", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "數據統計", level: 2 }),
  ).toBeVisible();
  await expect(page.getByText("承諾缺口", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "開啟選單" }).click();
  await expect(
    page.getByRole("link", { name: "總覽", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "7 天內" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByRole("heading", { name: "投入時間分佈" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "工作紀錄" })
      .getByText(recentTitle, { exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("region", { name: "完成任務" })
      .getByText(recentTitle, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(monthTitle, { exact: true })).toHaveCount(0);
  await expect(page.getByText(yearTitle, { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "一個月內" }).click();
  await expect(page.getByRole("button", { name: "一個月內" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByText(recentTitle, { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(monthTitle, { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText(yearTitle, { exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "一年內" }).click();
  await expect(page.getByRole("button", { name: "一年內" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(
    page.getByText(yearTitle, { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "一年內的工作節奏" }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);

  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/extra-003/statistics-${info.project.name}.png`,
    fullPage: true,
  });
});
