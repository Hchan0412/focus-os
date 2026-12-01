import { describe, expect, it } from "vitest";
import { focusOutcome } from "../../src/contracts/focus";

describe("focus outcome contract", () => {
  it("requires progress text when focus ends without completion", () => {
    expect(
      focusOutcome.safeParse({ completed: false, progressNote: null }).success,
    ).toBe(false);
    expect(
      focusOutcome.safeParse({ completed: false, progressNote: "   " }).success,
    ).toBe(false);
    expect(
      focusOutcome.safeParse({
        completed: false,
        progressNote: "  已完成報告大綱  ",
      }).success,
    ).toBe(true);
  });

  it("allows completion without a progress note", () => {
    expect(
      focusOutcome.safeParse({ completed: true, progressNote: null }).success,
    ).toBe(true);
  });
});
