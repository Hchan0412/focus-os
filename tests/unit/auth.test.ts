import { expect, it } from "vitest";
import { authConfig, timezone } from "../../src/contracts/auth";

it("DEV-002 requires an explicit owner ID", () => {
  expect(
    authConfig.safeParse({ url: "http://localhost", key: "test" }).success,
  ).toBe(false);
});

it("DEV-002 accepts IANA zones and rejects offsets and unknown zones", () => {
  for (const value of ["UTC", "Asia/Hong_Kong", "America/New_York"])
    expect(timezone.safeParse(value).success).toBe(true);
  for (const value of ["", null, "+08:00", "Mars/Olympus"])
    expect(timezone.safeParse(value).success).toBe(false);
});

it("DEV-002 accepts the local Supabase endpoint", () => {
  expect(
    authConfig.safeParse({
      url: "http://127.0.0.1:54321",
      key: "test",
      ownerId: crypto.randomUUID(),
    }).success,
  ).toBe(true);
});
