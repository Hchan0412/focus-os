import { z } from "zod";

const instant = z.iso.datetime({ offset: true });
const interval = z.strictObject({
  key: z.uuid(),
  start: instant,
  end: instant,
  allDay: z.boolean(),
});
export const snapshot = z
  .strictObject({
    schemaVersion: z.literal(1),
    snapshotId: z.uuid(),
    timezone: z
      .string()
      .max(100)
      .refine((value) => {
        try {
          new Intl.DateTimeFormat("en", { timeZone: value });
          return true;
        } catch {
          return false;
        }
      }),
    coverageStart: instant,
    coverageEnd: instant,
    generatedAt: instant,
    intervals: z.array(interval).max(5000),
  })
  .refine((next) => {
    const from = Date.parse(next.coverageStart),
      to = Date.parse(next.coverageEnd);
    return (
      from < to &&
      Date.parse(next.generatedAt) <= Date.now() + 60_000 &&
      new Set(next.intervals.map((i) => i.key)).size ===
        next.intervals.length &&
      next.intervals.every(
        (i) =>
          Date.parse(i.start) < Date.parse(i.end) &&
          Date.parse(i.start) < to &&
          Date.parse(i.end) > from,
      )
    );
  });
