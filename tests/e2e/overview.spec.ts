import { expect, type Page, test } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入" }).click();
  await page.waitForURL(/\/(focus|settings)$/);
  if (page.url().endsWith("/settings")) {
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

  const existingCapacity = await browserRequest<{
    availability: { version: number } | null;
  }>(page, "/api/v1/availability/2026-12-01", { method: "GET" });
  expect(existingCapacity.status).toBe(200);
  const capacity = await browserRequest<{ plannedMinutes: number }>(
    page,
    "/api/v1/availability/2026-12-01",
    {
      method: "PUT",
      idempotencyKey: crypto.randomUUID(),
      data: {
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 60,
        windows: [],
        manualBusyIntervals: [],
        ...(existingCapacity.body.data?.availability
          ? {
              expectedVersion: existingCapacity.body.data.availability.version,
            }
          : {}),
      },
    },
  );
  expect(capacity.status, JSON.stringify(capacity.body)).toBe(200);

  await page.goto("/overview");
  await expect(page.getByRole("heading", { name: "風險總覽" })).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  await expect(page.getByText(/分鐘承諾缺口/)).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "可行取捨方案" }),
  ).toBeVisible();
  await expect(page.getByText("縮減範圍", { exact: true })).toBeVisible();
  await expect(page.getByText("增加真實容量", { exact: true })).toBeVisible();
  await expect(page.getByText("協商期限", { exact: true })).toBeVisible();
  await expect(page.getByText("沒有修改任何期限、承諾或容量。")).toHaveCount(0);

  await page
    .getByRole("button", {
      name: "選擇此方案，建立待確認行動",
    })
    .first()
    .click();
  await expect(page.getByText("已建立待確認行動")).toBeVisible();
  await expect(page.getByText("現在要做：")).toBeVisible();
  const nextStepLink = page.getByRole("link", {
    name: "前往任務頁確認縮減後範圍",
  });
  await expect(nextStepLink).toHaveAttribute(
    "href",
    `/tasks?taskId=${task.body.data?.id}`,
  );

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
  await expect(page.getByText(/手動容量與核心推薦仍可正常使用/)).toBeVisible();

  await page.goto("/overview");
  await expect(page.getByText("已建立待確認行動")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "已選擇此方案" }),
  ).toBeDisabled();
  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.locator(".followup-card").evaluateAll((cards, targetTitle) => {
    for (const card of cards)
      if (!card.textContent?.includes(targetTitle)) card.remove();
  }, title);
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
  await page
    .getByRole("button", {
      name: "確認方案並轉到待處理收件箱",
    })
    .click();
  await page.waitForURL(/\/inbox#followup-/);
  await expect(page.getByRole("heading", { name: "待處理跟進" })).toBeVisible();
  await expect(page.getByText(title, { exact: true })).toBeVisible();
  const followUpCard = page
    .locator(".followup-card")
    .filter({ hasText: title })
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
