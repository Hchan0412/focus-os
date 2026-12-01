import { z } from "zod";

export const tradeoffSelection = z
  .object({
    expectedSnapshot: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();

export const overviewOptionKinds = [
  "reduce_scope",
  "add_capacity",
  "negotiate_deadline",
] as const;

export type OverviewOptionKind = (typeof overviewOptionKinds)[number];

export type OverviewOption = {
  id: string;
  kind: OverviewOptionKind;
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

export const tradeoffResolution = z
  .object({
    action: z.enum(["resolve", "dismiss", "inbox"]),
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export type PendingTradeoffProposal = {
  id: string;
  version: number;
  snapshotHash: string;
  snapshotChanged: boolean;
  selectedOptionId: string;
  selectedOption: OverviewOption;
  createdAt: string;
};

export type OverviewCommitment = {
  taskId: string;
  title: string;
  risk: "low" | "medium" | "high" | "overdue" | "unknown";
  deadlineDate: string;
  deadlineAt: string | null;
  remainingMin: number | null;
  shortfallMin: number;
  uncertain: boolean;
  reason: string;
};
