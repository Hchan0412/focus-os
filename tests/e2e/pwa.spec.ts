import { expect, type Page, test } from "@playwright/test";

async function signIn(page: Page) {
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
}

test("DEV-021 caches a recommendation, queues one offline capture and clears private data on logout", async ({
  page,
}, info) => {
  await signIn(page);
  const suffix = crypto.randomUUID();
  const taskTitle = "離線推薦 PWA 驗收";
  const offlineText = `離線原文 ${suffix}`;
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Hong_Kong",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date()),
  );
  const taskResponse = await page.evaluate(
    async ({ title, deadline }) => {
      const response = await fetch("/api/v1/tasks", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          title,
          commitment: "committed",
          deadlineKind: "hard",
          deadlineLocalDate: deadline,
          deadlineTimezone: "Asia/Hong_Kong",
          remainingMin: 5,
          originalEstimateMin: 5,
          importance: 100,
          consequence: 100,
          responsibility: 100,
          minChunkMin: 5,
          allowedDevices: ["mac", "iphone", "ipad"],
        }),
      });
      return { status: response.status, body: await response.json() };
    },
    { title: taskTitle, deadline: today },
  );
  expect(taskResponse.status, JSON.stringify(taskResponse.body)).toBe(201);

  await page.goto("/focus");
  await page.getByRole("button", { name: "開始，顯示現在要做的工作" }).click();
  await expect(page.getByRole("heading", { name: taskTitle })).toBeVisible();
  await page.waitForFunction(async () => {
    if (!("serviceWorker" in navigator)) return false;
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null;
  });
  const cachedPaths = await page.evaluate(async () => {
    const names = await caches.keys();
    const requests = await Promise.all(
      names.map(async (name) => {
        const cache = await caches.open(name);
        return (await cache.keys()).map(
          (request) => new URL(request.url).pathname,
        );
      }),
    );
    return requests.flat();
  });
  expect(cachedPaths.some((path) => path.startsWith("/api/"))).toBe(false);
  expect(cachedPaths).not.toContain("/focus");
  expect(cachedPaths).toContain("/offline.html");
  await expect
    .poll(async () => {
      return page.evaluate(async () => {
        const database = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("focus-os-private", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const transaction = database.transaction(
          ["entries", "metadata"],
          "readonly",
        );
        const account = await new Promise<{ accountId?: string } | undefined>(
          (resolve, reject) => {
            const request = transaction
              .objectStore("metadata")
              .get("active-account");
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
          },
        ).catch(() => undefined);
        if (!account?.accountId) {
          database.close();
          return false;
        }
        const snapshot = await new Promise<unknown>((resolve, reject) => {
          const request = transaction
            .objectStore("entries")
            .get(`${account.accountId}:snapshot:latest`);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        database.close();
        return Boolean(snapshot);
      });
    })
    .toBe(true);

  await page.context().setOffline(true);
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name: "目前離線" })).toBeVisible();
  await expect(page.getByRole("heading", { name: taskTitle })).toBeVisible();
  await page.getByLabel("快速記錄一句話").fill(offlineText);
  await page.getByRole("button", { name: "保存在本機" }).click();
  await expect(
    page.getByText("已保存在這部裝置；恢復連線後只會上傳一次。"),
  ).toBeVisible();
  await expect(page.getByText("1 條原文等待同步")).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/dev-021-023/pwa-offline-${info.project.name}.png`,
    fullPage: true,
  });

  await page.context().setOffline(false);
  await page.goto("/focus");
  await expect
    .poll(async () => {
      return page.evaluate(
        async ({ rawText }) => {
          const response = await fetch("/api/v1/inbox?limit=100");
          const body = await response.json();
          return body.data.items.filter(
            (item: { rawText: string }) => item.rawText === rawText,
          ).length;
        },
        { rawText: offlineText },
      );
    })
    .toBe(1);

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "匯出與刪除" })).toBeVisible();
  await expect(page.getByText(/最近推薦快取/)).toBeVisible();
  await page.screenshot({
    path: `docs/acceptance/dev-021-023/data-controls-${info.project.name}.png`,
    fullPage: true,
  });
  await page.getByRole("button", { name: "登出並清除本機私人快取" }).click();
  await expect(page).toHaveURL(/\/login$/);
  const privateEntries = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("focus-os-private", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = database.transaction(
      ["entries", "metadata"],
      "readonly",
    );
    const count = await new Promise<number>((resolve, reject) => {
      const request = transaction.objectStore("entries").count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const metadata = await new Promise<number>((resolve, reject) => {
      const request = transaction.objectStore("metadata").count();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return count + metadata;
  });
  expect(privateEntries).toBe(0);
});
