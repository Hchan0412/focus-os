import { describe, expect, it } from "vitest";
import {
  sessionFeedback,
  sessionFinish,
  sessionSwitch,
} from "../../src/contracts/session";
import {
  activeSecondsAt,
  formatElapsedSeconds,
  longestIntervalSeconds,
  suggestedTimeReached,
} from "../../src/domain/sessions/time";

const now = Date.parse("2026-12-01T10:00:00.000Z");

describe("DEV-015 server-derived session timing", () => {
  it("sums closed and open intervals without interval-by-interval accumulation", () => {
    const intervals = [
      {
        startedAt: "2026-12-01T08:00:00.000Z",
        endedAt: "2026-12-01T08:10:30.000Z",
      },
      {
        startedAt: "2026-12-01T09:55:00.000Z",
        endedAt: null,
      },
    ];
    expect(activeSecondsAt(intervals, now)).toBe(930);
    expect(longestIntervalSeconds(intervals, now)).toBe(630);
  });

  it("shows suggested time as a prompt rather than an automatic stop", () => {
    expect(suggestedTimeReached(299, 5)).toBe(false);
    expect(suggestedTimeReached(300, 5)).toBe(true);
    expect(formatElapsedSeconds(3_661)).toBe("01:01:01");
  });
});

describe("DEV-015–017 session contracts", () => {
  it("requires progress but leaves remaining work optional when focus ends", () => {
    expect(
      sessionFinish.safeParse({
        expectedVersion: 2,
        deviceId: "device-mac-001",
        outcome: "partially_completed",
        remainingMinutes: null,
        progressNote: "完成大綱",
      }).success,
    ).toBe(true);
    expect(
      sessionFinish.safeParse({
        expectedVersion: 2,
        deviceId: "device-mac-001",
        outcome: "partially_completed",
        remainingMinutes: 35,
        progressNote: "完成大綱",
      }).success,
    ).toBe(true);
  });

  it("validates feedback and explicit switch reasons", () => {
    expect(
      sessionFeedback.safeParse({
        expectedVersion: 3,
        deviceId: "device-iphone-1",
        action: "estimate_changed",
        remainingMinutes: 45,
        note: "範圍增加",
      }).success,
    ).toBe(true);
    expect(
      sessionSwitch.safeParse({
        confirm: true,
        expectedSessionVersion: 3,
        deviceId: "device-iphone-1",
        reasonCode: "other",
        note: null,
        requestedTaskId: "11111111-1111-4111-8111-111111111111",
        remainingMinutes: 20,
      }).success,
    ).toBe(false);
  });
});
