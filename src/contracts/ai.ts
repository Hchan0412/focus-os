import { z } from "zod";
import { devices, inboxKinds, maxTaskEstimateMin } from "./domain";

export const aiCallStatuses = ["completed", "failed"] as const;
export type AiCallStatus = (typeof aiCallStatuses)[number];

export const aiUsage = z
  .strictObject({
    inputTokens: z.number().int().min(0),
    outputTokens: z.number().int().min(0),
    totalTokens: z.number().int().min(0),
  })
  .refine(
    (usage) => usage.totalTokens === usage.inputTokens + usage.outputTokens,
    "總 token 數必須等於輸入與輸出之和",
  );
export type AiUsage = z.infer<typeof aiUsage>;

export const aiMetadata = z
  .strictObject({
    requested: z.boolean(),
    used: z.boolean(),
    model: z.string().trim().min(1).max(120).nullable(),
    promptVersion: z.string().trim().min(1).max(80).nullable(),
    latencyMs: z.number().int().min(0).nullable(),
    usage: aiUsage.nullable(),
    fallbackReason: z.string().trim().min(1).max(200).nullable(),
  })
  .refine(
    (metadata) => metadata.used || metadata.fallbackReason !== null,
    "未使用 AI 時必須提供備援原因",
  );
export type AiMetadata = z.infer<typeof aiMetadata>;

const localizedText = (maximum: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maximum)
    .refine(
      (value) => /\p{Script=Han}/u.test(value),
      "AI 使用者介面文字必須使用中文",
    );

const aiMicroAction = z.strictObject({
  text: localizedText(200),
  estimatedMinutes: z.number().int().min(1).max(5),
  completionCriteria: localizedText(300),
});

export const aiParseOutput = z
  .strictObject({
    kind: z.enum(inboxKinds),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(10_000).nullable(),
    category: z.string().trim().max(80).nullable(),
    commitmentDraft: z.enum(["unaccepted", "personal"]),
    deadlineDraft: z
      .strictObject({
        localDate: z.iso.date(),
        evidence: z.string().trim().min(1).max(120),
      })
      .nullable(),
    targetDateSuggestion: z
      .strictObject({
        localDate: z.iso.date(),
        reason: z.string().trim().min(1).max(300),
      })
      .nullable(),
    estimateMinutes: z.number().int().min(1).max(maxTaskEstimateMin).nullable(),
    dateEvidence: z.string().trim().min(1).max(120).nullable(),
    unknownFields: z.array(z.string().trim().min(1).max(100)).max(10),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10),
  })
  .refine(
    (value) => !(value.deadlineDraft && value.targetDateSuggestion),
    "真實期限與建議目標日期不可同時由解析器猜測",
  );
export type AiParseOutput = z.infer<typeof aiParseOutput>;

export const aiRecommendationOutput = z.strictObject({
  kind: z.literal("recommendation"),
  taskId: z.uuid(),
  nextAction: localizedText(300),
  suggestedMinutes: z.number().int().min(1).max(90),
  completionCriteria: localizedText(300),
  reason: localizedText(160),
  nudge: localizedText(120),
  microActions: z.array(aiMicroAction).min(1).max(5),
});
export type AiRecommendationOutput = z.infer<typeof aiRecommendationOutput>;

export const aiDecompositionOutput = z.strictObject({
  taskId: z.uuid(),
  nextAction: localizedText(300),
  suggestedMinutes: z.number().int().min(1).max(5),
  completionCriteria: localizedText(300),
  microActions: z.array(aiMicroAction).min(1).max(5),
});
export type AiDecompositionOutput = z.infer<typeof aiDecompositionOutput>;

export const aiNudgeOutput = z.strictObject({
  nudge: localizedText(120).refine(
    (value) => Array.from(value).length >= 8,
    "廣東話提醒太短",
  ),
});
export type AiNudgeOutput = z.infer<typeof aiNudgeOutput>;

export const aiTaskUpdatePatch = z
  .strictObject({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(10_000).nullable().optional(),
    category: z.string().trim().max(80).nullable().optional(),
    commitment: z.enum(["unaccepted", "personal", "committed"]).optional(),
    deadlineKind: z.enum(["none", "hard", "soft"]).optional(),
    deadlineLocalDate: z.iso.date().nullable().optional(),
    targetDate: z.iso.date().nullable().optional(),
    originalEstimateMin: z
      .number()
      .int()
      .min(0)
      .max(maxTaskEstimateMin)
      .nullable()
      .optional(),
    remainingMin: z.number().int().min(0).max(1_000_000).nullable().optional(),
  })
  .refine((patch) => Object.keys(patch).length > 0, "任務更新不可為空白");

export const aiTaskUpdateOutput = z.strictObject({
  taskId: z.uuid(),
  summary: z.string().trim().min(1).max(500),
  patch: aiTaskUpdatePatch,
  changes: z.array(z.string().trim().min(1).max(200)).min(1).max(10),
  nextQuestion: z.string().trim().min(1).max(500).nullable(),
});
export type AiTaskUpdateOutput = z.infer<typeof aiTaskUpdateOutput>;

export const clarificationFields = [
  "estimate",
  "deadline",
  "category",
  "completion",
  "context",
] as const;

export const aiClarificationOutput = z.strictObject({
  questions: z
    .array(
      z.strictObject({
        field: z.enum(clarificationFields),
        question: localizedText(300),
      }),
    )
    .min(1)
    .max(3),
});
export type AiClarificationOutput = z.infer<typeof aiClarificationOutput>;

export const parsedInboxDraft = z
  .strictObject({
    schemaVersion: z.literal(1),
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(10_000).nullable(),
    category: z.string().trim().max(80).nullable(),
    kind: z.enum(inboxKinds),
    commitmentDraft: z.enum(["unaccepted", "personal"]),
    deadlineKind: z.enum(["none", "hard", "soft"]),
    deadlineLocalDate: z.iso.date().nullable(),
    targetDate: z.iso.date().nullable(),
    originalEstimateMin: z
      .number()
      .int()
      .min(1)
      .max(maxTaskEstimateMin)
      .nullable(),
    dateEvidence: z.string().trim().min(1).max(120).nullable(),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10),
    source: z.enum(["ai", "deterministic"]),
    ai: aiMetadata,
  })
  .superRefine((value, context) => {
    if (value.deadlineKind === "none" && value.deadlineLocalDate)
      context.addIssue({
        code: "custom",
        path: ["deadlineLocalDate"],
        message: "沒有真實期限時不可留下期限日期",
      });
    if (value.deadlineKind !== "none" && !value.deadlineLocalDate)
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
export type ParsedInboxDraft = z.infer<typeof parsedInboxDraft>;

export const inboxParseRequest = z
  .object({
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export const microActionsRequest = z
  .object({
    context: z.strictObject({
      device: z.enum(devices),
      availableMinutes: z
        .number()
        .int()
        .min(0)
        .max(1_440)
        .nullable()
        .optional(),
      energy: z.enum(["low", "normal", "high"]).nullable().optional(),
    }),
  })
  .strict();

export type MicroAction = {
  text: string;
  estimatedMinutes: number;
  completionCriteria: string;
};

export type MicroActionSet = {
  taskId: string;
  generatedBy: "ai" | "deterministic";
  nextAction: string;
  suggestedMinutes: number;
  completionCriteria: string;
  microActions: MicroAction[];
  ai: AiMetadata;
};
