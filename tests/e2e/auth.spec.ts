import { expect, test } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";

test("AUTH-002 rejects public email signup and an uninvited session", async ({
  page,
  context,
  baseURL,
}) => {
  const stored = new Map<string, string>();
  const client = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "",
    {
      cookies: {
        getAll: () => Array.from(stored, ([name, value]) => ({ name, value })),
        setAll: (updates) => {
          for (const { name, value } of updates) stored.set(name, value);
        },
      },
    },
  );
  const email = process.env.E2E_OTHER_EMAIL ?? "";
  const password = process.env.E2E_PASSWORD ?? "";
  await page.goto("/login");
  await page.getByLabel("電郵").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入", exact: true }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText(
    "尚未獲得 FOCUS OS 邀請",
  );

  const result = await client.auth.signInWithPassword({ email, password });
  expect(result.error).toBeNull();
  await context.addCookies(
    Array.from(stored, ([name, value]) => ({
      name,
      value,
      url: baseURL ?? "",
    })),
  );
  for (const route of [
    "focus",
    "inbox",
    "tasks",
    "overview",
    "overview/statistics",
    "settings",
  ]) {
    await page.goto(`/${route}`);
    await expect(page).toHaveURL(/\/login(?:\?.*)?$/);
  }
});
