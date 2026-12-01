import { expect, type Page, test } from "@playwright/test";

type ApiResult<T> = {
  status: number;
  body: {
    data?: T;
    error?: { code?: string; message?: string };
  };
};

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

async function browserRequest<T>(
  page: Page,
  path: string,
  options: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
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
  ) as Promise<ApiResult<T>>;
}

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

test("DEV-009–011 renders one stable recommendation and no-action", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await login(page);

  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const suffix = info.project.name;
  const homeworkTitle = `功課 ${suffix}`;
  const videoTitle = `付費影片 ${suffix}`;
  const scriptTitle = `朋友劇本 ${suffix}`;

  const profile = await browserRequest<{ version: number }>(
    page,
    "/api/v1/settings",
    { method: "GET" },
  );
  expect(profile.status).toBe(200);
  const profileUpdate = await browserRequest<{ version: number }>(
    page,
    "/api/v1/settings",
    {
      method: "PATCH",
      idempotencyKey: crypto.randomUUID(),
      data: {
        expectedVersion: profile.body.data?.version,
        patch: { defaultDailyWorkMinutes: 60 },
      },
    },
  );
  expect(profileUpdate.status).toBe(200);
  const existingCapacity = await browserRequest<{
    availability: { version: number } | null;
  }>(page, `/api/v1/availability/${today}`, { method: "GET" });
  expect(existingCapacity.status).toBe(200);
  const capacity = await browserRequest<{ plannedMinutes: number }>(
    page,
    `/api/v1/availability/${today}`,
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
  expect(capacity.status).toBe(200);
  expect(capacity.body.data?.plannedMinutes).toBe(60);

  const taskPayloads = [
    {
      title: homeworkTitle,
      commitment: "committed",
      deadlineKind: "hard",
      deadlineLocalDate: addDays(today, 3),
      deadlineTimezone: "Asia/Hong_Kong",
      remainingMin: 240,
      importance: 95,
      consequence: 95,
      responsibility: 90,
      longTermValue: 80,
      interest: 10,
      minChunkMin: 5,
    },
    {
      title: videoTitle,
      commitment: "committed",
      deadlineKind: "hard",
      deadlineLocalDate: addDays(today, 7),
      deadlineTimezone: "Asia/Hong_Kong",
      remainingMin: 240,
      importance: 45,
      consequence: 85,
      interest: 100,
      minChunkMin: 5,
    },
    {
      title: scriptTitle,
      commitment: "personal",
      deadlineKind: "hard",
      deadlineLocalDate: addDays(today, 14),
      deadlineTimezone: "Asia/Hong_Kong",
      remainingMin: 180,
      importance: 40,
      interest: 95,
      minChunkMin: 5,
    },
  ];
  const createdTasks = [];
  for (const payload of taskPayloads) {
    const created = await browserRequest<{ id: string; version: number }>(
      page,
      "/api/v1/tasks",
      {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        data: payload,
      },
    );
    expect(created.status).toBe(201);
    if (!created.body.data) throw new Error("Task was not created");
    createdTasks.push(created.body.data);
  }

  await page.goto("/focus");
  const startButton = page.getByRole("button", {
    name: "開始，顯示現在要做的工作",
  });
  await expect(startButton).toBeVisible();
  await expect(page.getByLabel("快速記錄一句話")).toBeVisible();
  await expect(page.locator("main").getByRole("button")).toHaveCount(3);
  const captureBox = await page.locator(".quick-capture").boundingBox();
  const startBox = await startButton.boundingBox();
  if (!captureBox || !startBox)
    throw new Error("Quick capture or start button is unavailable");
  expect(captureBox.y + captureBox.height).toBeLessThan(startBox.y);
  await expect(
    page.getByRole("heading", { name: homeworkTitle }),
  ).not.toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/dev-011/focus-start-${info.project.name}.png`,
    fullPage: true,
  });
  await startButton.click();
  await expect(page.getByLabel("快速記錄一句話")).toBeVisible();
  const focusedCaptureBox = await page.locator(".quick-capture").boundingBox();
  const recommendationCard = page.locator(".focus-result-card");
  await expect(
    page.getByRole("heading", { name: homeworkTitle }),
  ).toBeVisible();
  const recommendationCardBox = await recommendationCard.boundingBox();
  if (!focusedCaptureBox || !recommendationCardBox)
    throw new Error("Quick capture or recommendation card is unavailable");
  expect(focusedCaptureBox.y + focusedCaptureBox.height).toBeLessThan(
    recommendationCardBox.y,
  );
  const titleLayout = await page
    .getByRole("heading", { name: homeworkTitle })
    .evaluate((element) => {
      const style = window.getComputedStyle(element);
      return {
        height: element.getBoundingClientRect().height,
        lineHeight: Number.parseFloat(style.lineHeight),
        whiteSpace: style.whiteSpace,
      };
    });
  expect(titleLayout.whiteSpace).toBe("nowrap");
  expect(titleLayout.height).toBeLessThan(titleLayout.lineHeight * 1.35);
  await expect(page.getByText("建議原因")).toBeVisible();
  await expect(page.getByText("預計完成時間")).toBeVisible();
  await expect(page.getByText(/^\d+ 分鐘$/)).toBeVisible();
  await expect(page.locator("main").getByRole("link")).toHaveCount(1);
  await expect(page.getByText("完成條件")).toHaveCount(0);
  await expect(page.getByText(/今日可用/)).toHaveCount(0);
  await expect(page.getByText("本地規則 · 不需 API key")).toHaveCount(0);

  const firstRecommendation = await browserRequest<{
    decision: { id: string; snapshotHash: string };
    result: { kind: string; recommendation?: { taskId: string } };
  }>(page, "/api/v1/decisions/recommend", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    data: {
      trigger: "manual_refresh",
      context: { device: "mac", availableMinutes: null, energy: null },
    },
  });
  expect(firstRecommendation.status).toBe(200);
  expect(firstRecommendation.body.data?.result.kind).toBe("recommendation");
  const recommendedTaskId =
    firstRecommendation.body.data?.result.recommendation?.taskId;
  expect(recommendedTaskId).toBe(createdTasks[0].id);
  if (!recommendedTaskId)
    throw new Error("Recommendation task was not returned");
  const detailLink = page.getByRole("link", { name: "查看詳細任務" });
  await expect(detailLink).toHaveAttribute(
    "href",
    `/tasks?taskId=${recommendedTaskId}`,
  );
  await detailLink.click();
  await expect(page).toHaveURL(`/tasks?taskId=${recommendedTaskId}`);
  await expect(page.getByLabel("任務名稱")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: homeworkTitle, exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "編輯任務" }).click();
  await expect(page.getByLabel("任務名稱")).toHaveValue(homeworkTitle);
  await page.goto("/focus");
  await startButton.click();

  const repeatedRecommendation = await browserRequest<{
    decision: { id: string; snapshotHash: string };
    result: { kind: string; recommendation?: { taskId: string } };
  }>(page, "/api/v1/decisions/recommend", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    data: {
      trigger: "manual_refresh",
      context: { device: "mac", availableMinutes: null, energy: null },
      expectedSnapshot: firstRecommendation.body.data?.decision.snapshotHash,
    },
  });
  expect(repeatedRecommendation.status).toBe(200);
  expect(repeatedRecommendation.body.data?.decision.id).toBe(
    firstRecommendation.body.data?.decision.id,
  );
  expect(repeatedRecommendation.body.data?.result.recommendation?.taskId).toBe(
    createdTasks[0].id,
  );

  await page.reload();
  await expect(startButton).toBeVisible();
  await expect(
    page.getByRole("heading", { name: homeworkTitle }),
  ).not.toBeVisible();
  await startButton.click();
  await expect(
    page.getByRole("heading", { name: homeworkTitle }),
  ).toBeVisible();
  await expect(page.getByText("預計完成時間")).toBeVisible();

  const extraTask = await browserRequest<{ id: string; version: number }>(
    page,
    "/api/v1/tasks",
    {
      method: "POST",
      idempotencyKey: crypto.randomUUID(),
      data: {
        ...taskPayloads[2],
        title: `新的短任務 ${suffix}`,
        deadlineLocalDate: addDays(today, 1),
        remainingMin: 20,
      },
    },
  );
  expect(extraTask.status).toBe(201);
  if (extraTask.body.data) createdTasks.push(extraTask.body.data);

  const stale = await browserRequest(page, "/api/v1/decisions/recommend", {
    method: "POST",
    idempotencyKey: crypto.randomUUID(),
    data: {
      trigger: "manual_refresh",
      context: { device: "mac", availableMinutes: null, energy: null },
      expectedSnapshot: firstRecommendation.body.data?.decision.snapshotHash,
    },
  });
  expect(stale.status).toBe(409);
  expect(stale.body.error?.code).toBe("SNAPSHOT_CHANGED");

  await page.goto("/focus");
  await expect(startButton).toBeVisible();
  await startButton.click();
  const finalRecommendation = page.locator(
    "article.focus-card.recommendation h2",
  );
  await expect(finalRecommendation).toBeVisible();
  await expect(finalRecommendation).toHaveText(
    new RegExp(
      [homeworkTitle, videoTitle, scriptTitle, `新的短任務 ${suffix}`]
        .map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join("|"),
    ),
  );
  await page.waitForTimeout(300);
  await page.addStyleTag({
    content: ".skip { display: none !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-011/focus-${info.project.name}.png`,
    fullPage: true,
  });

  const allTasks = await browserRequest<{
    items: Array<{ id: string; version: number }>;
  }>(page, "/api/v1/tasks?includeArchived=false&limit=100", {
    method: "GET",
  });
  expect(allTasks.status).toBe(200);
  for (const task of allTasks.body.data?.items ?? []) {
    const archived = await browserRequest(page, `/api/v1/tasks/${task.id}`, {
      method: "DELETE",
      idempotencyKey: crypto.randomUUID(),
      expectedVersion: task.version,
    });
    expect(archived.status).toBe(200);
  }
  await page.reload();
  await expect(startButton).toBeVisible();
  await startButton.click();
  await expect(
    page.getByRole("heading", { name: "現在不需要勉強開始" }),
  ).toBeVisible();
  await expect(page.getByText("沒有任何已記錄任務")).toBeVisible();
});
