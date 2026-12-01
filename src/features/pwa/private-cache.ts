import {
  buildCachedRecommendation,
  type CachedRecommendation,
} from "./cache-model";

const databaseName = "focus-os-private";
const databaseVersion = 1;
const entriesStore = "entries";
const metadataStore = "metadata";

type CacheEntry = {
  key: string;
  accountId: string;
  kind: "snapshot" | "outbox";
  value: unknown;
  updatedAt: string;
};

type OutboxValue = {
  mutationId: string;
  rawText: string;
  queuedAt: string;
};

type MetadataValue = {
  key: "active-account";
  accountId: string;
};

export type FlushOutboxResult = {
  sent: number;
  remaining: number;
  failed: boolean;
};

function requestResult<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionComplete(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function openPrivateCache() {
  if (typeof indexedDB === "undefined")
    return Promise.reject(new Error("IndexedDB is unavailable"));
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, databaseVersion);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(entriesStore)) {
        const entries = database.createObjectStore(entriesStore, {
          keyPath: "key",
        });
        entries.createIndex("accountId", "accountId");
      }
      if (!database.objectStoreNames.contains(metadataStore))
        database.createObjectStore(metadataStore, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function snapshotKey(userId: string) {
  return `${userId}:snapshot:latest`;
}

function outboxKey(userId: string, mutationId: string) {
  return `${userId}:outbox:${mutationId}`;
}

export async function ensurePrivateCacheAccount(userId: string) {
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(
      [entriesStore, metadataStore],
      "readwrite",
    );
    const entries = transaction.objectStore(entriesStore);
    const metadata = transaction.objectStore(metadataStore);
    const current = (await requestResult(metadata.get("active-account"))) as
      | MetadataValue
      | undefined;
    if (current && current.accountId !== userId) entries.clear();
    metadata.put({ key: "active-account", accountId: userId });
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}

export async function saveCachedRecommendation(
  userId: string,
  recommendation: CachedRecommendation,
) {
  await ensurePrivateCacheAccount(userId);
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(entriesStore, "readwrite");
    transaction.objectStore(entriesStore).put({
      key: snapshotKey(userId),
      accountId: userId,
      kind: "snapshot",
      value: recommendation,
      updatedAt: recommendation.savedAt,
    } satisfies CacheEntry);
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}

export async function cacheAssessment(
  userId: string,
  assessment: Parameters<typeof buildCachedRecommendation>[0],
) {
  await saveCachedRecommendation(
    userId,
    buildCachedRecommendation(assessment, userId),
  );
}

export async function loadCachedRecommendation(userId: string) {
  await ensurePrivateCacheAccount(userId);
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(entriesStore, "readonly");
    const entry = (await requestResult(
      transaction.objectStore(entriesStore).get(snapshotKey(userId)),
    )) as CacheEntry | undefined;
    await transactionComplete(transaction);
    return (entry?.value as CachedRecommendation | undefined) ?? null;
  } finally {
    database.close();
  }
}

export async function enqueueInboxCapture(
  userId: string,
  input: { rawText: string; mutationId: string },
) {
  await ensurePrivateCacheAccount(userId);
  const queuedAt = new Date().toISOString();
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(entriesStore, "readwrite");
    transaction.objectStore(entriesStore).put({
      key: outboxKey(userId, input.mutationId),
      accountId: userId,
      kind: "outbox",
      value: {
        mutationId: input.mutationId,
        rawText: input.rawText,
        queuedAt,
      } satisfies OutboxValue,
      updatedAt: queuedAt,
    } satisfies CacheEntry);
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}

async function outboxEntries(userId: string) {
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(entriesStore, "readonly");
    const entries = (await requestResult(
      transaction.objectStore(entriesStore).getAll(),
    )) as CacheEntry[];
    await transactionComplete(transaction);
    return entries
      .filter(
        (entry) =>
          entry.accountId === userId &&
          entry.kind === "outbox" &&
          entry.key.startsWith(`${userId}:outbox:`),
      )
      .sort((left, right) => left.updatedAt.localeCompare(right.updatedAt));
  } finally {
    database.close();
  }
}

async function deleteEntry(key: string) {
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(entriesStore, "readwrite");
    transaction.objectStore(entriesStore).delete(key);
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}

export async function cachedOutboxCount(userId: string) {
  return (await outboxEntries(userId)).length;
}

export async function flushInboxOutbox(
  userId: string,
  request: typeof fetch = fetch,
): Promise<FlushOutboxResult> {
  await ensurePrivateCacheAccount(userId);
  const entries = await outboxEntries(userId);
  let sent = 0;
  for (const entry of entries) {
    const value = entry.value as OutboxValue;
    try {
      const response = await request("/api/v1/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": value.mutationId,
        },
        body: JSON.stringify({ rawText: value.rawText, kind: "unsorted" }),
      });
      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) break;
        continue;
      }
      await deleteEntry(entry.key);
      sent += 1;
    } catch {
      break;
    }
  }
  const remaining = await cachedOutboxCount(userId);
  return { sent, remaining, failed: remaining > 0 };
}

export async function clearPrivateCache() {
  if (typeof indexedDB === "undefined") return;
  const database = await openPrivateCache();
  try {
    const transaction = database.transaction(
      [entriesStore, metadataStore],
      "readwrite",
    );
    transaction.objectStore(entriesStore).clear();
    transaction.objectStore(metadataStore).clear();
    await transactionComplete(transaction);
  } finally {
    database.close();
  }
}
