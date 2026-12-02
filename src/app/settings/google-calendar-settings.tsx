"use client";

import { useState } from "react";
import type {
  CalendarSourceView,
  CalendarStatusView,
} from "@/contracts/calendar-integration";

type GoogleCalendarSettingsProps = {
  initialStatus: CalendarStatusView;
  returnTo?: "settings" | "onboarding";
};

type ApiResponse<T> = {
  data?: T;
  error?: { message?: string };
};

async function request<T>(path: string, init: RequestInit = {}) {
  const response = await fetch(path, init);
  const body = (await response
    .json()
    .catch(() => null)) as ApiResponse<T> | null;
  if (!response.ok || !body?.data)
    throw new Error(body?.error?.message ?? "未能完成 Google Calendar 操作。");
  return body.data;
}

function formatStatusTime(value: string | null) {
  if (!value) return "尚未成功同步";
  return new Intl.DateTimeFormat("zh-HK", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function GoogleCalendarSettings({
  initialStatus,
  returnTo = "settings",
}: GoogleCalendarSettingsProps) {
  const [status, setStatus] = useState(initialStatus);
  const [selectedIds, setSelectedIds] = useState(() =>
    initialStatus.sources
      .filter((source) => source.selected)
      .map((source) => source.id),
  );
  const [destinationId, setDestinationId] = useState(
    initialStatus.taskSyncSourceId ?? "",
  );
  const [busy, setBusy] = useState<
    | "connect"
    | "refresh"
    | "save"
    | "destination"
    | "sync"
    | "disconnect"
    | null
  >(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState(false);

  function applyStatus(next: CalendarStatusView) {
    setStatus(next);
    setSelectedIds(
      next.sources
        .filter((source) => source.selected)
        .map((source) => source.id),
    );
    setDestinationId(next.taskSyncSourceId ?? "");
  }

  async function connect() {
    setBusy("connect");
    setError(false);
    setMessage(null);
    try {
      const result = await request<{ authorizationUrl: string }>(
        "/api/v1/calendar/google/connect",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ returnTo }),
        },
      );
      window.location.assign(result.authorizationUrl);
    } catch (connectError) {
      setError(true);
      setMessage(
        connectError instanceof Error
          ? connectError.message
          : "未能開始 Google Calendar 授權。",
      );
      setBusy(null);
    }
  }

  async function refreshSources() {
    setBusy("refresh");
    setError(false);
    setMessage(null);
    try {
      const result = await request<{
        connectionVersion: number | null;
        sources: CalendarSourceView[];
      }>("/api/v1/calendar/google/sources?refresh=true");
      setStatus((current) => ({
        ...current,
        connectionVersion: result.connectionVersion,
        sources: result.sources,
      }));
      setSelectedIds(
        result.sources
          .filter((source) => source.selected)
          .map((source) => source.id),
      );
      setDestinationId((current) =>
        result.sources.some((source) => source.id === current) ? current : "",
      );
      setMessage("已重新讀取 Google 日曆清單；未選取的日曆不會查詢忙碌時段。");
    } catch (refreshError) {
      setError(true);
      setMessage(
        refreshError instanceof Error
          ? refreshError.message
          : "未能重新讀取日曆清單。",
      );
    } finally {
      setBusy(null);
    }
  }

  function toggleSource(sourceId: string, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(sourceId);
      else next.delete(sourceId);
      return [...next];
    });
  }

  async function saveSources() {
    if (!status.connectionVersion) return;
    setBusy("save");
    setError(false);
    setMessage(null);
    try {
      const next = await request<CalendarStatusView>(
        "/api/v1/calendar/google/sources",
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: status.connectionVersion,
            selectedSourceIds: selectedIds,
          }),
        },
      );
      applyStatus(next);
      setMessage(
        selectedIds.length > 0
          ? `已選擇 ${selectedIds.length} 個日曆；只會讀取忙碌起迄。`
          : "已清除日曆來源；推薦會按未列入日曆的時間估算。",
      );
    } catch (saveError) {
      setError(true);
      setMessage(
        saveError instanceof Error ? saveError.message : "未能儲存日曆來源。",
      );
    } finally {
      setBusy(null);
    }
  }

  async function saveDestination() {
    if (!status.connectionVersion) return;
    setBusy("destination");
    setError(false);
    setMessage(null);
    try {
      const next = await request<CalendarStatusView>(
        "/api/v1/calendar/google/task-sync",
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            expectedVersion: status.connectionVersion,
            destinationSourceId: destinationId || null,
          }),
        },
      );
      applyStatus(next);
      setMessage(
        next.taskSyncSourceName
          ? `任務會同步到「${next.taskSyncSourceName}」。`
          : "已停止新的任務同步；已建立的 Google 事件不會被刪除。",
      );
    } catch (saveError) {
      setError(true);
      setMessage(
        saveError instanceof Error
          ? saveError.message
          : "未能儲存任務同步日曆。",
      );
    } finally {
      setBusy(null);
    }
  }

  async function sync() {
    setBusy("sync");
    setError(false);
    setMessage(null);
    try {
      const result = await request<{
        status: CalendarStatusView;
        successCount: number;
        failureCount: number;
        alreadyRunning: boolean;
      }>("/api/v1/calendar/google/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trigger: "manual" }),
      });
      applyStatus(result.status);
      setMessage(
        result.alreadyRunning
          ? "已有同步正在進行，畫面已更新為目前狀態。"
          : result.failureCount > 0
            ? `同步完成：${result.successCount} 個成功、${result.failureCount} 個失敗；失敗來源保留為資料缺口。`
            : "Google Calendar 忙碌時段同步成功。",
      );
      setError(result.failureCount > 0);
    } catch (syncError) {
      setError(true);
      setMessage(
        syncError instanceof Error ? syncError.message : "未能同步日曆。",
      );
    } finally {
      setBusy(null);
    }
  }

  async function disconnect() {
    if (!window.confirm("會撤銷 Google 授權並清除已保存的忙碌時段。要繼續嗎？"))
      return;
    setBusy("disconnect");
    setError(false);
    setMessage(null);
    try {
      const next = await request<CalendarStatusView>(
        "/api/v1/calendar/google/connection",
        { method: "DELETE" },
      );
      applyStatus(next);
      setMessage("已撤銷 Google Calendar 連接並清除忙碌時段。");
    } catch (disconnectError) {
      setError(true);
      setMessage(
        disconnectError instanceof Error
          ? disconnectError.message
          : "未能撤銷 Google Calendar 連接。",
      );
    } finally {
      setBusy(null);
    }
  }

  const selectedSet = new Set(selectedIds);
  const sourcesChanged =
    status.sources.some(
      (source) => source.selected !== selectedSet.has(source.id),
    ) ||
    (selectedIds.length > 0 &&
      status.sources.filter((source) => source.selected).length !==
        selectedIds.length);
  const writableSources = status.sources.filter(
    (source) => source.accessRole === "owner" || source.accessRole === "writer",
  );
  const destinationChanged = destinationId !== (status.taskSyncSourceId ?? "");

  return (
    <section
      className="google-calendar-settings"
      id="google-calendar"
      aria-labelledby="google-calendar-title"
    >
      <div className="section-heading">
        <div>
          <p className="eyebrow">忙碌時段＋任務事件</p>
          <h2 id="google-calendar-title">Google Calendar</h2>
        </div>
        <span className={`calendar-state calendar-state-${status.state}`}>
          {status.state === "ready"
            ? "已同步"
            : status.state === "syncing"
              ? "同步中"
              : status.state === "incomplete"
                ? "部分失敗"
                : status.state === "stale"
                  ? "資料過期"
                  : status.state === "reauthorization_required"
                    ? "需要重新授權"
                    : status.state === "not_connected"
                      ? "尚未連接"
                      : status.state === "needs_sources"
                        ? "已連接，待選來源"
                        : status.state === "error"
                          ? "同步失敗"
                          : "設定未完成"}
        </span>
      </div>
      <p>
        繼續只讀取忙碌起迄，並可在你選擇的日曆建立或更新由 FOCUS OS
        任務產生的單一事件。系統不會讀取其他行程標題，也不會反向覆寫任務。
      </p>
      {!status.enabled || !status.configured ? (
        <div className="calendar-setup-note" role="status">
          <strong>尚未啟用正式日曆同步。</strong>
          <span>
            伺服器需要 `GOOGLE_CALENDAR_SYNC_ENABLED=true`、Google Web OAuth
            client 及 32-byte
            `GOOGLE_TOKEN_ENCRYPTION_KEY`。核心推薦仍會按未列入日曆的時間估算。
          </span>
        </div>
      ) : null}
      {status.state === "not_connected" ||
      status.state === "reauthorization_required" ||
      (status.connectionId && !status.eventWriteAuthorized) ? (
        <button
          type="button"
          className="primary-button"
          disabled={busy !== null || !status.enabled || !status.configured}
          onClick={() => void connect()}
        >
          {busy === "connect"
            ? "前往 Google…"
            : status.state === "reauthorization_required" ||
                (status.connectionId && !status.eventWriteAuthorized)
              ? "重新連接 Google Calendar"
              : "連接 Google Calendar"}
        </button>
      ) : null}
      {status.connectionId && !status.eventWriteAuthorized ? (
        <p className="calendar-warning" role="alert">
          目前授權只有忙碌時段讀取。按上方「重新連接」可加入建立及更新任務事件的權限。
        </p>
      ) : null}
      {status.sources.length > 0 ? (
        <>
          <dl className="calendar-sync-summary">
            <div>
              <dt>最近成功同步</dt>
              <dd>{formatStatusTime(status.lastSuccessAt)}</dd>
            </div>
            <div>
              <dt>已選來源</dt>
              <dd>{status.selectedSourceCount}</dd>
            </div>
            <div>
              <dt>覆蓋範圍</dt>
              <dd>
                {status.coverageStart && status.coverageEnd
                  ? `${formatStatusTime(status.coverageStart)} 至 ${formatStatusTime(status.coverageEnd)}`
                  : "尚無完整覆蓋"}
              </dd>
            </div>
          </dl>
          {status.coverageIncomplete ? (
            <p className="calendar-warning" role="alert">
              部分來源失敗，失敗來源保留最近成功資料並標為 stale；不會當成空閒。
            </p>
          ) : null}
          <fieldset className="calendar-list">
            <legend>選擇同步來源</legend>
            <p>未選取的日曆不會送入 FreeBusy 查詢。</p>
            {status.sources.map((source) => (
              <label className="calendar-option" key={source.id}>
                <input
                  type="checkbox"
                  checked={selectedSet.has(source.id)}
                  onChange={(event) =>
                    toggleSource(source.id, event.target.checked)
                  }
                  disabled={busy !== null}
                />
                <span>
                  <strong>{source.displayName}</strong>
                  <small>
                    {source.timezone ?? "時區未提供"} ·{" "}
                    {source.accessRole ?? "存取角色未提供"} ·{" "}
                    {source.status === "healthy"
                      ? "正常"
                      : source.status === "stale"
                        ? `過期${source.errorCode ? ` (${source.errorCode})` : ""}`
                        : `失敗${source.errorCode ? ` (${source.errorCode})` : ""}`}
                  </small>
                </span>
              </label>
            ))}
          </fieldset>
          <fieldset className="calendar-list">
            <legend>任務同步目的地</legend>
            <p>
              只有具備編輯權限的日曆可選。同步是單向的：FOCUS OS
              會建立或更新事件，Google 日曆上的手動修改不會寫回任務。
            </p>
            <label className="calendar-destination-field">
              <span>寫入日曆</span>
              <select
                value={destinationId}
                onChange={(event) => setDestinationId(event.target.value)}
                disabled={busy !== null || !status.eventWriteAuthorized}
              >
                <option value="">不指定，暫停新的同步</option>
                {writableSources.map((source) => (
                  <option value={source.id} key={source.id}>
                    {source.displayName}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
          <div className="actions">
            <button
              type="button"
              className="secondary-button"
              disabled={busy !== null}
              onClick={() => void refreshSources()}
            >
              {busy === "refresh" ? "重新讀取中…" : "重新讀取日曆清單"}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={busy !== null || !sourcesChanged}
              onClick={() => void saveSources()}
            >
              {busy === "save" ? "儲存中…" : "儲存日曆選擇"}
            </button>
            <button
              type="button"
              className="primary-button"
              disabled={
                busy !== null ||
                !destinationChanged ||
                !status.eventWriteAuthorized
              }
              onClick={() => void saveDestination()}
            >
              {busy === "destination" ? "儲存中…" : "儲存任務同步日曆"}
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy !== null || status.selectedSourceCount === 0}
              onClick={() => void sync()}
            >
              {busy === "sync" ? "同步中…" : "立即同步忙碌時段"}
            </button>
            <button
              type="button"
              className="danger-button"
              disabled={busy !== null}
              onClick={() => void disconnect()}
            >
              {busy === "disconnect" ? "撤銷中…" : "撤銷 Google 連接"}
            </button>
          </div>
        </>
      ) : null}
      {message ? (
        <p
          className={`settings-message ${error ? "error" : ""}`}
          role={error ? "alert" : "status"}
        >
          {message}
        </p>
      ) : null}
    </section>
  );
}
