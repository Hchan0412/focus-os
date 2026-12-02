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
  const box = await page.locator("aside").boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport)
    throw new Error("Viewport or navigation is unavailable");
  if (info.project.name === "mobile") {
    expect(box.y + box.height).toBe(viewport.height);
    expect(box.width).toBe(viewport.width);
  } else {
    expect(box.x).toBe(0);
    expect(box.height).toBe(viewport.height);
  }
  for (const label of ["收件匣", "任務", "總覽", "設定", "專注"]) {
    const link = page.getByRole("link", { name: label, exact: true });
    await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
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
