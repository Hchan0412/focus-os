import type {
  DeadlineKind,
  Device,
  TaskCommitment,
  TaskStatus,
} from "@/contracts/domain";
import type { CalendarRuntimeAvailability } from "@/domain/availability";

export const riskLevels = [
  "low",
  "medium",
  "high",
  "overdue",
  "unknown",
] as const;

export type RiskLevel = (typeof riskLevels)[number];

export type DecisionTask = {
  id: string;
  title: string;
  category: string | null;
  status: TaskStatus;
  commitment: TaskCommitment;
  deadlineKind: DeadlineKind;
  deadlineAt: string | null;
  deadlineLocalDate: string | null;
  deadlineTimezone: string | null;
  targetDate: string | null;
  earliestStartAt: string | null;
  reviewAt: string | null;
  remainingMin: number | null;
  importance: number | null;
  consequence: number | null;
  responsibility: number | null;
  longTermValue: number | null;
  interest: number | null;
  allowedDevices: Device[];
  minChunkMin: number;
  interruptible: boolean;
  blockReason: string | null;
  archivedAt: string | null;
  createdAt: string;
};

export type TaskDependency = {
  taskId: string;
  dependsOnTaskId: string;
};

export type CapacityDay = {
  localDate: string;
  effectiveMinutes: number | null;
  plannedMinutes: number | null;
  source: "calendar" | "open_day";
  confidence: "unknown" | "estimated" | "confirmed";
  calendarState?: string;
  freeWindows?: Array<{
    startsAt: string;
    endsAt: string;
  }>;
};

export type DecisionSnapshot = {
  schemaVersion: 1;
  algorithmVersion: string;
  localDate: string;
  timezone: string;
  now: string;
  device: Device;
  tasks: DecisionTask[];
  dependencies: TaskDependency[];
  capacityDays: CapacityDay[];
  runtimeAvailability?: CalendarRuntimeAvailability;
  calendar?: {
    state: string;
    lastSuccessAt: string | null;
    coverageStart: string | null;
    coverageEnd: string | null;
    stale: boolean;
    coverageIncomplete: boolean;
    reauthorizationRequired: boolean;
    sourceErrorCount: number;
  };
  profile: {
    defaultDailyWorkMinutes: number | null;
    capacityBuffer: number;
    aiConsent: boolean;
    aiAvailable: boolean;
  };
};

export type DeadlineRisk = {
  taskId: string;
  title: string;
  risk: RiskLevel;
  deadlineAt: string | null;
  deadlineDate: string;
  remainingMin: number | null;
  shortfallMin: number;
  bufferMin: number | null;
  uncertain: boolean;
  reason: string;
};

export type EligibilityReason =
  | "ARCHIVED"
  | "COMPLETED"
  | "CANCELLED"
  | "UNACCEPTED"
  | "INBOX"
  | "BLOCKED"
  | "DEPENDENCY_PENDING"
  | "BEFORE_EARLIEST_START"
  | "PAUSED_UNTIL_REVIEW"
  | "DEVICE_NOT_ALLOWED"
  | "REMAINING_ZERO";

export type CandidateSummary = {
  taskId: string;
  title: string;
  eligible: boolean;
  eligibilityReasons: EligibilityReason[];
  risk: RiskLevel;
  score: number;
  deadlineDate: string | null;
  protectedDeadlineImpact: boolean;
};

export type CapacitySummary = {
  state: "known" | "zero" | "unknown";
  availableMinutes: number | null;
  source: CapacityDay["source"] | "none";
  confidence: CapacityDay["confidence"];
  assumption: string;
  calendarState?: string;
};

export type Recommendation = {
  taskId: string;
  taskTitle: string;
  nextAction: string;
  suggestedMinutes: number;
  completionCriteria: string;
  reason: string;
  nudge: string;
  riskLevel: RiskLevel;
  source: "deterministic" | "ai";
  assumptions: string[];
  microActions: Array<{
    text: string;
    estimatedMinutes: number;
    completionCriteria: string;
  }>;
};

type DecisionBase = {
  localDate: string;
  capacity: CapacitySummary;
  deadlineRisks: DeadlineRisk[];
  candidates: CandidateSummary[];
};

export type RecommendationDecision = DecisionBase & {
  kind: "recommendation";
  recommendation: Recommendation;
};

export type NoActionDecision = DecisionBase & {
  kind: "no_action";
  reason: string;
};

export type NeedsContextDecision = DecisionBase & {
  kind: "needs_context";
  reason: string;
  question: string;
  missingField: "remainingMinutes";
};

export type TradeoffOption = {
  id: string;
  title: string;
  summary: string;
  affectedTaskIds: string[];
  requiredChange: string;
};

export type TradeoffsDecision = DecisionBase & {
  kind: "tradeoffs";
  reason: string;
  options: TradeoffOption[];
};

export type DecisionResult =
  | RecommendationDecision
  | NoActionDecision
  | NeedsContextDecision
  | TradeoffsDecision;
