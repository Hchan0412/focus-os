import { expect, type Page, test } from "@playwright/test";

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入" }).click();
  await page.waitForURL(/\/(focus|settings)$/);
  await page.goto("/settings");
  await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
  await page.getByRole("button", { name: "確認時區" }).click();
  await page.waitForURL(/\/focus$/);
}

async function browserRequest(
  page: Page,
  path: string,
  options: {
    method: "GET" | "PUT" | "DELETE";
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
      return { status: response.status, body: await response.json() };
    },
    { path, options },
  );
}

test("DEV-008 records daily minutes, windows and manual busy time", async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  await login(page);
  const localDate =
    info.project.name === "mobile" ? "2026-12-21" : "2026-12-20";
  await page.goto("/capacity");
  await expect(page.getByRole("heading", { name: "工作容量" })).toBeVisible();

  const dateField = page.getByLabel("工作日期");
  await dateField.fill(localDate);
  await expect(
    page.getByRole("heading", { name: "尚未填寫每日可工作分鐘" }),
  ).toBeVisible();

  const minutesField = page.getByLabel("每日可工作分鐘（上限）");
  await minutesField.fill("0");
  await page.getByRole("button", { name: "儲存工作容量" }).click();
  await expect(
    page.getByRole("heading", { name: "這天明確為 0 分鐘" }),
  ).toBeVisible();

  await page.reload();
  await page.getByLabel("工作日期").fill(localDate);
  await expect(
    page.getByRole("heading", { name: "這天明確為 0 分鐘" }),
  ).toBeVisible();
  await expect(page.getByLabel("每日可工作分鐘（上限）")).toHaveValue("0");

  await page.getByLabel("每日可工作分鐘（上限）").fill("240");
  await page.getByRole("button", { name: "新增時段" }).click();
  await page.getByRole("button", { name: "新增時段" }).click();
  const windowRows = page.locator(".capacity-interval-list:not(.busy) li");
  await windowRows.nth(0).getByLabel("開始").fill("09:00");
  await windowRows.nth(0).getByLabel("結束").fill("12:00");
  await windowRows.nth(1).getByLabel("開始").fill("14:00");
  await windowRows.nth(1).getByLabel("結束").fill("17:00");

  await page.getByRole("button", { name: "新增忙碌" }).click();
  const busyRow = page.locator(".capacity-interval-list.busy li").first();
  await busyRow.getByLabel("名稱（選填）").fill("覆診");
  await busyRow.getByLabel("開始").fill("10:00");
  await busyRow.getByLabel("結束").fill("10:30");
  await expect(page.getByText("5 小時 30 分鐘")).toBeVisible();

  await page.getByRole("button", { name: "儲存工作容量" }).click();
  await expect(page.getByText(/已儲存.*版本 2/)).toBeVisible();
  await page.reload();
  await page.getByLabel("工作日期").fill(localDate);
  await expect(
    page.getByRole("heading", { name: "這天可工作 240 分鐘" }),
  ).toBeVisible();
  await expect(page.getByText("5 小時 30 分鐘")).toBeVisible();
  await expect(page.getByLabel("每日可工作分鐘（上限）")).toHaveValue("240");

  const stale = await browserRequest(
    page,
    `/api/v1/availability/${localDate}`,
    {
      method: "PUT",
      idempotencyKey: crypto.randomUUID(),
      data: {
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 120,
        windows: [],
        manualBusyIntervals: [],
        expectedVersion: 1,
      },
    },
  );
  expect(stale.status).toBe(409);
  expect(stale.body.error.code).toBe("VERSION_CONFLICT");

  await page.addStyleTag({
    content: ".skip { display: none !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-008/capacity-${info.project.name}.png`,
    fullPage: true,
  });

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "清除這天紀錄" }).click();
  await expect(
    page.getByRole("heading", { name: "尚未填寫每日可工作分鐘" }),
  ).toBeVisible();
  const unknown = await browserRequest(
    page,
    `/api/v1/availability/${localDate}`,
    { method: "GET" },
  );
  expect(unknown.status).toBe(200);
  expect(unknown.body.data.availability).toBeNull();
});
