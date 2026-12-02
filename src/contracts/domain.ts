import { z } from "zod";
import {
  expectedVersion,
  isoDate,
  isoDateTime,
  mutationId,
  pagination,
} from "./api";
import { timezone } from "./auth";

export const taskStatuses = [
  "inbox",
  "ready",
  "in_progress",
  "blocked",
  "paused",
  "completed",
  "cancelled",
] as const;
export const commitments = ["unaccepted", "personal", "committed"] as const;
export const deadlineKinds = ["hard", "soft", "none"] as const;
export const inboxKinds = [
  "work",
  "invitation",
  "inspiration",
  "unsorted",
] as const;
export const inboxStatuses = [
  "captured",
  "parsed",
  "confirmed",
  "archived",
] as const;
export type InboxKind = (typeof inboxKinds)[number];
export type InboxStatus = (typeof inboxStatuses)[number];
export type TaskStatus = (typeof taskStatuses)[number];
export type TaskCommitment = (typeof commitments)[number];
export type DeadlineKind = (typeof deadlineKinds)[number];
export const devices = ["mac", "iphone", "ipad"] as const;
export type Device = (typeof devices)[number];
export const maxTaskEstimateMin = 1_000_000;

const nullableText = (maximum: number) =>
  z.string().trim().max(maximum).nullable().optional();
const nullableScore = z.number().int().min(0).max(100).nullable().optional();
const nullableMinutes = z
  .number()
  .int()
  .min(0)
  .max(1_000_000)
  .nullable()
  .optional();

const taskFields = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: nullableText(10_000),
    category: nullableText(80),
    status: z.enum(taskStatuses).default("ready"),
    commitment: z.enum(commitments).default("unaccepted"),
    deadlineKind: z.enum(deadlineKinds).default("none"),
    deadlineAt: isoDateTime.nullable().optional(),
    deadlineLocalDate: isoDate.nullable().optional(),
    deadlineTimezone: timezone.nullable().optional(),
    targetDate: isoDate.nullable().optional(),
    earliestStartAt: isoDateTime.nullable().optional(),
    reviewAt: isoDateTime.nullable().optional(),
    calendarStartAt: isoDateTime.nullable().optional(),
    calendarEndAt: isoDateTime.nullable().optional(),
    originalEstimateMin: nullableMinutes,
    adjustedEstimateMin: nullableMinutes,
    remainingMin: nullableMinutes,
    importance: nullableScore,
    consequence: nullableScore,
    responsibility: nullableScore,
    longTermValue: nullableScore,
    interest: nullableScore,
    financialAmount: z.number().min(0).max(1_000_000_000).nullable().optional(),
    currency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    allowedDevices: z
      .array(z.enum(devices))
      .min(1)
      .default([...devices]),
    minChunkMin: z.number().int().min(1).max(1_440).default(5),
    interruptible: z.boolean().default(true),
    blockReason: nullableText(500),
  })
  .strict();

function validateTaskRules(
  task: z.infer<typeof taskFields>,
  context: z.RefinementCtx,
) {
  const hasDeadline = Boolean(task.deadlineAt || task.deadlineLocalDate);
  if (task.deadlineKind === "none" && hasDeadline)
    context.addIssue({
      code: "custom",
      path: ["deadlineKind"],
      message: "沒有真實期限時不可提供 deadline",
    });
  if (task.deadlineKind !== "none" && !hasDeadline)
    context.addIssue({
      code: "custom",
      path: ["deadlineKind"],
      message: "hard 或 soft 期限至少需要一個期限表示",
    });
  if (task.deadlineLocalDate && !task.deadlineTimezone)
    context.addIssue({
      code: "custom",
      path: ["deadlineTimezone"],
      message: "日期型期限必須提供時區",
    });
  if (!task.deadlineLocalDate && task.deadlineTimezone)
    context.addIssue({
      code: "custom",
      path: ["deadlineTimezone"],
      message: "只有日期型期限可以設定 deadlineTimezone",
    });
  if (task.status === "blocked" && !task.blockReason)
    context.addIssue({
      code: "custom",
      path: ["blockReason"],
      message: "受阻任務必須說明原因",
    });
  if ((task.financialAmount == null) !== (task.currency == null))
    context.addIssue({
      code: "custom",
      path: ["currency"],
      message: "金額與幣別必須同時提供或同時留空",
    });
  if ((task.calendarStartAt == null) !== (task.calendarEndAt == null))
    context.addIssue({
      code: "custom",
      path: ["calendarStartAt"],
      message: "日曆開始與結束時間必須同時提供或同時留空",
    });
  if (
    task.calendarStartAt &&
    task.calendarEndAt &&
    Date.parse(task.calendarEndAt) <= Date.parse(task.calendarStartAt)
  )
    context.addIssue({
      code: "custom",
      path: ["calendarEndAt"],
      message: "日曆結束時間必須晚於開始時間",
    });
}

export const taskDraft = taskFields.superRefine(validateTaskRules);

const taskPatchFields = taskFields
  .omit({
    status: true,
    commitment: true,
    deadlineKind: true,
    allowedDevices: true,
    minChunkMin: true,
    interruptible: true,
  })
  .partial()
  .extend({
    status: z.enum(taskStatuses).optional(),
    commitment: z.enum(commitments).optional(),
    deadlineKind: z.enum(deadlineKinds).optional(),
    allowedDevices: z.array(z.enum(devices)).min(1).optional(),
    minChunkMin: z.number().int().min(1).max(1_440).optional(),
    interruptible: z.boolean().optional(),
  })
  .strict();

export const taskPatch = taskPatchFields.superRefine((value, context) => {
  if (Object.keys(value).length === 0)
    context.addIssue({
      code: "custom",
      message: "至少需要一個更新欄位",
    });
});

export const taskUpdate = z
  .object({
    expectedVersion,
    patch: taskPatchFields,
    dependsOnTaskIds: z
      .array(z.uuid())
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length, "依賴任務不可重複")
      .optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      Object.keys(value.patch).length === 0 &&
      value.dependsOnTaskIds === undefined
    )
      context.addIssue({
        code: "custom",
        message: "至少需要一個任務欄位或依賴更新",
      });
  });

export const taskArchive = z.object({ expectedVersion }).strict();

export const taskListQuery = z
  .object({
    q: z.string().trim().max(100).optional(),
    status: z.enum(taskStatuses).optional(),
    commitment: z.enum(commitments).optional(),
    includeArchived: z
      .enum(["true", "false"])
      .default("false")
      .transform((value) => value === "true"),
  })
  .merge(pagination);

export const inboxCreate = z
  .object({
    rawText: z
      .string()
      .max(10_000)
      .refine((value) => value.trim().length > 0, "原文不可為空白"),
    kind: z.enum(inboxKinds).default("unsorted"),
  })
  .strict();

export const inboxListQuery = z
  .object({
    status: z.enum(inboxStatuses).optional(),
    kind: z.enum(inboxKinds).optional(),
  })
  .merge(pagination);

export const inboxUpdate = z
  .object({
    expectedVersion,
    kind: z.enum(inboxKinds),
  })
  .strict();

export const inboxConfirm = z
  .object({
    expectedVersion,
    title: z.string().trim().min(1).max(200),
    description: nullableText(10_000),
    category: nullableText(80),
    commitment: z.enum(["unaccepted", "personal"]).default("unaccepted"),
    deadlineKind: z.enum(deadlineKinds).default("none"),
    deadlineLocalDate: isoDate.nullable().optional(),
    targetDate: isoDate.nullable().optional(),
    originalEstimateMin: z
      .number()
      .int()
      .min(1)
      .max(maxTaskEstimateMin)
      .nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.deadlineKind === "none" && value.deadlineLocalDate != null)
      context.addIssue({
        code: "custom",
        path: ["deadlineKind"],
        message: "沒有真實期限時不可留下期限日期",
      });
    if (value.deadlineKind !== "none" && value.deadlineLocalDate == null)
      context.addIssue({
        code: "custom",
        path: ["deadlineLocalDate"],
        message: "真實期限草稿需要日期",
      });
    if (value.deadlineLocalDate && value.targetDate)
      context.addIssue({
        code: "custom",
        path: ["targetDate"],
        message: "真實期限與建議目標日期必須分開確認",
      });
  });

export const availabilityWindow = z
  .object({
    startsAt: isoDateTime,
    endsAt: isoDateTime,
  })
  .strict()
  .refine(
    ({ startsAt, endsAt }) => new Date(endsAt) > new Date(startsAt),
    "可用時段結束時間必須晚於開始時間",
  );

export const manualBusyInterval = z
  .object({
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    label: nullableText(100),
  })
  .strict()
  .refine(
    ({ startsAt, endsAt }) => new Date(endsAt) > new Date(startsAt),
    "忙碌區間結束時間必須晚於開始時間",
  );

export const availabilityUpsert = z
  .object({
    timezone,
    plannedMinutes: z.number().int().min(0).max(1_440).nullable().default(null),
    windows: z.array(availabilityWindow).max(48).nullable().default(null),
    manualBusyIntervals: z
      .array(manualBusyInterval)
      .max(48)
      .nullable()
      .default(null),
    expectedVersion: expectedVersion.optional(),
  })
  .strict()
  .superRefine(({ plannedMinutes, windows, manualBusyIntervals }, context) => {
    if (
      plannedMinutes == null &&
      !(windows?.length ?? 0) &&
      !(manualBusyIntervals?.length ?? 0)
    )
      context.addIssue({
        code: "custom",
        message: "每日容量、可用時段或手動忙碌區間至少需要提供一項",
      });

    if (windows) {
      const ordered = windows
        .map((window) => ({
          startsAt: Date.parse(window.startsAt),
          endsAt: Date.parse(window.endsAt),
        }))
        .sort((left, right) => left.startsAt - right.startsAt);
      if (
        ordered.some(
          (window, index) =>
            index > 0 && window.startsAt < ordered[index - 1].endsAt,
        )
      )
        context.addIssue({
          code: "custom",
          path: ["windows"],
          message: "可用時段不可重疊，請先合併重疊時段",
        });
    }
  });

export const profilePatch = z
  .object({
    timezone: timezone.optional(),
    locale: z.string().trim().min(2).max(35).optional(),
    defaultDailyWorkMinutes: z
      .number()
      .int()
      .min(0)
      .max(1_440)
      .nullable()
      .optional(),
    estimationFactor: z.number().min(1).max(3).optional(),
    capacityBuffer: z.number().min(0).max(1).optional(),
    aiConsent: z.boolean().optional(),
    preferences: z.record(z.string(), z.json()).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "至少需要一個設定欄位");

export const profileUpdate = z
  .object({
    expectedVersion,
    patch: profilePatch,
  })
  .strict();

export const idempotencyHeader = mutationId;
