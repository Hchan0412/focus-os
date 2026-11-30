"use client";

import { type FormEvent, useState } from "react";
import type { InboxKind, InboxStatus } from "@/contracts/domain";

export type InboxItemView = {
  id: string;
  rawText: string;
  kind: InboxKind;
  status: InboxStatus;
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
  parsed: "已分類",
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

export function InboxWorkspace({
  initialItems,
  initialLoadError,
  timezone,
}: InboxWorkspaceProps) {
  const [items, setItems] = useState(initialItems);
  const [rawText, setRawText] = useState("");
  const [saving, setSaving] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [kindDrafts, setKindDrafts] = useState<Record<string, InboxKind>>({});
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [taskTitles, setTaskTitles] = useState<Record<string, string>>({});
  const [taskEstimates, setTaskEstimates] = useState<Record<string, string>>(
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

  async function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = rawText;
    if (!text.trim() || saving) return;
    const startedAt = performance.now();
    setSaving(true);
    setFeedback(null);
    try {
      const item = await apiRequest<InboxItemView>("/api/v1/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ rawText: text, kind: "unsorted" }),
      });
      setItems((current) => [
        item,
        ...current.filter((entry) => entry.id !== item.id),
      ]);
      setRawText("");
      const seconds = ((performance.now() - startedAt) / 1_000).toFixed(1);
      setFeedback({
        type: "success",
        message: `原文已保存（${seconds} 秒）。可以繼續記錄下一句。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能保存，文字仍保留在輸入框。",
      });
    } finally {
      setSaving(false);
    }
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
    setTaskTitles((current) => ({
      ...current,
      [item.id]: current[item.id] ?? taskTitleFromRaw(item.rawText),
    }));
  }

  async function confirmAsTask(
    event: FormEvent<HTMLFormElement>,
    item: InboxItemView,
  ) {
    event.preventDefault();
    if (activeItemId) return;
    const title = (taskTitles[item.id] ?? "").trim();
    const estimateText = taskEstimates[item.id] ?? "";
    if (!title) {
      setFeedback({ type: "error", message: "請先輸入任務名稱。" });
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
      <section className="capture-panel" aria-labelledby="capture-heading">
        <div>
          <p className="eyebrow">先記下，不用整理</p>
          <h2 id="capture-heading">一句話收進收件匣</h2>
          <p>
            原文會立即保存。整理與建立任務都是之後的事，不需要 AI 或日曆授權。
          </p>
        </div>
        <form onSubmit={capture} className="capture-form">
          <label htmlFor="inbox-capture">一句話記錄</label>
          <textarea
            id="inbox-capture"
            name="rawText"
            value={rawText}
            onChange={(event) => setRawText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !saving
              ) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            maxLength={10_000}
            rows={3}
            placeholder="例如：星期五前把投影機借用手續辦好"
            aria-describedby="capture-help"
          />
          <div className="capture-actions">
            <button type="submit" disabled={saving || !rawText.trim()}>
              {saving ? "保存中…" : "保存原文"}
            </button>
            <span id="capture-help">⌘ / Ctrl + Enter 也可保存</span>
          </div>
        </form>
      </section>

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
                              disabled={isBusy}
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
                            disabled={isBusy}
                          >
                            {isBusy ? "處理中…" : "儲存分類"}
                          </button>
                        </form>

                        <button
                          type="button"
                          className="primary-link confirm-toggle"
                          aria-expanded={confirmingId === item.id}
                          aria-controls={`confirm-${item.id}`}
                          disabled={isBusy}
                          onClick={() => openConfirmation(item)}
                        >
                          確認為任務
                        </button>
                      </div>
                    )}

                    {confirmingId === item.id && !isConfirmed && (
                      <form
                        id={`confirm-${item.id}`}
                        className="confirm-form"
                        onSubmit={(event) => void confirmAsTask(event, item)}
                      >
                        <p className="confirm-intro">
                          建立一個待管理任務。原文不會被刪除，也不需等待 AI。
                        </p>
                        <label>
                          <span>任務名稱</span>
                          <input
                            value={taskTitles[item.id] ?? ""}
                            onChange={(event) =>
                              setTaskTitles((current) => ({
                                ...current,
                                [item.id]: event.target.value,
                              }))
                            }
                            maxLength={200}
                            required
                          />
                        </label>
                        <label>
                          <span>預估分鐘（選填）</span>
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={1_440}
                            value={taskEstimates[item.id] ?? ""}
                            onChange={(event) =>
                              setTaskEstimates((current) => ({
                                ...current,
                                [item.id]: event.target.value,
                              }))
                            }
                          />
                        </label>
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
