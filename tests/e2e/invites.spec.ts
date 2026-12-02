import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

test("AUTH-002 invite requires the matching Google identity", async ({
  page,
}, info) => {
  const invitedEmail = `invited-${crypto.randomUUID()}@example.test`;
  const password = process.env.E2E_PASSWORD ?? "";
  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  let invitedUserId: string | null = null;

  try {
    await page.goto("/login");
    await page.getByLabel("電郵").fill(process.env.E2E_OWNER_EMAIL ?? "");
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await page.waitForURL(/\/(focus|settings)(?:\?.*)?$/);
    await page.goto("/settings");
    await page.getByLabel("工作時區").fill("Asia/Hong_Kong");
    await page.getByRole("button", { name: "確認時區" }).click();
    await page.waitForURL(/\/focus$/);
    await page.goto("/settings");

    await page.getByLabel("Google 帳戶 email").fill(invitedEmail);
    await page.getByRole("button", { name: "加入邀請" }).click();
    await expect(
      page.getByText(
        "邀請已建立；對方下一次使用同一 email 的 Google 帳戶登入時會自動啟用。",
      ),
    ).toBeVisible();
    await expect(page.getByText(invitedEmail)).toBeVisible();
    await page.screenshot({
      path: `docs/acceptance/auth-002/invite-controls-${info.project.name}.png`,
      fullPage: true,
    });

    const created = await admin.auth.admin.createUser({
      email: invitedEmail,
      password,
      email_confirm: true,
    });
    expect(created.error).toBeNull();
    invitedUserId = created.data.user?.id ?? null;
    if (!invitedUserId) throw new Error("Invited test user was not created");
    const memberClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const memberLogin = await memberClient.auth.signInWithPassword({
      email: invitedEmail,
      password,
    });
    expect(memberLogin.error).toBeNull();
    const claim = await memberClient.rpc("claim_account_invite");
    expect(claim.error).toBeNull();
    expect(claim.data).toMatchObject({
      ok: false,
      code: "GOOGLE_IDENTITY_REQUIRED",
    });

    await page.getByRole("button", { name: "登出" }).click();
    await page.waitForURL(/\/login$/);
    await page.getByLabel("電郵").fill(invitedEmail);
    await page.getByLabel("密碼").fill(password);
    await page.getByRole("button", { name: "登入", exact: true }).click();
    await page.waitForURL(/\/login\?status=google_identity_required$/);
    await expect(
      page.getByText("受邀帳戶必須先使用 Google 登入完成啟用。", {
        exact: true,
      }),
    ).toBeVisible();
  } finally {
    if (invitedUserId) {
      const deleted = await admin.auth.admin.deleteUser(invitedUserId);
      expect(deleted.error).toBeNull();
    }
    await admin.from("account_invites").delete().eq("email", invitedEmail);
  }
});
