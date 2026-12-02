import { describe, expect, it } from "vitest";
import {
  availabilityUpsert,
  inboxCreate,
  taskDraft,
} from "../../src/contracts/domain";
import { mutationHash } from "../../src/lib/api/request";

const minimumTask = {
  title: "完成 DEV-005",
  deadlineKind: "none",
};

describe("DEV-005 API contracts", () => {
  it("rejects real deadlines when deadlineKind is none", () => {
    const result = taskDraft.safeParse({
      ...minimumTask,
      deadlineAt: "2026-12-01T12:00:00Z",
    });
    expect(result.success).toBe(false);
  });

  it("requires a timezone for a local-date deadline", () => {
    const result = taskDraft.safeParse({
      title: "提交功課",
      deadlineKind: "hard",
      deadlineLocalDate: "2026-12-03",
    });
    expect(result.success).toBe(false);
  });

  it("requires a complete and ordered Google Calendar schedule", () => {
    expect(
      taskDraft.safeParse({
        ...minimumTask,
        calendarStartAt: "2026-12-03T01:00:00Z",
      }).success,
    ).toBe(false);
    expect(
      taskDraft.safeParse({
        ...minimumTask,
        calendarStartAt: "2026-12-03T02:00:00Z",
        calendarEndAt: "2026-12-03T01:00:00Z",
      }).success,
    ).toBe(false);
    expect(
      taskDraft.safeParse({
        ...minimumTask,
        calendarStartAt: "2026-12-03T01:00:00Z",
        calendarEndAt: "2026-12-03T02:00:00Z",
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields and whitespace-only inbox text", () => {
    expect(
      taskDraft.safeParse({ ...minimumTask, userId: crypto.randomUUID() })
        .success,
    ).toBe(false);
    expect(inboxCreate.safeParse({ rawText: "   " }).success).toBe(false);
  });

  it("keeps an explicit zero capacity distinct from omitted capacity", () => {
    const zero = availabilityUpsert.safeParse({
      timezone: "Asia/Hong_Kong",
      plannedMinutes: 0,
    });
    const unknown = availabilityUpsert.safeParse({
      timezone: "Asia/Hong_Kong",
    });
    expect(zero.success).toBe(true);
    expect(unknown.success).toBe(false);
  });

  it("canonicalizes equivalent JSON before hashing", () => {
    const left = mutationHash("POST /api/v1/inbox", {
      rawText: "整理報告",
      kind: "work",
    });
    const right = mutationHash("POST /api/v1/inbox", {
      kind: "work",
      rawText: "整理報告",
    });
    const changed = mutationHash("POST /api/v1/inbox", {
      kind: "work",
      rawText: "整理報告 v2",
    });
    expect(left).toBe(right);
    expect(left).not.toBe(changed);
    expect(left).toMatch(/^[a-f0-9]{64}$/);
  });
});
