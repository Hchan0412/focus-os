import { expect, test } from "@playwright/test";

test("DEV-002 owner login, timezone, responsive navigation and logout", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/(focus|settings)(?:\?.*)?$/);
  await page.goto("/settings");
  await page.getByLabel("工作時區").fill("America/New_York");
  await page.getByRole("button", { name: "確認時區" }).click();
  await expect(page).toHaveURL(/\/focus$/);
  await expect(
    page.getByRole("button", { name: "開始，顯示現在要做的工作" }),
  ).toBeVisible();
  const trigger = page.getByRole("button", { name: "開啟選單" });
  const menu = page.getByRole("dialog", { name: "主要選單" });
  await trigger.click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("link")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  for (const label of ["收件匣", "任務", "總覽", "設定", "專注"]) {
    await trigger.click();
    const link = menu.getByRole("link", { name: label, exact: true });
    const href = await link.getAttribute("href");
    await link.click();
    await page.waitForURL((url) => url.pathname === href);
    await expect(menu).not.toBeVisible();
  }
  await page.goto("/settings");
  await expect(page.getByLabel("工作時區")).toHaveValue("America/New_York");
  await page.screenshot({
    path: info.outputPath("timezone.png"),
    mask: [page.getByText(process.env.E2E_OWNER_EMAIL ?? "", { exact: true })],
  });
  await page.getByRole("button", { name: "登出" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/focus");
  await expect(page).toHaveURL(/\/login$/);
  await page.screenshot({ path: info.outputPath("signed-out.png") });
});
