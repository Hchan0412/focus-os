import { describe, expect, it, vi } from "vitest";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  exchangeGoogleAuthorizationCode,
  type FetchLike,
  type GoogleCalendarError,
  type GoogleOAuthConfig,
  googleOAuthConfig,
  insertGoogleCalendarEvent,
  listGoogleCalendars,
  mergeBusyIntervals,
  normalizeGoogleFreeBusy,
  queryGoogleFreeBusy,
  refreshGoogleAccessToken,
  updateGoogleCalendarEvent,
} from "../../src/server/calendar/google-calendar";

const config: GoogleOAuthConfig = {
  clientId: "client.apps.googleusercontent.com",
  clientSecret: "server-secret",
  redirectUri: "http://127.0.0.1:3000/api/dev/google-calendar/callback",
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("DEV-004 Google Calendar PoC", () => {
  it("DEV-004A requests only FreeBusy and CalendarList scopes with offline PKCE", () => {
    const { verifier, challenge } = createPkcePair(() => Buffer.alloc(48, 7));
    expect(verifier).toHaveLength(64);
    const url = buildGoogleAuthorizationUrl(config, "state-value", challenge);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "https://www.googleapis.com/auth/calendar.freebusy",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
      "https://www.googleapis.com/auth/calendar.events",
    ]);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("response_mode")).toBe("form_post");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBe("state-value");
  });

  it("DEV-004A supports current web clients that only provide a public client ID", () => {
    expect(
      googleOAuthConfig({
        GOOGLE_CLIENT_ID: "public-client-id",
        GOOGLE_OAUTH_REDIRECT_URI: config.redirectUri,
      }),
    ).toEqual({
      clientId: "public-client-id",
      redirectUri: config.redirectUri,
    });
  });

  it("DEV-004A rejects a token response without a refresh token", async () => {
    const fetchImpl: FetchLike = vi.fn(async () =>
      jsonResponse({
        access_token: "short-lived",
        expires_in: 3600,
        token_type: "Bearer",
        scope:
          "https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
      }),
    );
    await expect(
      exchangeGoogleAuthorizationCode(
        config,
        { code: "code", codeVerifier: "verifier" },
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: "refresh_token_missing" });
  });

  it("DEV-004A refreshes an access token without changing the refresh token", async () => {
    const fetchImpl: FetchLike = vi.fn(async () =>
      jsonResponse({
        access_token: "renewed-access",
        expires_in: 3600,
        token_type: "Bearer",
        scope:
          "https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
      }),
    );
    const token = await refreshGoogleAccessToken(
      config,
      "stored-refresh",
      fetchImpl,
    );
    expect(token.accessToken).toBe("renewed-access");
    expect(token.refreshToken).toBe("stored-refresh");
  });

  it("DEV-004C reports invalid_grant as reauthorization required", async () => {
    const fetchImpl: FetchLike = vi.fn(async () =>
      jsonResponse({ error: "invalid_grant" }, 400),
    );
    await expect(
      refreshGoogleAccessToken(config, "revoked-refresh", fetchImpl),
    ).rejects.toMatchObject({
      code: "authorization_denied",
      status: 400,
    } satisfies Partial<GoogleCalendarError>);
  });

  it("DEV-004B paginates calendar selection and preserves safe metadata", async () => {
    const fetchMock = vi.fn<FetchLike>(async (input) => {
      const url = new URL(input.toString());
      return url.searchParams.has("pageToken")
        ? jsonResponse({
            items: [
              {
                id: "team@example.com",
                summary: "Team",
                timeZone: "Asia/Hong_Kong",
                accessRole: "reader",
                selected: false,
              },
            ],
          })
        : jsonResponse({
            items: [
              {
                id: "primary",
                summary: "Personal",
                timeZone: "Asia/Hong_Kong",
                accessRole: "owner",
                selected: true,
                primary: true,
              },
            ],
            nextPageToken: "next",
          });
    });
    const calendars = await listGoogleCalendars("access", fetchMock);
    expect(calendars).toEqual([
      {
        id: "primary",
        name: "Personal",
        timezone: "Asia/Hong_Kong",
        accessRole: "owner",
        selected: true,
        primary: true,
      },
      {
        id: "team@example.com",
        name: "Team",
        timezone: "Asia/Hong_Kong",
        accessRole: "reader",
        selected: false,
        primary: false,
      },
    ]);
    const firstUrl = new URL(fetchMock.mock.calls[0][0].toString());
    expect(firstUrl.searchParams.get("minAccessRole")).toBe("freeBusyReader");
    expect(firstUrl.searchParams.get("showHidden")).toBe("true");
  });

  it("DEV-004B merges overlapping calendars and keeps failed sources busy-unknown", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse({
        timeMin: "2026-11-01T00:00:00-04:00",
        timeMax: "2026-11-04T00:00:00-05:00",
        calendars: {
          primary: {
            busy: [
              {
                start: "2026-11-02T01:30:00-04:00",
                end: "2026-11-02T02:30:00-04:00",
              },
            ],
          },
          team: {
            busy: [
              {
                start: "2026-11-02T02:00:00-05:00",
                end: "2026-11-02T03:00:00-05:00",
              },
            ],
          },
          broken: {
            errors: [{ domain: "global", reason: "notFound" }],
          },
        },
      }),
    );
    const response = await queryGoogleFreeBusy(
      "access",
      {
        timeMin: "2026-11-01T00:00:00-04:00",
        timeMax: "2026-11-04T00:00:00-05:00",
        timeZone: "America/New_York",
        calendarIds: ["primary", "team", "broken"],
      },
      fetchMock,
    );
    const normalized = normalizeGoogleFreeBusy(response, [
      "primary",
      "team",
      "broken",
    ]);
    expect(normalized.intervals).toHaveLength(2);
    expect(normalized.failures).toEqual([
      { calendarId: "broken", reasons: ["notFound"] },
    ]);
    expect(mergeBusyIntervals(normalized.intervals)).toEqual([
      {
        start: "2026-11-02T05:30:00.000Z",
        end: "2026-11-02T06:30:00.000Z",
        calendarIds: ["primary"],
      },
      {
        start: "2026-11-02T07:00:00.000Z",
        end: "2026-11-02T08:00:00.000Z",
        calendarIds: ["team"],
      },
    ]);
  });

  it("DEV-004B merges overlapping calendars without double-counting", () => {
    expect(
      mergeBusyIntervals([
        {
          calendarId: "primary",
          start: "2026-11-30T09:00:00Z",
          end: "2026-11-30T10:00:00Z",
        },
        {
          calendarId: "team",
          start: "2026-11-30T09:30:00Z",
          end: "2026-11-30T11:00:00Z",
        },
      ]),
    ).toEqual([
      {
        start: "2026-11-30T09:00:00.000Z",
        end: "2026-11-30T11:00:00.000Z",
        calendarIds: ["primary", "team"],
      },
    ]);
  });

  it("DEV-004B rejects FreeBusy requests beyond the provider limit", async () => {
    await expect(
      queryGoogleFreeBusy("access", {
        timeMin: "2026-11-30T00:00:00Z",
        timeMax: "2026-12-01T00:00:00Z",
        timeZone: "UTC",
        calendarIds: Array.from(
          { length: 51 },
          (_, index) => `calendar-${index}`,
        ),
      }),
    ).rejects.toMatchObject({ code: "invalid_response" });
  });

  it("creates one opaque Google event for a scheduled task", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse({
        id: "event-123",
        etag: '"etag-1"',
        htmlLink: "https://calendar.google.com/calendar/event?eid=example",
      }),
    );
    const event = await insertGoogleCalendarEvent(
      "access",
      "primary@example.com",
      {
        title: "交客戶報告",
        description: "整理最新數字",
        status: "ready",
        startAt: "2026-12-03T01:00:00.000Z",
        endAt: "2026-12-03T02:00:00.000Z",
        timezone: "Asia/Hong_Kong",
        taskId: "11111111-1111-4111-8111-111111111111",
      },
      fetchMock,
    );
    expect(event).toEqual({
      id: "event-123",
      etag: '"etag-1"',
      htmlLink: "https://calendar.google.com/calendar/event?eid=example",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain(
      "/calendars/primary%40example.com/events?sendUpdates=none",
    );
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({
      summary: "交客戶報告",
      transparency: "opaque",
      start: {
        dateTime: "2026-12-03T01:00:00.000Z",
        timeZone: "Asia/Hong_Kong",
      },
      end: {
        dateTime: "2026-12-03T02:00:00.000Z",
        timeZone: "Asia/Hong_Kong",
      },
      extendedProperties: {
        private: {
          focusOsTaskId: "11111111-1111-4111-8111-111111111111",
          focusOsManaged: "true",
        },
      },
    });
  });

  it("updates the existing Google event instead of creating another", async () => {
    const fetchMock = vi.fn<FetchLike>(async () =>
      jsonResponse({ id: "event-123", etag: '"etag-2"' }),
    );
    await updateGoogleCalendarEvent(
      "access",
      "primary",
      "event-123",
      {
        title: "交客戶報告（已完成）",
        description: null,
        status: "completed",
        startAt: "2026-12-03T01:00:00.000Z",
        endAt: "2026-12-03T02:00:00.000Z",
        timezone: "Asia/Hong_Kong",
        taskId: "11111111-1111-4111-8111-111111111111",
      },
      fetchMock,
    );
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.toString()).toContain("/events/event-123?sendUpdates=none");
    expect(init?.method).toBe("PATCH");
    expect(JSON.parse(String(init?.body)).description).toContain(
      "FOCUS OS 任務狀態：completed",
    );
  });
});
