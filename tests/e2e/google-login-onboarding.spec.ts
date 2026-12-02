import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

test("AUTH-001 reports a cancelled Google login without creating a session", async ({
  page,
}) => {
  await page.goto("/auth/callback?intent=signin&error=access_denied");
  await expect(page).toHaveURL(/\/login\?status=oauth_denied$/);
  await expect(
    page.getByText("Google 登入未完成。你可以再試一次。", { exact: true }),
  ).toBeVisible();
});

test("AUTH-001 offers Google login and optional calendar onboarding", async ({
  page,
}, info) => {
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const ownerId = process.env.E2E_OWNER_ID;
  if (!ownerId) throw new Error("Missing E2E owner id");
  const reset = await admin.auth.admin.updateUserById(ownerId, {
    user_metadata: {
      calendar_onboarding_completed: false,
      timezone: null,
    },
  });
  expect(reset.error).toBeNull();

  await page.goto("/login");
  await expect(
    page.getByRole("button", { name: "使用 Google 登入" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "備援登入" })).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/auth-001/login-${info.project.name}.png`,
    fullPage: true,
  });

  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/settings\?welcome=1$/);
  await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
  await page.getByRole("button", { name: "確認時區" }).click();
  await page.waitForURL(/\/onboarding\/calendar$/);

  await expect(
    page.getByRole("heading", {
      name: "連接 Google 日曆，讓推薦避開忙碌時段",
    }),
  ).toBeVisible();
  await expect(page.getByText(/這一步是可選的/)).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/auth-001/calendar-onboarding-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "稍後在設定連接" }).click();
  await page.waitForURL(/\/focus$/);

  await page.goto("/settings");
  await page.getByRole("button", { name: "登出" }).click();
  await page.waitForURL(/\/login$/);
  await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
  await page.getByLabel("密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await page.waitForURL(/\/focus$/);
});
