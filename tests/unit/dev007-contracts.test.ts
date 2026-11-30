import { describe, expect, it } from "vitest";
import {
  taskDraft,
  taskListQuery,
  taskUpdate,
} from "../../src/contracts/domain";

describe("DEV-007 task management contracts", () => {
  it("keeps target dates separate from hard deadlines", () => {
    const result = taskDraft.safeParse({
      title: "沒有承諾期限的草稿",
      deadlineKind: "none",
      targetDate: "2026-12-12",
    });
    expect(result.success).toBe(true);
  });

  it("validates a versioned task edit with dependencies", () => {
    const dependencyId = crypto.randomUUID();
    const result = taskUpdate.safeParse({
      expectedVersion: 3,
      patch: {
        title: "  完成任務管理  ",
        commitment: "committed",
        deadlineKind: "hard",
        deadlineLocalDate: "2026-12-05",
        deadlineTimezone: "Asia/Hong_Kong",
        targetDate: "2026-12-03",
        remainingMin: 45,
      },
      dependsOnTaskIds: [dependencyId],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.patch.title).toBe("完成任務管理");
      expect(result.data.patch.commitment).toBe("committed");
      expect(result.data.dependsOnTaskIds).toEqual([dependencyId]);
    }
  });

  it("allows clearing dependencies without changing task fields", () => {
    expect(
      taskUpdate.safeParse({
        expectedVersion: 1,
        patch: {},
        dependsOnTaskIds: [],
      }).success,
    ).toBe(true);
  });

  it("does not inject creation defaults into a partial edit", () => {
    const result = taskUpdate.safeParse({
      expectedVersion: 7,
      patch: { title: "只改名稱" },
    });
    expect(result.success).toBe(true);
    if (result.success)
      expect(result.data.patch).toEqual({ title: "只改名稱" });
  });

  it("rejects duplicate dependencies and empty mutations", () => {
    const dependencyId = crypto.randomUUID();
    expect(
      taskUpdate.safeParse({
        expectedVersion: 1,
        patch: {},
        dependsOnTaskIds: [dependencyId, dependencyId],
      }).success,
    ).toBe(false);
    expect(
      taskUpdate.safeParse({ expectedVersion: 1, patch: {} }).success,
    ).toBe(false);
  });

  it("normalizes search and keeps pagination bounded", () => {
    const result = taskListQuery.safeParse({
      q: "  圖書館  ",
      limit: "25",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.q).toBe("圖書館");
      expect(result.data.limit).toBe(25);
      expect(result.data.offset).toBe(0);
    }
    expect(taskListQuery.safeParse({ limit: "101" }).success).toBe(false);
  });
});
