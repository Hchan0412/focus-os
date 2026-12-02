import assert from "node:assert/strict";
import { test } from "node:test";
import { localDateTimeToIso } from "../../src/domain/availability.ts";

test("DEV-025 keeps the task calendar window in the confirmed timezone", () => {
  assert.equal(
    localDateTimeToIso("2026-12-04", "09:00", "Asia/Hong_Kong"),
    "2026-12-04T01:00:00.000Z",
  );
  assert.equal(
    localDateTimeToIso("2026-12-04", "10:00", "Asia/Hong_Kong"),
    "2026-12-04T02:00:00.000Z",
  );
});

test("DEV-025 rejects a nonexistent local time instead of shifting it", () => {
  assert.equal(
    localDateTimeToIso("2026-03-08", "02:30", "America/New_York"),
    null,
  );
});
