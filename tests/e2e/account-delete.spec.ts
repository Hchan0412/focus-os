import { expect, test } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

test("DEV-022 @account-delete reauthenticates, revokes and cascades account deletion", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Deletion is verified once.");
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
  const created = await page.evaluate(async () => {
    const response = await fetch("/api/v1/tasks", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        title: "刪除帳戶測試資料",
        commitment: "personal",
      }),
    });
    return response.status;
  });
  expect(created).toBe(201);

  await page.goto("/settings");
  await page.getByText("刪除帳戶及所有個人資料").click();
  await page.getByLabel("舊有帳戶密碼").fill(process.env.E2E_PASSWORD ?? "");
  await page.getByLabel(/DELETE MY ACCOUNT/).fill("DELETE MY ACCOUNT");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "使用舊密碼驗證並刪除" }).click();
  await expect(page).toHaveURL(/\/login\?status=deleted$/);
  await expect(
    page.getByText("帳戶及個人資料已刪除，本機私人快取亦已清除。"),
  ).toBeVisible();

  const exportStatus = await page.evaluate(async () => {
    const response = await fetch("/api/v1/export");
    return response.status;
  });
  expect(exportStatus).toBe(401);

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.SUPABASE_SECRET_KEY ?? "",
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const userId = process.env.E2E_OWNER_ID;
  if (!userId) throw new Error("Missing E2E owner id");
  const [userResult, taskResult] = await Promise.all([
    admin.auth.admin.getUserById(userId),
    admin
      .from("tasks")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId),
  ]);
  expect(userResult.data.user).toBeNull();
  expect(taskResult.count).toBe(0);
});
