import { z } from "zod";
import { expectedVersion, isoDateTime, mutationId, resourceId } from "./api";
import { devices } from "./domain";

export const sessionStatuses = ["active", "paused", "finished"] as const;
export const sessionOutcomes = [
  "completed",
  "partially_completed",
  "blocked",
  "switched",
] as const;
export const finishOutcomes = [
  "completed",
  "partially_completed",
  "blocked",
] as const;
export const switchReasonCodes = [
  "blocked",
  "urgent",
  "energy",
  "estimate_changed",
  "preference",
  "other",
] as const;

export type SessionStatus = (typeof sessionStatuses)[number];
export type SessionOutcome = (typeof sessionOutcomes)[number];
export type FinishOutcome = (typeof finishOutcomes)[number];
export type SwitchReasonCode = (typeof switchReasonCodes)[number];

export const deviceId = z.string().trim().min(8).max(120);

const nullableMinutes = z
  .number()
  .int()
  .min(0)
  .max(1_000_000)
  .nullable()
  .optional();

export const sessionStart = z
  .object({
    decisionId: resourceId,
    taskId: resourceId,
    deviceId,
    deviceType: z.enum(devices),
    expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const sessionAction = z
  .object({
    expectedVersion,
    deviceId,
  })
  .strict();

export const sessionTakeover = z
  .object({
    expectedVersion,
    deviceId,
    deviceType: z.enum(devices),
  })
  .strict();

export const sessionFinish = z
  .object({
    expectedVersion,
    deviceId,
    outcome: z.enum(finishOutcomes),
    remainingMinutes: nullableMinutes,
    progressNote: z.string().trim().max(2_000).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.outcome !== "completed" && !value.progressNote)
      context.addIssue({
        code: "custom",
        path: ["progressNote"],
        message: "部分完成或受阻時需要記錄進度",
      });
  });

export const sessionFeedback = z
  .object({
    expectedVersion,
    deviceId,
    action: z.enum([
      "continued",
      "partially_completed",
      "blocked",
      "estimate_changed",
    ]),
    remainingMinutes: nullableMinutes,
    note: z.string().trim().max(2_000).nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      (value.action === "partially_completed" || value.action === "blocked") &&
      !value.note
    )
      context.addIssue({
        code: "custom",
        path: ["note"],
        message: "回報部分完成或受阻時需要說明",
      });
    if (
      value.action === "partially_completed" &&
      value.remainingMinutes == null
    )
      context.addIssue({
        code: "custom",
        path: ["remainingMinutes"],
        message: "回報部分完成時需要更新剩餘分鐘",
      });
    if (value.action === "estimate_changed" && value.remainingMinutes == null)
      context.addIssue({
        code: "custom",
        path: ["remainingMinutes"],
        message: "調整估時時需要剩餘分鐘",
      });
  });

export const sessionSwitch = z
  .object({
    confirm: z.boolean(),
    expectedSessionVersion: expectedVersion,
    deviceId,
    reasonCode: z.enum(switchReasonCodes),
    note: z.string().trim().max(2_000).nullable(),
    requestedTaskId: resourceId.nullable(),
    remainingMinutes: nullableMinutes,
  })
  .strict()
  .superRefine((value, context) => {
    if (value.reasonCode === "other" && !value.note)
      context.addIssue({
        code: "custom",
        path: ["note"],
        message: "選「其他」時需要填寫切換原因",
      });
  });

export const sessionQuery = z
  .object({
    deviceId: deviceId.optional(),
    mutationId: mutationId.optional(),
  })
  .strict();

export const sessionInterval = z
  .object({
    id: resourceId,
    startedAt: isoDateTime,
    endedAt: isoDateTime.nullable(),
  })
  .strict();

export type SessionInterval = z.infer<typeof sessionInterval>;
