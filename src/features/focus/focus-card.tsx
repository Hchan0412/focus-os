"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { AutoFitHeading } from "@/components/auto-fit-text";
import type { Device } from "@/contracts/domain";
import type { CachedRecommendation } from "@/features/pwa/cache-model";
import {
  cacheAssessment,
  loadCachedRecommendation,
} from "@/features/pwa/private-cache";
import { PwaRuntime } from "@/features/pwa/pwa-runtime";
import { formatDuration } from "@/lib/time/duration";
import type { AssessmentEnvelope } from "@/server/services/assessments";
import type { SessionView } from "@/server/services/sessions";
import { FocusNudge } from "./focus-nudge";
import { FocusSessionPanel } from "./focus-session-panel";
import { QuickCapture } from "./quick-capture";

function calendarRecommendationNotice(
  calendar: AssessmentEnvelope["calendar"] | undefined,
) {
  if (!calendar) return null;
  if (calendar.state === "disabled" || calendar.state === "not_connected")
    return "尚未連接 Google 日曆；未列入日曆的時間會按開放空檔估算。";
  if (calendar.state === "reauthorization_required")
    return "Google 授權已失效；目前按未列入日曆的時間估算，重新連接後才會自動扣除忙碌時段。";
  if (calendar.state === "incomplete")
    return "部分 Google 日曆同步失敗；目前仍按已知忙碌時段執行，未知時段可能被視為空閒。";
  if (calendar.state === "stale")
    return "Google 日曆資料已過期；目前推薦仍按任務優先度，並使用最近成功資料判斷是否正在忙。";
  if (calendar.state === "syncing")
    return "Google Calendar 正在同步；本次推薦先使用最近成功資料。";
  if (calendar.state === "needs_sources")
    return "Google 已連接，但尚未選擇日曆來源；目前按開放空檔估算。";
  if (calendar.state === "ready")
    return "已自動扣除所選 Google 日曆的忙碌時段；沒有行程的時間視為開放。";
  return null;
}

function currentSessionMinutes(
  assessment: AssessmentEnvelope,
  suggestedMinutes: number,
) {
  if (assessment.availability.state !== "available") return suggestedMinutes;
  return Math.max(
    1,
    Math.min(suggestedMinutes, assessment.availability.availableMinutes),
  );
}

function formatTime(value: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("zh-HK", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function CalendarBusyCard({
  assessment,
  userId,
}: {
  assessment: AssessmentEnvelope;
  userId: string;
}) {
  const busyUntil = formatTime(assessment.availability.busyUntil);
  const isBusy = assessment.availability.state === "busy";
  return (
    <section
      className="focus-result focus-result-with-capture"
      aria-live="polite"
    >
      <QuickCapture userId={userId} />
      <article
        aria-labelledby="focus-card-title"
        className="focus-card focus-result-card no_action"
      >
        <p className="eyebrow">
          {isBusy ? "日曆目前有行程" : "今日工作窗口已結束"}
        </p>
        <h2 id="focus-card-title">
          {isBusy ? "現在先不推薦其他工作" : "明天再繼續"}
        </h2>
        <p className="lead">
          {busyUntil
            ? `這個行程預計到 ${busyUntil} 才結束。`
            : "日曆顯示目前沒有可工作的空檔。"}
        </p>
        <p className="calendar-recommendation-status">
          {isBusy
            ? "任務優先度不變；等行程結束後再顯示目前最值得推進的一項。"
            : "系統不會把剩餘的幾秒鐘硬湊成一個工作時段。"}
        </p>
      </article>
    </section>
  );
}

export function FocusCard({
  assessment,
  activeSession,
  deviceType,
  loadError,
  userId,
}: {
  assessment: AssessmentEnvelope | null;
  activeSession: SessionView | null;
  deviceType: Device;
  loadError?: string;
  userId: string;
}) {
  const router = useRouter();
  const [started, setStarted] = useState(activeSession !== null);
  const [cached, setCached] = useState<CachedRecommendation | null>(null);

  useEffect(() => {
    const availability = assessment?.availability;
    if (!availability) return;
    const boundary =
      availability.state === "busy"
        ? availability.busyUntil
        : availability.windowEndsAt;
    const refresh = () => router.refresh();
    const listeners = ["focus", "online"] as const;
    for (const event of listeners) window.addEventListener(event, refresh);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    const timeout =
      boundary == null
        ? undefined
        : window.setTimeout(
            refresh,
            Math.max(500, Date.parse(boundary) - Date.now() + 1_000),
          );
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout);
      for (const event of listeners) window.removeEventListener(event, refresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [assessment?.availability, router]);

  useEffect(() => {
    let active = true;
    async function loadCache() {
      if (assessment) {
        const snapshot = await cacheAssessment(userId, assessment).then(() =>
          loadCachedRecommendation(userId),
        );
        if (active) setCached(snapshot);
        return;
      }
      const snapshot = await loadCachedRecommendation(userId);
      if (active) setCached(snapshot);
    }
    void loadCache().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [assessment, userId]);

  if (!started)
    return (
      <section className="focus-home" aria-labelledby="focus-start-title">
        <h1 className="visually-hidden" id="focus-start-title">
          專注
        </h1>
        <PwaRuntime userId={userId} />
        <QuickCapture userId={userId} />
        <button
          className="focus-start-button"
          type="button"
          onClick={() => setStarted(true)}
          aria-label="開始，顯示現在要做的工作"
        >
          <span className="focus-play-icon" aria-hidden="true" />
        </button>
      </section>
    );

  if (activeSession)
    return (
      <section
        className="focus-result focus-result-with-capture"
        aria-live="polite"
      >
        <QuickCapture userId={userId} />
        <article
          aria-labelledby="focus-card-title"
          className="focus-card focus-result-card active_session"
        >
          <p className="eyebrow">
            {activeSession.status === "paused" ? "已暫停" : "現在做這個"}
          </p>
          <AutoFitHeading
            className="focus-task-title"
            id="focus-card-title"
            text={activeSession.taskTitle}
          >
            {activeSession.taskTitle}
          </AutoFitHeading>
          {assessment?.availability.state === "busy" ? (
            <p className="calendar-recommendation-status">
              日曆行程已經開始。系統不會自動停止目前工作，你可以繼續或自行結束專注。
            </p>
          ) : null}
          {assessment?.result.kind === "recommendation" &&
            assessment.result.recommendation.taskId ===
              activeSession.taskId && (
              <>
                <FocusNudge
                  decisionId={assessment.result.decisionId}
                  initialNudge={assessment.result.recommendation.nudge}
                />
                <dl className="focus-summary">
                  <div>
                    <dt>建議原因</dt>
                    <dd>{assessment.result.recommendation.reason}</dd>
                  </div>
                  <div>
                    <dt>本次建議專注</dt>
                    <dd>{formatDuration(activeSession.suggestedMinutes)}</dd>
                  </div>
                </dl>
                {calendarRecommendationNotice(assessment.calendar) ? (
                  <p className="calendar-recommendation-status">
                    {calendarRecommendationNotice(assessment.calendar)}
                  </p>
                ) : null}
              </>
            )}
          <FocusSessionPanel
            decisionId={activeSession.decisionId}
            expectedSnapshot={assessment?.decision.snapshotHash ?? null}
            taskId={activeSession.taskId}
            deviceType={deviceType}
            initialSession={activeSession}
          />
          <Link
            className="primary-link focus-detail-link"
            href={`/tasks?taskId=${encodeURIComponent(activeSession.taskId)}`}
          >
            查看詳細任務
          </Link>
        </article>
      </section>
    );

  if (!assessment || loadError)
    return (
      <section
        className="focus-result focus-result-with-capture"
        aria-live="polite"
      >
        <QuickCapture userId={userId} />
        <article
          aria-labelledby="focus-error-title"
          className="focus-card error"
        >
          <p className="card-kicker">離線或暫時無法推薦</p>
          <AutoFitHeading
            className="focus-task-title"
            id="focus-error-title"
            text={
              cached?.kind === "recommendation"
                ? cached.taskTitle
                : "今日評估尚未建立"
            }
          >
            {cached?.kind === "recommendation"
              ? cached.taskTitle
              : "今日評估尚未建立"}
          </AutoFitHeading>
          {cached ? (
            <>
              <p className="lead">
                這是最近一次成功保存的推薦，可能已經過期，不能代表最新任務或日曆狀態。
              </p>
              <dl className="focus-summary">
                <div>
                  <dt>上次原因</dt>
                  <dd>{cached.reason}</dd>
                </div>
                <div>
                  <dt>快取時間</dt>
                  <dd>
                    {new Intl.DateTimeFormat("zh-HK", {
                      dateStyle: "medium",
                      timeStyle: "short",
                    }).format(new Date(cached.savedAt))}
                  </dd>
                </div>
              </dl>
              {cached.kind === "recommendation" ? (
                <p className="calendar-recommendation-status">
                  建議 {formatDuration(cached.suggestedMinutes)} ·{" "}
                  {cached.nudge}
                </p>
              ) : null}
            </>
          ) : (
            <p className="lead">
              {loadError ?? "無法讀取推薦。你的任務仍保存在伺服器。"}
            </p>
          )}
          <div className="actions">
            <Link className="primary-link" href="/focus">
              再試一次
            </Link>
          </div>
        </article>
      </section>
    );

  const { result } = assessment;
  const calendarNotice = calendarRecommendationNotice(assessment.calendar);
  if (assessment.availability.state !== "available")
    return <CalendarBusyCard assessment={assessment} userId={userId} />;

  return (
    <section
      className="focus-result focus-result-with-capture"
      aria-live="polite"
    >
      <QuickCapture userId={userId} />
      <article
        aria-labelledby="focus-card-title"
        className={`focus-card focus-result-card ${result.kind}`}
      >
        {result.kind === "recommendation" && (
          <>
            <p className="eyebrow">現在做這個</p>
            <AutoFitHeading
              className="focus-task-title"
              id="focus-card-title"
              text={result.recommendation.taskTitle}
            >
              {result.recommendation.taskTitle}
            </AutoFitHeading>
            <FocusNudge
              decisionId={result.decisionId}
              initialNudge={result.recommendation.nudge}
            />
            <dl className="focus-summary">
              <div>
                <dt>建議原因</dt>
                <dd>{result.recommendation.reason}</dd>
              </div>
              <div>
                <dt>本次建議專注</dt>
                <dd>
                  {formatDuration(
                    currentSessionMinutes(
                      assessment,
                      result.recommendation.suggestedMinutes,
                    ),
                  )}
                </dd>
              </div>
            </dl>
            <p className="calendar-recommendation-status">
              不需完成整項工作；先取得實際進度，下一個日曆行程前可停止。
            </p>
            {calendarNotice ? (
              <p className="calendar-recommendation-status">{calendarNotice}</p>
            ) : null}
            <FocusSessionPanel
              decisionId={result.decisionId}
              expectedSnapshot={result.snapshotHash}
              taskId={result.recommendation.taskId}
              deviceType={deviceType}
              initialSession={null}
            />
            <Link
              className="primary-link focus-detail-link"
              href={`/tasks?taskId=${encodeURIComponent(
                result.recommendation.taskId,
              )}`}
            >
              查看詳細任務
            </Link>
          </>
        )}

        {result.kind === "no_action" && (
          <>
            <p className="eyebrow">目前狀態</p>
            <h2 id="focus-card-title">現在不需要勉強開始</h2>
            <p className="lead">{result.reason}</p>
            {calendarNotice ? (
              <p className="calendar-recommendation-status">{calendarNotice}</p>
            ) : null}
          </>
        )}

        {result.kind === "needs_context" && (
          <>
            <p className="eyebrow">需要補充資料</p>
            <h2 id="focus-card-title">需要補一項資料</h2>
            <p className="lead">{result.reason}</p>
            <p>{result.question}</p>
          </>
        )}

        {result.kind === "tradeoffs" && (
          <>
            <p className="eyebrow">需要取捨</p>
            <h2 id="focus-card-title">需要由你決定取捨</h2>
            <p className="lead">{result.reason}</p>
            <ul className="tradeoff-list">
              {result.options.map((option) => (
                <li key={option.id}>
                  <strong>{option.title}</strong>
                  <span>{option.summary}</span>
                  <span>{option.requiredChange}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </article>
    </section>
  );
}
