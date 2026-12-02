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

test("DEV-028 creates clarifications and applies a task update from an answer", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await login(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const title = `整理客戶資料 ${suffix}`;

  await page.getByLabel("快速記錄一句話").fill(title);
  await page.getByRole("button", { name: "記下" }).click();
  await expect(page.locator(".quick-capture-draft")).toBeVisible();
  await page.getByRole("button", { name: "建立這個任務" }).click();
  await expect(page.getByText(/AI 追問會在背景整理/)).toBeVisible();
  await page.getByRole("link", { name: "稍後查看 AI 追問" }).click();
  await expect(page).toHaveURL(/\/inbox$/);

  const followUp = page
    .locator(".followup-card")
    .filter({ hasText: title })
    .filter({ hasText: "多少時間" })
    .first();
  await expect
    .poll(
      async () => {
        if (await followUp.count()) return true;
        await page.reload();
        return (await followUp.count()) > 0;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await expect(followUp.getByText(/多少時間/)).toBeVisible();
  await followUp
    .getByLabel("回答或更新進展")
    .fill("大約需要 2 小時，完成時要交一份客戶摘要。");
  await followUp.getByRole("button", { name: "交給 AI 更新任務" }).click();
  await expect(page.getByText(`已根據回覆更新「${title}」。`)).toBeVisible();
  await page.getByRole("button", { name: "顯示已處理" }).click();
  const appliedFollowUp = page
    .locator(".followup-card")
    .filter({ hasText: title })
    .filter({ hasText: "多少時間" })
    .first();
  await expect(appliedFollowUp.getByText("已套用更新")).toBeVisible();
  await expect(
    appliedFollowUp.getByText("估時更新為 2 小時", {
      exact: true,
    }),
  ).toBeVisible();

  const tasks = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?limit=100");
    return { status: response.status, body: await response.json() };
  });
  expect(tasks.status).toBe(200);
  const task = tasks.body.data.items.find((item: { title: string }) =>
    item.title.includes(suffix),
  );
  expect(task).toMatchObject({
    originalEstimateMin: 120,
    adjustedEstimateMin: 180,
  });

  await page.addStyleTag({
    content:
      ".skip, aside { display: none !important; } main { margin-left: 0 !important; }",
  });
  await page.locator(".followup-card").evaluateAll((cards, targetTitle) => {
    for (const card of cards)
      if (!card.textContent?.includes(targetTitle)) card.remove();
  }, title);
  await page.locator(".inbox-list li").evaluateAll((items, targetTitle) => {
    for (const item of items)
      if (!item.textContent?.includes(targetTitle)) item.remove();
  }, title);
  await page.screenshot({
    path: `docs/acceptance/dev-028/inbox-clarification-${info.project.name}.png`,
    fullPage: true,
  });

  if (task) {
    const archived = await page.evaluate(
      async ({ taskId, version }) => {
        const response = await fetch(`/api/v1/tasks/${taskId}`, {
          method: "DELETE",
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Expected-Version": String(version),
          },
        });
        return response.status;
      },
      { taskId: task.id, version: task.version },
    );
    expect(archived).toBe(200);
  }
});

test("DEV-028 stores multi-day school work in task fields instead of progress", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await login(page);
  const suffix = crypto.randomUUID().slice(0, 8);
  const title = `RCM Assignment 3 ${suffix}`;

  await page.getByLabel("快速記錄一句話").fill(title);
  await page.getByRole("button", { name: "記下" }).click();
  await expect(page.locator(".quick-capture-draft")).toBeVisible();
  await page.getByRole("button", { name: "建立這個任務" }).click();
  await expect(page.getByText(/AI 追問會在背景整理/)).toBeVisible();
  await page.getByRole("link", { name: "稍後查看 AI 追問" }).click();
  await expect(page).toHaveURL(/\/inbox$/);

  const followUp = page
    .locator(".followup-card")
    .filter({ hasText: title })
    .filter({ hasText: "多少時間" })
    .first();
  await expect
    .poll(
      async () => {
        if (await followUp.count()) return true;
        await page.reload();
        return (await followUp.count()) > 0;
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  await followUp
    .getByLabel("回答或更新進展")
    .fill("這是學校RCM科的Assignment3，我大概需要3天完成");
  await followUp.getByRole("button", { name: "交給 AI 更新任務" }).click();
  await expect(
    page.getByText("已套用目前可確認的更新，仍有下一條追問待回答。"),
  ).toBeVisible();
  await expect(
    page.getByText("估時更新為 3 天", { exact: true }).first(),
  ).toBeVisible();

  const tasks = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?limit=100");
    return { status: response.status, body: await response.json() };
  });
  expect(tasks.status).toBe(200);
  const task = tasks.body.data.items.find(
    (item: { title: string }) => item.title === title,
  );
  expect(task).toMatchObject({
    category: "學業",
    commitment: "personal",
    originalEstimateMin: 4_320,
    adjustedEstimateMin: 6_480,
    remainingMin: 4_320,
  });

  if (task) {
    const archived = await page.evaluate(
      async ({ taskId, version }) => {
        const response = await fetch(`/api/v1/tasks/${taskId}`, {
          method: "DELETE",
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Expected-Version": String(version),
          },
        });
        return response.status;
      },
      { taskId: task.id, version: task.version },
    );
    expect(archived).toBe(200);
  }
});
