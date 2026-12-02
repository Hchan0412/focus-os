import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  insertGoogleCalendarEvent,
  listGoogleCalendars,
  mergeBusyIntervals,
  normalizeGoogleFreeBusy,
  queryGoogleFreeBusy,
  refreshGoogleAccessToken,
  updateGoogleCalendarEvent,
} from "../../../src/server/calendar/google-calendar.ts";

const config = {
  clientId: "client.apps.googleusercontent.com",
  clientSecret: "server-secret",
  redirectUri: "http://127.0.0.1:3000/api/dev/google-calendar/callback",
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("DEV-004A uses only the approved scopes and offline PKCE", () => {
  const { challenge } = createPkcePair(() => Buffer.alloc(48, 7));
  const url = buildGoogleAuthorizationUrl(config, "state", challenge);
  assert.deepEqual(url.searchParams.get("scope").split(" "), [
    "https://www.googleapis.com/auth/calendar.freebusy",
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events",
  ]);
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("response_mode"), "form_post");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
});

test("DEV-004A refreshes access credentials", async () => {
  const token = await refreshGoogleAccessToken(
    config,
    "refresh-token",
    async () =>
      jsonResponse({
        access_token: "new-access-token",
        expires_in: 3600,
        token_type: "Bearer",
        scope:
          "https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
      }),
  );
  assert.equal(token.accessToken, "new-access-token");
  assert.equal(token.refreshToken, "refresh-token");
});

test("DEV-004C maps a revoked refresh token to reauthorization", async () => {
  await assert.rejects(
    refreshGoogleAccessToken(config, "revoked-token", async () =>
      jsonResponse({ error: "invalid_grant" }, 400),
    ),
    { code: "authorization_denied" },
  );
});

test("DEV-004B lists pages and merges multi-calendar DST intervals", async () => {
  let calendarPage = 0;
  const fetchImpl = async (input) => {
    const url = new URL(input.toString());
    if (url.pathname.endsWith("/calendarList")) {
      calendarPage++;
      return calendarPage === 1
        ? jsonResponse({
            items: [
              {
                id: "primary",
                summary: "Personal",
                timeZone: "America/New_York",
                accessRole: "owner",
                primary: true,
              },
            ],
            nextPageToken: "page-2",
          })
        : jsonResponse({
            items: [
              {
                id: "team",
                summary: "Team",
                timeZone: "America/New_York",
                accessRole: "reader",
              },
            ],
          });
    }
    return jsonResponse({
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
    });
  };
  const calendars = await listGoogleCalendars("access", fetchImpl);
  assert.equal(calendars.length, 2);
  const response = await queryGoogleFreeBusy(
    "access",
    {
      timeMin: "2026-11-01T00:00:00-04:00",
      timeMax: "2026-11-04T00:00:00-05:00",
      timeZone: "America/New_York",
      calendarIds: ["primary", "team", "broken"],
    },
    fetchImpl,
  );
  const normalized = normalizeGoogleFreeBusy(response, [
    "primary",
    "team",
    "broken",
  ]);
  assert.deepEqual(normalized.failures, [
    { calendarId: "broken", reasons: ["notFound"] },
  ]);
  assert.deepEqual(mergeBusyIntervals(normalized.intervals), [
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

test("DEV-004B merges overlapping calendars without double-counting", () => {
  assert.deepEqual(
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
    [
      {
        start: "2026-11-30T09:00:00.000Z",
        end: "2026-11-30T11:00:00.000Z",
        calendarIds: ["primary", "team"],
      },
    ],
  );
});

test("DEV-025 creates and updates only the task-owned Google event", async () => {
  const requests = [];
  const fetchImpl = async (input, init) => {
    requests.push({ url: input.toString(), init });
    return jsonResponse({
      id: "task-event-1",
      etag: `"etag-${requests.length}"`,
      htmlLink: "https://calendar.google.com/calendar/event?eid=task-event-1",
    });
  };
  const input = {
    title: "提交工作報告",
    description: "先完成結果摘要",
    status: "ready",
    startAt: "2026-12-04T01:00:00.000Z",
    endAt: "2026-12-04T02:00:00.000Z",
    timezone: "Asia/Hong_Kong",
    taskId: "11111111-1111-4111-8111-111111111111",
  };
  await insertGoogleCalendarEvent(
    "access",
    "owner@example.com",
    input,
    fetchImpl,
  );
  await updateGoogleCalendarEvent(
    "access",
    "owner@example.com",
    "task-event-1",
    input,
    fetchImpl,
  );
  assert.equal(requests[0].init.method, "POST");
  assert.equal(requests[1].init.method, "PATCH");
  assert.match(requests[1].url, /events\/task-event-1\?sendUpdates=none$/);
  const event = JSON.parse(requests[0].init.body);
  assert.equal(event.transparency, "opaque");
  assert.equal(event.extendedProperties.private.focusOsManaged, "true");
  assert.equal(event.extendedProperties.private.focusOsTaskId, input.taskId);
});
