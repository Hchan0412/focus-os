"use client";

import { useState } from "react";

type AiSettingsProps = {
  initialConsent: boolean;
  initialVersion: number;
  status: {
    enabled: boolean;
    configured: boolean;
    model: string | null;
    dailyTokenLimit: number;
    rateLimitPerMinute: number;
  };
};

export function AiSettings({
  initialConsent,
  initialVersion,
  status,
}: AiSettingsProps) {
  const [consent, setConsent] = useState(initialConsent);
  const [savedConsent, setSavedConsent] = useState(initialConsent);
  const [version, setVersion] = useState(initialVersion);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState(false);

  async function saveConsent() {
    if (saving || consent === savedConsent) return;
    setSaving(true);
    setMessage(null);
    setError(false);
    try {
      const response = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": crypto.randomUUID(),
        },
        body: JSON.stringify({
          expectedVersion: version,
          patch: { aiConsent: consent },
        }),
      });
      const body = (await response.json()) as {
        data?: { aiConsent?: boolean; version?: number };
        error?: { message?: string };
      };
      if (!response.ok || !body.data?.version)
        throw new Error(body.error?.message ?? "未能儲存 AI 設定。");
      setVersion(body.data.version);
      setConsent(body.data.aiConsent === true);
      setSavedConsent(body.data.aiConsent === true);
      setMessage(
        body.data.aiConsent
          ? "已同意 AI 使用；只會傳送必要的工作摘要。"
          : "已關閉 AI；推薦、解析與微型步驟會使用本地規則。",
      );
    } catch (saveError) {
      setError(true);
      setMessage(
        saveError instanceof Error
          ? saveError.message
          : "未能儲存 AI 設定，請再試一次。",
      );
    } finally {
      setSaving(false);
    }
  }

  const changed = consent !== savedConsent;
  return (
    <section className="ai-settings" aria-labelledby="ai-settings-title">
      <div>
        <p className="eyebrow">資料分享與備援</p>
        <h2 id="ai-settings-title">AI 協助</h2>
        <p>
          開啟後，FOCUS OS
          只會把必要的工作標題、期限風險、目前空檔及候選摘要傳送給
          DeepSeek；不會傳送帳戶憑證或 Google Calendar 行程原文。
        </p>
        <p className="ai-capability">
          {!status.enabled
            ? "AI 功能目前由部署設定關閉，所有功能仍可使用本地規則。"
            : status.configured
              ? `DeepSeek 已設定（${status.model}）；每分鐘最多 ${status.rateLimitPerMinute} 次，每日 token 上限 ${status.dailyTokenLimit.toLocaleString("zh-HK")}。`
              : "AI 功能已開啟但未完成服務金鑰設定，會自動使用本地規則。"}
        </p>
      </div>
      <label className="ai-consent-field">
        <input
          type="checkbox"
          checked={consent}
          onChange={(event) => setConsent(event.target.checked)}
          disabled={saving}
        />
        <span>
          我同意把必要工作摘要傳送至 DeepSeek 以協助選擇、解析及拆解步驟
        </span>
      </label>
      <button
        type="button"
        onClick={() => void saveConsent()}
        disabled={saving || !changed}
      >
        {saving ? "儲存中…" : changed ? "儲存 AI 設定" : "AI 設定已儲存"}
      </button>
      {message && (
        <p
          className={`ai-settings-message ${error ? "error" : ""}`}
          role={error ? "alert" : "status"}
        >
          {message}
        </p>
      )}
    </section>
  );
}
