"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function FocusRefresh({
  device,
  expectedSnapshot,
}: {
  device: "mac" | "iphone" | "ipad";
  expectedSnapshot: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function refresh() {
    if (saving || isPending) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch("/api/v1/assessments/refresh", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          trigger: "manual_refresh",
          context: { device, availableMinutes: null, energy: null },
        }),
      });
      const body = (await response.json()) as {
        data?: { decision?: { snapshotHash?: string } };
        error?: { message?: string };
      };
      if (!response.ok)
        throw new Error(body.error?.message ?? "未能重新評估。");
      const nextSnapshot = body.data?.decision?.snapshotHash;
      setMessage(
        nextSnapshot === expectedSnapshot
          ? "相同快照，維持同一推薦。"
          : "已依最新任務與容量更新評估。",
      );
      startTransition(() => router.refresh());
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "未能重新評估。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <span className="refresh-control">
      <button
        className="secondary-button"
        type="button"
        onClick={refresh}
        disabled={saving || isPending}
      >
        {saving || isPending ? "評估中…" : "重新評估"}
      </button>
      <span aria-live="polite">{message}</span>
    </span>
  );
}
