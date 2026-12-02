"use client";

import { type FormEvent, useState } from "react";
import {
  deleteAccountWithGoogle,
  deleteAccountWithPassword,
} from "@/server/auth/actions";

type ApiBody<T> = {
  data?: T;
  error?: { message?: string };
};

async function responseBody<T>(response: Response) {
  const body = (await response.json().catch(() => null)) as ApiBody<T> | null;
  if (!response.ok || !body)
    throw new Error(body?.error?.message ?? "伺服器未能完成操作。");
  return body;
}

export function DataControls({
  googleReauthenticationAvailable,
  passwordFallbackEnabled,
}: {
  googleReauthenticationAvailable: boolean;
  passwordFallbackEnabled: boolean;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState<"export" | null>(null);
  const [message, setMessage] = useState<{
    error: boolean;
    text: string;
  } | null>(null);

  async function exportData() {
    setBusy("export");
    setMessage(null);
    try {
      const response = await fetch("/api/v1/export");
      if (!response.ok) await responseBody(response);
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = `focus-os-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(href);
      setMessage({ error: false, text: "資料匯出已下載為 JSON。" });
    } catch (error) {
      setMessage({
        error: true,
        text: error instanceof Error ? error.message : "未能匯出資料。",
      });
    } finally {
      setBusy(null);
    }
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    if (confirmation !== "DELETE MY ACCOUNT") {
      event.preventDefault();
      setMessage({
        error: true,
        text: "請完全輸入 DELETE MY ACCOUNT 才可刪除。",
      });
      return;
    }
    if (
      !window.confirm(
        "這會永久刪除帳戶、任務、工時、日曆連接及本機私人快取。要繼續嗎？",
      )
    )
      event.preventDefault();
  }

  return (
    <section className="data-controls" aria-labelledby="data-controls-title">
      <div className="section-heading">
        <div>
          <p className="eyebrow">你的資料</p>
          <h2 id="data-controls-title">匯出與刪除</h2>
        </div>
      </div>
      <p>
        匯出會包含個人設定、任務、收件匣、可用時間紀錄、推薦、工作階段、跟進紀錄及日曆忙碌區段；不含
        Google token、授權碼或其他伺服器秘密。
      </p>
      <div className="actions">
        <button
          type="button"
          className="secondary-button"
          disabled={busy !== null}
          onClick={() => void exportData()}
        >
          {busy === "export" ? "準備匯出…" : "下載我的資料 JSON"}
        </button>
      </div>
      <details className="account-delete">
        <summary>刪除帳戶及所有個人資料</summary>
        <p>
          刪除前會要求重新驗證，並先撤銷已連接的 Google Calendar OAuth。若
          Google 撤銷暫時失敗，帳戶不會被刪除，避免遺失仍有效的授權。
        </p>
        <form onSubmit={deleteAccount}>
          {passwordFallbackEnabled ? (
            <label>
              舊有帳戶密碼
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required={!googleReauthenticationAvailable}
              />
            </label>
          ) : null}
          <label>
            輸入 <code>DELETE MY ACCOUNT</code> 確認
            <input
              name="confirmation"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
              required
            />
          </label>
          <div className="actions">
            {googleReauthenticationAvailable ? (
              <button
                type="submit"
                formAction={deleteAccountWithGoogle}
                className="danger-button"
                disabled={confirmation !== "DELETE MY ACCOUNT"}
              >
                使用 Google 驗證並刪除
              </button>
            ) : null}
            {passwordFallbackEnabled ? (
              <button
                type="submit"
                formAction={deleteAccountWithPassword}
                className="danger-button"
                disabled={!password || confirmation !== "DELETE MY ACCOUNT"}
              >
                使用舊密碼驗證並刪除
              </button>
            ) : null}
          </div>
          {!googleReauthenticationAvailable && !passwordFallbackEnabled ? (
            <p role="alert">此環境沒有可用的重新驗證方式，帳戶刪除暫時停用。</p>
          ) : null}
        </form>
      </details>
      {message ? (
        <p
          className={`settings-message ${message.error ? "error" : ""}`}
          role={message.error ? "alert" : "status"}
        >
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
