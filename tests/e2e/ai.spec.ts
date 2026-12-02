import { expect, type Page, test } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/(focus|settings)(?:\?.*)?$/);
  await page.goto("/settings");
  await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
  await page.getByRole("button", { name: "確認時區" }).click();
  await page.waitForURL(/\/focus$/);
}

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function nextWeekday(today: string, targetDay: number) {
  const [year, month, day] = today.split("-").map(Number);
  const currentDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const daysUntilNextMonday = currentDay === 1 ? 7 : (8 - currentDay) % 7 || 7;
  const nextMonday = addDays(today, daysUntilNextMonday);
  return addDays(nextMonday, targetDay === 0 ? 6 : targetDay - 1);
}

test("DEV-013 one sentence auto-fills and creates a task", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await login(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const taskTitle = `交客戶報告 ${suffix}`;
  await page
    .getByLabel("快速記錄一句話")
    .fill(`下星期二要交客戶報告 ${suffix}，預計 2 小時`);
  await page.getByRole("button", { name: "記下" }).click();
  const draft = page.locator(".quick-capture-draft");
  await expect(draft).toBeVisible();

  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const expectedDate = nextWeekday(today, 2);
  await expect(draft.getByText("工作", { exact: true })).toBeVisible();
  await expect(draft.getByText(/真實期限/)).toBeVisible();
  await expect(draft.getByText("2 小時", { exact: true })).toBeVisible();
  await expect(draft.getByText("個人承諾")).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/dev-012-014/quick-capture-filled-${info.project.name}.png`,
    fullPage: true,
  });

  await draft.getByRole("button", { name: "建立這個任務" }).click();
  await expect(
    page.getByText(new RegExp(`已建立「${taskTitle}」，`)),
  ).toBeVisible();
  await expect(page.getByText(/AI 追問會在背景整理/)).toBeVisible();
  await expect(
    page.getByRole("link", { name: "稍後查看 AI 追問" }),
  ).toBeVisible();

  const tasks = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?limit=100");
    return { status: response.status, body: await response.json() };
  });
  expect(tasks.status).toBe(200);
  const task = tasks.body.data.items.find(
    (item: { title: string }) => item.title === taskTitle,
  );
  expect(task).toMatchObject({
    status: "ready",
    commitment: "personal",
    deadlineKind: "hard",
    deadlineLocalDate: expectedDate,
    deadlineTimezone: "Asia/Hong_Kong",
    originalEstimateMin: 120,
    category: "工作",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-012-014/quick-capture-created-${info.project.name}.png`,
    fullPage: true,
  });
  if (task) {
    await page.goto(`/tasks?taskId=${task.id}`);
    await page.getByRole("button", { name: "編輯任務", exact: true }).click();
    await expect(page.getByLabel("類別")).toHaveValue("工作");
    await page.screenshot({
      path: `docs/acceptance/dev-012-014/quick-capture-category-${info.project.name}.png`,
      fullPage: true,
    });
    await page.evaluate(
      async ({ taskId, version }) => {
        await fetch(`/api/v1/tasks/${taskId}`, {
          method: "DELETE",
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Expected-Version": String(version),
          },
        });
      },
      { taskId: task.id, version: task.version },
    );
  }
});

test("DEV-012–014 shows editable draft and focus outcome actions", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await login(page);
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "AI 協助" })).toBeVisible();
  await expect(page.getByText(/AI 功能目前由部署設定關閉/)).toBeVisible();
  const consent = page.getByRole("checkbox", {
    name: /我同意把必要工作摘要傳送至 DeepSeek/,
  });
  if (!(await consent.isChecked())) {
    await consent.check();
    await page.getByRole("button", { name: "儲存 AI 設定" }).click();
    await expect(
      page.getByText("已同意 AI 使用；只會傳送必要的工作摘要。"),
    ).toBeVisible();
  }

  await page.goto("/focus");
  const suffix = crypto.randomUUID();
  const rawText = `下星期三交 AI 驗收報告 ${suffix}，預計 45 分鐘`;
  const taskTitle = `完成 AI 驗收報告 ${suffix.slice(0, 8)}`;
  await page.getByLabel("快速記錄一句話").fill(rawText);
  await page.getByRole("button", { name: "記下" }).click();
  await expect(page.locator(".quick-capture-draft")).toBeVisible();
  await page.getByRole("link", { name: "前往收件匣調整" }).click();

  const item = page.locator("article").filter({ hasText: rawText });
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: "整理成草稿" }).click();
  await expect(item.getByText("本地草稿")).toBeVisible();
  await expect(
    item
      .locator(".parsed-draft-summary")
      .getByText(/建議目標日期|真實期限草稿/),
  ).toBeVisible();

  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const expectedDate = nextWeekday(today, 3);
  await expect(item.getByLabel("真實期限日期")).toHaveValue(expectedDate);
  await item.screenshot({
    path: `docs/acceptance/dev-012-014/ai-draft-${info.project.name}.png`,
  });
  await item.getByLabel("任務名稱").fill(taskTitle);
  await expect(item.getByLabel("承諾")).toHaveValue("personal");
  await item.getByRole("button", { name: "建立任務" }).click();
  await expect(item.locator(".inbox-status")).toHaveText("已轉為任務");

  const taskResponse = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?limit=100");
    return { status: response.status, body: await response.json() };
  });
  expect(taskResponse.status).toBe(200);
  const createdTask = taskResponse.body.data.items.find(
    (task: { title: string }) => task.title === taskTitle,
  );
  expect(createdTask).toMatchObject({
    commitment: "personal",
    deadlineKind: "hard",
    deadlineLocalDate: expectedDate,
    deadlineTimezone: "Asia/Hong_Kong",
    originalEstimateMin: 45,
  });

  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await expect(page.getByRole("button", { name: "幫我開始" })).toHaveCount(0);
  await expect(page.getByText("這次要做到哪裡？")).toHaveCount(0);
  await expect(page.getByText("完成任務或先停在這裡")).toHaveCount(0);
  await page.getByRole("button", { name: "開始專注" }).click();
  await expect(page.locator(".session-timer")).toBeVisible();
  await expect(page.getByRole("button", { name: "完成任務" })).toBeVisible();
  await expect(page.getByRole("button", { name: "結束專注" })).toBeVisible();
  await page.waitForTimeout(300);
  const nudge = page.locator(".focus-nudge");
  await expect(nudge).toBeVisible();
  const initialNudge = await nudge.textContent();
  await page.getByRole("button", { name: "換句鬧我" }).click();
  await expect(page.getByRole("button", { name: "換句鬧我" })).toBeVisible();
  await expect.poll(async () => nudge.textContent()).not.toBe(initialNudge);
  const reason = await page.locator(".focus-summary dd").first().textContent();
  expect(Array.from(reason ?? "").length).toBeLessThanOrEqual(80);
  await page.screenshot({
    path: `docs/acceptance/dev-012-014/focus-outcome-actions-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "結束專注" }).click();
  const progressNote = "已完成客戶報告大綱，明天繼續整理數據";
  await page.getByLabel("剩餘時間（選填）").fill("30 分鐘");
  await page.getByLabel("本次進度").fill(progressNote);
  await page.screenshot({
    path: `docs/acceptance/dev-012-014/focus-outcome-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "結束專注" }).last().click();
  await expect(page.getByText("專注已結束；工作尚未完成。")).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/dev-012-014/focus-progress-saved-${info.project.name}.png`,
    fullPage: true,
  });

  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await page.getByRole("button", { name: "開始專注" }).click();
  await page.getByRole("button", { name: "完成任務" }).click();
  await expect(page.getByText("任務已完成，工時只記錄一次。")).toBeVisible();

  const completedTasks = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?limit=100");
    return { status: response.status, body: await response.json() };
  });
  expect(completedTasks.status).toBe(200);
  expect(
    completedTasks.body.data.items.find(
      (task: { title: string }) => task.title === taskTitle,
    ),
  ).toMatchObject({ status: "completed", remainingMin: 0 });
});
