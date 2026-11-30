import { z } from "zod";
import { devices } from "./domain";

export const assessmentTriggers = [
  "daily_open",
  "manual_refresh",
  "foreground",
  "task_changed",
  "calendar_changed",
] as const;

const context = z
  .object({
    device: z.enum(devices),
    availableMinutes: z.number().int().min(0).max(1_440).nullable().optional(),
    energy: z.enum(["low", "normal", "high"]).nullable().optional(),
  })
  .strict();

export const assessmentRefresh = z
  .object({
    trigger: z.enum(assessmentTriggers),
    context,
  })
  .strict();
export type AssessmentRefresh = z.infer<typeof assessmentRefresh>;

export const recommendationRequest = z
  .object({
    trigger: z.enum(assessmentTriggers),
    context,
    expectedSnapshot: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
