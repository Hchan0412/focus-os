import { expect, test } from "@playwright/test";

test("DEV-001 responsive navigation and demo focus card", async ({
  page,
}, info) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/focus$/);
  await expect(page.getByText("示範資料")).toBeVisible();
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
});
