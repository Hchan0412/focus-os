import { describe, expect, it } from "vitest";
import type { StatisticsEventInput } from "../../src/contracts/statistics";
import {
  buildStatisticsPeriods,
  localDateKey,
} from "../../src/domain/statistics/aggregate";

const timezone = "Asia/Hong_Kong";
const now = new Date("2026-12-02T04:00:00.000Z");
const input: StatisticsEventInput = {
  sessions: [
    {
      id: "recent-session",
      taskTitle: "完成報告",
      finishedAt: "2026-12-01T02:00:00.000Z",
      durationSeconds: 3000,
      outcome: "completed",
    },
    {
      id: "month-session",
      taskTitle: "整理簡報",
      finishedAt: "2026-11-20T02:00:00.000Z",
      durationSeconds: 4500,
      outcome: "partially_completed",
    },
    {
      id: "year-session",
      taskTitle: "年度回顧",
      finishedAt: "2026-08-10T02:00:00.000Z",
      durationSeconds: 7200,
      outcome: "completed",
    },
  ],
  completedTasks: [
    {
      id: "recent-task",
      title: "完成報告",
      category: "工作",
      completedAt: "2026-12-01T03:00:00.000Z",
    },
    {
      id: "month-task",
      title: "整理簡報",
      category: "工作",
      completedAt: "2026-11-20T03:00:00.000Z",
    },
    {
      id: "year-task",
      title: "年度回顧",
      category: "個人",
      completedAt: "2026-08-10T03:00:00.000Z",
    },
  ],
};

describe("Extra-003 statistics aggregation", () => {
  it("uses the profile timezone to derive local dates", () => {
    expect(localDateKey("2026-12-01T18:30:00.000Z", timezone)).toBe(
      "2026-12-02",
    );
    expect(localDateKey("2026-12-01T15:59:59.000Z", timezone)).toBe(
      "2026-12-01",
    );
  });

  it("applies 7-day, 30-day and 12-month windows consistently", () => {
    const periods = buildStatisticsPeriods(input, { timezone, now });
    expect(periods["7d"]).toMatchObject({
      totalWorkSeconds: 3000,
      sessionCount: 1,
      completedTaskCount: 1,
      activeDayCount: 1,
    });
    expect(periods["30d"]).toMatchObject({
      totalWorkSeconds: 7500,
      sessionCount: 2,
      completedTaskCount: 2,
    });
    expect(periods["1y"]).toMatchObject({
      totalWorkSeconds: 14700,
      sessionCount: 3,
      completedTaskCount: 3,
    });
    expect(periods["7d"].buckets).toHaveLength(7);
    expect(periods["30d"].buckets).toHaveLength(30);
    expect(periods["1y"].buckets).toHaveLength(12);
  });

  it("keeps chart buckets and history totals aligned", () => {
    const period = buildStatisticsPeriods(input, { timezone, now })["30d"];
    expect(
      period.buckets.reduce((total, bucket) => total + bucket.workSeconds, 0),
    ).toBe(period.totalWorkSeconds);
    expect(
      period.buckets.reduce(
        (total, bucket) => total + bucket.completedTaskCount,
        0,
      ),
    ).toBe(period.completedTaskCount);
    expect(period.averageSessionSeconds).toBe(3750);
  });
});
