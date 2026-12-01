import { describe, expect, it } from "vitest";
import {
  formatDuration,
  parseDurationMinutes,
} from "../../src/lib/time/duration";

describe("adaptive duration formatting", () => {
  it("uses minutes, hours and days without losing the remainder", () => {
    expect(formatDuration(0)).toBe("0 分鐘");
    expect(formatDuration(45)).toBe("45 分鐘");
    expect(formatDuration(60)).toBe("1 小時");
    expect(formatDuration(90)).toBe("1 小時 30 分鐘");
    expect(formatDuration(1_440)).toBe("1 天");
    expect(formatDuration(1_500)).toBe("1 天 1 小時");
    expect(formatDuration(4_320)).toBe("3 天");
    expect(formatDuration(6_480)).toBe("4 天 12 小時");
  });

  it("parses human duration input back to precise minutes", () => {
    expect(parseDurationMinutes("45")).toEqual({
      minutes: 45,
      error: null,
    });
    expect(parseDurationMinutes("1.5 小時").minutes).toBe(90);
    expect(parseDurationMinutes("1天 2小時 15分鐘").minutes).toBe(1_575);
    expect(parseDurationMinutes("1 day 2 hours").minutes).toBe(1_560);
    expect(parseDurationMinutes("3 日").minutes).toBe(4_320);
    expect(parseDurationMinutes("0").minutes).toBe(0);
    expect(parseDurationMinutes("").minutes).toBeNull();
  });

  it("rejects unsupported text instead of silently changing the estimate", () => {
    expect(parseDurationMinutes("兩小時").minutes).toBeNull();
    expect(parseDurationMinutes("2 小時左右").minutes).toBeNull();
    expect(parseDurationMinutes("2 小時左右").error).toContain("2 小時");
  });
});
