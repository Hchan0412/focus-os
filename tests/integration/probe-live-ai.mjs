import { randomUUID } from "node:crypto";
import { chromium } from "@playwright/test";

const email = process.env.LIVE_TEST_EMAIL?.trim();
const password = process.env.LIVE_TEST_PASSWORD?.trim();
const baseURL =
  process.env.LIVE_TEST_BASE_URL?.trim() ?? "http://127.0.0.1:3101";
if (!email || !password) throw new Error("Live test credentials are required");

function addDays(localDate, days) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
  });
  await page.goto(`${baseURL}/login`);
  await page.getByLabel("電郵").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入" }).click();
  await page.waitForURL(/\/(focus|settings)$/);

  await page.goto(`${baseURL}/settings`);
  await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
  await page.getByRole("button", { name: "確認時區" }).click();
  await page.waitForURL(/\/focus$/);
  await page.goto(`${baseURL}/settings`);
  const consent = page.getByRole("checkbox", {
    name: /我同意把必要工作摘要傳送至 DeepSeek/,
  });
  if (!(await consent.isChecked())) {
    await consent.check();
    await page.getByRole("button", { name: "儲存 AI 設定" }).click();
    await page.getByText("已同意 AI 使用；只會傳送必要的工作摘要。").waitFor();
  }

  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const suffix = randomUUID().slice(0, 8);
  const taskResponse = await page.evaluate(
    async ({ title, deadline }) => {
      const response = await fetch("/api/v1/tasks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          title,
          commitment: "committed",
          deadlineKind: "hard",
          deadlineLocalDate: deadline,
          deadlineTimezone: "Asia/Hong_Kong",
          remainingMin: 30,
          originalEstimateMin: 30,
          importance: 90,
          consequence: 90,
          responsibility: 90,
          minChunkMin: 5,
        }),
      });
      return { status: response.status, body: await response.json() };
    },
    { title: `Live AI ${suffix}`, deadline: addDays(today, 1) },
  );
  if (taskResponse.status !== 201)
    throw new Error(`Task creation failed: ${taskResponse.status}`);

  await page.goto(`${baseURL}/focus`);
  await page
    .getByLabel("快速記錄一句話")
    .fill(`下星期五交 live AI 報告 ${suffix}，預計 2 小時`);
  await page.getByRole("button", { name: "記下" }).click();
  const quickDraft = page.locator(".quick-capture-draft");
  await quickDraft.waitFor();
  const quickSource = await quickDraft.locator(".eyebrow").textContent();
  const quickDate = await quickDraft
    .locator(".quick-draft-fields dd")
    .first()
    .textContent();
  await page.screenshot({
    path: "docs/acceptance/dev-012-014/live-quick-capture-desktop.png",
    fullPage: true,
  });
  await quickDraft.getByRole("button", { name: "建立這個任務" }).click();
  const quickCreated = await page
    .locator(".quick-capture-feedback")
    .textContent();
  const quickCreatedCategory = await page.evaluate(
    async ({ suffix }) => {
      const response = await fetch("/api/v1/tasks?limit=100");
      const body = await response.json();
      return (
        body.data.items.find(
          (task) =>
            task.title.includes(suffix) && task.title.startsWith("提交"),
        )?.category ?? null
      );
    },
    { suffix },
  );

  const recommendation = await page.evaluate(async () => {
    const response = await fetch("/api/v1/decisions/recommend", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        trigger: "manual_refresh",
        context: { device: "mac", availableMinutes: null, energy: null },
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  const nudgeBefore = await page.locator(".focus-nudge").textContent();
  await page.getByRole("button", { name: "換句鬧我" }).click();
  await page.waitForFunction(
    (previous) =>
      document.querySelector(".focus-nudge")?.textContent?.trim() !== previous,
    nudgeBefore?.trim() ?? "",
  );
  const refreshedNudge = await page.locator(".focus-nudge").textContent();
  await page.getByRole("button", { name: "結束專注" }).click();
  await page
    .getByLabel("這次完成了什麼進度？")
    .fill("已完成第一部分，保留下一步筆記");
  await page.screenshot({
    path: "docs/acceptance/dev-012-014/live-focus-outcome-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "儲存進度並結束" }).click();
  const progressOutcome = await page.getByText("本次進度已保存").textContent();

  await page.goto(`${baseURL}/focus`);
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await page.getByRole("button", { name: "完成任務" }).click();
  const completionOutcome = await page.getByText(/已標記完成/).textContent();
  console.log(
    JSON.stringify({
      quickCaptureSource: quickSource,
      quickCaptureDate: quickDate,
      quickCaptureCreated: quickCreated,
      quickCaptureCategory: quickCreatedCategory,
      recommendationUsedAi: recommendation.body?.data?.ai?.used ?? false,
      recommendationSource:
        recommendation.body?.data?.result?.recommendation?.source ?? null,
      recommendationReason:
        recommendation.body?.data?.result?.recommendation?.reason ?? null,
      recommendationNudge:
        recommendation.body?.data?.result?.recommendation?.nudge ?? null,
      refreshedNudge,
      recommendationStatus: recommendation.status,
      progressOutcome,
      completionOutcome,
    }),
  );
} finally {
  await browser.close();
}
