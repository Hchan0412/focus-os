import { describe, expect, it } from "vitest";
import { netWindowMinutes } from "../../src/domain/availability";
import { decide } from "../../src/domain/decision/engine";
import type {
  CapacityDay,
  DecisionSnapshot,
  DecisionTask,
} from "../../src/domain/decision/types";

const now = "2026-12-01T01:00:00.000Z";
const localDate = "2026-12-01";

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function task(id: string, overrides: Partial<DecisionTask> = {}): DecisionTask {
  return {
    id,
    title: id,
    category: null,
    status: "ready",
    commitment: "committed",
    deadlineKind: "hard",
    deadlineAt: null,
    deadlineLocalDate: addDays(localDate, 3),
    deadlineTimezone: "Asia/Hong_Kong",
    targetDate: null,
    earliestStartAt: null,
    reviewAt: null,
    remainingMin: 60,
    importance: 50,
    consequence: 50,
    responsibility: 50,
    longTermValue: 50,
    interest: 0,
    allowedDevices: ["mac", "iphone", "ipad"],
    minChunkMin: 5,
    interruptible: true,
    blockReason: null,
    archivedAt: null,
    createdAt: "2026-11-30T00:00:00.000Z",
    ...overrides,
  };
}

function capacities(minutes: number | null, days = 20): CapacityDay[] {
  return Array.from({ length: days }, (_, index) => ({
    localDate: addDays(localDate, index),
    effectiveMinutes: minutes,
    plannedMinutes: null,
    source: minutes == null ? "open_day" : "calendar",
    confidence: minutes == null ? "unknown" : "confirmed",
  }));
}

function snapshot(
  tasks: DecisionTask[],
  capacityDays = capacities(60),
): DecisionSnapshot {
  return {
    schemaVersion: 1,
    algorithmVersion: "dde-1.0.0",
    localDate,
    timezone: "Asia/Hong_Kong",
    now,
    device: "mac",
    tasks,
    dependencies: [],
    capacityDays,
    profile: {
      defaultDailyWorkMinutes: null,
      capacityBuffer: 0.2,
      aiConsent: false,
      aiAvailable: false,
    },
  };
}

describe("DEV-009 eligibility", () => {
  it("T05 excludes blocked, unaccepted, completed and dependency-pending work", () => {
    const blocked = task("blocked", {
      status: "blocked",
      blockReason: "等待回覆",
      deadlineLocalDate: addDays(localDate, 2),
      importance: 100,
    });
    const unaccepted = task("invitation", { commitment: "unaccepted" });
    const completed = task("completed", { status: "completed" });
    const dependency = task("dependency", {
      status: "blocked",
      blockReason: "等待素材",
    });
    const waiting = task("waiting");
    const input = snapshot([
      blocked,
      unaccepted,
      completed,
      dependency,
      waiting,
    ]);
    input.dependencies = [
      { taskId: waiting.id, dependsOnTaskId: dependency.id },
    ];

    const result = decide(input);

    expect(result.kind).toBe("no_action");
    if (result.kind !== "no_action")
      throw new Error("blocked fixture should return no_action");
    expect(result.reason).toContain("尚未確認承諾");
    expect(
      result.candidates.find((candidate) => candidate.taskId === blocked.id)
        ?.eligibilityReasons,
    ).toContain("BLOCKED");
    expect(
      result.candidates.find((candidate) => candidate.taskId === unaccepted.id)
        ?.eligibilityReasons,
    ).toContain("UNACCEPTED");
    expect(
      result.candidates.find((candidate) => candidate.taskId === completed.id)
        ?.eligibilityReasons,
    ).toContain("COMPLETED");
    expect(
      result.candidates.find((candidate) => candidate.taskId === waiting.id)
        ?.eligibilityReasons,
    ).toContain("DEPENDENCY_PENDING");
    expect(
      result.deadlineRisks.some((risk) => risk.taskId === blocked.id),
    ).toBe(true);
    expect(
      result.deadlineRisks.some((risk) => risk.taskId === completed.id),
    ).toBe(false);
  });

  it("T03 recommends urgent work even when the current gap is short", () => {
    const short = task("short", { minChunkMin: 5 });
    const urgentLong = task("urgent-long", {
      minChunkMin: 15,
      remainingMin: 60,
      deadlineKind: "hard",
      deadlineLocalDate: addDays(localDate, 1),
      importance: 95,
      consequence: 90,
    });
    const phoneOnly = task("phone-only", { allowedDevices: ["iphone"] });
    const later = task("later", {
      earliestStartAt: "2026-12-02T01:00:00.000Z",
    });
    const input = snapshot(
      [short, urgentLong, phoneOnly, later],
      capacities(10),
    );

    const result = decide(input);

    expect(result.kind).toBe("recommendation");
    if (result.kind !== "recommendation") return;
    expect(result.recommendation.taskId).toBe("urgent-long");
    expect(result.recommendation.suggestedMinutes).toBeGreaterThan(10);
    expect(
      result.candidates.find((candidate) => candidate.taskId === urgentLong.id)
        ?.eligible,
    ).toBe(true);
    expect(
      result.candidates.find((candidate) => candidate.taskId === phoneOnly.id)
        ?.eligibilityReasons,
    ).toContain("DEVICE_NOT_ALLOWED");
    expect(
      result.candidates.find((candidate) => candidate.taskId === later.id)
        ?.eligibilityReasons,
    ).toContain("BEFORE_EARLIEST_START");
  });

  it("T04 keeps unknown capacity uncertain without shortening the priority task", () => {
    const unknown = snapshot(
      [task("essay", { remainingMin: 240 })],
      capacities(null),
    );

    const result = decide(unknown);

    expect(result.kind).toBe("recommendation");
    if (result.kind !== "recommendation") return;
    expect(result.capacity.state).toBe("unknown");
    expect(result.recommendation.riskLevel).toBe("unknown");
    expect(result.recommendation.suggestedMinutes).toBe(45);
    expect(result.recommendation.assumptions.join(" ")).toContain(
      "不會把未知時間當成 0 分鐘",
    );
  });
});

describe("DEV-010 deadline risk and ordering", () => {
  it("T01 protects the nearest material deadline before higher-interest work", () => {
    const homework = task("homework", {
      title: "功課",
      deadlineLocalDate: addDays(localDate, 3),
      remainingMin: 240,
      importance: 95,
      consequence: 95,
      responsibility: 90,
      longTermValue: 80,
      interest: 10,
    });
    const video = task("video", {
      title: "付費影片",
      deadlineLocalDate: addDays(localDate, 7),
      remainingMin: 240,
      importance: 45,
      consequence: 85,
      interest: 100,
    });
    const script = task("script", {
      title: "朋友劇本",
      deadlineLocalDate: addDays(localDate, 14),
      remainingMin: 180,
      importance: 40,
      interest: 95,
    });

    const result = decide(snapshot([homework, video, script]));

    expect(result.kind).toBe("recommendation");
    if (result.kind !== "recommendation") return;
    expect(result.recommendation.taskId).toBe("homework");
  });

  it("T02 surfaces a large later task that becomes high risk", () => {
    const reply = task("reply", {
      deadlineLocalDate: addDays(localDate, 1),
      remainingMin: 30,
      importance: 80,
    });
    const video = task("video", {
      title: "完成付費影片",
      deadlineLocalDate: addDays(localDate, 3),
      remainingMin: 360,
      consequence: 95,
      importance: 85,
      interest: 100,
    });

    const result = decide(snapshot([reply, video]));

    expect(
      result.deadlineRisks.find((risk) => risk.taskId === "video")?.risk,
    ).toBe("high");
    expect(result.kind).toBe("recommendation");
    if (result.kind !== "recommendation") return;
    expect(result.recommendation.taskId).toBe("video");
  });

  it("counts overlapping windows and manual busy time once", () => {
    expect(
      netWindowMinutes(
        [
          {
            startsAt: "2026-12-01T01:00:00.000Z",
            endsAt: "2026-12-01T04:00:00.000Z",
          },
          {
            startsAt: "2026-12-01T03:00:00.000Z",
            endsAt: "2026-12-01T05:00:00.000Z",
          },
        ],
        [
          {
            startsAt: "2026-12-01T02:00:00.000Z",
            endsAt: "2026-12-01T02:30:00.000Z",
          },
        ],
      ),
    ).toBe(210);
  });

  it("T06 returns the same recommendation for the same snapshot", () => {
    const input = snapshot([
      task("first", { remainingMin: 45 }),
      task("second", {
        remainingMin: 45,
        deadlineLocalDate: addDays(localDate, 5),
      }),
    ]);

    expect(decide(input)).toEqual(decide(structuredClone(input)));
  });
});

describe("DEV-011 no-action result", () => {
  it("T20 returns no_action without inventing a task", () => {
    const result = decide(snapshot([]));

    expect(result.kind).toBe("no_action");
    if (result.kind !== "no_action") return;
    expect("recommendation" in result).toBe(false);
    expect(result.reason).toContain("沒有任何已記錄任務");
  });
});
