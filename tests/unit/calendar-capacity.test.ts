import { describe, expect, it } from "vitest";
import {
  calendarDerivedCapacity,
  calendarRuntimeAvailability,
} from "../../src/domain/availability";

const timezone = "Asia/Hong_Kong";
const now = new Date("2026-12-02T02:00:00.000Z");

describe("calendarDerivedCapacity", () => {
  it("keeps deadline projection stable while exposing the exact current gap", () => {
    const capacity = calendarDerivedCapacity({
      localDate: "2026-12-02",
      timezone,
      now,
      busyIntervals: [
        {
          startsAt: "2026-12-02T02:30:00.000Z",
          endsAt: "2026-12-02T03:30:00.000Z",
        },
      ],
    });

    expect(capacity.effectiveMinutes).toBe(1_380);
    expect(capacity.freeWindows).toEqual([
      {
        startsAt: "2026-12-01T16:00:00.000Z",
        endsAt: "2026-12-02T02:30:00.000Z",
      },
      {
        startsAt: "2026-12-02T03:30:00.000Z",
        endsAt: "2026-12-02T16:00:00.000Z",
      },
    ]);
    expect(
      calendarRuntimeAvailability({
        timezone,
        now,
        busyIntervals: [
          {
            startsAt: "2026-12-02T02:30:00.000Z",
            endsAt: "2026-12-02T03:30:00.000Z",
          },
        ],
      }),
    ).toMatchObject({
      state: "available",
      availableMinutes: 30,
      nextBusyAt: "2026-12-02T02:30:00.000Z",
    });
  });

  it("treats an all-day calendar event as no available work", () => {
    const capacity = calendarDerivedCapacity({
      localDate: "2026-12-03",
      timezone,
      now,
      busyIntervals: [
        {
          startsAt: "2026-12-02T16:00:00.000Z",
          endsAt: "2026-12-03T16:00:00.000Z",
        },
      ],
    });

    expect(capacity.effectiveMinutes).toBe(0);
    expect(capacity.freeWindows).toEqual([]);
  });

  it("treats an all-day open future date as a full open day", () => {
    const capacity = calendarDerivedCapacity({
      localDate: "2026-12-03",
      timezone,
      now,
      busyIntervals: [],
    });

    expect(capacity.effectiveMinutes).toBe(1_440);
  });

  it("blocks new work while a calendar event is in progress", () => {
    const availability = calendarRuntimeAvailability({
      timezone,
      now,
      busyIntervals: [
        {
          startsAt: "2026-12-02T01:00:00.000Z",
          endsAt: "2026-12-02T03:00:00.000Z",
        },
      ],
    });

    expect(availability).toMatchObject({
      state: "busy",
      availableMinutes: 0,
      busyUntil: "2026-12-02T03:00:00.000Z",
    });
  });

  it("merges overlapping calendar events before subtracting them", () => {
    const capacity = calendarDerivedCapacity({
      localDate: "2026-12-03",
      timezone,
      now,
      busyIntervals: [
        {
          startsAt: "2026-12-03T01:00:00.000Z",
          endsAt: "2026-12-03T04:00:00.000Z",
        },
        {
          startsAt: "2026-12-03T03:00:00.000Z",
          endsAt: "2026-12-03T05:00:00.000Z",
        },
      ],
    });

    expect(capacity.effectiveMinutes).toBe(1_200);
  });
});
