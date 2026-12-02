import { expect, type Page, test } from "@playwright/test";

async function browserRequest(
  page: Page,
  path: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "PUT";
    idempotencyKey: string;
    data?: Record<string, unknown>;
  },
) {
  return page.evaluate(
    async ({ path, options }) => {
      const response = await fetch(path, {
        method: options.method,
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": options.idempotencyKey,
        },
        body:
          options.data === undefined ? undefined : JSON.stringify(options.data),
      });
      return { status: response.status, body: await response.json() };
    },
    { path, options },
  );
}

test("DEV-005 validates idempotency and optimistic versions through the API", async ({
  page,
}, info) => {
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

  const inboxMutation = crypto.randomUUID();
  const firstInbox = await browserRequest(page, "/api/v1/inbox", {
    method: "POST",
    idempotencyKey: inboxMutation,
    data: { rawText: "先保存這句原文", kind: "work" },
  });
  expect(firstInbox.status, JSON.stringify(firstInbox.body)).toBe(201);
  const replay = await browserRequest(page, "/api/v1/inbox", {
    method: "POST",
    idempotencyKey: inboxMutation,
    data: { rawText: "先保存這句原文", kind: "work" },
  });
  expect(replay.status).toBe(201);
  expect(replay.body.data.id).toBe(firstInbox.body.data.id);

  const conflictingReplay = await browserRequest(page, "/api/v1/inbox", {
    method: "POST",
    idempotencyKey: inboxMutation,
    data: { rawText: "同一個 key 的另一次內容", kind: "work" },
  });
  expect(conflictingReplay.status).toBe(409);
  expect(conflictingReplay.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

  const taskCreateKey = crypto.randomUUID();
  const createdResponse = await browserRequest(page, "/api/v1/tasks", {
    method: "POST",
    idempotencyKey: taskCreateKey,
    data: {
      title: "建立 API 任務",
      commitment: "personal",
      originalEstimateMin: 20,
      allowedDevices: ["mac", "iphone"],
    },
  });
  expect(createdResponse.status).toBe(201);
  const created = createdResponse.body.data;
  expect(created.version).toBe(1);
  expect(created.adjustedEstimateMin).toBe(30);

  const updateKey = crypto.randomUUID();
  const updateBody = {
    expectedVersion: 1,
    patch: { title: "更新後任務" },
  };
  const updatedResponse = await browserRequest(
    page,
    `/api/v1/tasks/${created.id}`,
    {
      method: "PATCH",
      idempotencyKey: updateKey,
      data: updateBody,
    },
  );
  expect(updatedResponse.status).toBe(200);
  expect(updatedResponse.body.data.version).toBe(2);

  const staleResponse = await browserRequest(
    page,
    `/api/v1/tasks/${created.id}`,
    {
      method: "PATCH",
      idempotencyKey: crypto.randomUUID(),
      data: updateBody,
    },
  );
  expect(staleResponse.status).toBe(409);
  expect(staleResponse.body.error.code).toBe("VERSION_CONFLICT");
  expect(staleResponse.body.error.details.latestVersion).toBe(2);

  const availabilityDate =
    info.project.name === "mobile" ? "2026-12-02" : "2026-12-01";
  const existingAvailability = (await browserRequest(
    page,
    `/api/v1/availability/${availabilityDate}`,
    {
      method: "GET",
      idempotencyKey: crypto.randomUUID(),
    },
  )) as {
    status: number;
    body: { data: { availability: { version: number } | null } };
  };
  expect(existingAvailability.status).toBe(200);
  const availabilityResponse = await browserRequest(
    page,
    `/api/v1/availability/${availabilityDate}`,
    {
      method: "PUT",
      idempotencyKey: crypto.randomUUID(),
      data: {
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 0,
        expectedVersion: existingAvailability.body.data?.availability?.version,
      },
    },
  );
  expect(availabilityResponse.status).toBe(200);
  expect(availabilityResponse.body.data.plannedMinutes).toBe(0);
});
