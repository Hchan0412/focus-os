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

async function browserRequest(
  page: Page,
  path: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    idempotencyKey?: string;
    data?: Record<string, unknown>;
  },
) {
  return page.evaluate(
    async ({ path, options }) => {
      const headers: Record<string, string> = {};
      if (options.idempotencyKey)
        headers["Idempotency-Key"] = options.idempotencyKey;
      if (options.data !== undefined)
        headers["Content-Type"] = "application/json";
      const response = await fetch(path, {
        method: options.method,
        headers,
        body:
          options.data === undefined ? undefined : JSON.stringify(options.data),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, options },
  );
}

async function createTask(page: Page, title: string) {
  const response = await browserRequest(page, "/api/v1/tasks", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    data: {
      title,
      status: "ready",
      commitment: "personal",
      deadlineKind: "none",
      originalEstimateMin: 60,
      remainingMin: 60,
      allowedDevices: ["mac", "iphone", "ipad"],
      minChunkMin: 5,
      interruptible: true,
    },
  });
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data as { id: string; version: number };
}

test("DEV-007 searches, edits, links and archives a task", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await login(page);
  const suffix = crypto.randomUUID();
  const firstTitle = `E2E 任務管理 ${suffix}`;
  const secondTitle = `E2E 前置依賴 ${suffix}`;
  const first = await createTask(page, firstTitle);
  await createTask(page, secondTitle);

  await page.goto("/tasks");
  await expect(page.getByRole("heading", { name: "搜尋與篩選" })).toBeVisible();
  await page.getByLabel("搜尋任務").fill(firstTitle);
  await expect(
    page.locator(".task-list-item").filter({ hasText: firstTitle }),
  ).toBeVisible();
  await expect(
    page.locator(".task-list-item").filter({ hasText: secondTitle }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "清除搜尋" }).click();

  await page.locator(".task-list-item").filter({ hasText: firstTitle }).click();
  const editor = page.locator(".task-editor");
  await expect(
    editor.getByRole("heading", { name: firstTitle, exact: true }),
  ).toBeVisible();
  await expect(editor.getByLabel("任務名稱")).toHaveCount(0);
  await editor.getByRole("button", { name: "編輯任務" }).click();
  const commitmentSelect = editor
    .locator("label")
    .filter({ hasText: /^承諾/ })
    .locator("select");
  const updatedTitle = `${firstTitle} 已整理`;
  await editor.getByLabel("任務名稱").fill(updatedTitle);
  await commitmentSelect.selectOption("committed");
  await editor.getByLabel("期限類型").selectOption("hard");
  await editor.getByLabel("真實期限日期").fill("2026-12-08");
  await editor.getByLabel("目標日期（非承諾）").fill("2026-12-05");
  await editor.getByLabel("日曆開始時間").fill("2026-12-04T09:00");
  await editor.getByLabel("日曆結束時間").fill("2026-12-04T10:00");
  await editor.getByLabel("剩餘工時").fill("1 天 1 小時");
  await editor.getByRole("checkbox", { name: new RegExp(secondTitle) }).check();
  await editor.getByRole("button", { name: "儲存任務" }).click();
  await expect(page.getByText(/已儲存.*版本 2/)).toBeVisible();
  await expect(editor.getByLabel("任務名稱")).toHaveCount(0);

  await page.reload();
  await page.getByLabel("搜尋任務").fill(updatedTitle);
  await page
    .locator(".task-list-item")
    .filter({ hasText: updatedTitle })
    .click();
  await expect(editor.getByLabel("任務名稱")).toHaveCount(0);
  await editor.getByRole("button", { name: "編輯任務" }).click();
  await expect(commitmentSelect).toHaveValue("committed");
  await expect(editor.getByLabel("期限類型")).toHaveValue("hard");
  await expect(editor.getByLabel("真實期限日期")).toHaveValue("2026-12-08");
  await expect(editor.getByLabel("目標日期（非承諾）")).toHaveValue(
    "2026-12-05",
  );
  await expect(editor.getByLabel("日曆開始時間")).toHaveValue(
    "2026-12-04T09:00",
  );
  await expect(editor.getByLabel("日曆結束時間")).toHaveValue(
    "2026-12-04T10:00",
  );
  await expect(editor.getByLabel("剩餘工時")).toHaveValue("1 天 1 小時");
  await expect(
    editor.getByRole("checkbox", { name: new RegExp(secondTitle) }),
  ).toBeChecked();
  await editor.getByRole("button", { name: "取消編輯" }).click();
  await expect(
    editor.getByRole("heading", { name: "Google 日曆同步" }),
  ).toBeVisible();
  await expect(
    editor.getByRole("button", { name: "同步到 Google Calendar" }),
  ).toBeDisabled();

  const tasksResponse = await browserRequest(
    page,
    `/api/v1/tasks?q=${encodeURIComponent(secondTitle)}&limit=10`,
    { method: "GET" },
  );
  expect(tasksResponse.status).toBe(200);
  const second = tasksResponse.body.data.items[0] as {
    id: string;
    version: number;
  };
  const cycle = await browserRequest(page, `/api/v1/tasks/${second.id}`, {
    method: "PATCH",
    idempotencyKey: crypto.randomUUID(),
    data: {
      expectedVersion: second.version,
      patch: {},
      dependsOnTaskIds: [first.id],
    },
  });
  expect(cycle.status).toBe(422);
  expect(cycle.body.error.code).toBe("TASK_DEPENDENCY_CYCLE");

  page.once("dialog", (dialog) => dialog.accept());
  await editor.getByRole("button", { name: "封存任務" }).click();
  await expect(
    page.getByText("任務已封存，歷史與依賴仍然保留。"),
  ).toBeVisible();
  await expect(editor.getByText(/此任務已於.*封存/)).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "顯示已封存" }),
  ).toBeChecked();

  const archived = await browserRequest(page, `/api/v1/tasks/${first.id}`, {
    method: "GET",
  });
  expect(archived.status).toBe(200);
  expect(archived.body.data.archivedAt).toBeTruthy();
  expect(archived.body.data.remainingMin).toBe(1_500);
  expect(archived.body.data.dependsOnTaskIds).toHaveLength(1);

  await page.addStyleTag({
    content: ".skip { display: none !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-007/tasks-${info.project.name}.png`,
    fullPage: true,
  });
});
