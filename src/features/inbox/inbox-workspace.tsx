"use client";

import { type FormEvent, useState } from "react";
import type { ParsedInboxDraft } from "@/contracts/ai";
import type {
  DeadlineKind,
  InboxKind,
  InboxStatus,
  TaskCommitment,
} from "@/contracts/domain";
import { maxTaskEstimateMin } from "@/contracts/domain";
import type {
  InboxAiUpdate,
  InboxAttentionStatus,
  InboxFollowupContext,
  InboxItemType,
  InboxTradeoffOption,
} from "@/contracts/inbox-followup";
import { formatDraftDate } from "@/domain/tasks/text-parser";
import { formatDuration, parseDurationMinutes } from "@/lib/time/duration";

export type InboxItemView = {
  id: string;
  rawText: string;
  kind: InboxKind;
  status: InboxStatus;
  parsedDraft: ParsedInboxDraft | null;
  itemType: InboxItemType;
  attentionStatus: InboxAttentionStatus | null;
  question: string | null;
  latestResponse: string | null;
  aiUpdate: InboxAiUpdate | null;
  followupContext: Record<string, unknown> | null;
  resolvedAt: string | null;
  linkedTaskId: string | null;
  linkedTaskTitle?: string | null;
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

type FollowUpResult = {
  inboxItem: InboxItemView;
  task: { id: string; title: string };
  update: { id: string };
  nextQuestion: string | null;
};

type TradeoffDecisionResult = {
  decisionItem: InboxItemView;
  followUpItem: InboxItemView;
  proposalId: string;
  selectedOption: InboxTradeoffOption;
  note: string;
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
        : formatDuration(parsedDraft.originalEstimateMin),
  };
}

function FollowUpCard({
  item,
  response,
  busy,
  onResponse,
  onSubmit,
}: {
  item: InboxItemView;
  response: string;
  busy: boolean;
  onResponse: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const isOpen = item.attentionStatus === "open";
  return (
    <article
      className={`followup-card ${isOpen ? "open" : "applied"}`}
      aria-labelledby={`followup-${item.id}`}
    >
      <div className="followup-heading">
        <div>
          <p className="eyebrow">
            {item.itemType === "tradeoff_follow_up"
              ? "取捨方案跟進"
              : "AI 補充提問"}
          </p>
          <h3 id={`followup-${item.id}`}>
            {item.linkedTaskTitle ?? "待更新任務"}
          </h3>
        </div>
        <span className="followup-state">
          {isOpen ? "待回答" : "已套用更新"}
        </span>
      </div>
      <p className="followup-question">{item.question}</p>
      {item.latestResponse ? (
        <div className="followup-answer">
          <strong>你的回覆</strong>
          <p>{item.latestResponse}</p>
        </div>
      ) : null}
      {item.aiUpdate ? (
        <div className="followup-ai-result">
          <strong>
            {item.aiUpdate.source === "ai" ? "AI 已解讀" : "本地規則已解讀"}
          </strong>
          <p>{item.aiUpdate.summary}</p>
          {item.aiUpdate.changes.length > 0 ? (
            <ul>
              {item.aiUpdate.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {isOpen ? (
        <form className="followup-form" onSubmit={onSubmit}>
          <label>
            <span>回答或更新進展</span>
            <textarea
              value={response}
              onChange={(event) => onResponse(event.target.value)}
              placeholder="例如：已經跟客戶溝通，對方同意推遲 2 天交；還需要約 3 小時完成。"
              maxLength={10_000}
              rows={4}
              disabled={busy}
              required
            />
          </label>
          <div className="actions">
            <button
              type="submit"
              className="primary-button"
              disabled={busy || !response.trim()}
            >
              {busy ? "AI 更新中…" : "交給 AI 更新任務"}
            </button>
            {item.linkedTaskId ? (
              <a
                className="secondary-button"
                href={`/tasks?taskId=${encodeURIComponent(item.linkedTaskId)}`}
              >
                查看目前任務
              </a>
            ) : null}
          </div>
        </form>
      ) : (
        <div className="followup-applied-actions">
          <p>
            任務已按這次回覆更新；如資料仍不完整，下一條追問會繼續留在這裡。
          </p>
          {item.linkedTaskId ? (
            <a
              className="primary-link"
              href={`/tasks?taskId=${encodeURIComponent(item.linkedTaskId)}`}
            >
              查看已更新任務
            </a>
          ) : null}
        </div>
      )}
    </article>
  );
}

function tradeoffOptions(item: InboxItemView) {
  const context = item.followupContext as InboxFollowupContext | null;
  return Array.isArray(context?.options) ? context.options : [];
}

function TradeoffDecisionCard({
  item,
  busy,
  onChoose,
}: {
  item: InboxItemView;
  busy: boolean;
  onChoose: (option: InboxTradeoffOption) => void;
}) {
  const options = tradeoffOptions(item);
  const context = item.followupContext as InboxFollowupContext | null;
  const selected = context?.selectedOption;
  const isOpen = item.attentionStatus === "open";
  return (
    <article
      className={`followup-card tradeoff-decision-card ${isOpen ? "open" : "applied"}`}
      aria-labelledby={`tradeoff-decision-${item.id}`}
    >
      <div className="followup-heading">
        <div>
          <p className="eyebrow">需要你決定取捨</p>
          <h3 id={`tradeoff-decision-${item.id}`}>
            {item.linkedTaskTitle ?? "承諾風險"}：選擇處理方案
          </h3>
        </div>
        <span className="followup-state">
          {isOpen ? "等待決定" : "已記錄選擇"}
        </span>
      </div>
      <p className="followup-question">{item.question}</p>
      {isOpen ? (
        <div className="tradeoff-inbox-options">
          {options.map((option) => (
            <section className="tradeoff-inbox-option" key={option.id}>
              <p className="eyebrow">
                {option.kind === "reduce_scope"
                  ? "縮減範圍"
                  : option.kind === "add_capacity"
                    ? "增加可用時間"
                    : "協商期限"}
              </p>
              <h4>{option.title}</h4>
              <p>{option.summary}</p>
              <dl>
                <div className="tradeoff-inbox-metric">
                  <dt>目前短缺</dt>
                  <dd>{formatDuration(option.currentShortfallMin)}</dd>
                </div>
                <div className="tradeoff-inbox-metric">
                  <dt>模型調整後</dt>
                  <dd>{formatDuration(option.projectedShortfallMin)}</dd>
                </div>
              </dl>
              <p>
                <strong>需要你確認：</strong>
                {option.requiredChange}
              </p>
              <p>
                <strong>後果：</strong>
                {option.consequence}
              </p>
              <details>
                <summary>查看假設與下一步</summary>
                <ul className="tradeoff-option-assumptions">
                  {option.assumptions.map((assumption) => (
                    <li key={assumption}>{assumption}</li>
                  ))}
                </ul>
                <p>{option.nextAction}</p>
              </details>
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => onChoose(option)}
              >
                {busy ? "記錄中…" : "選擇這個方案"}
              </button>
            </section>
          ))}
        </div>
      ) : (
        <div className="tradeoff-decision-result">
          <strong>
            {item.latestResponse ?? selected?.title ?? "已記錄選擇"}
          </strong>
          <p className="tradeoff-decision-copy">
            {item.aiUpdate?.summary ??
              "已記錄選擇並建立跟進行動；任務欄位沒有自動修改。"}
          </p>
          {item.aiUpdate?.changes.length ? (
            <ul className="tradeoff-decision-changes">
              {item.aiUpdate.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </article>
  );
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
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [responseDrafts, setResponseDrafts] = useState<Record<string, string>>(
    {},
  );
  const [showHandled, setShowHandled] = useState(false);
  const [taskDrafts, setTaskDrafts] = useState<Record<string, InboxDraftForm>>(
    {},
  );
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(
    initialLoadError ? { type: "error", message: initialLoadError } : null,
  );

  const followUpItems = items.filter((item) => item.itemType !== "capture");
  const openFollowUps = followUpItems.filter(
    (item) => item.attentionStatus === "open",
  );
  const captureItems = items.filter((item) => item.itemType === "capture");
  const visibleFollowUps = followUpItems.filter(
    (item) => showHandled || item.attentionStatus === "open",
  );
  const pendingCount = openFollowUps.length;

  function replaceItem(updated: InboxItemView) {
    setItems((current) =>
      current.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              ...updated,
              linkedTaskTitle: updated.linkedTaskTitle ?? item.linkedTaskTitle,
            }
          : item,
      ),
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
    const estimate = parseDurationMinutes(estimateText);
    if (estimate.error) {
      setFeedback({ type: "error", message: estimate.error });
      return;
    }
    if ((estimate.minutes ?? 0) > maxTaskEstimateMin) {
      setFeedback({
        type: "error",
        message: `預估時間不可超過 ${formatDuration(maxTaskEstimateMin)}。`,
      });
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
            originalEstimateMin: estimate.minutes,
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

  async function answerFollowUp(
    event: FormEvent<HTMLFormElement>,
    item: InboxItemView,
  ) {
    event.preventDefault();
    if (updatingId) return;
    const response = (responseDrafts[item.id] ?? "").trim();
    if (!response) {
      setFeedback({ type: "error", message: "請先輸入回覆或最新進展。" });
      return;
    }
    setUpdatingId(item.id);
    setFeedback(null);
    try {
      const saved = await apiRequest<FollowUpResult>(
        `/api/v1/inbox/${item.id}/follow-up`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: item.version,
            response,
          }),
        },
      );
      replaceItem({
        ...saved.inboxItem,
        linkedTaskTitle: saved.task.title,
      });
      setResponseDrafts((current) => ({ ...current, [item.id]: "" }));
      setFeedback({
        type: "success",
        message:
          saved.nextQuestion == null
            ? `已根據回覆更新「${saved.task.title}」。`
            : `已套用目前可確認的更新，仍有下一條追問待回答。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能更新任務，回覆仍保留在輸入框。",
      });
    } finally {
      setUpdatingId(null);
    }
  }

  async function decideTradeoff(
    item: InboxItemView,
    option: InboxTradeoffOption,
  ) {
    if (decidingId) return;
    setDecidingId(item.id);
    setFeedback(null);
    try {
      const saved = await apiRequest<TradeoffDecisionResult>(
        `/api/v1/inbox/${item.id}/tradeoff-decision`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: item.version,
            optionId: option.id,
          }),
        },
      );
      setItems((current) => [
        saved.followUpItem,
        ...current.map((candidate) =>
          candidate.id === saved.decisionItem.id
            ? {
                ...saved.decisionItem,
                linkedTaskTitle: candidate.linkedTaskTitle,
              }
            : candidate,
        ),
      ]);
      setFeedback({
        type: "success",
        message: saved.note,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能記錄取捨選擇，請再試一次。",
      });
    } finally {
      setDecidingId(null);
    }
  }

  return (
    <div className="inbox-workspace">
      <div className="inbox-summary" aria-live="polite">
        <p className="inbox-count">
          <strong>{pendingCount}</strong> 項待跟進 ·{" "}
          {
            captureItems.filter(
              (item) =>
                item.status !== "confirmed" && item.status !== "archived",
            ).length
          }{" "}
          項原文待整理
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

      <section className="followup-section" aria-labelledby="followup-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">回答後直接更新任務</p>
            <h2 id="followup-heading">待處理跟進</h2>
          </div>
          {followUpItems.some((item) => item.attentionStatus !== "open") ? (
            <button
              type="button"
              className="secondary-button"
              onClick={() => setShowHandled((current) => !current)}
            >
              {showHandled ? "隱藏已處理" : "顯示已處理"}
            </button>
          ) : (
            <p className="section-note">AI 只會套用有根據的任務欄位。</p>
          )}
        </div>
        {visibleFollowUps.length === 0 ? (
          <p className="empty-state">
            目前沒有待回答的追問。新的取捨方案或缺少資料的快速紀錄會出現在這裡。
          </p>
        ) : (
          <div className="followup-list">
            {visibleFollowUps.map((item) =>
              item.itemType === "tradeoff_decision" ? (
                <TradeoffDecisionCard
                  key={item.id}
                  item={item}
                  busy={decidingId === item.id}
                  onChoose={(option) => void decideTradeoff(item, option)}
                />
              ) : (
                <FollowUpCard
                  key={item.id}
                  item={item}
                  response={responseDrafts[item.id] ?? ""}
                  busy={updatingId === item.id}
                  onResponse={(value) =>
                    setResponseDrafts((current) => ({
                      ...current,
                      [item.id]: value,
                    }))
                  }
                  onSubmit={(event) => void answerFollowUp(event, item)}
                />
              ),
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="recent-inbox-heading">
        <div className="section-heading">
          <div>
            <p className="eyebrow">原始快速記錄</p>
            <h2 id="recent-inbox-heading">整理成任務</h2>
          </div>
          <p className="section-note">保留原文，可分類或建立任務。</p>
        </div>
        {captureItems.length === 0 ? (
          <p className="empty-state">還沒有記錄。先輸入一句最不想忘記的事。</p>
        ) : (
          <ol className="inbox-list">
            {captureItems.map((item) => {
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
                            <span>預估時間（選填）</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={draft?.estimate ?? ""}
                              onChange={(event) =>
                                updateTaskDraft(item.id, {
                                  estimate: event.target.value,
                                })
                              }
                              placeholder="例如：30 分鐘或 2 小時"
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
