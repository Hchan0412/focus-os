import type { GoogleToken } from "./google-calendar";

export type GoogleOAuthTransaction = {
  userId: string;
  codeVerifier: string;
  expiresAtMs: number;
};

export type GooglePocResult = {
  kind: "success" | "error";
  message: string;
  generatedAt: string;
  refreshedAccessToken: boolean;
  coverageStart?: string;
  coverageEnd?: string;
  intervalCount?: number;
  mergedIntervalCount?: number;
  failures?: Array<{ calendarId: string; reasons: string[] }>;
  intervals?: Array<{ start: string; end: string; calendarIds: string[] }>;
};

type Store = {
  transactions: Map<string, GoogleOAuthTransaction>;
  tokens: Map<string, GoogleToken>;
  results: Map<string, GooglePocResult>;
};

const globalStore = globalThis as typeof globalThis & {
  __focusOsGoogleCalendarPoc?: Store;
};
const store = globalStore.__focusOsGoogleCalendarPoc ?? {
  transactions: new Map(),
  tokens: new Map(),
  results: new Map(),
};
globalStore.__focusOsGoogleCalendarPoc = store;

export function saveOAuthTransaction(
  state: string,
  transaction: GoogleOAuthTransaction,
) {
  const now = Date.now();
  for (const [key, value] of store.transactions)
    if (value.expiresAtMs <= now) store.transactions.delete(key);
  store.transactions.set(state, transaction);
}

export function consumeOAuthTransaction(state: string) {
  const transaction = store.transactions.get(state);
  store.transactions.delete(state);
  if (!transaction || transaction.expiresAtMs <= Date.now()) return null;
  return transaction;
}

export function savePocToken(userId: string, token: GoogleToken) {
  store.tokens.set(userId, token);
}

export function getPocToken(userId: string) {
  return store.tokens.get(userId) ?? null;
}

export function deletePocToken(userId: string) {
  store.tokens.delete(userId);
  store.results.delete(userId);
}

export function savePocResult(userId: string, result: GooglePocResult) {
  store.results.set(userId, result);
}

export function getPocResult(userId: string) {
  return store.results.get(userId) ?? null;
}
