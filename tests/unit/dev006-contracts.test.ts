import { describe, expect, it } from "vitest";
import {
  inboxConfirm,
  inboxListQuery,
  inboxUpdate,
} from "../../src/contracts/domain";

describe("DEV-006 inbox contracts", () => {
  it("requires the current version when changing a category", () => {
    expect(
      inboxUpdate.safeParse({ kind: "work", expectedVersion: 1 }).success,
    ).toBe(true);
    expect(inboxUpdate.safeParse({ kind: "work" }).success).toBe(false);
    expect(
      inboxUpdate.safeParse({
        kind: "work",
        expectedVersion: 1,
        userId: crypto.randomUUID(),
      }).success,
    ).toBe(false);
  });

  it("trims a task title and keeps an omitted estimate distinct from a value", () => {
    const withoutEstimate = inboxConfirm.safeParse({
      expectedVersion: 2,
      title: "  建立任務  ",
      originalEstimateMin: null,
    });
    expect(withoutEstimate.success).toBe(true);
    if (withoutEstimate.success)
      expect(withoutEstimate.data.title).toBe("建立任務");

    expect(
      inboxConfirm.safeParse({
        expectedVersion: 2,
        title: "建立任務",
      }).success,
    ).toBe(false);

    expect(
      inboxConfirm.safeParse({
        expectedVersion: 2,
        title: "Assignment 3",
        originalEstimateMin: 4_320,
      }).success,
    ).toBe(true);
  });

  it("applies bounded inbox list pagination defaults", () => {
    const result = inboxListQuery.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.limit).toBe(50);
      expect(result.data.offset).toBe(0);
    }
  });
});
