"use client";

import { type FormEvent, useMemo, useState } from "react";
import { AutoFitHeading, AutoFitSpan } from "@/components/auto-fit-text";
import type {
  DeadlineKind,
  Device,
  TaskCommitment,
  TaskStatus,
} from "@/contracts/domain";
import { maxTaskEstimateMin } from "@/contracts/domain";
import { formatDuration, parseDurationMinutes } from "@/lib/time/duration";

export type TaskView = {
  id: string;
  title: string;
  description: string | null;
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
  originalEstimateMin: number | null;
  adjustedEstimateMin: number | null;
  remainingMin: number | null;
  importance: number | null;
  consequence: number | null;
  responsibility: number | null;
  longTermValue: number | null;
  interest: number | null;
  financialAmount: number | null;
  currency: string | null;
  allowedDevices: Device[];
  minChunkMin: number;
  interruptible: boolean;
  blockReason: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
  dependsOnTaskIds?: string[];
};

export type TaskDependencyView = {
  taskId: string;
  dependsOnTaskId: string;
};

type TasksWorkspaceProps = {
  initialTasks: TaskView[];
  initialDependencies: TaskDependencyView[];
  initialLoadError?: string;
  initialSelectedTaskId?: string;
  timezone: string;
};

type TaskDraft = {
  title: string;
  description: string;
  category: string;
  status: TaskStatus;
  commitment: TaskCommitment;
  deadlineKind: DeadlineKind;
  deadlineDate: string;
  targetDate: string;
  originalEstimate: string;
  remaining: string;
  blockReason: string;
  dependencyIds: string[];
};

type ApiErrorBody = {
  error: {
    message: string;
    code?: string;
  };
};

const statusOptions: ReadonlyArray<{ value: TaskStatus; label: string }> = [
  { value: "inbox", label: "待整理" },
  { value: "ready", label: "可開始" },
  { value: "in_progress", label: "進行中" },
  { value: "blocked", label: "受阻" },
  { value: "paused", label: "暫停" },
  { value: "completed", label: "已完成" },
  { value: "cancelled", label: "已取消" },
];

const commitmentOptions: ReadonlyArray<{
  value: TaskCommitment;
  label: string;
}> = [
  { value: "unaccepted", label: "未確認邀請" },
  { value: "personal", label: "個人承諾" },
  { value: "committed", label: "已承諾" },
];

const statusLabels = Object.fromEntries(
  statusOptions.map(({ value, label }) => [value, label]),
) as Record<TaskStatus, string>;

const commitmentLabels = Object.fromEntries(
  commitmentOptions.map(({ value, label }) => [value, label]),
) as Record<TaskCommitment, string>;

async function apiRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("伺服器回傳了無法辨識的結果，請稍後再試。");
  }
  if (!response.ok || !body || typeof body !== "object" || !("data" in body)) {
    const errorBody = body as ApiErrorBody | null;
    throw new Error(errorBody?.error?.message ?? "未能完成操作，請稍後再試。");
  }
  return (body as { data: T }).data;
}

function dateFromTask(task: TaskView, timezone: string) {
  if (task.deadlineLocalDate) return task.deadlineLocalDate;
  if (!task.deadlineAt) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: task.deadlineTimezone ?? timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(task.deadlineAt));
  const values = Object.fromEntries(
    parts
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

function draftFromTask(
  task: TaskView,
  dependencies: TaskDependencyView[],
  timezone: string,
) {
  return {
    title: task.title,
    description: task.description ?? "",
    category: task.category ?? "",
    status: task.status,
    commitment: task.commitment,
    deadlineKind: task.deadlineKind,
    deadlineDate: dateFromTask(task, task.deadlineTimezone ?? timezone),
    targetDate: task.targetDate ?? "",
    originalEstimate:
      task.originalEstimateMin == null
        ? ""
        : formatDuration(task.originalEstimateMin),
    remaining:
      task.remainingMin == null ? "" : formatDuration(task.remainingMin),
    blockReason: task.blockReason ?? "",
    dependencyIds: dependencies
      .filter((dependency) => dependency.taskId === task.id)
      .map((dependency) => dependency.dependsOnTaskId),
  } satisfies TaskDraft;
}

function nullableText(value: string) {
  const trimmed = value.trim();
  return trimmed || null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T00:00:00Z`));
}

function deadlineLabel(task: TaskView, timezone: string) {
  if (task.deadlineKind === "none") return "無真實期限";
  if (task.deadlineLocalDate) return formatDate(task.deadlineLocalDate);
  if (task.deadlineAt)
    return new Intl.DateTimeFormat("zh-HK", {
      timeZone: task.deadlineTimezone ?? timezone,
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(task.deadlineAt));
  return "期限未完整";
}

function minutesLabel(value: number | null) {
  return value == null ? "未設定" : formatDuration(value);
}

function timestampLabel(value: string, timezone: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function TasksWorkspace({
  initialTasks,
  initialDependencies,
  initialLoadError,
  initialSelectedTaskId,
  timezone,
}: TasksWorkspaceProps) {
  const [tasks, setTasks] = useState(initialTasks);
  const [dependencies, setDependencies] = useState(initialDependencies);
  const [drafts, setDrafts] = useState<Record<string, TaskDraft>>(() =>
    Object.fromEntries(
      initialTasks.map((task) => [
        task.id,
        draftFromTask(task, initialDependencies, timezone),
      ]),
    ),
  );
  const [selectedId, setSelectedId] = useState(() =>
    initialSelectedTaskId &&
    initialTasks.some((task) => task.id === initialSelectedTaskId)
      ? initialSelectedTaskId
      : (initialTasks[0]?.id ?? null),
  );
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [commitmentFilter, setCommitmentFilter] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(
    initialLoadError ? { type: "error", message: initialLoadError } : null,
  );

  const selectedTask = tasks.find((task) => task.id === selectedId) ?? null;
  const selectedDraft = selectedId ? drafts[selectedId] : undefined;
  const selectedDependencies = selectedTask
    ? dependencies
        .filter((dependency) => dependency.taskId === selectedTask.id)
        .map((dependency) => ({
          id: dependency.dependsOnTaskId,
          title:
            tasks.find((task) => task.id === dependency.dependsOnTaskId)
              ?.title ?? "未知任務",
        }))
    : [];

  const visibleTasks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("zh-Hant");
    return tasks.filter((task) => {
      if (!includeArchived && task.archivedAt) return false;
      if (statusFilter && task.status !== statusFilter) return false;
      if (commitmentFilter && task.commitment !== commitmentFilter)
        return false;
      if (!query) return true;
      return [task.title, task.description, task.category]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase("zh-Hant").includes(query));
    });
  }, [commitmentFilter, includeArchived, search, statusFilter, tasks]);

  const dependencyCandidates = selectedId
    ? tasks.filter((task) => task.id !== selectedId)
    : [];

  function updateDraft(patch: Partial<TaskDraft>) {
    if (!selectedId) return;
    setDrafts((current) => ({
      ...current,
      [selectedId]: { ...current[selectedId], ...patch },
    }));
  }

  function selectTask(taskId: string) {
    setSelectedId(taskId);
    setEditing(false);
  }

  function startEditing() {
    if (!selectedTask) return;
    setDrafts((current) => ({
      ...current,
      [selectedTask.id]: draftFromTask(selectedTask, dependencies, timezone),
    }));
    setFeedback(null);
    setEditing(true);
  }

  function cancelEditing() {
    if (!selectedTask) return;
    setDrafts((current) => ({
      ...current,
      [selectedTask.id]: draftFromTask(selectedTask, dependencies, timezone),
    }));
    setFeedback(null);
    setEditing(false);
  }

  function dependsOnPath(fromTaskId: string, targetTaskId: string) {
    const visited = new Set<string>();
    const pending = [fromTaskId];
    while (pending.length > 0) {
      const taskId = pending.shift();
      if (!taskId || visited.has(taskId)) continue;
      if (taskId === targetTaskId) return true;
      visited.add(taskId);
      for (const dependency of dependencies) {
        if (dependency.taskId === taskId)
          pending.push(dependency.dependsOnTaskId);
      }
    }
    return false;
  }

  function toggleDependency(candidateId: string, checked: boolean) {
    if (!selectedId || !selectedDraft) return;
    const current = new Set(selectedDraft.dependencyIds);
    if (checked) {
      if (dependsOnPath(candidateId, selectedId)) {
        setFeedback({
          type: "error",
          message: "這項依賴會形成循環，請改選其他任務。",
        });
        return;
      }
      current.add(candidateId);
    } else {
      current.delete(candidateId);
    }
    setFeedback(null);
    updateDraft({ dependencyIds: [...current] });
  }

  async function saveTask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTask || !selectedDraft || saving) return;
    const title = selectedDraft.title.trim();
    if (!title) {
      setFeedback({ type: "error", message: "任務名稱不可為空白。" });
      return;
    }
    if (selectedDraft.deadlineKind !== "none" && !selectedDraft.deadlineDate) {
      setFeedback({ type: "error", message: "請輸入真實期限日期。" });
      return;
    }
    if (
      selectedDraft.status === "blocked" &&
      !selectedDraft.blockReason.trim()
    ) {
      setFeedback({ type: "error", message: "受阻任務需要填寫原因。" });
      return;
    }
    const originalEstimate = parseDurationMinutes(
      selectedDraft.originalEstimate,
    );
    const remaining = parseDurationMinutes(selectedDraft.remaining);
    if (originalEstimate.error || remaining.error) {
      setFeedback({
        type: "error",
        message:
          originalEstimate.error ?? remaining.error ?? "時間格式不正確。",
      });
      return;
    }
    if (
      (originalEstimate.minutes ?? 0) > maxTaskEstimateMin ||
      (remaining.minutes ?? 0) > maxTaskEstimateMin
    ) {
      setFeedback({
        type: "error",
        message: `估時及剩餘工時不可超過 ${formatDuration(maxTaskEstimateMin)}。`,
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const updated = await apiRequest<TaskView>(
        `/api/v1/tasks/${selectedTask.id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: selectedTask.version,
            patch: {
              title,
              description: nullableText(selectedDraft.description),
              category: nullableText(selectedDraft.category),
              status: selectedDraft.status,
              commitment: selectedDraft.commitment,
              deadlineKind: selectedDraft.deadlineKind,
              deadlineAt: null,
              deadlineLocalDate:
                selectedDraft.deadlineKind === "none"
                  ? null
                  : selectedDraft.deadlineDate,
              deadlineTimezone:
                selectedDraft.deadlineKind === "none" ? null : timezone,
              targetDate: nullableText(selectedDraft.targetDate),
              originalEstimateMin: originalEstimate.minutes,
              remainingMin: remaining.minutes,
              blockReason:
                selectedDraft.status === "blocked"
                  ? nullableText(selectedDraft.blockReason)
                  : null,
            },
            dependsOnTaskIds: selectedDraft.dependencyIds,
          }),
        },
      );
      setDependencies((current) => [
        ...current.filter((dependency) => dependency.taskId !== updated.id),
        ...(updated.dependsOnTaskIds ?? []).map((dependsOnTaskId) => ({
          taskId: updated.id,
          dependsOnTaskId,
        })),
      ]);
      setTasks((current) =>
        current.map((task) => (task.id === updated.id ? updated : task)),
      );
      setDrafts((current) => ({
        ...current,
        [updated.id]: draftFromTask(
          updated,
          (updated.dependsOnTaskIds ?? []).map((dependsOnTaskId) => ({
            taskId: updated.id,
            dependsOnTaskId,
          })),
          timezone,
        ),
      }));
      setFeedback({
        type: "success",
        message: `已儲存「${updated.title}」，版本 ${updated.version}。`,
      });
      setEditing(false);
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能儲存任務，原本內容仍保留。",
      });
    } finally {
      setSaving(false);
    }
  }

  async function archiveTask() {
    if (!selectedTask || selectedTask.archivedAt || saving) return;
    if (
      !window.confirm(
        "封存後任務不會再出現在預設清單，但所有歷史及依賴會保留。要繼續嗎？",
      )
    )
      return;

    setSaving(true);
    setFeedback(null);
    try {
      const archived = await apiRequest<TaskView>(
        `/api/v1/tasks/${selectedTask.id}`,
        {
          method: "DELETE",
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Expected-Version": String(selectedTask.version),
          },
        },
      );
      setTasks((current) =>
        current.map((task) => (task.id === archived.id ? archived : task)),
      );
      setDrafts((current) => ({
        ...current,
        [archived.id]: draftFromTask(archived, dependencies, timezone),
      }));
      setIncludeArchived(true);
      setFeedback({
        type: "success",
        message: "任務已封存，歷史與依賴仍然保留。",
      });
      setEditing(false);
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error ? error.message : "未能封存任務，請稍後再試。",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="tasks-workspace">
      <section
        className="task-search-panel"
        aria-labelledby="task-search-title"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">找到真正要做的事</p>
            <h2 id="task-search-title">搜尋與篩選</h2>
          </div>
          <p className="section-note">封存只會移出預設清單，不會刪除歷史。</p>
        </div>
        <div className="task-search-controls">
          <label className="task-search-field">
            <span>搜尋任務</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="名稱、說明或類別"
              maxLength={100}
            />
          </label>
          <label>
            <span>狀態</span>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">全部狀態</option>
              {statusOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>承諾</span>
            <select
              value={commitmentFilter}
              onChange={(event) => setCommitmentFilter(event.target.value)}
            >
              <option value="">全部承諾</option>
              {commitmentOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="task-archive-toggle">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(event) => setIncludeArchived(event.target.checked)}
            />
            <span>顯示已封存</span>
          </label>
        </div>
        <div className="task-summary" aria-live="polite">
          <p>
            顯示 <strong>{visibleTasks.length}</strong> 項，共 {tasks.length}{" "}
            項任務。
          </p>
          {search && (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setSearch("")}
            >
              清除搜尋
            </button>
          )}
          {feedback && (
            <p
              className={`inbox-feedback ${feedback.type}`}
              role={feedback.type === "error" ? "alert" : "status"}
            >
              {feedback.message}
            </p>
          )}
        </div>
      </section>

      <div className="tasks-layout">
        <section className="task-index" aria-labelledby="task-index-title">
          <div className="task-index-heading">
            <h2 id="task-index-title">任務清單</h2>
            <span>{visibleTasks.length} 項</span>
          </div>
          {tasks.length === 0 ? (
            <p className="empty-state">
              還沒有任務。可以先從收件匣把一句話確認為任務。
            </p>
          ) : visibleTasks.length === 0 ? (
            <p className="empty-state">沒有符合搜尋及篩選條件的任務。</p>
          ) : (
            <ol className="task-list">
              {visibleTasks.map((task) => {
                const active = task.id === selectedId;
                return (
                  <li key={task.id}>
                    <button
                      type="button"
                      className={`task-list-item ${active ? "active" : ""} ${
                        task.archivedAt ? "archived" : ""
                      }`}
                      aria-pressed={active}
                      onClick={() => selectTask(task.id)}
                    >
                      <AutoFitSpan
                        className="task-list-title"
                        text={task.title}
                      >
                        {task.title}
                      </AutoFitSpan>
                      <span className="task-badges">
                        <span>{statusLabels[task.status]}</span>
                        <span>{commitmentLabels[task.commitment]}</span>
                        {task.archivedAt && <span>已封存</span>}
                      </span>
                      <span className="task-list-meta">
                        {deadlineLabel(task, timezone)}
                        {task.remainingMin != null &&
                          ` · 剩 ${formatDuration(task.remainingMin)}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        <section className="task-editor" aria-labelledby="task-editor-title">
          {!selectedTask || !selectedDraft ? (
            <p className="empty-state">選一項任務後即可查看詳細資料。</p>
          ) : (
            <>
              <div className="task-editor-heading">
                <div className="task-detail-heading-copy">
                  <p className="eyebrow">
                    {editing ? "修改任務資料" : "任務詳情"}
                  </p>
                  {editing ? (
                    <h2 id="task-editor-title">編輯任務</h2>
                  ) : (
                    <AutoFitHeading
                      className="task-detail-title"
                      id="task-editor-title"
                      text={selectedTask.title}
                    >
                      {selectedTask.title}
                    </AutoFitHeading>
                  )}
                </div>
                <div className="task-detail-tools">
                  <span className="task-version">
                    版本 {selectedTask.version}
                  </span>
                  {!selectedTask.archivedAt && !editing && (
                    <button
                      className="primary-button task-edit-button"
                      type="button"
                      onClick={startEditing}
                    >
                      編輯任務
                    </button>
                  )}
                </div>
              </div>
              {selectedTask.archivedAt && (
                <p className="archived-notice">
                  此任務已於 {timestampLabel(selectedTask.archivedAt, timezone)}
                  封存。內容及依賴保留作歷史紀錄。
                </p>
              )}
              {editing ? (
                <form
                  className="task-editor-form"
                  onSubmit={(event) => void saveTask(event)}
                >
                  <fieldset
                    disabled={Boolean(selectedTask.archivedAt) || saving}
                  >
                    <div className="task-form-grid">
                      <label className="task-title-field">
                        <span>任務名稱</span>
                        <input
                          value={selectedDraft.title}
                          onChange={(event) =>
                            updateDraft({ title: event.target.value })
                          }
                          maxLength={200}
                          required
                        />
                      </label>
                      <label>
                        <span>類別</span>
                        <input
                          value={selectedDraft.category}
                          onChange={(event) =>
                            updateDraft({ category: event.target.value })
                          }
                          maxLength={80}
                          placeholder="例如：學業、工作"
                        />
                      </label>
                      <label className="task-description-field">
                        <span>說明</span>
                        <textarea
                          value={selectedDraft.description}
                          onChange={(event) =>
                            updateDraft({ description: event.target.value })
                          }
                          maxLength={10_000}
                          rows={4}
                        />
                      </label>
                      <label>
                        <span>狀態</span>
                        <select
                          value={selectedDraft.status}
                          onChange={(event) =>
                            updateDraft({
                              status: event.target.value as TaskStatus,
                            })
                          }
                        >
                          {statusOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>承諾</span>
                        <select
                          value={selectedDraft.commitment}
                          onChange={(event) =>
                            updateDraft({
                              commitment: event.target.value as TaskCommitment,
                            })
                          }
                        >
                          {commitmentOptions.map((option) => (
                            <option key={option.value} value={option.value}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>估時</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={selectedDraft.originalEstimate}
                          onChange={(event) =>
                            updateDraft({
                              originalEstimate: event.target.value,
                            })
                          }
                          placeholder="例如：45 分鐘、2 小時或 3 天"
                        />
                        <small className="task-field-note">
                          系統估時
                          {selectedTask.adjustedEstimateMin == null
                            ? "：未設定"
                            : `：${formatDuration(selectedTask.adjustedEstimateMin)}`}
                          。可輸入分鐘、小時、天或組合，例如「1 天 2
                          小時」；未填單位時按分鐘處理。
                        </small>
                      </label>
                      <label>
                        <span>剩餘工時</span>
                        <input
                          type="text"
                          inputMode="decimal"
                          value={selectedDraft.remaining}
                          onChange={(event) =>
                            updateDraft({ remaining: event.target.value })
                          }
                          placeholder="例如：2 小時"
                        />
                      </label>
                      <label>
                        <span>期限類型</span>
                        <select
                          value={selectedDraft.deadlineKind}
                          onChange={(event) =>
                            updateDraft({
                              deadlineKind: event.target.value as DeadlineKind,
                            })
                          }
                        >
                          <option value="none">無真實期限</option>
                          <option value="hard">硬期限</option>
                          <option value="soft">軟期限</option>
                        </select>
                      </label>
                      <label>
                        <span>真實期限日期</span>
                        <input
                          type="date"
                          value={selectedDraft.deadlineDate}
                          onChange={(event) =>
                            updateDraft({ deadlineDate: event.target.value })
                          }
                          disabled={selectedDraft.deadlineKind === "none"}
                        />
                      </label>
                      <label>
                        <span>目標日期（非承諾）</span>
                        <input
                          type="date"
                          value={selectedDraft.targetDate}
                          onChange={(event) =>
                            updateDraft({ targetDate: event.target.value })
                          }
                        />
                      </label>
                      {selectedDraft.status === "blocked" && (
                        <label className="task-description-field">
                          <span>受阻原因</span>
                          <input
                            value={selectedDraft.blockReason}
                            onChange={(event) =>
                              updateDraft({ blockReason: event.target.value })
                            }
                            maxLength={500}
                            required
                          />
                        </label>
                      )}
                    </div>

                    <fieldset className="dependency-fieldset">
                      <legend>必須先完成</legend>
                      <p>任務只會在所選依賴完成後進入可執行候選。</p>
                      {dependencyCandidates.length === 0 ? (
                        <p className="dependency-empty">沒有其他任務可選。</p>
                      ) : (
                        <div className="dependency-options">
                          {dependencyCandidates.map((candidate) => {
                            const checked =
                              selectedDraft.dependencyIds.includes(
                                candidate.id,
                              );
                            return (
                              <label key={candidate.id}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={Boolean(
                                    candidate.archivedAt && !checked,
                                  )}
                                  onChange={(event) =>
                                    toggleDependency(
                                      candidate.id,
                                      event.target.checked,
                                    )
                                  }
                                />
                                <span>
                                  {candidate.title}
                                  {candidate.archivedAt && (
                                    <small>（已封存）</small>
                                  )}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </fieldset>

                    <div className="task-editor-actions">
                      <button type="submit">
                        {saving ? "儲存中…" : "儲存任務"}
                      </button>
                      <button
                        type="button"
                        className="secondary-button"
                        onClick={cancelEditing}
                      >
                        取消編輯
                      </button>
                      <button
                        type="button"
                        className="archive-button"
                        onClick={() => void archiveTask()}
                      >
                        封存任務
                      </button>
                    </div>
                  </fieldset>
                </form>
              ) : (
                <div className="task-detail-view">
                  <section className="task-detail-description">
                    <h3>說明</h3>
                    <p className={selectedTask.description ? "" : "is-empty"}>
                      {selectedTask.description || "尚未填寫任務說明。"}
                    </p>
                  </section>

                  <dl className="task-detail-fields">
                    <div>
                      <dt>類別</dt>
                      <dd>{selectedTask.category || "未分類"}</dd>
                    </div>
                    <div>
                      <dt>狀態</dt>
                      <dd>{statusLabels[selectedTask.status]}</dd>
                    </div>
                    <div>
                      <dt>承諾</dt>
                      <dd>{commitmentLabels[selectedTask.commitment]}</dd>
                    </div>
                    <div>
                      <dt>真實期限</dt>
                      <dd>{deadlineLabel(selectedTask, timezone)}</dd>
                    </div>
                    <div>
                      <dt>目標日期</dt>
                      <dd>
                        {selectedTask.targetDate
                          ? formatDate(selectedTask.targetDate)
                          : "未設定"}
                      </dd>
                    </div>
                    <div>
                      <dt>原始估時</dt>
                      <dd>{minutesLabel(selectedTask.originalEstimateMin)}</dd>
                    </div>
                    <div>
                      <dt>系統估時</dt>
                      <dd>{minutesLabel(selectedTask.adjustedEstimateMin)}</dd>
                    </div>
                    <div>
                      <dt>剩餘工時</dt>
                      <dd>{minutesLabel(selectedTask.remainingMin)}</dd>
                    </div>
                  </dl>

                  {selectedTask.status === "blocked" && (
                    <section className="task-detail-description">
                      <h3>受阻原因</h3>
                      <p>{selectedTask.blockReason || "尚未填寫。"}</p>
                    </section>
                  )}

                  <section className="task-detail-dependencies">
                    <h3>必須先完成</h3>
                    {selectedDependencies.length === 0 ? (
                      <p className="is-empty">沒有前置任務。</p>
                    ) : (
                      <ul>
                        {selectedDependencies.map((dependency) => (
                          <li key={dependency.id}>{dependency.title}</li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <p className="task-detail-updated">
                    最後更新：{timestampLabel(selectedTask.updatedAt, timezone)}
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
