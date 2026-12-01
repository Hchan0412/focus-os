"use client";

import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { Device } from "@/contracts/domain";
import type { SwitchReasonCode } from "@/contracts/session";
import { activeSecondsAt, formatElapsedSeconds } from "@/domain/sessions/time";
import { formatDuration, parseDurationMinutes } from "@/lib/time/duration";
import type { SessionView } from "@/server/services/sessions";
import { browserDeviceId } from "./device-id";

type ApiBody<T> = {
  data?: T;
  error?: {
    message?: string;
  };
};

type SwitchPreview = {
  confirmed: false;
  current: {
    sessionId: string;
    taskId: string;
    taskTitle: string;
  };
  proposed: {
    taskId: string;
    taskTitle: string;
    riskLevel: string;
    deadlineDate: string | null;
    suggestedMinutes: number;
  };
  reasonCode: SwitchReasonCode;
  note: string | null;
};

type FocusSessionPanelProps = {
  decisionId: string;
  expectedSnapshot: string | null;
  taskId: string;
  deviceType: Device;
  initialSession: SessionView | null;
};

const reasonLabels: Record<SwitchReasonCode, string> = {
  blocked: "目前卡住",
  urgent: "有更緊急的工作",
  energy: "精神或狀態改變",
  estimate_changed: "估時需要改變",
  preference: "個人偏好",
  other: "其他原因",
};

async function request<T>(path: string, init: RequestInit) {
  const response = await fetch(path, init);
  const body = (await response.json()) as ApiBody<T>;
  if (!response.ok || !body.data)
    throw new Error(body.error?.message ?? "未能完成工作階段操作。");
  return body.data;
}

function jsonInit(method: string, body: unknown, write = true) {
  return {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(write ? { "Idempotency-Key": crypto.randomUUID() } : {}),
    },
    body: JSON.stringify(body),
  } satisfies RequestInit;
}

export function FocusSessionPanel({
  decisionId,
  expectedSnapshot,
  taskId,
  deviceType,
  initialSession,
}: FocusSessionPanelProps) {
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [receivedAt, setReceivedAt] = useState(() => Date.now());
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [switchOpen, setSwitchOpen] = useState(false);
  const [switchPreview, setSwitchPreview] = useState<SwitchPreview | null>(
    null,
  );
  const [remainingMinutes, setRemainingMinutes] = useState("");
  const [progressNote, setProgressNote] = useState("");
  const [reasonCode, setReasonCode] = useState<SwitchReasonCode>("urgent");
  const [switchNote, setSwitchNote] = useState("");

  const applySession = useCallback((next: SessionView) => {
    setSession(next);
    setReceivedAt(Date.now());
    setRemainingMinutes(
      next.remainingMinutes == null
        ? ""
        : formatDuration(next.remainingMinutes),
    );
  }, []);

  useEffect(() => {
    setDeviceId(browserDeviceId());
    const timer = window.setInterval(
      () => setTick((value) => value + 1),
      1_000,
    );
    return () => window.clearInterval(timer);
  }, []);

  const sessionId = session?.id;
  const sessionStatus = session?.status;
  useEffect(() => {
    if (!sessionId || !deviceId || sessionStatus === "finished") return;
    const currentSessionId = sessionId;
    const currentDeviceId = deviceId;
    let cancelled = false;
    async function reconcile() {
      try {
        const response = await fetch(
          `/api/v1/sessions/${encodeURIComponent(currentSessionId)}?deviceId=${encodeURIComponent(currentDeviceId)}`,
          { cache: "no-store" },
        );
        const body = (await response.json()) as ApiBody<{
          session: SessionView;
        }>;
        if (!response.ok || !body.data?.session || cancelled) return;
        const next = body.data.session;
        applySession(next);
        if (next.status === "finished") {
          setMessage("這個工作階段已在另一部裝置結束，計時已停止。");
          setFinishOpen(false);
          setFeedbackOpen(false);
          setSwitchOpen(false);
          setSwitchPreview(null);
        } else if (next.requiresTakeover) {
          setMessage(null);
          setError(null);
          setFinishOpen(false);
          setFeedbackOpen(false);
          setSwitchOpen(false);
          setSwitchPreview(null);
        }
      } catch {
        // Keep the last server-derived time visible during a transient outage.
      }
    }
    function onVisibilityChange() {
      if (document.visibilityState === "hidden") return;
      void reconcile();
    }
    const poll = window.setInterval(() => void reconcile(), 2_000);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("online", onVisibilityChange);
    window.addEventListener("focus", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", onVisibilityChange);
      window.removeEventListener("focus", onVisibilityChange);
    };
  }, [applySession, deviceId, sessionId, sessionStatus]);

  const deviceReady = Boolean(deviceId);
  const otherDevice = Boolean(deviceId && session?.deviceId !== deviceId);
  const serverOffset =
    session == null ? 0 : Date.parse(session.serverNow) - receivedAt;
  const now = Date.now() + serverOffset + tick * 0;
  const activeSeconds = useMemo(
    () => (session ? activeSecondsAt(session.intervals, now) : 0),
    [now, session],
  );
  const suggestedReached =
    session != null &&
    deviceReady &&
    !otherDevice &&
    activeSeconds >= session.suggestedMinutes * 60;

  async function startSession() {
    if (!expectedSnapshot || busy) return;
    const currentDeviceId = browserDeviceId();
    setDeviceId(currentDeviceId);
    setBusy(true);
    setError(null);
    try {
      const result = await request<{
        session: SessionView;
        requiresTakeover: boolean;
      }>(
        "/api/v1/sessions/start",
        jsonInit("POST", {
          decisionId,
          taskId,
          deviceId: currentDeviceId,
          deviceType,
          expectedSnapshot,
        }),
      );
      applySession(result.session);
      setMessage(
        result.requiresTakeover
          ? "已找回進行中的工作階段；如要在此裝置繼續，請按「接管」。"
          : "已開始專注；計時會以伺服器時間重新計算。",
      );
    } catch (startError) {
      setError(
        startError instanceof Error ? startError.message : "未能開始專注。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function sessionAction(action: "pause" | "resume") {
    if (!session || !deviceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ session: SessionView }>(
        `/api/v1/sessions/${encodeURIComponent(session.id)}/${action}`,
        jsonInit("POST", {
          expectedVersion: session.version,
          deviceId,
        }),
      );
      applySession(result.session);
      setMessage(action === "pause" ? "工作階段已暫停。" : "工作階段已恢復。");
    } catch (actionError) {
      setError(
        actionError instanceof Error
          ? actionError.message
          : "未能更新工作階段。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function takeOver() {
    if (!session || !deviceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ session: SessionView }>(
        `/api/v1/sessions/${encodeURIComponent(session.id)}/takeover`,
        jsonInit("POST", {
          expectedVersion: session.version,
          deviceId,
          deviceType,
        }),
      );
      applySession(result.session);
      setMessage("已在此裝置接管工作階段；舊裝置的舊版本操作會被拒絕。");
    } catch (takeoverError) {
      setError(
        takeoverError instanceof Error
          ? takeoverError.message
          : "未能接管工作階段。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function recordFeedback(
    action:
      | "continued"
      | "partially_completed"
      | "blocked"
      | "estimate_changed",
    note: string | null = null,
    remaining: number | null = null,
  ) {
    if (!session || !deviceId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ session: SessionView }>(
        `/api/v1/sessions/${encodeURIComponent(session.id)}/feedback`,
        jsonInit("POST", {
          expectedVersion: session.version,
          deviceId,
          action,
          remainingMinutes: remaining,
          note,
        }),
      );
      applySession(result.session);
      setFeedbackOpen(false);
      setMessage(
        action === "continued"
          ? "已記錄繼續專注；工作階段不會被自動結束。"
          : "回饋已保存，後續推薦會使用最新剩餘工時。",
      );
    } catch (feedbackError) {
      setError(
        feedbackError instanceof Error
          ? feedbackError.message
          : "未能保存回饋。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function finishSession(
    outcome: "completed" | "partially_completed",
    remaining: number | null,
    note: string | null,
  ) {
    if (!session || !deviceId || busy) return;
    if (outcome !== "completed" && !note) {
      setError("請先記錄已完成或受阻的內容。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await request<{
        alreadyFinished: boolean;
        session: SessionView;
      }>(
        `/api/v1/sessions/${encodeURIComponent(session.id)}/finish`,
        jsonInit("POST", {
          expectedVersion: session.version,
          deviceId,
          outcome,
          remainingMinutes: remaining,
          progressNote: note,
        }),
      );
      applySession(result.session);
      setFinishOpen(false);
      setMessage(
        result.alreadyFinished
          ? "這個工作階段已在另一部裝置結束，計時已停止。"
          : outcome === "completed"
            ? "任務已完成，工時只記錄一次。"
            : "專注已結束；工作尚未完成。",
      );
    } catch (finishError) {
      setError(
        finishError instanceof Error
          ? finishError.message
          : "未能結束工作階段。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function completeTask() {
    await finishSession("completed", null, null);
  }

  function finishIncomplete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = progressNote.trim();
    const parsedRemaining = parseDurationMinutes(remainingMinutes);
    if (!note) {
      setError("請先記錄本次進度。");
      return;
    }
    if (parsedRemaining.error) {
      setError(parsedRemaining.error);
      return;
    }
    void finishSession("partially_completed", parsedRemaining.minutes, note);
  }

  async function previewSwitch() {
    if (!session || !deviceId || busy) return;
    const parsedRemaining = parseDurationMinutes(remainingMinutes);
    if (parsedRemaining.error) {
      setError(parsedRemaining.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await request<SwitchPreview>(
        `/api/v1/decisions/${encodeURIComponent(session.decisionId)}/switch`,
        jsonInit(
          "POST",
          {
            confirm: false,
            expectedSessionVersion: session.version,
            deviceId,
            reasonCode,
            note: switchNote.trim() || null,
            requestedTaskId: null,
            remainingMinutes:
              parsedRemaining.minutes ?? session.remainingMinutes,
          },
          false,
        ),
      );
      setSwitchPreview(result);
    } catch (previewError) {
      setError(
        previewError instanceof Error
          ? previewError.message
          : "未能準備切換工作。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirmSwitch() {
    if (!session || !deviceId || !switchPreview || busy) return;
    const parsedRemaining = parseDurationMinutes(remainingMinutes);
    if (parsedRemaining.error) {
      setError(parsedRemaining.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await request<{ session: SessionView }>(
        `/api/v1/decisions/${encodeURIComponent(session.decisionId)}/switch`,
        jsonInit("POST", {
          confirm: true,
          expectedSessionVersion: session.version,
          deviceId,
          reasonCode,
          note: switchNote.trim() || null,
          requestedTaskId: switchPreview.proposed.taskId,
          remainingMinutes: parsedRemaining.minutes ?? session.remainingMinutes,
        }),
      );
      applySession(result.session);
      setSwitchPreview(null);
      setSwitchOpen(false);
      setMessage(`已切換至「${result.session.taskTitle}」。`);
    } catch (switchError) {
      setError(
        switchError instanceof Error ? switchError.message : "未能切換工作。",
      );
    } finally {
      setBusy(false);
    }
  }

  if (!session)
    return (
      <section className="session-start" aria-label="開始工作階段">
        <button
          type="button"
          className="primary-button session-start-button"
          disabled={busy || !expectedSnapshot}
          onClick={() => void startSession()}
        >
          {busy ? "開始中…" : "開始專注"}
        </button>
        <p>開始後會建立唯一的伺服器工作階段，重開頁面仍可恢復。</p>
        {error && (
          <p className="session-error" role="alert">
            {error}
          </p>
        )}
      </section>
    );

  const isFinished = session.status === "finished";
  return (
    <section
      className={`session-panel ${session.status}`}
      aria-label={`工作階段${
        isFinished
          ? "已結束"
          : session.status === "paused"
            ? "已暫停"
            : "進行中"
      }`}
    >
      <div className="session-timer" aria-live="off">
        <time>{formatElapsedSeconds(activeSeconds)}</time>
      </div>

      {otherDevice && !isFinished && (
        <div className="session-warning">
          <p>
            這個工作階段由另一部裝置持有，計時仍會繼續；如要在此視窗操作，請先重新接管。
          </p>
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => void takeOver()}
          >
            接管此工作階段
          </button>
        </div>
      )}

      {suggestedReached && !isFinished && !otherDevice && (
        <div className="session-due" role="status">
          <p>建議時間已到。要繼續、回報進度，還是結束？系統不會自行停止。</p>
          <div className="actions">
            <button
              type="button"
              className="secondary-button"
              disabled={busy || otherDevice}
              onClick={() => void recordFeedback("continued")}
            >
              繼續專注
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy || otherDevice}
              onClick={() => {
                setFinishOpen(true);
              }}
            >
              結束專注
            </button>
            <button
              type="button"
              className="secondary-button"
              disabled={busy || otherDevice}
              onClick={() => setFeedbackOpen(true)}
            >
              調整剩餘時間
            </button>
          </div>
        </div>
      )}

      {deviceReady && !isFinished && !otherDevice && (
        <div className="session-controls">
          {session.status === "active" ? (
            <button
              type="button"
              className="secondary-button"
              disabled={busy}
              onClick={() => void sessionAction("pause")}
            >
              暫停
            </button>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => void sessionAction("resume")}
            >
              恢復
            </button>
          )}
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => void completeTask()}
          >
            {busy ? "處理中…" : "完成任務"}
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setFinishOpen(true);
            }}
          >
            結束專注
          </button>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={() => {
              setSwitchOpen(true);
              setSwitchPreview(null);
            }}
          >
            切換工作
          </button>
        </div>
      )}

      {isFinished && (
        <div className="session-finished-actions">
          <button
            type="button"
            className="primary-button"
            onClick={() => router.refresh()}
          >
            顯示下一項
          </button>
        </div>
      )}

      {deviceReady && feedbackOpen && !isFinished && !otherDevice && (
        <form
          className="session-inline-form"
          onSubmit={(event) => {
            event.preventDefault();
            const parsedRemaining = parseDurationMinutes(remainingMinutes);
            if (parsedRemaining.error) {
              setError(parsedRemaining.error);
              return;
            }
            void recordFeedback(
              parsedRemaining.minutes == null ? "blocked" : "estimate_changed",
              progressNote.trim() || "需要更多時間完成。",
              parsedRemaining.minutes,
            );
          }}
        >
          <label>
            <span>更新剩餘時間</span>
            <input
              type="text"
              inputMode="decimal"
              value={remainingMinutes}
              onChange={(event) => setRemainingMinutes(event.target.value)}
              placeholder="例如：2 小時"
              required
            />
          </label>
          <label>
            <span>補充說明</span>
            <textarea
              value={progressNote}
              onChange={(event) => setProgressNote(event.target.value)}
              maxLength={2_000}
              rows={3}
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              保存調整
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setFeedbackOpen(false)}
            >
              取消
            </button>
          </div>
        </form>
      )}

      {deviceReady && finishOpen && !isFinished && !otherDevice && (
        <form className="session-inline-form" onSubmit={finishIncomplete}>
          <label>
            <span>本次進度</span>
            <textarea
              value={progressNote}
              onChange={(event) => setProgressNote(event.target.value)}
              maxLength={2_000}
              rows={3}
              required
            />
          </label>
          <label>
            <span>剩餘時間（選填）</span>
            <input
              type="text"
              inputMode="decimal"
              value={remainingMinutes}
              onChange={(event) => setRemainingMinutes(event.target.value)}
              placeholder="例如：2 小時"
            />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? "結束中…" : "結束專注"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setFinishOpen(false)}
            >
              返回
            </button>
          </div>
        </form>
      )}

      {deviceReady && switchOpen && !isFinished && !otherDevice && (
        <section className="session-switch" aria-live="polite">
          <h4>切換工作</h4>
          <p>系統會先顯示下一項，確認後才結束目前工作並開始新工作。</p>
          <label>
            <span>切換原因</span>
            <select
              value={reasonCode}
              onChange={(event) =>
                setReasonCode(event.target.value as SwitchReasonCode)
              }
            >
              {Object.entries(reasonLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>補充說明</span>
            <textarea
              value={switchNote}
              onChange={(event) => setSwitchNote(event.target.value)}
              maxLength={2_000}
              rows={2}
            />
          </label>
          {!switchPreview ? (
            <div className="actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => void previewSwitch()}
              >
                查看下一項
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => setSwitchOpen(false)}
              >
                取消
              </button>
            </div>
          ) : (
            <>
              <div className="session-switch-preview">
                <p>
                  目前：<strong>{switchPreview.current.taskTitle}</strong>
                </p>
                <p>
                  切換到：<strong>{switchPreview.proposed.taskTitle}</strong>
                </p>
                <p>
                  建議 {formatDuration(switchPreview.proposed.suggestedMinutes)}
                  {switchPreview.proposed.deadlineDate
                    ? ` · 期限 ${switchPreview.proposed.deadlineDate}`
                    : ""}
                </p>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void confirmSwitch()}
                >
                  確認切換
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => setSwitchPreview(null)}
                >
                  返回修改
                </button>
              </div>
            </>
          )}
        </section>
      )}

      {message && (
        <p className="session-message" role="status">
          {message}
        </p>
      )}
      {error && (
        <p className="session-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
