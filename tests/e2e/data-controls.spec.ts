import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("DEV-022 exports private data without credentials and rejects failed reauthentication", async ({
  page,
}) => {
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

  const failure = await page.evaluate(async () => {
    const response = await fetch("/api/v1/account", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password: "definitely-wrong-password",
        confirmation: "DELETE MY ACCOUNT",
      }),
    });
    return { status: response.status, body: await response.json() };
  });
  expect(failure.status).toBe(401);
  expect(failure.body.error.code).toBe("REAUTHENTICATION_FAILED");

  await page.goto("/settings");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "下載我的資料 JSON" }).click();
  const download = await downloadPromise;
  const path = await download.path();
  if (!path) throw new Error("Export download did not produce a local file");
  const text = await readFile(path, "utf8");
  const exported = JSON.parse(text);
  expect(exported.data.account.email).toBe(process.env.E2E_OWNER_EMAIL);
  expect(exported.data.data).toHaveProperty("tasks");
  expect(exported.data.data).toHaveProperty("inboxItems");
  expect(text).not.toContain("token_ciphertext");
  expect(text).not.toContain("SUPABASE_SECRET_KEY");
  expect(text).not.toContain(process.env.E2E_PASSWORD ?? "");
});
