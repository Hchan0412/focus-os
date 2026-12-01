"use client";

import { type FormEvent, useRef, useState } from "react";
import {
  isoToLocalTime,
  localDateTimeToIso,
  mergeTimedIntervals,
  netWindowMinutes,
  type TimedInterval,
  unionMinutes,
} from "@/domain/availability";
import { formatDuration, parseDurationMinutes } from "@/lib/time/duration";

export type AvailabilityView = {
  id: string;
  localDate: string;
  timezone: string;
  plannedMinutes: number | null;
  windows: Array<Record<string, unknown>> | null;
  manualBusyIntervals: Array<Record<string, unknown>> | null;
  source: string;
  confidence: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

type WindowDraft = {
  id: string;
  startsAt: string;
  endsAt: string;
};

type BusyDraft = WindowDraft & {
  label: string;
};

type CapacityWorkspaceProps = {
  initialDate: string;
  timezone: string;
  initialAvailability: AvailabilityView | null;
  initialLoadError?: string;
};

type ApiErrorBody = {
  error?: {
    message?: string;
  };
};

function intervalValues(
  values: Array<Record<string, unknown>> | null,
  timezone: string,
) {
  return (values ?? []).flatMap((value, index) => {
    if (typeof value.startsAt !== "string" || typeof value.endsAt !== "string")
      return [];
    return [
      {
        id: `saved-${index}-${value.startsAt}`,
        startsAt: isoToLocalTime(value.startsAt, timezone),
        endsAt: isoToLocalTime(value.endsAt, timezone),
      },
    ];
  });
}

function busyValues(
  values: Array<Record<string, unknown>> | null,
  timezone: string,
) {
  return (values ?? []).flatMap((value, index) => {
    if (typeof value.startsAt !== "string" || typeof value.endsAt !== "string")
      return [];
    return [
      {
        id: `saved-busy-${index}-${value.startsAt}`,
        startsAt: isoToLocalTime(value.startsAt, timezone),
        endsAt: isoToLocalTime(value.endsAt, timezone),
        label: typeof value.label === "string" ? value.label : "",
      },
    ];
  });
}

function dateLabel(value: string) {
  if (!value) return "請選擇工作日期";
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${value}T00:00:00Z`));
}

async function apiRequest<T>(path: string, init: RequestInit) {
  const response = await fetch(path, init);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error("伺服器回傳了無法辨識的結果，請稍後再試。");
  }
  if (!response.ok || !body || typeof body !== "object" || !("data" in body)) {
    const errorBody = body as ApiErrorBody | null;
    throw new Error(errorBody?.error?.message ?? "未能完成操作，請稍後再試。");
  }
  return (body as { data: T }).data;
}

export function CapacityWorkspace({
  initialDate,
  timezone,
  initialAvailability,
  initialLoadError,
}: CapacityWorkspaceProps) {
  const [localDate, setLocalDate] = useState(initialDate);
  const [availability, setAvailability] = useState(initialAvailability);
  const [plannedMinutes, setPlannedMinutes] = useState(
    initialAvailability?.plannedMinutes == null
      ? ""
      : formatDuration(initialAvailability.plannedMinutes),
  );
  const [windows, setWindows] = useState<WindowDraft[]>(() =>
    intervalValues(initialAvailability?.windows ?? null, timezone),
  );
  const [busyIntervals, setBusyIntervals] = useState<BusyDraft[]>(() =>
    busyValues(initialAvailability?.manualBusyIntervals ?? null, timezone),
  );
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(
    initialLoadError ? { type: "error", message: initialLoadError } : null,
  );
  const loadSequence = useRef(0);

  function applyAvailability(next: AvailabilityView | null) {
    setAvailability(next);
    setPlannedMinutes(
      next?.plannedMinutes == null ? "" : formatDuration(next.plannedMinutes),
    );
    setWindows(intervalValues(next?.windows ?? null, timezone));
    setBusyIntervals(busyValues(next?.manualBusyIntervals ?? null, timezone));
  }

  async function loadDate(nextDate: string) {
    setLocalDate(nextDate);
    setFeedback(null);
    if (!nextDate) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    try {
      const result = await apiRequest<{
        localDate: string;
        availability: AvailabilityView | null;
      }>(`/api/v1/availability/${nextDate}`, { method: "GET" });
      if (sequence !== loadSequence.current) return;
      applyAvailability(result.availability);
      setFeedback({
        type: "success",
        message: result.availability
          ? "已載入這天的容量紀錄。"
          : "這天尚未填寫容量，未知不會被當成 0 分鐘。",
      });
    } catch (error) {
      if (sequence !== loadSequence.current) return;
      applyAvailability(null);
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能讀取這天的容量，請稍後再試。",
      });
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }

  function updateWindow(id: string, patch: Partial<WindowDraft>) {
    setWindows((current) =>
      current.map((window) =>
        window.id === id ? { ...window, ...patch } : window,
      ),
    );
  }

  function updateBusy(id: string, patch: Partial<BusyDraft>) {
    setBusyIntervals((current) =>
      current.map((interval) =>
        interval.id === id ? { ...interval, ...patch } : interval,
      ),
    );
  }

  function addWindow() {
    setWindows((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        startsAt: "09:00",
        endsAt: "10:00",
      },
    ]);
  }

  function addBusyInterval() {
    setBusyIntervals((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        label: "",
        startsAt: "12:00",
        endsAt: "13:00",
      },
    ]);
  }

  function resolveIntervals() {
    const resolvedWindows = windows.map((window, index) => {
      const startsAt = localDateTimeToIso(localDate, window.startsAt, timezone);
      const endsAt = localDateTimeToIso(localDate, window.endsAt, timezone);
      if (!startsAt || !endsAt)
        throw new Error(
          `可用時段 ${index + 1} 的時間不存在或不完整，請重新選擇。`,
        );
      if (Date.parse(endsAt) <= Date.parse(startsAt))
        throw new Error(`可用時段 ${index + 1} 的結束時間必須晚於開始時間。`);
      return { startsAt, endsAt };
    });

    const resolvedBusy = busyIntervals.map((interval, index) => {
      const startsAt = localDateTimeToIso(
        localDate,
        interval.startsAt,
        timezone,
      );
      const endsAt = localDateTimeToIso(localDate, interval.endsAt, timezone);
      if (!startsAt || !endsAt)
        throw new Error(
          `忙碌區間 ${index + 1} 的時間不存在或不完整，請重新選擇。`,
        );
      if (Date.parse(endsAt) <= Date.parse(startsAt))
        throw new Error(`忙碌區間 ${index + 1} 的結束時間必須晚於開始時間。`);
      return {
        startsAt,
        endsAt,
        label: interval.label.trim() || null,
      };
    });

    return {
      windows: mergeTimedIntervals(resolvedWindows),
      manualBusyIntervals: resolvedBusy.sort(
        (left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt),
      ),
    };
  }

  function previewIntervals() {
    const toTimed = (values: WindowDraft[]) =>
      values.flatMap((value): TimedInterval[] => {
        const startsAt = localDateTimeToIso(
          localDate,
          value.startsAt,
          timezone,
        );
        const endsAt = localDateTimeToIso(localDate, value.endsAt, timezone);
        return startsAt && endsAt && Date.parse(endsAt) > Date.parse(startsAt)
          ? [{ startsAt, endsAt }]
          : [];
      });
    return {
      windows: toTimed(windows),
      busyIntervals: toTimed(busyIntervals),
    };
  }

  async function saveCapacity(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || loading) return;
    const parsedPlanned = parseDurationMinutes(plannedMinutes);
    if (parsedPlanned.error) {
      setFeedback({ type: "error", message: parsedPlanned.error });
      return;
    }
    const planned = parsedPlanned.minutes;
    if (planned == null && windows.length === 0 && busyIntervals.length === 0) {
      setFeedback({
        type: "error",
        message:
          "請輸入每日可工作時間、可用時段或忙碌區間。若要表示今天沒有容量，請輸入 0。",
      });
      return;
    }
    if (planned != null && planned > 1_440) {
      setFeedback({
        type: "error",
        message: "每日可工作時間不可超過 1 天。",
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const intervals = resolveIntervals();
      const saved = await apiRequest<AvailabilityView>(
        `/api/v1/availability/${localDate}`,
        {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            timezone,
            plannedMinutes: planned,
            windows: intervals.windows,
            manualBusyIntervals: intervals.manualBusyIntervals,
            ...(availability ? { expectedVersion: availability.version } : {}),
          }),
        },
      );
      applyAvailability(saved);
      setFeedback({
        type: "success",
        message: `已儲存 ${dateLabel(localDate)} 的工作容量，版本 ${saved.version}。`,
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能儲存工作容量，原本內容仍保留。",
      });
    } finally {
      setSaving(false);
    }
  }

  async function clearCapacity() {
    if (!availability || saving) return;
    if (
      !window.confirm(
        "清除後這天會回到「尚未填寫」，不會被當成 0 分鐘。要繼續嗎？",
      )
    )
      return;

    setSaving(true);
    setFeedback(null);
    try {
      await apiRequest<{ localDate: string; cleared: boolean }>(
        `/api/v1/availability/${localDate}`,
        {
          method: "DELETE",
          headers: {
            "Idempotency-Key": crypto.randomUUID(),
            "X-Expected-Version": String(availability.version),
          },
        },
      );
      applyAvailability(null);
      setFeedback({
        type: "success",
        message: "這天已回到「尚未填寫」，未知容量不會被當成 0 分鐘。",
      });
    } catch (error) {
      setFeedback({
        type: "error",
        message:
          error instanceof Error
            ? error.message
            : "未能清除工作容量，請稍後再試。",
      });
    } finally {
      setSaving(false);
    }
  }

  const preview = previewIntervals();
  const windowMinutes = unionMinutes(preview.windows);
  const netMinutes = netWindowMinutes(preview.windows, preview.busyIntervals);
  const datePrefix = localDate === initialDate ? "今天" : "這天";
  const plannedState =
    plannedMinutes.trim() === ""
      ? "尚未填寫每日可工作時間"
      : parseDurationMinutes(plannedMinutes).minutes === 0
        ? `${datePrefix}明確為 0 分鐘`
        : `${datePrefix}可工作 ${formatDuration(
            parseDurationMinutes(plannedMinutes).minutes ?? 0,
          )}`;

  return (
    <div className="capacity-workspace">
      <section className="capacity-overview" aria-labelledby="capacity-title">
        <div className="capacity-date-control">
          <label>
            <span>工作日期</span>
            <input
              type="date"
              value={localDate}
              onChange={(event) => void loadDate(event.target.value)}
              disabled={loading || saving}
            />
          </label>
          <p>
            個人時區 <strong>{timezone}</strong> · {dateLabel(localDate)}
          </p>
        </div>
        <div
          className={`capacity-state ${
            plannedMinutes.trim() === ""
              ? "unknown"
              : parseDurationMinutes(plannedMinutes).minutes === 0
                ? "zero"
                : "known"
          }`}
          aria-live="polite"
        >
          <p className="eyebrow">目前容量</p>
          <h2 id="capacity-title">{loading ? "載入中…" : plannedState}</h2>
          <p>
            {plannedMinutes.trim() === ""
              ? "未知不是 0；提供最少必要資料後才可用於後續推薦。"
              : parseDurationMinutes(plannedMinutes).minutes === 0
                ? "這是使用者明確表示今天沒有可工作時間。"
                : "每日可工作時間是上限；時段與忙碌區間會再收窄可用範圍。"}
          </p>
          <dl className="capacity-metrics">
            <div>
              <dt>可用時段合計</dt>
              <dd>{formatDuration(windowMinutes)}</dd>
            </div>
            <div>
              <dt>扣除忙碌後</dt>
              <dd>{formatDuration(netMinutes)}</dd>
            </div>
            <div>
              <dt>資料來源</dt>
              <dd>{availability ? "手動填寫" : "尚未填寫"}</dd>
            </div>
          </dl>
        </div>
      </section>

      <form
        className="capacity-form"
        onSubmit={(event) => void saveCapacity(event)}
      >
        <section
          className="capacity-panel"
          aria-labelledby="daily-minutes-title"
        >
          <div className="capacity-panel-heading">
            <div>
              <p className="eyebrow">每日預算</p>
              <h2 id="daily-minutes-title">可工作時間</h2>
            </div>
            {availability && <span>版本 {availability.version}</span>}
          </div>
          <label className="capacity-minutes-field">
            <span>每日可工作時間（上限）</span>
            <input
              type="text"
              inputMode="decimal"
              value={plannedMinutes}
              onChange={(event) => setPlannedMinutes(event.target.value)}
              placeholder="例如：8 小時；留空代表尚未填寫"
              disabled={saving || loading}
            />
          </label>
          <p className="capacity-help">
            留空代表「尚未填寫」；輸入 <strong>0</strong>{" "}
            代表今天明確沒有可工作容量。
          </p>
        </section>

        <section className="capacity-panel" aria-labelledby="windows-title">
          <div className="capacity-panel-heading">
            <div>
              <p className="eyebrow">實際可做工作</p>
              <h2 id="windows-title">可用時段</h2>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={addWindow}
              disabled={saving || loading || windows.length >= 48}
            >
              新增時段
            </button>
          </div>
          <p className="capacity-help">
            有明確時段時會優先採用；重疊時段會先合併，同一分鐘不重複計算。
          </p>
          {windows.length === 0 ? (
            <p className="capacity-empty">尚未設定可用時段。</p>
          ) : (
            <ol className="capacity-interval-list">
              {windows.map((window, index) => (
                <li key={window.id}>
                  <span className="capacity-interval-number">{index + 1}</span>
                  <label>
                    <span>開始</span>
                    <input
                      type="time"
                      value={window.startsAt}
                      onChange={(event) =>
                        updateWindow(window.id, {
                          startsAt: event.target.value,
                        })
                      }
                      disabled={saving || loading}
                      required
                    />
                  </label>
                  <label>
                    <span>結束</span>
                    <input
                      type="time"
                      value={window.endsAt}
                      onChange={(event) =>
                        updateWindow(window.id, {
                          endsAt: event.target.value,
                        })
                      }
                      disabled={saving || loading}
                      required
                    />
                  </label>
                  <button
                    type="button"
                    className="capacity-remove"
                    aria-label={`移除可用時段 ${index + 1}`}
                    onClick={() =>
                      setWindows((current) =>
                        current.filter((item) => item.id !== window.id),
                      )
                    }
                    disabled={saving || loading}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="capacity-panel" aria-labelledby="busy-title">
          <div className="capacity-panel-heading">
            <div>
              <p className="eyebrow">手動限制</p>
              <h2 id="busy-title">忙碌區間</h2>
            </div>
            <button
              type="button"
              className="secondary-button"
              onClick={addBusyInterval}
              disabled={saving || loading || busyIntervals.length >= 48}
            >
              新增忙碌
            </button>
          </div>
          <p className="capacity-help">
            不需要連接 Google 日曆。手動忙碌時段會由可用時段中扣除。
          </p>
          {busyIntervals.length === 0 ? (
            <p className="capacity-empty">尚未新增手動忙碌區間。</p>
          ) : (
            <ol className="capacity-interval-list busy">
              {busyIntervals.map((interval, index) => (
                <li key={interval.id}>
                  <span className="capacity-interval-number">{index + 1}</span>
                  <label className="capacity-busy-label">
                    <span>名稱（選填）</span>
                    <input
                      value={interval.label}
                      maxLength={100}
                      onChange={(event) =>
                        updateBusy(interval.id, { label: event.target.value })
                      }
                      placeholder="例如：覆診"
                      disabled={saving || loading}
                    />
                  </label>
                  <label>
                    <span>開始</span>
                    <input
                      type="time"
                      value={interval.startsAt}
                      onChange={(event) =>
                        updateBusy(interval.id, {
                          startsAt: event.target.value,
                        })
                      }
                      disabled={saving || loading}
                      required
                    />
                  </label>
                  <label>
                    <span>結束</span>
                    <input
                      type="time"
                      value={interval.endsAt}
                      onChange={(event) =>
                        updateBusy(interval.id, {
                          endsAt: event.target.value,
                        })
                      }
                      disabled={saving || loading}
                      required
                    />
                  </label>
                  <button
                    type="button"
                    className="capacity-remove"
                    aria-label={`移除忙碌區間 ${index + 1}`}
                    onClick={() =>
                      setBusyIntervals((current) =>
                        current.filter((item) => item.id !== interval.id),
                      )
                    }
                    disabled={saving || loading}
                  >
                    移除
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="capacity-actions">
          <button type="submit" disabled={saving || loading}>
            {saving ? "儲存中…" : "儲存工作容量"}
          </button>
          <button
            type="button"
            className="secondary-button"
            onClick={() => {
              applyAvailability(availability);
              setFeedback(null);
            }}
            disabled={saving || loading}
          >
            取消未儲存變更
          </button>
          <button
            type="button"
            className="capacity-clear"
            onClick={() => void clearCapacity()}
            disabled={!availability || saving || loading}
          >
            清除這天紀錄
          </button>
        </div>
        {feedback && (
          <p
            className={`capacity-feedback ${feedback.type}`}
            role={feedback.type === "error" ? "alert" : "status"}
          >
            {feedback.message}
          </p>
        )}
      </form>
    </div>
  );
}
