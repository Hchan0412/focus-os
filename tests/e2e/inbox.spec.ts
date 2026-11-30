import { expect, test } from "@playwright/test";

test("DEV-006 captures, persists, classifies and confirms an inbox item", async ({
  page,
}, info) => {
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

  await page.goto("/inbox");
  await expect(
    page.getByRole("heading", { name: "一句話收進收件匣" }),
  ).toBeVisible();
  await expect(page.getByText("不需要 AI 或日曆授權")).toBeVisible();

  const suffix = crypto.randomUUID();
  const rawText = `E2E 快速記錄 ${suffix}`;
  const taskTitle = `E2E 收件匣任務 ${suffix}`;
  const startedAt = Date.now();
  await page.getByLabel("一句話記錄").fill(rawText);
  await page.getByRole("button", { name: "保存原文" }).click();
  await expect(page.getByText(/原文已保存（.*秒）/)).toBeVisible();
  expect(Date.now() - startedAt).toBeLessThan(15_000);

  await page.reload();
  const item = page.locator("article").filter({ hasText: rawText });
  await expect(item).toBeVisible();

  await item.getByLabel("分類").selectOption("work");
  await item.getByRole("button", { name: "儲存分類" }).click();
  await expect(item.locator(".inbox-kind")).toHaveText("工作");
  await expect(page.getByText("已分類為「工作」。")).toBeVisible();

  await page.addStyleTag({
    content: ".skip { display: none !important; }",
  });
  await page.screenshot({
    path: `docs/acceptance/dev-006/inbox-${info.project.name}.png`,
    fullPage: true,
  });

  await item.getByRole("button", { name: "確認為任務" }).click();
  await expect(item.getByLabel("任務名稱")).toHaveValue(rawText);
  await item.getByLabel("任務名稱").fill(taskTitle);
  await item.getByLabel("預估分鐘（選填）").fill("10");
  await item.getByRole("button", { name: "建立任務" }).click();
  await expect(item.locator(".inbox-status")).toHaveText("已轉為任務");
  await expect(
    page.getByText(`已建立任務「${taskTitle}」。原文仍保留在收件匣。`),
  ).toBeVisible();

  const taskResponse = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks?status=inbox&limit=100");
    return {
      status: response.status,
      body: await response.json(),
    };
  });
  expect(taskResponse.status).toBe(200);
  expect(
    taskResponse.body.data.items.some(
      (task: { title: string }) => task.title === taskTitle,
    ),
  ).toBe(true);
});
