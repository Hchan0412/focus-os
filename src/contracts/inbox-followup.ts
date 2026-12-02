import { z } from "zod";

export const inboxFollowupRequest = z
  .object({
    expectedVersion: z.number().int().positive(),
    response: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .refine((value) => value.length > 0, "請輸入進度或回答"),
  })
  .strict();

export const inboxItemTypes = [
  "capture",
  "tradeoff_decision",
  "tradeoff_follow_up",
  "clarification",
] as const;
export type InboxItemType = (typeof inboxItemTypes)[number];

export const inboxAttentionStatuses = ["open", "applied", "dismissed"] as const;
export type InboxAttentionStatus = (typeof inboxAttentionStatuses)[number];

export type InboxFollowupContext = {
  field?: string;
  proposalId?: string;
  snapshotHash?: string;
  options?: InboxTradeoffOption[];
  selectedOption?: InboxTradeoffOption;
};

export type InboxTradeoffOption = {
  id: string;
  kind: "reduce_scope" | "add_capacity" | "negotiate_deadline";
  title: string;
  summary: string;
  affectedTaskIds: string[];
  requiredChange: string;
  estimatedMinutesSaved: number;
  currentShortfallMin: number;
  projectedShortfallMin: number;
  consequence: string;
  assumptions: string[];
  nextAction: string;
};

export const inboxTradeoffDecision = z
  .object({
    expectedVersion: z.number().int().positive(),
    optionId: z.string().trim().min(1).max(120),
  })
  .strict();

export type InboxAiUpdate = {
  source: "ai" | "deterministic";
  summary: string;
  changes: string[];
  nextQuestion: string | null;
  ai: {
    requested: boolean;
    used: boolean;
    model: string | null;
    promptVersion: string | null;
    latencyMs: number | null;
    fallbackReason: string | null;
  };
};
