import { expect, type Page, test } from "@playwright/test";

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

async function browserRequest<T>(
  page: Page,
  path: string,
  options: {
    method: "GET" | "PUT" | "POST" | "DELETE";
    idempotencyKey?: string;
    expectedVersion?: number;
    data?: Record<string, unknown>;
  },
) {
  return page.evaluate(
    async ({ path, options }) => {
      const headers: Record<string, string> = {};
      if (options.idempotencyKey)
        headers["Idempotency-Key"] = options.idempotencyKey;
      if (options.expectedVersion !== undefined)
        headers["X-Expected-Version"] = String(options.expectedVersion);
      if (options.data !== undefined)
        headers["Content-Type"] = "application/json";
      const response = await fetch(path, {
        method: options.method,
        headers,
        body:
          options.data === undefined ? undefined : JSON.stringify(options.data),
      });
      return {
        status: response.status,
        body: (await response.json()) as {
          data?: T;
          error?: { code?: string; message?: string };
        },
      };
    },
    { path, options },
  );
}

test("DEV-018–020 shows calendar uncertainty, tradeoffs and estimation fallback", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await login(page);
  const title = `E2E 客戶報告（${info.project.name === "mobile" ? "手機" : "桌面"}）`;

  const task = await browserRequest<{
    id: string;
    version: number;
    deadlineLocalDate: string;
  }>(page, "/api/v1/tasks", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    data: {
      title,
      category: "工作",
      status: "ready",
      commitment: "personal",
      deadlineKind: "hard",
      deadlineLocalDate: "2026-12-01",
      deadlineTimezone: "Asia/Hong_Kong",
      originalEstimateMin: 240,
      remainingMin: 240,
      minChunkMin: 5,
      interruptible: true,
    },
  });
  expect(task.status, JSON.stringify(task.body)).toBe(201);
  expect(task.body.data?.id).toBeTruthy();

  await page.goto("/overview");
  await expect(
    page.getByRole("heading", { name: "總覽", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "投入時間分佈" }),
  ).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  await expect(page.getByText("承諾缺口", { exact: true })).toHaveCount(0);
  await expect(page.getByText("資料不確定性", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("同類工作的實際倍率", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "選擇此方案，建立待確認行動" }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "開啟選單" }).click();
  await page.getByRole("link", { name: "收件匣", exact: true }).click();
  await page.waitForURL(/\/inbox$/);
  const decisionCard = page
    .locator(".tradeoff-decision-card")
    .filter({ hasText: title })
    .filter({ hasText: "等待決定" })
    .first();
  await expect(decisionCard).toBeVisible();
  await expect(
    decisionCard.getByText("縮減範圍", { exact: true }),
  ).toBeVisible();
  await expect(
    decisionCard.getByText("增加可用時間", { exact: true }),
  ).toBeVisible();
  await expect(
    decisionCard.getByText("協商期限", { exact: true }),
  ).toBeVisible();
  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/extra-003/inbox-tradeoff-decision-${info.project.name}.png`,
    fullPage: true,
  });
  await decisionCard
    .getByRole("button", { name: "選擇這個方案" })
    .first()
    .click();
  await expect(
    page.getByText(/已記錄取捨選擇；沒有修改期限、承諾、容量或工時/),
  ).toBeVisible();

  const unchanged = await browserRequest<{
    deadlineLocalDate: string;
    remainingMin: number;
    status: string;
  }>(page, `/api/v1/tasks/${task.body.data?.id}`, { method: "GET" });
  expect(unchanged.status).toBe(200);
  expect(unchanged.body.data?.deadlineLocalDate).toBe("2026-12-01");
  expect(unchanged.body.data?.remainingMin).toBe(240);
  expect(unchanged.body.data?.status).toBe("ready");

  await page.goto("/settings#google-calendar");
  await expect(
    page.getByRole("heading", { name: "Google Calendar" }),
  ).toBeVisible();
  await expect(page.getByText("尚未啟用正式日曆同步。")).toBeVisible();
  await expect(
    page.getByText(/核心推薦仍會按未列入日曆的時間估算/),
  ).toBeVisible();

  await page.goto("/overview");
  await expect(
    page.getByRole("heading", { name: "數據統計", level: 2 }),
  ).toBeVisible();
  await expect(page.getByText("承諾缺口", { exact: true })).toHaveCount(0);
  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-018-020/overview-${info.project.name}.png`,
    fullPage: true,
  });
  await page.goto("/settings#google-calendar");
  await page
    .locator("article > p")
    .first()
    .evaluate((element) => {
      element.textContent = "本機隔離測試帳戶";
    });
  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-018-020/calendar-settings-${info.project.name}.png`,
    fullPage: true,
  });
  await page.goto("/overview");
  await page.getByRole("button", { name: "開啟選單" }).click();
  await page.getByRole("link", { name: "收件匣", exact: true }).click();
  await expect(page.getByRole("heading", { name: "待處理跟進" })).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  const followUpCard = page
    .locator(".followup-card")
    .filter({ hasText: title })
    .filter({ hasText: "請更新進度" })
    .first();
  await expect(followUpCard).toBeVisible();
  await followUpCard
    .getByLabel("回答或更新進展")
    .fill("已經跟客戶溝通，同意推遲 2 天交，工作還需要 3 小時完成。");
  await followUpCard.getByRole("button", { name: "交給 AI 更新任務" }).click();
  await expect(page.getByText("已根據回覆更新")).toBeVisible();
  await page.getByRole("button", { name: "顯示已處理" }).click();
  const appliedFollowUp = page
    .locator(".followup-card")
    .filter({ hasText: title })
    .filter({ hasText: "已套用更新" })
    .first();
  await expect(appliedFollowUp.getByText("已套用更新")).toBeVisible();
  await expect(
    appliedFollowUp.getByText("真實期限延後 2 天", { exact: true }),
  ).toBeVisible();

  const updatedTask = await browserRequest<{
    version: number;
    deadlineLocalDate: string;
  }>(page, `/api/v1/tasks/${task.body.data?.id}`, { method: "GET" });
  expect(updatedTask.status).toBe(200);
  expect(updatedTask.body.data?.deadlineLocalDate).toBe("2026-12-03");

  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-018-020/inbox-followups-${info.project.name}.png`,
    fullPage: true,
  });
  const archived = await browserRequest(
    page,
    `/api/v1/tasks/${task.body.data?.id}`,
    {
      method: "DELETE",
      idempotencyKey: crypto.randomUUID(),
      expectedVersion: updatedTask.body.data?.version,
    },
  );
  expect(archived.status, JSON.stringify(archived.body)).toBe(200);
});
