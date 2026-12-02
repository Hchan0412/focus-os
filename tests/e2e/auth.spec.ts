import { expect, test } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";

test("DEV-002 rejects public signup and a valid non-owner session", async ({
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
  const signup = await client.auth.signUp({
    email: `signup-${crypto.randomUUID()}@example.test`,
    password,
  });
  expect(signup.error?.code).toBe("signup_disabled");
  await page.goto("/login");
  await page.getByLabel("電郵").fill(email);
  await page.getByLabel("密碼").fill(password);
  await page.getByRole("button", { name: "登入" }).click();
  await expect(page.locator("form").getByRole("alert")).toContainText(
    "無法登入",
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
    await expect(page).toHaveURL(/\/login$/);
  }
});
