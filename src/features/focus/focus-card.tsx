"use client";

import Link from "next/link";
import { useState } from "react";
import { AutoFitHeading } from "@/components/auto-fit-text";
import type { Device } from "@/contracts/domain";
import type { AssessmentEnvelope } from "@/server/services/assessments";
import type { SessionView } from "@/server/services/sessions";
import { FocusNudge } from "./focus-nudge";
import { FocusSessionPanel } from "./focus-session-panel";
import { QuickCapture } from "./quick-capture";

function calendarRecommendationNotice(
  calendar: AssessmentEnvelope["calendar"] | undefined,
) {
  if (!calendar || calendar.state === "disabled") return null;
  if (calendar.state === "reauthorization_required")
    return "Google 授權已失效，目前使用手動容量；需要重新連接才能納入日曆。";
  if (calendar.state === "incomplete")
    return "部分 Google 日曆同步失敗；容量可能仍被高估，已避免把失敗來源當成空閒。";
  if (calendar.state === "stale")
    return "Google 日曆資料已過期；目前推薦以手動容量及最近成功資料計算。";
  if (calendar.state === "syncing")
    return "Google Calendar 正在同步；本次推薦先使用最近成功資料。";
  if (calendar.state === "ready")
    return "已納入所選 Google 日曆的忙碌時段；空白日曆不代表全日可工作。";
  return null;
}

export function FocusCard({
  assessment,
  activeSession,
  deviceType,
  loadError,
}: {
  assessment: AssessmentEnvelope | null;
  activeSession: SessionView | null;
  deviceType: Device;
  loadError?: string;
}) {
  const [started, setStarted] = useState(activeSession !== null);

  if (!started)
    return (
      <section className="focus-home" aria-labelledby="focus-start-title">
        <h1 className="visually-hidden" id="focus-start-title">
          專注
        </h1>
        <QuickCapture />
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
        <QuickCapture />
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
                    <dt>預計完成時間</dt>
                    <dd>
                      {assessment.result.recommendation.suggestedMinutes} 分鐘
                    </dd>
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
      <article aria-labelledby="focus-error-title" className="focus-card error">
        <p className="card-kicker">暫時無法推薦</p>
        <h2 id="focus-error-title">今日評估尚未建立</h2>
        <p className="lead">
          {loadError ?? "無法讀取推薦。你的任務與容量仍保存在伺服器。"}
        </p>
        <div className="actions">
          <Link className="primary-link" href="/focus">
            再試一次
          </Link>
        </div>
      </article>
    );

  const { result } = assessment;
  const calendarNotice = calendarRecommendationNotice(assessment.calendar);

  return (
    <section
      className="focus-result focus-result-with-capture"
      aria-live="polite"
    >
      <QuickCapture />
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
                <dt>預計完成時間</dt>
                <dd>{result.recommendation.suggestedMinutes} 分鐘</dd>
              </div>
            </dl>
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
