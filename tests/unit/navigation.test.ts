import { expect, it } from "vitest";
import { routes } from "../../src/components/routes";

it("exposes the five TRD navigation destinations", () => {
  expect(routes.map((route) => route.slug)).toEqual([
    "focus",
    "inbox",
    "tasks",
    "overview",
    "settings",
  ]);
});
