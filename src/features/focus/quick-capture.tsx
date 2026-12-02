"use client";

import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import type { ParsedInboxDraft } from "@/contracts/ai";
import type { InboxKind, InboxStatus } from "@/contracts/domain";
import { formatDraftDate } from "@/domain/tasks/text-parser";
import { enqueueInboxCapture } from "@/features/pwa/private-cache";
import { formatDuration } from "@/lib/time/duration";

type CapturedItem = {
  id: string;
  version: number;
  status: InboxStatus;
};

type ParsedResult = {
  item: CapturedItem;
  draft: ParsedInboxDraft;
};

type CreatedTask = {
  id: string;
  title: string;
};

type FollowUpItem = {
  id: string;
  question: string | null;
};

type ApiResponse<T> = {
  data?: T;
  error?: {
    message?: string;
  };
};

const kindLabels: Record<InboxKind, string> = {
  work: "工作",
  invitation: "邀請",
  inspiration: "靈感",
  unsorted: "待整理",
};

async function request<T>(path: string, init: RequestInit) {
  const response = await fetch(path, init);
  const body = (await response.json()) as ApiResponse<T>;
  if (!response.ok || !body.data)
    throw new Error(body.error?.message ?? "未能完成操作，請稍後再試。");
  return body.data;
}

class CaptureRequestError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

async function saveCapture(rawText: string, mutationId: string) {
  let response: Response;
  try {
    response = await fetch("/api/v1/inbox", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": mutationId,
      },
      body: JSON.stringify({ rawText, kind: "unsorted" }),
    });
  } catch (error) {
    throw new CaptureRequestError(
      error instanceof Error ? error.message : "網絡連線失敗",
      true,
    );
  }
  const body = (await response
    .json()
    .catch(() => null)) as ApiResponse<CapturedItem> | null;
  if (!response.ok || !body?.data)
    throw new CaptureRequestError(
      body?.error?.message ?? "未能保存原文。",
      response.status >= 500 || response.status === 429,
    );
  return body.data;
}

export function QuickCapture({
  userId,
  multiline = false,
}: {
  userId: string;
  multiline?: boolean;
}) {
  const [rawText, setRawText] = useState("");
  const [saving, setSaving] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [parsed, setParsed] = useState<ParsedResult | null>(null);
  const [createdTask, setCreatedTask] = useState<CreatedTask | null>(null);
  const [createdFollowUps, setCreatedFollowUps] = useState<FollowUpItem[]>([]);
  const [clarificationsPending, setClarificationsPending] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    function handleFlushed() {
      setFeedback({
        type: "success",
        message: "已恢復連線並把離線原文送到收件匣。",
      });
    }
    window.addEventListener("focus-outbox-flushed", handleFlushed);
    return () =>
      window.removeEventListener("focus-outbox-flushed", handleFlushed);
  }, []);

  async function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = rawText;
    if (!text.trim() || saving || parsing || creating) return;

    setSaving(true);
    setParsed(null);
    setCreatedTask(null);
    setCreatedFollowUps([]);
    setClarificationsPending(false);
    setFeedback(null);
    try {
      const mutationId = crypto.randomUUID();
      const item = await saveCapture(text, mutationId);
      setRawText("");
      setSaving(false);
      setParsing(true);
      setFeedback({
        type: "success",
        message: "已記下原文，正在整理成任務草稿…",
      });

      try {
        const result = await request<ParsedResult>(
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
        setParsed(result);
        setFeedback({
          type: "success",
          message:
            result.draft.source === "ai"
              ? "AI 已填好草稿；核對摘要後按一次即可建立任務。"
              : "已用本地規則填好草稿；核對摘要後按一次即可建立任務。",
        });
      } catch (error) {
        setFeedback({
          type: "error",
          message: `${
            error instanceof Error ? error.message : "未能整理草稿。"
          } 原文已保存，可前往收件匣手動確認。`,
        });
      } finally {
        setParsing(false);
      }
    } catch (error) {
      if (error instanceof CaptureRequestError && error.retryable) {
        try {
          await enqueueInboxCapture(userId, {
            rawText: text,
            mutationId: crypto.randomUUID(),
          });
          setRawText("");
          setFeedback({
            type: "success",
            message: "暫時離線：原文已保存在這部裝置；恢復連線後只會上傳一次。",
          });
          return;
        } catch {
          // Keep the original text in the input when local storage is unavailable.
        }
      }
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能記下，文字仍保留在輸入框。",
      });
    } finally {
      setSaving(false);
    }
  }

  async function createTask() {
    if (!parsed || creating || saving || parsing) return;
    setCreating(true);
    setFeedback(null);
    try {
      const commitment =
        parsed.draft.kind === "invitation" ? "unaccepted" : "personal";
      const saved = await request<{
        inboxItem: CapturedItem;
        task: CreatedTask;
        followUpItems?: FollowUpItem[];
        followUpWarning?: string | null;
        clarificationsPending?: boolean;
      }>(`/api/v1/inbox/${parsed.item.id}/confirm`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedVersion: parsed.item.version,
          title: parsed.draft.title,
          description: parsed.draft.description,
          category: parsed.draft.category,
          commitment,
          deadlineKind: parsed.draft.deadlineKind,
          deadlineLocalDate: parsed.draft.deadlineLocalDate,
          targetDate: parsed.draft.targetDate,
          originalEstimateMin: parsed.draft.originalEstimateMin,
        }),
      });
      setParsed(null);
      setCreatedTask(saved.task);
      setCreatedFollowUps(saved.followUpItems ?? []);
      setClarificationsPending(saved.clarificationsPending === true);
      setFeedback({
        type: "success",
        message: saved.followUpWarning
          ? saved.followUpWarning
          : saved.clarificationsPending
            ? `已建立「${saved.task.title}」，AI 追問會在背景整理，稍後可在收件匣查看。`
            : saved.followUpItems && saved.followUpItems.length > 0
              ? `已建立「${saved.task.title}」，另有 ${saved.followUpItems.length} 條 AI 追問在收件匣。`
              : `已建立「${saved.task.title}」，不需要再填寫任務表。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能建立任務，草稿仍保存於收件匣。",
      });
    } finally {
      setCreating(false);
    }
  }

  const CaptureField = multiline ? "textarea" : "input";
  const resolvedDate =
    parsed?.draft.deadlineLocalDate ?? parsed?.draft.targetDate ?? null;
  return (
    <section className="quick-capture" aria-labelledby="quick-capture-title">
      <h2 id="quick-capture-title">一句話快速記錄</h2>
      <form className="quick-capture-form" onSubmit={capture}>
        <label className="visually-hidden" htmlFor="quick-capture-input">
          快速記錄一句話
        </label>
        <CaptureField
          id="quick-capture-input"
          rows={multiline ? 2 : undefined}
          onKeyDown={(event) => {
            if (
              multiline &&
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing &&
              event.nativeEvent.keyCode !== 229
            ) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          maxLength={10_000}
          placeholder="例如：下星期二要交客戶報告…"
          autoComplete="off"
          disabled={saving || creating}
        />
        <button
          type="submit"
          disabled={saving || parsing || creating || !rawText.trim()}
        >
          {saving ? "保存中…" : parsing ? "整理中…" : "記下"}
        </button>
      </form>
      {feedback && (
        <div
          className={`quick-capture-feedback ${feedback.type}`}
          aria-live="polite"
        >
          <p role={feedback.type === "error" ? "alert" : "status"}>
            {feedback.message}
          </p>
          {!parsed && !createdTask && <Link href="/inbox">前往收件匣</Link>}
        </div>
      )}

      {parsed && (
        <article className="quick-capture-draft" aria-live="polite">
          <div className="quick-draft-heading">
            <div>
              <p className="eyebrow">
                {parsed.draft.source === "ai" ? "AI 已整理" : "本地已整理"}
              </p>
              <h3>{parsed.draft.title}</h3>
            </div>
            <span>{kindLabels[parsed.draft.kind]}</span>
          </div>
          <dl className="quick-draft-fields">
            <div>
              <dt>期限</dt>
              <dd>
                {resolvedDate
                  ? formatDraftDate(resolvedDate)
                  : parsed.draft.deadlineKind === "none"
                    ? "沒有指定日期"
                    : "日期待確認"}
                {resolvedDate && (
                  <small>
                    {parsed.draft.deadlineKind === "none"
                      ? " · 建議目標日期"
                      : parsed.draft.deadlineKind === "hard"
                        ? " · 真實期限"
                        : " · 軟期限"}
                  </small>
                )}
              </dd>
            </div>
            <div>
              <dt>估時</dt>
              <dd>
                {parsed.draft.originalEstimateMin
                  ? formatDuration(parsed.draft.originalEstimateMin)
                  : "待補"}
              </dd>
            </div>
            <div>
              <dt>承諾</dt>
              <dd>
                {parsed.draft.kind === "invitation" ? "未確認邀請" : "個人承諾"}
              </dd>
            </div>
          </dl>
          {parsed.draft.dateEvidence && (
            <p className="quick-draft-evidence">
              「{parsed.draft.dateEvidence}
              」已換算為實際日期，建立前仍可直接查看。
            </p>
          )}
          <div className="quick-draft-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => void createTask()}
              disabled={creating}
            >
              {creating ? "建立中…" : "建立這個任務"}
            </button>
            <Link href="/inbox">前往收件匣調整</Link>
          </div>
        </article>
      )}

      {createdTask && (
        <div className="quick-created-actions">
          <Link className="primary-link" href="/focus">
            開始專注
          </Link>
          <Link href={`/tasks?taskId=${encodeURIComponent(createdTask.id)}`}>
            查看任務
          </Link>
          {createdFollowUps.length > 0 ? (
            <Link className="secondary-button" href="/inbox">
              回答 {createdFollowUps.length} 條 AI 追問
            </Link>
          ) : clarificationsPending ? (
            <Link href="/inbox">稍後查看 AI 追問</Link>
          ) : null}
        </div>
      )}
    </section>
  );
}
