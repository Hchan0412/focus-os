"use client";

import { type FormEvent, useState } from "react";
import type { ParsedInboxDraft } from "@/contracts/ai";
import type {
  DeadlineKind,
  InboxKind,
  InboxStatus,
  TaskCommitment,
} from "@/contracts/domain";
import { formatDraftDate } from "@/domain/tasks/text-parser";

export type InboxItemView = {
  id: string;
  rawText: string;
  kind: InboxKind;
  status: InboxStatus;
  parsedDraft: ParsedInboxDraft | null;
  linkedTaskId: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

type InboxWorkspaceProps = {
  initialItems: InboxItemView[];
  initialLoadError?: string;
  timezone: string;
};

type ApiErrorBody = {
  error: {
    message: string;
  };
};

type ConfirmationResult = {
  inboxItem: InboxItemView;
  task: { id: string; title: string };
};

type ParsedResult = {
  item: InboxItemView;
  draft: ParsedInboxDraft;
};

type InboxDraftForm = {
  title: string;
  description: string;
  category: string;
  commitment: Extract<TaskCommitment, "unaccepted" | "personal">;
  deadlineKind: DeadlineKind;
  deadlineDate: string;
  targetDate: string;
  estimate: string;
};

const kindOptions: ReadonlyArray<{ value: InboxKind; label: string }> = [
  { value: "work", label: "工作" },
  { value: "invitation", label: "邀請" },
  { value: "inspiration", label: "靈感" },
  { value: "unsorted", label: "待整理" },
];

const kindLabels: Record<InboxKind, string> = {
  work: "工作",
  invitation: "邀請",
  inspiration: "靈感",
  unsorted: "待整理",
};

const statusLabels: Record<InboxStatus, string> = {
  captured: "待整理",
  parsed: "草稿待確認",
  confirmed: "已轉為任務",
  archived: "已封存",
};

async function apiRequest<T>(path: string, init: RequestInit): Promise<T> {
  const response = await fetch(path, init);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("伺服器回傳了無法辨識的結果，請保留文字並稍後再試。");
  }
  if (!response.ok || !body || typeof body !== "object" || !("data" in body)) {
    const errorBody = body as ApiErrorBody | null;
    throw new Error(errorBody?.error?.message ?? "未能完成操作，請稍後再試。");
  }
  return (body as { data: T }).data;
}

function taskTitleFromRaw(rawText: string) {
  const compact = rawText.replace(/\s+/g, " ").trim();
  return Array.from(compact).slice(0, 200).join("") || "未命名任務";
}

function draftForm(
  item: InboxItemView,
  parsedDraft?: ParsedInboxDraft | null,
): InboxDraftForm {
  const kind = parsedDraft?.kind ?? item.kind;
  return {
    title: parsedDraft?.title ?? taskTitleFromRaw(item.rawText),
    description: parsedDraft?.description ?? "",
    category: parsedDraft?.category ?? "",
    commitment: kind === "invitation" ? "unaccepted" : "personal",
    deadlineKind: parsedDraft?.deadlineKind ?? "none",
    deadlineDate: parsedDraft?.deadlineLocalDate ?? "",
    targetDate: parsedDraft?.targetDate ?? "",
    estimate:
      parsedDraft?.originalEstimateMin == null
        ? ""
        : String(parsedDraft.originalEstimateMin),
  };
}

export function InboxWorkspace({
  initialItems,
  initialLoadError,
  timezone,
}: InboxWorkspaceProps) {
  const [items, setItems] = useState(initialItems);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [kindDrafts, setKindDrafts] = useState<Record<string, InboxKind>>({});
  const [parsingId, setParsingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [taskDrafts, setTaskDrafts] = useState<Record<string, InboxDraftForm>>(
    {},
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(
    initialLoadError ? { type: "error", message: initialLoadError } : null,
  );

  const pendingCount = items.filter(
    (item) => item.status !== "confirmed" && item.status !== "archived",
  ).length;

  function replaceItem(updated: InboxItemView) {
    setItems((current) =>
      current.map((item) => (item.id === updated.id ? updated : item)),
    );
  }

  function updateTaskDraft(itemId: string, patch: Partial<InboxDraftForm>) {
    setTaskDrafts((current) => ({
      ...current,
      [itemId]: { ...current[itemId], ...patch },
    }));
  }

  async function classify(item: InboxItemView) {
    if (activeItemId) return;
    const kind = kindDrafts[item.id] ?? item.kind;
    setActiveItemId(item.id);
    setFeedback(null);
    try {
      const updated = await apiRequest<InboxItemView>(
        `/api/v1/inbox/${item.id}`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: item.version,
            kind,
          }),
        },
      );
      replaceItem(updated);
      setFeedback({
        type: "success",
        message: `已分類為「${kindLabels[updated.kind]}」。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error ? error.message : "未能更新分類，請再試一次。",
      });
    } finally {
      setActiveItemId(null);
    }
  }

  function openConfirmation(item: InboxItemView) {
    setConfirmingId(item.id);
    setTaskDrafts((current) => ({
      ...current,
      [item.id]: current[item.id] ?? draftForm(item, item.parsedDraft),
    }));
  }

  async function parseDraft(item: InboxItemView) {
    if (activeItemId || parsingId) return;
    setParsingId(item.id);
    setFeedback(null);
    try {
      const parsed = await apiRequest<ParsedResult>(
        `/api/v1/inbox/${item.id}/parse`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ expectedVersion: item.version }),
        },
      );
      replaceItem(parsed.item);
      setTaskDrafts((current) => ({
        ...current,
        [item.id]: draftForm(parsed.item, parsed.draft),
      }));
      setConfirmingId(item.id);
      setFeedback({
        type: "success",
        message:
          parsed.draft.source === "ai"
            ? "AI 草稿已建立，請核對標題、估時及日期後再儲存。"
            : "本地草稿已建立，請核對標題、估時及日期後再儲存。",
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能建立草稿，原文仍保留在收件匣。",
      });
    } finally {
      setParsingId(null);
    }
  }

  async function confirmAsTask(
    event: FormEvent<HTMLFormElement>,
    item: InboxItemView,
  ) {
    event.preventDefault();
    if (activeItemId) return;
    const draft = taskDrafts[item.id];
    if (!draft) return;
    const title = draft.title.trim();
    const estimateText = draft.estimate;
    if (!title) {
      setFeedback({ type: "error", message: "請先輸入任務名稱。" });
      return;
    }
    if (draft.deadlineKind !== "none" && !draft.deadlineDate) {
      setFeedback({ type: "error", message: "請輸入真實期限日期。" });
      return;
    }
    setActiveItemId(item.id);
    setFeedback(null);
    try {
      const saved = await apiRequest<ConfirmationResult>(
        `/api/v1/inbox/${item.id}/confirm`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: item.version,
            title,
            description: draft.description.trim() || null,
            category: draft.category.trim() || null,
            commitment: draft.commitment,
            deadlineKind: draft.deadlineKind,
            deadlineLocalDate:
              draft.deadlineKind === "none" ? null : draft.deadlineDate,
            targetDate:
              draft.deadlineKind === "none" ? draft.targetDate || null : null,
            originalEstimateMin:
              estimateText === "" ? null : Number(estimateText),
          }),
        },
      );
      replaceItem(saved.inboxItem);
      setConfirmingId(null);
      setFeedback({
        type: "success",
        message: `已建立任務「${saved.task.title}」。原文仍保留在收件匣。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error ? error.message : "未能建立任務，請再試一次。",
      });
    } finally {
      setActiveItemId(null);
    }
  }

  return (
    <div className="inbox-workspace">
      <div className="inbox-summary" aria-live="polite">
        <p className="inbox-count">
          <strong>{pendingCount}</strong> 項待整理
        </p>
        {feedback && (
          <p
            className={`inbox-feedback ${feedback.type}`}
            role={feedback.type === "error" ? "alert" : "status"}
          >
            {feedback.message}
          </p>
        )}
      </div>

      <section aria-labelledby="recent-inbox-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">最近記錄</p>
            <h2 id="recent-inbox-heading">收件匣</h2>
          </div>
          <p className="section-note">重開頁面仍會顯示已保存的原文。</p>
        </div>
        {items.length === 0 ? (
          <p className="empty-state">還沒有記錄。先輸入一句最不想忘記的事。</p>
        ) : (
          <ol className="inbox-list">
            {items.map((item) => {
              const isConfirmed =
                item.status === "confirmed" || item.status === "archived";
              const isBusy = activeItemId === item.id;
              const isParsing = parsingId === item.id;
              const draft = taskDrafts[item.id];
              return (
                <li key={item.id} className="inbox-item">
                  <article aria-labelledby={`inbox-text-${item.id}`}>
                    <div className="inbox-item-heading">
                      <p
                        id={`inbox-text-${item.id}`}
                        className="inbox-raw-text"
                      >
                        {item.rawText}
                      </p>
                      <span className={`inbox-status ${item.status}`}>
                        {statusLabels[item.status]}
                      </span>
                    </div>
                    <div className="inbox-meta">
                      <span className="inbox-kind">
                        {kindLabels[item.kind]}
                      </span>
                      <span>
                        {new Intl.DateTimeFormat("zh-HK", {
                          timeZone: timezone,
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        }).format(new Date(item.createdAt))}
                      </span>
                    </div>

                    {!isConfirmed && (
                      <div className="inbox-controls">
                        <form
                          className="classify-form"
                          onSubmit={(event) => {
                            event.preventDefault();
                            void classify(item);
                          }}
                        >
                          <label>
                            <span>分類</span>
                            <select
                              value={kindDrafts[item.id] ?? item.kind}
                              onChange={(event) =>
                                setKindDrafts((current) => ({
                                  ...current,
                                  [item.id]: event.target.value as InboxKind,
                                }))
                              }
                              disabled={isBusy || Boolean(parsingId)}
                            >
                              {kindOptions.map((option) => (
                                <option key={option.value} value={option.value}>
                                  {option.label}
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="submit"
                            className="secondary-button"
                            disabled={isBusy || Boolean(parsingId)}
                          >
                            {isBusy ? "處理中…" : "儲存分類"}
                          </button>
                        </form>

                        <button
                          type="button"
                          className="secondary-button parse-toggle"
                          disabled={isBusy || Boolean(parsingId)}
                          onClick={() => void parseDraft(item)}
                        >
                          {isParsing ? "整理中…" : "整理成草稿"}
                        </button>

                        <button
                          type="button"
                          className="primary-link confirm-toggle"
                          aria-expanded={confirmingId === item.id}
                          aria-controls={`confirm-${item.id}`}
                          disabled={isBusy || Boolean(parsingId)}
                          onClick={() => openConfirmation(item)}
                        >
                          確認為任務
                        </button>
                      </div>
                    )}

                    {item.parsedDraft && !isConfirmed && (
                      <div className="parsed-draft-summary">
                        <p>
                          <strong>
                            {item.parsedDraft.source === "ai"
                              ? "AI 草稿"
                              : "本地草稿"}
                          </strong>
                          {" · "}
                          {item.parsedDraft.ai.used
                            ? "已通過格式及候選驗證"
                            : item.parsedDraft.ai.fallbackReason}
                        </p>
                        {(item.parsedDraft.deadlineLocalDate ||
                          item.parsedDraft.targetDate) && (
                          <p>
                            {item.parsedDraft.dateEvidence
                              ? `「${item.parsedDraft.dateEvidence}」→ `
                              : ""}
                            {formatDraftDate(
                              item.parsedDraft.deadlineLocalDate ??
                                item.parsedDraft.targetDate ??
                                "",
                            )}
                            {item.parsedDraft.deadlineKind === "none"
                              ? "（建議目標日期，不是真實期限）"
                              : `（${item.parsedDraft.deadlineKind === "hard" ? "真實期限" : "軟期限"}草稿）`}
                          </p>
                        )}
                      </div>
                    )}

                    {confirmingId === item.id && !isConfirmed && (
                      <form
                        id={`confirm-${item.id}`}
                        className="confirm-form"
                        onSubmit={(event) => void confirmAsTask(event, item)}
                      >
                        <p className="confirm-intro">
                          草稿不會直接成為已承諾工作。請核對標題、估時及日期；原文不會被刪除。
                        </p>
                        <div className="confirm-grid">
                          <label className="confirm-title-field">
                            <span>任務名稱</span>
                            <input
                              value={draft?.title ?? ""}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  title: event.target.value,
                                })
                              }
                              maxLength={200}
                              required
                            />
                          </label>
                          <label>
                            <span>類別（選填）</span>
                            <input
                              value={draft?.category ?? ""}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  category: event.target.value,
                                })
                              }
                              maxLength={80}
                            />
                          </label>
                          <label>
                            <span>承諾</span>
                            <select
                              value={draft?.commitment ?? "unaccepted"}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  commitment: event.target.value as
                                    | "unaccepted"
                                    | "personal",
                                })
                              }
                            >
                              <option value="unaccepted">未確認邀請</option>
                              <option value="personal">個人承諾</option>
                            </select>
                          </label>
                          <label>
                            <span>預估分鐘（選填）</span>
                            <input
                              type="number"
                              inputMode="numeric"
                              min={1}
                              max={1_440}
                              value={draft?.estimate ?? ""}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  estimate: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label className="confirm-description-field">
                            <span>說明（選填）</span>
                            <textarea
                              value={draft?.description ?? ""}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  description: event.target.value,
                                })
                              }
                              maxLength={10_000}
                              rows={3}
                            />
                          </label>
                          <label>
                            <span>日期用途</span>
                            <select
                              value={draft?.deadlineKind ?? "none"}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  deadlineKind: event.target
                                    .value as DeadlineKind,
                                })
                              }
                            >
                              <option value="none">只設建議目標日期</option>
                              <option value="hard">真實期限</option>
                              <option value="soft">軟期限</option>
                            </select>
                          </label>
                          {(draft?.deadlineKind ?? "none") === "none" ? (
                            <label>
                              <span>建議目標日期（選填）</span>
                              <input
                                type="date"
                                value={draft?.targetDate ?? ""}
                                onChange={(event) =>
                                  updateTaskDraft(item.id, {
                                    targetDate: event.target.value,
                                  })
                                }
                              />
                            </label>
                          ) : (
                            <label>
                              <span>真實期限日期</span>
                              <input
                                type="date"
                                value={draft?.deadlineDate ?? ""}
                                onChange={(event) =>
                                  updateTaskDraft(item.id, {
                                    deadlineDate: event.target.value,
                                  })
                                }
                                required
                              />
                            </label>
                          )}
                        </div>
                        {draft &&
                          draft.deadlineKind !== "none" &&
                          draft.deadlineDate && (
                            <p className="confirm-date-preview">
                              將以 {timezone} 的{" "}
                              {formatDraftDate(draft.deadlineDate)} 作為
                              {draft.deadlineKind === "hard"
                                ? "真實期限"
                                : "軟期限"}
                              。
                            </p>
                          )}
                        {draft?.deadlineKind === "none" && draft.targetDate && (
                          <p className="confirm-date-preview">
                            {formatDraftDate(draft.targetDate)}{" "}
                            只會存為建議目標日期，之後仍可修改。
                          </p>
                        )}
                        <div className="actions">
                          <button type="submit" disabled={isBusy}>
                            {isBusy ? "建立中…" : "建立任務"}
                          </button>
                          <button
                            type="button"
                            className="secondary-button"
                            disabled={isBusy}
                            onClick={() => setConfirmingId(null)}
                          >
                            取消
                          </button>
                        </div>
                      </form>
                    )}

                    {item.linkedTaskId && (
                      <p className="linked-task">
                        已連接到任務 {item.linkedTaskId}
                      </p>
                    )}
                  </article>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
