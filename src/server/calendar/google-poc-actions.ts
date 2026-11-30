"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { requireOwner } from "@/server/auth/session";
import {
  GoogleCalendarError,
  type GoogleToken,
  googleCalendarPocEnabled,
  googleOAuthConfig,
  listGoogleCalendars,
  mergeBusyIntervals,
  normalizeGoogleFreeBusy,
  queryGoogleFreeBusy,
  refreshGoogleAccessToken,
  revokeGoogleToken,
} from "./google-calendar";
import {
  GOOGLE_POC_REFRESH_COOKIE,
  openGooglePocRefreshSession,
} from "./google-poc-crypto";
import {
  deletePocToken,
  getPocToken,
  savePocResult,
  savePocToken,
} from "./google-poc-store";

const POC_PATH = "/dev/google-calendar-poc";

function errorMessage(error: unknown) {
  if (error instanceof GoogleCalendarError) return error.message;
  return "Google Calendar PoC 操作失敗，請再試一次。";
}

async function currentToken(userId: string) {
  const encrypted = (await cookies()).get(GOOGLE_POC_REFRESH_COOKIE)?.value;
  const session = encrypted ? openGooglePocRefreshSession(encrypted) : null;
  const config = googleOAuthConfig();
  if (session?.userId === userId && config)
    return refreshGoogleAccessToken(config, session.refreshToken);
  return getPocToken(userId);
}

async function runFreeBusy(formData: FormData, forceTokenRefresh: boolean) {
  const { user, timezone } = await requireOwner();
  const now = new Date().toISOString();
  if (!googleCalendarPocEnabled()) {
    savePocResult(user.id, {
      kind: "error",
      message: "Google Calendar PoC 未啟用。",
      generatedAt: now,
      refreshedAccessToken: false,
    });
    revalidatePath(POC_PATH);
    return;
  }
  const config = googleOAuthConfig();
  let current: GoogleToken | null;
  try {
    current = await currentToken(user.id);
  } catch (error) {
    savePocResult(user.id, {
      kind: "error",
      message: errorMessage(error),
      generatedAt: now,
      refreshedAccessToken: false,
    });
    revalidatePath(POC_PATH);
    return;
  }
  if (!config || !current) {
    savePocResult(user.id, {
      kind: "error",
      message: config
        ? "尚未連接 Google Calendar。"
        : "Google OAuth 設定不完整。",
      generatedAt: now,
      refreshedAccessToken: false,
    });
    revalidatePath(POC_PATH);
    return;
  }
  if (!timezone) {
    savePocResult(user.id, {
      kind: "error",
      message: "請先確認 FOCUS OS 工作時區。",
      generatedAt: now,
      refreshedAccessToken: false,
    });
    revalidatePath(POC_PATH);
    return;
  }
  const selected = [
    ...new Set(
      formData
        .getAll("calendarId")
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
  if (selected.length === 0) {
    savePocResult(user.id, {
      kind: "error",
      message: "請至少選擇一個 Google 日曆。",
      generatedAt: now,
      refreshedAccessToken: false,
    });
    revalidatePath(POC_PATH);
    return;
  }
  let refreshedAccessToken = false;
  try {
    let token = current;
    if (
      forceTokenRefresh ||
      Date.parse(token.expiresAt) <= Date.now() + 60_000
    ) {
      if (!token.refreshToken)
        throw new GoogleCalendarError(
          "refresh_token_missing",
          "沒有可用的 refresh token，請重新連接 Google Calendar。",
        );
      token = await refreshGoogleAccessToken(config, token.refreshToken);
      savePocToken(user.id, token);
      refreshedAccessToken = true;
    }
    const calendars = await listGoogleCalendars(token.accessToken);
    const available = new Map(
      calendars.map((calendar) => [calendar.id, calendar]),
    );
    if (selected.some((calendarId) => !available.has(calendarId)))
      throw new GoogleCalendarError(
        "invalid_response",
        "所選日曆已不在目前連接的 Google 帳戶中，請重新載入。",
      );
    const start = new Date();
    const end = new Date(start.getTime() + 14 * 24 * 60 * 60 * 1000);
    const response = await queryGoogleFreeBusy(token.accessToken, {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      timeZone: timezone,
      calendarIds: selected,
    });
    const normalized = normalizeGoogleFreeBusy(response, selected);
    const merged = mergeBusyIntervals(normalized.intervals);
    savePocResult(user.id, {
      kind: normalized.failures.length === 0 ? "success" : "error",
      message:
        normalized.failures.length === 0
          ? refreshedAccessToken
            ? "Token 更新與 FreeBusy 查詢皆成功。"
            : "FreeBusy 查詢成功。"
          : "部分日曆查詢失敗；失敗來源未被視為空閒。",
      generatedAt: new Date().toISOString(),
      refreshedAccessToken,
      coverageStart: normalized.coverageStart,
      coverageEnd: normalized.coverageEnd,
      intervalCount: normalized.intervals.length,
      mergedIntervalCount: merged.length,
      failures: normalized.failures,
      intervals: merged.slice(0, 20),
    });
  } catch (error) {
    savePocResult(user.id, {
      kind: "error",
      message: errorMessage(error),
      generatedAt: new Date().toISOString(),
      refreshedAccessToken,
    });
  }
  revalidatePath(POC_PATH);
}

export async function syncGoogleFreeBusy(formData: FormData) {
  await runFreeBusy(formData, false);
}

export async function refreshAndSyncGoogleFreeBusy(formData: FormData) {
  await runFreeBusy(formData, true);
}

export async function disconnectGoogleCalendarPoc() {
  const { user } = await requireOwner();
  const cookieStore = await cookies();
  const encrypted = cookieStore.get(GOOGLE_POC_REFRESH_COOKIE)?.value;
  const session = encrypted ? openGooglePocRefreshSession(encrypted) : null;
  const memoryToken = getPocToken(user.id);
  const revocationToken =
    session?.userId === user.id
      ? session.refreshToken
      : (memoryToken?.refreshToken ?? memoryToken?.accessToken);
  if (revocationToken) {
    try {
      await revokeGoogleToken(revocationToken);
    } catch {
      // Local PoC state is cleared even if Google revocation is temporarily unavailable.
    }
  }
  cookieStore.delete(GOOGLE_POC_REFRESH_COOKIE);
  deletePocToken(user.id);
  revalidatePath(POC_PATH);
}
