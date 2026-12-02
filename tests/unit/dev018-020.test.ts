import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { OverviewCommitment } from "../../src/contracts/overview";
import {
  categoryCalibrationFactor,
  medianCalibrationFactor,
  reliableEstimateSamples,
} from "../../src/domain/estimation/calibration";
import { proposeTradeoffs } from "../../src/domain/risk/tradeoffs";
import {
  mergeBusyIntervals,
  normalizeGoogleFreeBusy,
  refreshGoogleAccessToken,
} from "../../src/server/calendar/google-calendar";
import {
  openGoogleSecret,
  sealGoogleSecret,
} from "../../src/server/calendar/google-token-vault";
import { estimateForNewTask } from "../../src/server/services/estimation";

const originalEncryptionKey = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;

afterEach(() => {
  if (originalEncryptionKey === undefined)
    delete process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  else process.env.GOOGLE_TOKEN_ENCRYPTION_KEY = originalEncryptionKey;
});

describe("DEV-018 Google token encryption", () => {
  it("uses AES-256-GCM and rejects modified ciphertext", () => {
    process.env.GOOGLE_TOKEN_ENCRYPTION_KEY =
      randomBytes(32).toString("base64");
    const sealed = sealGoogleSecret("refresh-token-that-must-not-leak");
    expect(sealed).not.toBeNull();
    expect(sealed?.ciphertext).not.toContain("refresh-token");
    expect(sealed && openGoogleSecret(sealed)).toBe(
      "refresh-token-that-must-not-leak",
    );
    if (!sealed) throw new Error("Expected sealed token");
    expect(
      openGoogleSecret({
        ...sealed,
        ciphertext: `${sealed.ciphertext[0] === "A" ? "B" : "A"}${sealed.ciphertext.slice(1)}`,
      }),
    ).toBeNull();
  });

  it("normalizes cross-day, all-day-like and overlapping DST FreeBusy intervals", () => {
    const normalized = normalizeGoogleFreeBusy(
      {
        timeMin: "2026-11-01T00:00:00-04:00",
        timeMax: "2026-11-04T00:00:00-05:00",
        calendars: {
          primary: {
            busy: [
              {
                start: "2026-11-01T00:00:00-04:00",
                end: "2026-11-02T00:00:00-05:00",
              },
              {
                start: "2026-11-02T08:00:00-05:00",
                end: "2026-11-02T10:00:00-05:00",
              },
            ],
          },
          recurring: {
            busy: [
              {
                start: "2026-11-02T09:30:00-05:00",
                end: "2026-11-02T11:30:00-05:00",
              },
            ],
          },
          broken: {
            errors: [{ reason: "notFound" }],
          },
        },
      },
      ["primary", "recurring", "broken"],
    );
    expect(normalized.intervals).toHaveLength(3);
    expect(normalized.failures).toEqual([
      {
        calendarId: "broken",
        reasons: ["notFound"],
      },
    ]);
    expect(mergeBusyIntervals(normalized.intervals)).toEqual([
      {
        start: "2026-11-01T04:00:00.000Z",
        end: "2026-11-02T05:00:00.000Z",
        calendarIds: ["primary"],
      },
      {
        start: "2026-11-02T13:00:00.000Z",
        end: "2026-11-02T16:30:00.000Z",
        calendarIds: ["primary", "recurring"],
      },
    ]);
  });

  it("preserves a rotated refresh token returned by Google", async () => {
    const fetchImpl = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            access_token: "renewed-access",
            expires_in: 3600,
            token_type: "Bearer",
            scope:
              "https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events",
            refresh_token: "rotated-refresh",
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
    );
    await expect(
      refreshGoogleAccessToken(
        {
          clientId: "client-id",
          clientSecret: "client-secret",
          redirectUri: "http://127.0.0.1:3000/api/v1/calendar/google/callback",
        },
        "old-refresh",
        fetchImpl,
      ),
    ).resolves.toMatchObject({
      accessToken: "renewed-access",
      refreshToken: "rotated-refresh",
    });
  });
});

describe("DEV-019 tradeoff proposals", () => {
  const commitment: OverviewCommitment = {
    taskId: "11111111-1111-4111-8111-111111111111",
    title: "交客戶報告",
    risk: "high",
    deadlineDate: "2026-12-02",
    deadlineAt: "2026-12-02T15:59:59.000Z",
    remainingMin: 180,
    shortfallMin: 60,
    uncertain: false,
    reason: "在已知容量下仍短缺 60 分鐘",
  };

  it("returns scope, capacity and deadline options with no implicit mutation", () => {
    const options = proposeTradeoffs([commitment]);
    expect(options.map((option) => option.kind)).toEqual([
      "reduce_scope",
      "add_capacity",
      "negotiate_deadline",
    ]);
    expect(options.every((option) => option.currentShortfallMin === 60)).toBe(
      true,
    );
    expect(options.every((option) => option.projectedShortfallMin === 0)).toBe(
      true,
    );
    expect(
      options.find((option) => option.kind === "negotiate_deadline")
        ?.requiredChange,
    ).toContain("真實期限目前仍是 2026-12-02");
  });

  it("does not invent numeric options for uncertain shortfall", () => {
    expect(
      proposeTradeoffs([{ ...commitment, shortfallMin: 0, uncertain: true }]),
    ).toEqual([]);
  });
});

describe("DEV-020 estimation calibration", () => {
  const samples = Array.from({ length: 7 }, (_, index) => ({
    sessionId: `00000000-0000-4000-8000-00000000000${index}`,
    category: index === 6 ? "家務" : "工作",
    originalEstimateMinutes: 60,
    actualSeconds: [90, 96, 102, 108, 114, 300, 999][index] * 60,
    outcome: "completed" as const,
    taskStatus: index === 5 ? "cancelled" : "completed",
    scopeChanged: index === 5,
    finishedAt: `2026-11-${String(20 + index).padStart(2, "0")}T10:00:00Z`,
  }));

  it("uses the recent median only after five reliable samples", () => {
    expect(medianCalibrationFactor([1.4, 1.5, 1.6, 1.7])).toBeNull();
    expect(medianCalibrationFactor([1.4, 1.5, 1.6, 1.7, 1.8, 1.9])).toBe(1.65);
    expect(categoryCalibrationFactor(samples, "工作")).toBe(1.7);
  });

  it("excludes cancelled and scope-changed samples", () => {
    const reliable = reliableEstimateSamples(samples);
    expect(reliable).toHaveLength(6);
    expect(reliable.some((sample) => sample.sessionId.endsWith("5"))).toBe(
      false,
    );
    expect(reliable.some((sample) => sample.category === "家務")).toBe(true);
  });

  it("applies a calibrated category factor only to new estimates", async () => {
    const client = {
      from() {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: { sample_count: 5, factor: 1.7 },
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      },
    };
    await expect(
      estimateForNewTask(client as never, {
        originalEstimateMin: 60,
        category: "工作",
        fallbackFactor: 1.5,
      }),
    ).resolves.toEqual({
      minutes: 102,
      factor: 1.7,
      source: "profile_category",
      sampleCount: 5,
    });
  });
});
