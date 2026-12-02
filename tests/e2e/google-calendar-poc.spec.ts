import { expect, test } from "@playwright/test";

test("DEV-004 shows a safe Google Calendar setup state on desktop and mobile", async ({
  page,
}, info) => {
  await page.goto("/login");
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/(focus|settings)(?:\?.*)?$/);
  if (page.url().includes("/settings")) {
    await page.getByLabel("工作時區").fill("America/New_York");
    await page.getByRole("button", { name: "確認時區" }).click();
    await page.waitForURL(/\/focus$/);
  }
  await page.goto("/dev/google-calendar-poc");
  await expect(
    page.getByRole("heading", { name: "Google Calendar PoC" }),
  ).toBeVisible();
  await expect(page.getByText("只讀忙碌時段")).toBeVisible();
  await expect(page.getByText("尚未完成設定", { exact: false })).toBeVisible();
  const connectLink = page.getByRole("link", {
    name: "連接 Google Calendar",
  });
  await expect(connectLink).toBeVisible();
  await expect(
    page.getByText(
      "這個 PoC 只要求 FreeBusy 與日曆清單權限，不會新增、修改或刪除 Google Calendar 行程。",
    ),
  ).toBeVisible();
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflows).toBe(false);
  await connectLink.scrollIntoViewIfNeeded();
  await expect(connectLink).toBeInViewport();
  await page.screenshot({
    path: info.outputPath(`google-calendar-poc-${info.project.name}.png`),
    mask: [page.getByText(process.env.E2E_OWNER_EMAIL ?? "", { exact: true })],
  });
});
