"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

type FocusOutcomeActionsProps = {
  taskId: string;
  taskTitle: string;
};

export function FocusOutcomeActions({
  taskId,
  taskTitle,
}: FocusOutcomeActionsProps) {
  const router = useRouter();
  const [ending, setEnding] = useState(false);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{
    type: "completed" | "progress";
    note?: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function saveOutcome(completed: boolean, progressNote: string | null) {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/v1/tasks/${encodeURIComponent(taskId)}/focus-outcome`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ completed, progressNote }),
        },
      );
      const body = (await response.json()) as {
        data?: { task?: { status?: string } };
        error?: { message?: string };
      };
      if (!response.ok || !body.data?.task)
        throw new Error(body.error?.message ?? "未能儲存本次結果。");
      setEnding(false);
      setResult(
        completed
          ? { type: "completed" }
          : { type: "progress", note: progressNote ?? "" },
      );
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "未能儲存本次結果，請稍後再試。",
      );
    } finally {
      setSubmitting(false);
    }
  }

  function submitProgress(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const progress = note.trim();
    if (!progress) {
      setError("請先記下這次完成了什麼，或按「完成任務」。");
      return;
    }
    void saveOutcome(false, progress);
  }

  if (result)
    return (
      <section className="focus-outcome-success" aria-live="polite">
        <p className="eyebrow">
          {result.type === "completed" ? "任務已完成" : "專注已結束"}
        </p>
        <h3>
          {result.type === "completed"
            ? `「${taskTitle}」已標記完成`
            : "本次進度已保存"}
        </h3>
        {result.note && <p>完成進度：{result.note}</p>}
        <div className="actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => router.refresh()}
          >
            顯示下一項
          </button>
          <Link href={`/tasks?taskId=${encodeURIComponent(taskId)}`}>
            查看任務
          </Link>
        </div>
      </section>
    );

  return (
    <section className="focus-outcome" aria-label="專注結果">
      {!ending ? (
        <div className="focus-outcome-buttons">
          <button
            type="button"
            className="primary-button"
            disabled={submitting}
            onClick={() => void saveOutcome(true, null)}
          >
            {submitting ? "儲存中…" : "完成任務"}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={submitting}
            onClick={() => {
              setEnding(true);
              setError(null);
            }}
          >
            結束專注
          </button>
        </div>
      ) : (
        <form className="focus-progress-form" onSubmit={submitProgress}>
          <label>
            <span>這次完成了什麼進度？</span>
            <textarea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={2_000}
              rows={4}
              placeholder="例如：已完成報告大綱，明早繼續整理數據。"
              disabled={submitting}
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={submitting || !note.trim()}>
              {submitting ? "儲存中…" : "儲存進度並結束"}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={submitting}
              onClick={() => {
                setEnding(false);
                setError(null);
              }}
            >
              返回
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className="focus-outcome-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
