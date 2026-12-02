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

test("manual capacity route is removed from the working flow", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await login(page);
  await page.goto("/capacity");

  await expect(page).toHaveURL(/\/focus$/);
  await expect(page.getByLabel("每日可工作分鐘（上限）")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "儲存工作容量" })).toHaveCount(
    0,
  );
});
