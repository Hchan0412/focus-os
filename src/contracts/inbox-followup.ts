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
  selectedOption?: {
    id: string;
    kind: string;
    title: string;
    requiredChange: string;
    consequence: string;
    nextAction: string;
    affectedTaskIds: string[];
  };
};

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
