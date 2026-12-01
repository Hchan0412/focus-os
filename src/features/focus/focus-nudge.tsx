"use client";

import { useState } from "react";

type FocusNudgeProps = {
  decisionId: string;
  initialNudge: string;
};

export function FocusNudge({ decisionId, initialNudge }: FocusNudgeProps) {
  const [nudge, setNudge] = useState(
    initialNudge || "喂，唔好再拖啦，做住一小步先！",
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function changeNudge() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/v1/decisions/${encodeURIComponent(decisionId)}/nudge`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ previousNudge: nudge }),
        },
      );
      const body = (await response.json()) as {
        data?: { nudge?: string };
        error?: { message?: string };
      };
      if (!response.ok || !body.data?.nudge)
        throw new Error(body.error?.message ?? "而家換唔到句，等陣再試。");
      setNudge(body.data.nudge);
    } catch (changeError) {
      setError(
        changeError instanceof Error
          ? changeError.message
          : "而家換唔到句，等陣再試。",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="focus-nudge-row">
      <p className="focus-nudge" lang="yue" aria-live="polite">
        {nudge}
      </p>
      <button
        type="button"
        className="focus-nudge-refresh"
        onClick={() => void changeNudge()}
        disabled={loading}
      >
        {loading ? "諗緊點鬧你…" : "換句鬧我"}
      </button>
      {error && (
        <p className="focus-nudge-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
