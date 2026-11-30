import { describe, expect, it } from "vitest";
import { availabilityUpsert } from "../../src/contracts/domain";
import {
  formatDateInTimeZone,
  localDateTimeToIso,
  netWindowMinutes,
  unionMinutes,
} from "../../src/domain/availability";

describe("DEV-008 capacity contracts", () => {
  it("keeps unknown capacity separate from an explicit zero", () => {
    expect(
      availabilityUpsert.safeParse({
        timezone: "Asia/Hong_Kong",
      }).success,
    ).toBe(false);
    expect(
      availabilityUpsert.safeParse({
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 0,
      }).success,
    ).toBe(true);
  });

  it("accepts manual busy intervals without a calendar connection", () => {
    const result = availabilityUpsert.safeParse({
      timezone: "Asia/Hong_Kong",
      plannedMinutes: null,
      windows: [
        {
          startsAt: "2026-12-01T01:00:00Z",
          endsAt: "2026-12-01T04:00:00Z",
        },
      ],
      manualBusyIntervals: [
        {
          startsAt: "2026-12-01T02:00:00Z",
          endsAt: "2026-12-01T02:30:00Z",
          label: "覆診",
        },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejects overlapping windows and reversed manual busy intervals", () => {
    expect(
      availabilityUpsert.safeParse({
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 120,
        windows: [
          {
            startsAt: "2026-12-01T01:00:00Z",
            endsAt: "2026-12-01T04:00:00Z",
          },
          {
            startsAt: "2026-12-01T03:00:00Z",
            endsAt: "2026-12-01T05:00:00Z",
          },
        ],
      }).success,
    ).toBe(false);
    expect(
      availabilityUpsert.safeParse({
        timezone: "Asia/Hong_Kong",
        plannedMinutes: 120,
        manualBusyIntervals: [
          {
            startsAt: "2026-12-01T03:00:00Z",
            endsAt: "2026-12-01T02:00:00Z",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("converts local inputs and counts overlap only once", () => {
    const startsAt = localDateTimeToIso(
      "2026-12-01",
      "09:00",
      "Asia/Hong_Kong",
    );
    const endsAt = localDateTimeToIso("2026-12-01", "12:00", "Asia/Hong_Kong");
    expect(startsAt).toBe("2026-12-01T01:00:00.000Z");
    expect(endsAt).toBe("2026-12-01T04:00:00.000Z");
    if (!startsAt || !endsAt) throw new Error("fixture conversion failed");
    expect(formatDateInTimeZone(new Date(startsAt), "Asia/Hong_Kong")).toBe(
      "2026-12-01",
    );
    expect(unionMinutes([{ startsAt, endsAt }])).toBe(180);
    expect(
      netWindowMinutes(
        [
          { startsAt, endsAt },
          { startsAt, endsAt },
        ],
        [
          {
            startsAt: "2026-12-01T02:00:00Z",
            endsAt: "2026-12-01T02:30:00Z",
          },
        ],
      ),
    ).toBe(150);
  });

  it("rejects a local time that does not exist during DST", () => {
    expect(
      localDateTimeToIso("2026-03-08", "02:30", "America/New_York"),
    ).toBeNull();
  });
});
