import { createHash } from "node:crypto";
import { z } from "zod";

export const GOOGLE_CALENDAR_FREEBUSY_SCOPE =
  "https://www.googleapis.com/auth/calendar.freebusy";
export const GOOGLE_CALENDAR_LIST_READONLY_SCOPE =
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly";
export const GOOGLE_CALENDAR_EVENTS_SCOPE =
  "https://www.googleapis.com/auth/calendar.events";
export const GOOGLE_CALENDAR_SCOPES = [
  GOOGLE_CALENDAR_FREEBUSY_SCOPE,
  GOOGLE_CALENDAR_LIST_READONLY_SCOPE,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
] as const;

const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_CALENDAR_LIST_ENDPOINT =
  "https://www.googleapis.com/calendar/v3/users/me/calendarList";
const GOOGLE_FREEBUSY_ENDPOINT =
  "https://www.googleapis.com/calendar/v3/freeBusy";
const GOOGLE_CALENDAR_EVENTS_ENDPOINT =
  "https://www.googleapis.com/calendar/v3/calendars";

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
};

export type GoogleToken = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: string;
  scope: string;
};

export type GoogleCalendarSummary = {
  id: string;
  name: string;
  timezone: string | null;
  accessRole: string | null;
  selected: boolean;
  primary: boolean;
};

export type BusyInterval = {
  calendarId: string;
  start: string;
  end: string;
};

export type MergedBusyInterval = {
  start: string;
  end: string;
  calendarIds: string[];
};

export type FreeBusyFailure = {
  calendarId: string;
  reasons: string[];
};

export type NormalizedFreeBusy = {
  intervals: BusyInterval[];
  failures: FreeBusyFailure[];
  coverageStart: string;
  coverageEnd: string;
};

export type GoogleCalendarEventInput = {
  title: string;
  description: string | null;
  status: string;
  startAt: string;
  endAt: string;
  timezone: string;
  taskId: string;
};

export type GoogleCalendarEvent = {
  id: string;
  etag: string | null;
  htmlLink: string | null;
};

type GoogleCalendarErrorCode =
  | "authorization_denied"
  | "configuration"
  | "refresh_token_missing"
  | "google_api_error"
  | "not_found"
  | "invalid_response";

export class GoogleCalendarError extends Error {
  readonly code: GoogleCalendarErrorCode;
  readonly status?: number;

  constructor(code: GoogleCalendarErrorCode, message: string, status?: number) {
    super(message);
    this.name = "GoogleCalendarError";
    this.code = code;
    this.status = status;
  }
}

const tokenResponse = z
  .object({
    access_token: z.string().min(1),
    expires_in: z.number().int().positive(),
    token_type: z.string(),
    scope: z.string(),
    refresh_token: z.string().min(1).optional(),
  })
  .passthrough();

const tokenErrorResponse = z
  .object({
    error: z.string(),
    error_description: z.string().optional(),
  })
  .passthrough();

const calendarListResponse = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.string().min(1),
            summary: z.string().optional(),
            timeZone: z.string().optional(),
            accessRole: z.string().optional(),
            selected: z.boolean().optional(),
            primary: z.boolean().optional(),
          })
          .passthrough(),
      )
      .default([]),
    nextPageToken: z.string().optional(),
  })
  .passthrough();

const freeBusyResponse = z
  .object({
    timeMin: z.iso.datetime({ offset: true }),
    timeMax: z.iso.datetime({ offset: true }),
    calendars: z.record(
      z.string(),
      z
        .object({
          errors: z
            .array(
              z
                .object({
                  domain: z.string().optional(),
                  reason: z.string().optional(),
                })
                .passthrough(),
            )
            .optional(),
          busy: z
            .array(
              z
                .object({
                  start: z.iso.datetime({ offset: true }),
                  end: z.iso.datetime({ offset: true }),
                })
                .passthrough(),
            )
            .optional(),
        })
        .passthrough(),
    ),
  })
  .passthrough();

const calendarEventResponse = z
  .object({
    id: z.string().min(1),
    etag: z.string().optional(),
    htmlLink: z.string().url().optional(),
  })
  .passthrough();

function getConfiguredValue(
  env: Record<string, string | undefined>,
  key: string,
) {
  const value = env[key]?.trim();
  return value || null;
}

export function googleOAuthConfig(
  env: Record<string, string | undefined> = process.env,
): GoogleOAuthConfig | null {
  const clientId = getConfiguredValue(env, "GOOGLE_CLIENT_ID");
  const clientSecret = getConfiguredValue(env, "GOOGLE_CLIENT_SECRET");
  const redirectUri = getConfiguredValue(env, "GOOGLE_OAUTH_REDIRECT_URI");
  if (!clientId || !redirectUri) return null;
  return {
    clientId,
    ...(clientSecret && { clientSecret }),
    redirectUri,
  };
}

export function googleCalendarPocEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return env.GOOGLE_CALENDAR_POC_ENABLED === "true";
}

export function createPkcePair(randomBytes: (size: number) => Buffer) {
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function buildGoogleAuthorizationUrl(
  config: GoogleOAuthConfig,
  state: string,
  codeChallenge: string,
) {
  const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_CALENDAR_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("response_mode", "form_post");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url;
}

async function readTokenResponse(
  response: Response,
  requiredScopes: readonly string[] = [],
) {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsedError = tokenErrorResponse.safeParse(body);
    const code = parsedError.success ? parsedError.data.error : null;
    if (code === "invalid_grant" || code === "access_denied")
      throw new GoogleCalendarError(
        "authorization_denied",
        "Google 授權已失效，請重新連接。",
        response.status,
      );
    throw new GoogleCalendarError(
      "google_api_error",
      "Google OAuth token endpoint 回傳失敗。",
      response.status,
    );
  }
  const parsed = tokenResponse.safeParse(body);
  if (!parsed.success)
    throw new GoogleCalendarError(
      "invalid_response",
      "Google OAuth 回應格式無效。",
      response.status,
    );
  const grantedScopes = new Set(parsed.data.scope.split(/\s+/).filter(Boolean));
  if (requiredScopes.some((scope) => !grantedScopes.has(scope)))
    throw new GoogleCalendarError(
      "authorization_denied",
      "Google 未授予所需的日曆讀取權限，請重新連接。",
      response.status,
    );
  return {
    accessToken: parsed.data.access_token,
    refreshToken: parsed.data.refresh_token,
    expiresAt: new Date(
      Date.now() + parsed.data.expires_in * 1000,
    ).toISOString(),
    scope: parsed.data.scope,
  } satisfies GoogleToken;
}

export async function exchangeGoogleAuthorizationCode(
  config: GoogleOAuthConfig,
  input: { code: string; codeVerifier: string },
  fetchImpl: FetchLike = fetch,
) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    code: input.code,
    code_verifier: input.codeVerifier,
    redirect_uri: config.redirectUri,
    grant_type: "authorization_code",
  });
  if (config.clientSecret) body.set("client_secret", config.clientSecret);
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const token = await readTokenResponse(response, GOOGLE_CALENDAR_SCOPES);
  if (!token.refreshToken)
    throw new GoogleCalendarError(
      "refresh_token_missing",
      "Google 未回傳 refresh token，請撤銷授權後重新連接。",
    );
  return token;
}

export async function refreshGoogleAccessToken(
  config: GoogleOAuthConfig,
  refreshToken: string,
  fetchImpl: FetchLike = fetch,
) {
  const body = new URLSearchParams({
    client_id: config.clientId,
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });
  if (config.clientSecret) body.set("client_secret", config.clientSecret);
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const token = await readTokenResponse(response);
  return { ...token, refreshToken: token.refreshToken ?? refreshToken };
}

export async function revokeGoogleToken(
  token: string,
  fetchImpl: FetchLike = fetch,
) {
  const response = await fetchImpl(GOOGLE_REVOCATION_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
  if (!response.ok)
    throw new GoogleCalendarError(
      "google_api_error",
      "Google 未能完成授權撤銷。",
      response.status,
    );
}

async function readGoogleJson(
  response: Response,
  operation: string,
  options: { allowNotFound?: boolean } = {},
) {
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok)
    throw new GoogleCalendarError(
      response.status === 404 && options.allowNotFound
        ? "not_found"
        : response.status === 401 || response.status === 403
          ? "authorization_denied"
          : "google_api_error",
      `${operation} 失敗。`,
      response.status,
    );
  return body;
}

function eventEndpoint(calendarId: string, eventId?: string) {
  const encodedCalendarId = encodeURIComponent(calendarId);
  const encodedEventId = eventId ? `/${encodeURIComponent(eventId)}` : "";
  return `${GOOGLE_CALENDAR_EVENTS_ENDPOINT}/${encodedCalendarId}/events${encodedEventId}?sendUpdates=none`;
}

function eventBody(input: GoogleCalendarEventInput) {
  const detail = [
    input.description?.trim() || null,
    `FOCUS OS 任務狀態：${input.status}`,
  ]
    .filter((entry): entry is string => Boolean(entry))
    .join("\n\n")
    .slice(0, 8_000);
  return {
    summary: input.title,
    description: detail,
    start: { dateTime: input.startAt, timeZone: input.timezone },
    end: { dateTime: input.endAt, timeZone: input.timezone },
    transparency: "opaque",
    extendedProperties: {
      private: {
        focusOsTaskId: input.taskId,
        focusOsManaged: "true",
      },
    },
  };
}

function parseCalendarEvent(body: unknown, operation: string) {
  const parsed = calendarEventResponse.safeParse(body);
  if (!parsed.success)
    throw new GoogleCalendarError(
      "invalid_response",
      `${operation}回應格式無效。`,
    );
  return {
    id: parsed.data.id,
    etag: parsed.data.etag ?? null,
    htmlLink: parsed.data.htmlLink ?? null,
  } satisfies GoogleCalendarEvent;
}

export async function insertGoogleCalendarEvent(
  accessToken: string,
  calendarId: string,
  input: GoogleCalendarEventInput,
  fetchImpl: FetchLike = fetch,
) {
  const response = await fetchImpl(eventEndpoint(calendarId), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(eventBody(input)),
  });
  return parseCalendarEvent(
    await readGoogleJson(response, "建立 Google 日曆事件"),
    "建立 Google 日曆事件",
  );
}

export async function updateGoogleCalendarEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  input: GoogleCalendarEventInput,
  fetchImpl: FetchLike = fetch,
) {
  const response = await fetchImpl(eventEndpoint(calendarId, eventId), {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(eventBody(input)),
  });
  return parseCalendarEvent(
    await readGoogleJson(response, "更新 Google 日曆事件", {
      allowNotFound: true,
    }),
    "更新 Google 日曆事件",
  );
}

export async function listGoogleCalendars(
  accessToken: string,
  fetchImpl: FetchLike = fetch,
) {
  const calendars: GoogleCalendarSummary[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const url = new URL(GOOGLE_CALENDAR_LIST_ENDPOINT);
    url.searchParams.set("maxResults", "250");
    url.searchParams.set("minAccessRole", "freeBusyReader");
    url.searchParams.set("showHidden", "true");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const response = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const parsed = calendarListResponse.safeParse(
      await readGoogleJson(response, "列出 Google 日曆"),
    );
    if (!parsed.success)
      throw new GoogleCalendarError(
        "invalid_response",
        "Google CalendarList 回應格式無效。",
      );
    for (const item of parsed.data.items)
      calendars.push({
        id: item.id,
        name: item.summary ?? item.id,
        timezone: item.timeZone ?? null,
        accessRole: item.accessRole ?? null,
        selected: item.selected ?? true,
        primary: item.primary ?? false,
      });
    pageToken = parsed.data.nextPageToken;
    if (!pageToken) break;
  }
  return calendars;
}

export async function queryGoogleFreeBusy(
  accessToken: string,
  input: {
    timeMin: string;
    timeMax: string;
    timeZone: string;
    calendarIds: string[];
  },
  fetchImpl: FetchLike = fetch,
) {
  if (
    input.calendarIds.length === 0 ||
    input.calendarIds.length > 50 ||
    new Set(input.calendarIds).size !== input.calendarIds.length
  )
    throw new GoogleCalendarError(
      "invalid_response",
      "FreeBusy 每次需要 1–50 個不重複的日曆。",
    );
  const response = await fetchImpl(GOOGLE_FREEBUSY_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      timeMin: input.timeMin,
      timeMax: input.timeMax,
      timeZone: input.timeZone,
      calendarExpansionMax: input.calendarIds.length,
      items: input.calendarIds.map((id) => ({ id })),
    }),
  });
  const parsed = freeBusyResponse.safeParse(
    await readGoogleJson(response, "查詢 Google 忙碌時段"),
  );
  if (!parsed.success)
    throw new GoogleCalendarError(
      "invalid_response",
      "Google FreeBusy 回應格式無效。",
    );
  return parsed.data;
}

export function normalizeGoogleFreeBusy(
  response: z.infer<typeof freeBusyResponse>,
  calendarIds: string[],
): NormalizedFreeBusy {
  const coverageStartMs = Date.parse(response.timeMin);
  const coverageEndMs = Date.parse(response.timeMax);
  if (!(coverageStartMs < coverageEndMs))
    throw new GoogleCalendarError(
      "invalid_response",
      "Google FreeBusy coverage 無效。",
    );
  const intervals: BusyInterval[] = [];
  const failures: FreeBusyFailure[] = [];
  for (const calendarId of calendarIds) {
    const calendar = response.calendars[calendarId];
    if (!calendar) {
      failures.push({
        calendarId,
        reasons: ["Google 未回傳此日曆結果。"],
      });
      continue;
    }
    if (calendar.errors?.length) {
      failures.push({
        calendarId,
        reasons: calendar.errors.map(
          (error) => error.reason ?? error.domain ?? "unknown",
        ),
      });
      continue;
    }
    for (const busy of calendar.busy ?? []) {
      const startMs = Date.parse(busy.start);
      const endMs = Date.parse(busy.end);
      if (!(startMs < endMs)) {
        failures.push({
          calendarId,
          reasons: ["invalid_busy_interval"],
        });
        continue;
      }
      const clippedStart = Math.max(startMs, coverageStartMs);
      const clippedEnd = Math.min(endMs, coverageEndMs);
      if (clippedStart >= clippedEnd) continue;
      intervals.push({
        calendarId,
        start: new Date(clippedStart).toISOString(),
        end: new Date(clippedEnd).toISOString(),
      });
    }
  }
  return {
    intervals,
    failures,
    coverageStart: new Date(coverageStartMs).toISOString(),
    coverageEnd: new Date(coverageEndMs).toISOString(),
  };
}

export function mergeBusyIntervals(
  intervals: BusyInterval[],
): MergedBusyInterval[] {
  const sorted = [...intervals].sort(
    (left, right) =>
      Date.parse(left.start) - Date.parse(right.start) ||
      Date.parse(left.end) - Date.parse(right.end) ||
      left.calendarId.localeCompare(right.calendarId),
  );
  const merged: Array<MergedBusyInterval & { endMs: number }> = [];
  for (const interval of sorted) {
    const startMs = Date.parse(interval.start);
    const endMs = Date.parse(interval.end);
    const current = merged.at(-1);
    if (current && startMs <= current.endMs) {
      current.endMs = Math.max(current.endMs, endMs);
      current.end = new Date(current.endMs).toISOString();
      if (!current.calendarIds.includes(interval.calendarId))
        current.calendarIds.push(interval.calendarId);
    } else {
      merged.push({
        start: new Date(startMs).toISOString(),
        end: new Date(endMs).toISOString(),
        endMs,
        calendarIds: [interval.calendarId],
      });
    }
  }
  return merged.map(({ start, end, calendarIds }) => ({
    start,
    end,
    calendarIds,
  }));
}
