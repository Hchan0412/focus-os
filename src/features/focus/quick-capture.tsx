"use client";

import Link from "next/link";
import { type FormEvent, useState } from "react";

type InboxItemResponse = {
  id: string;
};

type ApiResponse = {
  data?: InboxItemResponse;
  error?: {
    message?: string;
  };
};

export function QuickCapture() {
  const [rawText, setRawText] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  async function capture(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = rawText;
    if (!text.trim() || saving) return;

    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch("/api/v1/inbox", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({ rawText: text, kind: "unsorted" }),
      });
      const body = (await response.json()) as ApiResponse;
      if (!response.ok || !body.data)
        throw new Error(body.error?.message ?? "未能記下，請再試一次。");

      setRawText("");
      setFeedback({
        type: "success",
        message: "已記下，稍後可在收件匣整理。",
      });
    } catch (error) {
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

  return (
    <section className="quick-capture" aria-labelledby="quick-capture-title">
      <h2 id="quick-capture-title">快速記下一件事</h2>
      <form className="quick-capture-form" onSubmit={capture}>
        <label className="visually-hidden" htmlFor="quick-capture-input">
          快速記錄一句話
        </label>
        <input
          id="quick-capture-input"
          type="text"
          value={rawText}
          onChange={(event) => setRawText(event.target.value)}
          maxLength={10_000}
          placeholder="有什麼需要完成？先記下來…"
          autoComplete="off"
          disabled={saving}
        />
        <button type="submit" disabled={saving || !rawText.trim()}>
          {saving ? "保存中…" : "記下"}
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
          {feedback.type === "success" && <Link href="/inbox">前往收件匣</Link>}
        </div>
      )}
    </section>
  );
}
