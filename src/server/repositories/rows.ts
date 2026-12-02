import type {
  DeadlineKind,
  Device,
  InboxKind,
  InboxStatus,
  TaskCommitment,
  TaskStatus,
} from "@/contracts/domain";
import type {
  InboxAiUpdate,
  InboxAttentionStatus,
  InboxItemType,
} from "@/contracts/inbox-followup";

type DatabaseRow = Record<string, unknown>;

function value<T>(row: DatabaseRow, key: string) {
  return row[key] as T;
}

export function toDatabasePayload(value: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [
        key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
        entry,
      ]),
  );
}

export function profileDto(row: DatabaseRow) {
  return {
    id: value<string>(row, "id"),
    userId: value<string>(row, "user_id"),
    timezone: value<string>(row, "timezone"),
    locale: value<string>(row, "locale"),
    defaultDailyWorkMinutes: value<number | null>(
      row,
      "default_daily_work_minutes",
    ),
    estimationFactor: value<number>(row, "estimation_factor"),
    capacityBuffer: value<number>(row, "capacity_buffer"),
    aiConsent: value<boolean>(row, "ai_consent"),
    preferences: value<Record<string, unknown>>(row, "preferences"),
    createdAt: value<string>(row, "created_at"),
    updatedAt: value<string>(row, "updated_at"),
    version: value<number>(row, "version"),
  };
}

export function inboxDto(row: DatabaseRow) {
  return {
    id: value<string>(row, "id"),
    rawText: value<string>(row, "raw_text"),
    kind: value<InboxKind>(row, "kind"),
    status: value<InboxStatus>(row, "status"),
    parsedDraft: value<Record<string, unknown> | null>(row, "parsed_draft"),
    itemType: value<InboxItemType>(row, "item_type"),
    attentionStatus: value<InboxAttentionStatus | null>(
      row,
      "attention_status",
    ),
    question: value<string | null>(row, "question"),
    latestResponse: value<string | null>(row, "latest_response"),
    aiUpdate: value<InboxAiUpdate | null>(row, "ai_update"),
    followupContext: value<Record<string, unknown> | null>(
      row,
      "followup_context",
    ),
    resolvedAt: value<string | null>(row, "resolved_at"),
    linkedTaskId: value<string | null>(row, "linked_task_id"),
    clientMutationId: value<string>(row, "client_mutation_id"),
    createdAt: value<string>(row, "created_at"),
    updatedAt: value<string>(row, "updated_at"),
    version: value<number>(row, "version"),
  };
}

export function taskDto(row: DatabaseRow) {
  return {
    id: value<string>(row, "id"),
    title: value<string>(row, "title"),
    description: value<string | null>(row, "description"),
    category: value<string | null>(row, "category"),
    status: value<TaskStatus>(row, "status"),
    commitment: value<TaskCommitment>(row, "commitment"),
    deadlineKind: value<DeadlineKind>(row, "deadline_kind"),
    deadlineAt: value<string | null>(row, "deadline_at"),
    deadlineLocalDate: value<string | null>(row, "deadline_local_date"),
    deadlineTimezone: value<string | null>(row, "deadline_timezone"),
    targetDate: value<string | null>(row, "target_date"),
    earliestStartAt: value<string | null>(row, "earliest_start_at"),
    reviewAt: value<string | null>(row, "review_at"),
    calendarStartAt: value<string | null>(row, "calendar_start_at"),
    calendarEndAt: value<string | null>(row, "calendar_end_at"),
    originalEstimateMin: value<number | null>(row, "original_estimate_min"),
    adjustedEstimateMin: value<number | null>(row, "adjusted_estimate_min"),
    remainingMin: value<number | null>(row, "remaining_min"),
    importance: value<number | null>(row, "importance"),
    consequence: value<number | null>(row, "consequence"),
    responsibility: value<number | null>(row, "responsibility"),
    longTermValue: value<number | null>(row, "long_term_value"),
    interest: value<number | null>(row, "interest"),
    financialAmount: value<number | null>(row, "financial_amount"),
    currency: value<string | null>(row, "currency"),
    allowedDevices: value<Device[]>(row, "allowed_devices"),
    minChunkMin: value<number>(row, "min_chunk_min"),
    interruptible: value<boolean>(row, "interruptible"),
    blockReason: value<string | null>(row, "block_reason"),
    archivedAt: value<string | null>(row, "archived_at"),
    completedAt: value<string | null>(row, "completed_at"),
    createdAt: value<string>(row, "created_at"),
    updatedAt: value<string>(row, "updated_at"),
    version: value<number>(row, "version"),
  };
}

export function taskDetailDto(row: DatabaseRow, dependsOnTaskIds: string[]) {
  return {
    ...taskDto(row),
    dependsOnTaskIds,
  };
}

export function availabilityDto(row: DatabaseRow) {
  return {
    id: value<string>(row, "id"),
    localDate: value<string>(row, "local_date"),
    timezone: value<string>(row, "timezone"),
    plannedMinutes: value<number | null>(row, "planned_minutes"),
    windows: value<Array<Record<string, unknown>> | null>(
      row,
      "available_windows",
    ),
    manualBusyIntervals: value<Array<Record<string, unknown>> | null>(
      row,
      "manual_busy_intervals",
    ),
    source: value<string>(row, "source"),
    confidence: value<string>(row, "confidence"),
    createdAt: value<string>(row, "created_at"),
    updatedAt: value<string>(row, "updated_at"),
    version: value<number>(row, "version"),
  };
}
