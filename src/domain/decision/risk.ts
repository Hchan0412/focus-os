import { formatDuration } from "@/lib/time/duration";
import { formatDateInTimeZone } from "../availability";
import type {
  CapacityDay,
  DeadlineRisk,
  DecisionSnapshot,
  DecisionTask,
  RiskLevel,
  TaskDependency,
} from "./types";

type SimulationTask = DecisionTask & {
  deadlineDate: string | null;
  deadlineInstant: number | null;
};

type CapacitySlot = {
  localDate: string;
  remainingMinutes: number | null;
  unknown: boolean;
};

type TaskAllocation = {
  taskId: string;
  remainingMin: number | null;
  allocatedMinutes: number;
  unknownCapacityMinutes: number;
  blocked: boolean;
};

export type SimulationResult = {
  allocations: Map<string, TaskAllocation>;
  risks: Map<string, DeadlineRisk>;
};

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  const value = new Date(Date.UTC(year, month - 1, day + days));
  return value.toISOString().slice(0, 10);
}

function dateDifference(from: string, to: string) {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );
}

function localDateOf(instant: string, timezone: string) {
  return formatDateInTimeZone(new Date(instant), timezone);
}

export function resolvedDeadlineDate(task: DecisionTask, timezone: string) {
  if (task.deadlineLocalDate) return task.deadlineLocalDate;
  if (task.deadlineAt)
    return localDateOf(task.deadlineAt, task.deadlineTimezone ?? timezone);
  return null;
}

function deadlineInstant(task: DecisionTask) {
  return task.deadlineAt ? Date.parse(task.deadlineAt) : null;
}

function isResolvedDependency(
  dependencyId: string,
  tasksById: Map<string, DecisionTask>,
) {
  const task = tasksById.get(dependencyId);
  return task
    ? task.status === "completed" || task.status === "cancelled"
    : false;
}

export function pendingDependencyIds(
  taskId: string,
  dependencies: readonly TaskDependency[],
  tasksById: Map<string, DecisionTask>,
) {
  return dependencies
    .filter((dependency) => dependency.taskId === taskId)
    .map((dependency) => dependency.dependsOnTaskId)
    .filter((dependencyId) => !isResolvedDependency(dependencyId, tasksById));
}

function eligibleForAllocation(
  task: SimulationTask,
  tasksById: Map<string, DecisionTask>,
  dependencies: readonly TaskDependency[],
  now: number,
) {
  return (
    !task.archivedAt &&
    task.status !== "completed" &&
    task.status !== "cancelled" &&
    task.status !== "inbox" &&
    task.commitment !== "unaccepted" &&
    task.status !== "blocked" &&
    !(
      task.status === "paused" &&
      task.reviewAt &&
      Date.parse(task.reviewAt) > now
    ) &&
    pendingDependencyIds(task.id, dependencies, tasksById).length === 0
  );
}

function createSlots(
  localDate: string,
  capacityDays: readonly CapacityDay[],
  maximumDate: string,
) {
  const byDate = new Map(capacityDays.map((day) => [day.localDate, day]));
  const slots: CapacitySlot[] = [];
  const days = Math.max(0, dateDifference(localDate, maximumDate));
  for (let offset = 0; offset <= days; offset += 1) {
    const date = addDays(localDate, offset);
    const capacity = byDate.get(date);
    slots.push({
      localDate: date,
      remainingMinutes: capacity?.effectiveMinutes ?? null,
      unknown: capacity?.effectiveMinutes == null,
    });
  }
  return slots;
}

function allocateMinutes(
  slots: CapacitySlot[],
  task: SimulationTask,
  requestedMinutes: number,
  timezone: string,
) {
  let remaining = requestedMinutes;
  let allocated = 0;
  let unknownCapacityMinutes = 0;
  const earliestDate = task.earliestStartAt
    ? localDateOf(task.earliestStartAt, timezone)
    : null;
  for (const slot of slots) {
    if (
      task.deadlineDate &&
      slot.localDate.localeCompare(task.deadlineDate) > 0
    )
      break;
    if (earliestDate && slot.localDate.localeCompare(earliestDate) < 0)
      continue;
    if (slot.unknown) {
      if (remaining > 0) unknownCapacityMinutes += remaining;
      continue;
    }
    const minutes = Math.min(remaining, slot.remainingMinutes ?? 0);
    if (minutes <= 0) continue;
    allocated += minutes;
    remaining -= minutes;
    slot.remainingMinutes = (slot.remainingMinutes ?? 0) - minutes;
    if (remaining === 0) break;
  }
  return { allocated, unknownCapacityMinutes };
}

function riskReason(
  task: SimulationTask,
  risk: RiskLevel,
  shortfallMin: number,
  now: number,
) {
  if (task.deadlineInstant != null && task.deadlineInstant < now)
    return "真實期限已過，但任務仍未完成";
  if (task.remainingMin == null)
    return "剩餘工時未知，無法確認能否在期限前完成";
  if (risk === "high")
    return `在已知空檔下仍短缺 ${formatDuration(shortfallMin)}`;
  if (risk === "unknown")
    return "期限前仍有空檔未知，不能宣稱一定可行或一定逾期";
  if (risk === "medium") return "仍可完成，但剩餘緩衝低於需求的 20%";
  return "在目前已知空檔下可於期限前完成";
}

function taskRisk(
  task: SimulationTask,
  allocation: TaskAllocation | undefined,
  now: number,
  bufferMin: number,
  requiredBufferMin: number,
) {
  if (task.remainingMin == null)
    return {
      risk: "unknown" as const,
      shortfallMin: 0,
      bufferMin: null,
    };
  const isOverdue =
    task.deadlineInstant != null &&
    task.deadlineInstant < now &&
    task.remainingMin > 0;
  if (isOverdue)
    return {
      risk: "overdue" as const,
      shortfallMin: task.remainingMin,
      bufferMin: null,
    };
  if (!allocation || allocation.blocked)
    return {
      risk: "unknown" as const,
      shortfallMin: task.remainingMin,
      bufferMin: null,
    };
  const shortfallMin = Math.max(
    0,
    task.remainingMin - allocation.allocatedMinutes,
  );
  if (shortfallMin > 0)
    return {
      risk: allocation.unknownCapacityMinutes > 0 ? "unknown" : "high",
      shortfallMin,
      bufferMin: null,
    } as const;
  if (allocation.unknownCapacityMinutes > 0)
    return {
      risk: "unknown" as const,
      shortfallMin: 0,
      bufferMin: null,
    };
  return {
    risk:
      bufferMin < requiredBufferMin ? ("medium" as const) : ("low" as const),
    shortfallMin: 0,
    bufferMin,
  };
}

export function simulateDeadlines(
  snapshot: DecisionSnapshot,
  forcedTask?: { taskId: string; minutes: number },
): SimulationResult {
  const now = Date.parse(snapshot.now);
  const tasksById = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const simulationTasks: SimulationTask[] = snapshot.tasks
    .map((task) => ({
      ...task,
      deadlineDate: resolvedDeadlineDate(task, snapshot.timezone),
      deadlineInstant: deadlineInstant(task),
    }))
    .filter(
      (task) =>
        task.deadlineKind !== "none" &&
        task.deadlineDate != null &&
        !task.archivedAt &&
        task.commitment !== "unaccepted" &&
        task.status !== "cancelled" &&
        task.status !== "completed" &&
        task.status !== "inbox",
    );
  const capacityDates = snapshot.capacityDays.map((day) => day.localDate);
  const maximumDate =
    [
      ...simulationTasks.map((task) => task.deadlineDate ?? snapshot.localDate),
      ...capacityDates,
    ]
      .sort()
      .at(-1) ?? snapshot.localDate;
  const slots = createSlots(
    snapshot.localDate,
    snapshot.capacityDays,
    maximumDate,
  );
  const allocations = new Map<string, TaskAllocation>();

  if (forcedTask) {
    const task = simulationTasks.find(
      (candidate) => candidate.id === forcedTask.taskId,
    );
    if (task) {
      const requested = Math.min(
        forcedTask.minutes,
        task.remainingMin ?? forcedTask.minutes,
      );
      const allocated = allocateMinutes(
        slots,
        task,
        requested,
        snapshot.timezone,
      );
      allocations.set(task.id, {
        taskId: task.id,
        remainingMin: task.remainingMin,
        allocatedMinutes: allocated.allocated,
        unknownCapacityMinutes: allocated.unknownCapacityMinutes,
        blocked: !eligibleForAllocation(
          task,
          tasksById,
          snapshot.dependencies,
          now,
        ),
      });
    }
  }

  const ordered = [...simulationTasks].sort((left, right) => {
    const dateOrder = (left.deadlineDate ?? "").localeCompare(
      right.deadlineDate ?? "",
    );
    if (dateOrder !== 0) return dateOrder;
    return (left.deadlineInstant ?? 0) - (right.deadlineInstant ?? 0);
  });
  for (const task of ordered) {
    const existing = allocations.get(task.id);
    const blocked = !eligibleForAllocation(
      task,
      tasksById,
      snapshot.dependencies,
      now,
    );
    if (task.remainingMin == null) {
      allocations.set(task.id, {
        taskId: task.id,
        remainingMin: null,
        allocatedMinutes: 0,
        unknownCapacityMinutes: 0,
        blocked,
      });
      continue;
    }
    if (blocked) {
      allocations.set(task.id, {
        taskId: task.id,
        remainingMin: task.remainingMin,
        allocatedMinutes: existing?.allocatedMinutes ?? 0,
        unknownCapacityMinutes: existing?.unknownCapacityMinutes ?? 0,
        blocked: true,
      });
      continue;
    }
    const request = Math.max(
      0,
      task.remainingMin - (existing?.allocatedMinutes ?? 0),
    );
    const allocated = allocateMinutes(slots, task, request, snapshot.timezone);
    allocations.set(task.id, {
      taskId: task.id,
      remainingMin: task.remainingMin,
      allocatedMinutes: (existing?.allocatedMinutes ?? 0) + allocated.allocated,
      unknownCapacityMinutes:
        (existing?.unknownCapacityMinutes ?? 0) +
        allocated.unknownCapacityMinutes,
      blocked: false,
    });
  }

  const risks = new Map<string, DeadlineRisk>();
  for (const task of simulationTasks) {
    const knownCapacityBeforeDeadline = snapshot.capacityDays
      .filter(
        (day) =>
          day.localDate.localeCompare(task.deadlineDate ?? "") <= 0 &&
          day.effectiveMinutes != null,
      )
      .reduce((total, day) => total + (day.effectiveMinutes ?? 0), 0);
    const demandBeforeDeadline = simulationTasks
      .filter(
        (candidate) =>
          (candidate.deadlineDate ?? "").localeCompare(
            task.deadlineDate ?? "",
          ) <= 0,
      )
      .reduce((total, candidate) => total + (candidate.remainingMin ?? 0), 0);
    const bufferMin = knownCapacityBeforeDeadline - demandBeforeDeadline;
    const requiredBufferMin = Math.ceil(
      (task.remainingMin ?? 0) * snapshot.profile.capacityBuffer,
    );
    const result = taskRisk(
      task,
      allocations.get(task.id),
      now,
      bufferMin,
      requiredBufferMin,
    );
    risks.set(task.id, {
      taskId: task.id,
      title: task.title,
      risk: result.risk,
      deadlineAt: task.deadlineAt,
      deadlineDate: task.deadlineDate ?? snapshot.localDate,
      remainingMin: task.remainingMin,
      shortfallMin: result.shortfallMin,
      bufferMin: result.bufferMin,
      uncertain: result.risk === "unknown",
      reason: riskReason(task, result.risk, result.shortfallMin, now),
    });
  }
  return { allocations, risks };
}
