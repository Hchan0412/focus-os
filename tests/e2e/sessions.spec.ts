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

async function request<T>(
  page: Page,
  path: string,
  options: {
    method?: string;
    idempotencyKey?: string;
    expectedVersion?: number;
    data?: unknown;
  } = {},
): Promise<{
  status: number;
  body: {
    data?: T;
    error?: { code?: string; message?: string };
  };
}> {
  return page.evaluate(
    async ({ path, options }) => {
      const response = await fetch(path, {
        method: options.method ?? "GET",
        headers: {
          ...(options.data ? { "Content-Type": "application/json" } : {}),
          ...(options.idempotencyKey
            ? { "Idempotency-Key": options.idempotencyKey }
            : {}),
          ...(options.expectedVersion
            ? { "X-Expected-Version": String(options.expectedVersion) }
            : {}),
        },
        ...(options.data ? { body: JSON.stringify(options.data) } : {}),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, options },
  ) as Promise<{
    status: number;
    body: {
      data?: T;
      error?: { code?: string; message?: string };
    };
  }>;
}

async function createTask(page: Page, title: string, remainingMin: number) {
  const response = await request<{ id: string; version: number }>(
    page,
    "/api/v1/tasks",
    {
      method: "POST",
      idempotencyKey: crypto.randomUUID(),
      data: {
        title,
        status: "ready",
        commitment: "personal",
        deadlineKind: "none",
        remainingMin,
        allowedDevices: ["mac", "iphone", "ipad"],
        minChunkMin: 5,
      },
    },
  );
  expect(response.status).toBe(201);
  return response.body.data;
}

async function cleanup(page: Page) {
  const active = await request<{
    session: {
      id: string;
      version: number;
      deviceId: string;
    } | null;
  }>(page, "/api/v1/sessions/active");
  if (active.status === 200 && active.body.data?.session) {
    const deviceId = await page.evaluate(
      () => window.localStorage.getItem("focus-os.device-id") ?? "",
    );
    const session = active.body.data.session;
    if (deviceId === session.deviceId) {
      await request(page, `/api/v1/sessions/${session.id}/finish`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        data: {
          expectedVersion: session.version,
          deviceId,
          outcome: "blocked",
          remainingMinutes: 5,
          progressNote: "E2E cleanup",
        },
      });
    }
  }
  const tasks = await request<{
    items: Array<{ id: string; version: number; status: string }>;
  }>(page, "/api/v1/tasks?limit=100");
  for (const task of tasks.body.data?.items ?? []) {
    await request(page, `/api/v1/tasks/${task.id}`, {
      method: "DELETE",
      idempotencyKey: crypto.randomUUID(),
      expectedVersion: task.version,
    });
  }
}

async function resetScroll(page: Page) {
  await page.waitForTimeout(350);
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    for (const element of document.querySelectorAll("*")) {
      if (element.scrollLeft !== 0) element.scrollLeft = 0;
    }
    window.scrollTo({ top: 0, left: 0 });
  });
  await page.waitForTimeout(100);
}

test("DEV-015–017 session timer, takeover, feedback and confirmed switch", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  await login(page);
  await cleanup(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const firstTitle = `計時工作 ${suffix}`;
  const secondTitle = `較急工作 ${suffix}`;
  await createTask(page, firstTitle, 50);
  await createTask(page, secondTitle, 25);

  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await page.getByRole("button", { name: "開始專注" }).click();
  await expect(page.locator(".session-timer")).toBeVisible();
  await expect(page.locator(".session-timer time")).toHaveCount(1);
  await expect(page.locator(".session-panel h3")).toHaveCount(0);
  await expect(page.locator(".session-panel")).not.toContainText(
    "依伺服器時間重算",
  );
  await resetScroll(page);
  await page.screenshot({
    path: `docs/acceptance/dev-015-017/session-running-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "暫停" }).click();
  await expect(page.getByText("工作階段已暫停。")).toBeVisible();
  await page.getByRole("button", { name: "恢復" }).click();
  await expect(page.getByText("工作階段已恢復。")).toBeVisible();

  await page.evaluate(() => {
    window.localStorage.setItem("focus-os.device-id", crypto.randomUUID());
  });
  await page.reload();
  await expect(page.locator(".focus-result-card")).toBeVisible();
  await expect(page.getByText("建議原因")).toBeVisible();
  await expect(page.getByText(/由另一部裝置持有/)).toBeVisible();
  await page.getByRole("button", { name: "接管此工作階段" }).click();
  await expect(page.getByText(/已在此裝置接管工作階段/)).toBeVisible();
  await resetScroll(page);
  await page.screenshot({
    path: `docs/acceptance/dev-015-017/session-takeover-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByRole("button", { name: "結束專注" }).click();
  await page.getByLabel("剩餘時間（選填）").fill("");
  await page.getByLabel("本次進度").fill("已完成第一段");
  await resetScroll(page);
  await page.screenshot({
    path: `docs/acceptance/dev-015-017/session-feedback-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "結束專注" }).last().click();
  await expect(page.getByText("專注已結束；工作尚未完成。")).toBeVisible();
  await page.getByRole("button", { name: "顯示下一項" }).click();
  await expect(page.locator(".focus-result-card")).toBeVisible();
  await expect(page.getByText("建議原因")).toBeVisible();
  await expect(page.getByRole("button", { name: "開始專注" })).toBeVisible();
  await resetScroll(page);
  await page.screenshot({
    path: `docs/acceptance/dev-015-017/session-next-work-${info.project.name}.png`,
    fullPage: true,
  });

  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await page.getByRole("button", { name: "開始專注" }).click();
  await page.getByRole("button", { name: "切換工作" }).click();
  await page.getByLabel("切換原因").selectOption("urgent");
  await page.getByLabel("補充說明").fill("先處理較急的工作");
  await page.getByRole("button", { name: "查看下一項" }).click();
  await expect(page.getByText(/切換到：/)).toBeVisible();
  await resetScroll(page);
  await page.screenshot({
    path: `docs/acceptance/dev-015-017/session-switch-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "確認切換" }).click();
  await expect(page.getByText(/已切換至/)).toBeVisible();

  await page.getByRole("button", { name: "完成任務" }).click();
  await expect(page.getByText("任務已完成，工時只記錄一次。")).toBeVisible();
  await cleanup(page);
});

test("DEV-017 taken-over window exposes only takeover and reconciles after finish", async ({
  browser,
  page,
}, info) => {
  test.setTimeout(120_000);
  await login(page);
  await cleanup(page);
  const title = `跨視窗對帳 ${crypto.randomUUID().slice(0, 8)}`;
  await createTask(page, title, 40);
  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await page.getByRole("button", { name: "開始專注" }).click();
  await expect(page.locator(".session-panel")).toBeVisible();

  if (info.project.name === "desktop") {
    const newTab = await page.context().newPage();
    try {
      await newTab.setViewportSize({ width: 1512, height: 1000 });
      const origin = new URL(page.url()).origin;
      await newTab.goto(`${origin}/focus`);
      await expect(newTab.locator(".session-timer")).toBeVisible();
      const cardBox = await newTab.locator(".focus-result-card").boundingBox();
      expect(cardBox?.width ?? 0).toBeGreaterThan(700);
      expect(
        await newTab.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      ).toBe(true);
      await resetScroll(newTab);
      await newTab.screenshot({
        path: "docs/acceptance/dev-015-017/session-new-tab-initial-desktop.png",
        fullPage: true,
      });
    } finally {
      await newTab.close();
    }
  }

  const privateContext = await browser.newContext({
    viewport:
      info.project.name === "mobile"
        ? { width: 390, height: 844 }
        : { width: 900, height: 900 },
  });
  const privatePage = await privateContext.newPage();
  try {
    await login(privatePage);
    await expect(privatePage.getByText(/由另一部裝置持有/)).toBeVisible();
    await privatePage.getByRole("button", { name: "接管此工作階段" }).click();
    await expect(privatePage.getByText(/已在此裝置接管工作階段/)).toBeVisible();
    await expect
      .poll(() =>
        privatePage.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth + 1,
        ),
      )
      .toBe(true);
    if (info.project.name === "desktop") {
      const navigationBox = await privatePage.locator("aside").boundingBox();
      expect(navigationBox?.y ?? 0).toBeGreaterThan(700);
      await resetScroll(privatePage);
      await privatePage.screenshot({
        path: "docs/acceptance/dev-015-017/session-takeover-narrow-desktop.png",
        fullPage: true,
      });
    }

    await expect(page.getByText(/計時仍會繼續/)).toBeVisible({
      timeout: 5_000,
    });
    await expect(
      page.getByRole("button", { name: "接管此工作階段" }),
    ).toBeVisible();
    for (const name of ["暫停", "完成任務", "結束專注", "切換工作"])
      await expect(page.getByRole("button", { name })).toHaveCount(0);
    await expect(page.getByLabel("本次進度")).toHaveCount(0);
    const movingTimer = await page.locator(".session-timer time").textContent();
    await expect
      .poll(() => page.locator(".session-timer time").textContent())
      .not.toBe(movingTimer);
    await resetScroll(page);
    await page.screenshot({
      path: `docs/acceptance/dev-015-017/session-old-window-running-${info.project.name}.png`,
      fullPage: true,
    });

    await privatePage.getByRole("button", { name: "結束專注" }).click();
    await privatePage.getByLabel("剩餘時間（選填）").fill("");
    await privatePage.getByLabel("本次進度").fill("由私人視窗完成");
    await privatePage.getByRole("button", { name: "結束專注" }).last().click();
    await expect(
      privatePage.getByText("專注已結束；工作尚未完成。"),
    ).toBeVisible();

    await expect(
      page.getByText("這個工作階段已在另一部裝置結束，計時已停止。"),
    ).toBeVisible();
    await resetScroll(page);
    await page.screenshot({
      path: `docs/acceptance/dev-015-017/session-stale-finished-${info.project.name}.png`,
      fullPage: true,
    });
    const stoppedTimer = await page
      .locator(".session-timer time")
      .textContent();
    await page.waitForTimeout(1_500);
    await expect(page.locator(".session-timer time")).toHaveText(
      stoppedTimer ?? "",
    );
  } finally {
    await privateContext.close();
    await cleanup(page);
  }
});
