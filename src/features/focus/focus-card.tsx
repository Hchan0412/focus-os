import Link from "next/link";
import type { AssessmentEnvelope } from "@/server/services/assessments";
import { FocusRefresh } from "./focus-refresh";

const riskLabels = {
  low: "低風險",
  medium: "需要留意",
  high: "高風險",
  overdue: "已過期",
  unknown: "資料未確定",
} as const;

function formatDate(localDate: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
  }).format(new Date(`${localDate}T00:00:00Z`));
}

function CapacityNotice({ assessment }: { assessment: AssessmentEnvelope }) {
  const { capacity } = assessment.result;
  return (
    <div className={`capacity-notice ${capacity.state}`}>
      <strong>
        {capacity.state === "unknown"
          ? "今日容量未知"
          : capacity.state === "zero"
            ? "今日 0 分鐘"
            : `今日可用 ${capacity.availableMinutes} 分鐘`}
      </strong>
      <span>{capacity.assumption}</span>
    </div>
  );
}

export function FocusCard({
  assessment,
  device,
  loadError,
  timezone,
}: {
  assessment: AssessmentEnvelope | null;
  device: "mac" | "iphone" | "ipad";
  loadError?: string;
  timezone: string;
}) {
  if (!assessment || loadError)
    return (
      <article aria-labelledby="focus-error-title" className="focus-card error">
        <p className="card-kicker">暫時無法推薦</p>
        <h2 id="focus-error-title">今日評估尚未建立</h2>
        <p className="lead">
          {loadError ?? "無法讀取推薦。你的任務與容量仍保存在伺服器。"}
        </p>
        <div className="actions">
          <Link className="secondary-button" href="/tasks">
            查看任務
          </Link>
          <Link className="secondary-button" href="/capacity">
            檢查容量
          </Link>
        </div>
      </article>
    );

  const { result } = assessment;
  return (
    <div className="focus-stack">
      <article
        aria-labelledby="focus-card-title"
        className={`focus-card ${result.kind}`}
      >
        <div className="card-topline">
          <p className="card-kicker">
            {result.kind === "recommendation" ? "現在最適合的一項" : "今日評估"}
          </p>
          <span className="source-badge">本地規則 · 不需 API key</span>
        </div>

        {result.kind === "recommendation" && (
          <>
            <h2 id="focus-card-title">{result.recommendation.taskTitle}</h2>
            <p className="lead">{result.recommendation.nextAction}</p>
            <dl className="focus-details">
              <div>
                <dt>推薦原因</dt>
                <dd>{result.recommendation.reason}</dd>
              </div>
              <div>
                <dt>建議時間</dt>
                <dd>{result.recommendation.suggestedMinutes} 分鐘</dd>
              </div>
              <div>
                <dt>完成條件</dt>
                <dd>{result.recommendation.completionCriteria}</dd>
              </div>
              <div>
                <dt>期限風險</dt>
                <dd>{riskLabels[result.recommendation.riskLevel]}</dd>
              </div>
            </dl>
            <p className="assumption-note">
              {result.recommendation.assumptions.join(" ")}
            </p>
          </>
        )}

        {result.kind === "no_action" && (
          <>
            <h2 id="focus-card-title">現在不需要勉強開始</h2>
            <p className="lead">{result.reason}</p>
          </>
        )}

        {result.kind === "needs_context" && (
          <>
            <h2 id="focus-card-title">需要補一項資料</h2>
            <p className="lead">{result.reason}</p>
            <p>{result.question}</p>
          </>
        )}

        {result.kind === "tradeoffs" && (
          <>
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

        <CapacityNotice assessment={assessment} />

        <div className="actions">
          <Link className="primary-link" href="/tasks">
            查看任務與期限
          </Link>
          <Link className="secondary-button" href="/capacity">
            更新今日容量
          </Link>
          <FocusRefresh
            device={device}
            expectedSnapshot={assessment.decision.snapshotHash}
          />
        </div>
      </article>

      <section className="assessment-meta" aria-label="評估資訊">
        <p>
          <strong>{formatDate(assessment.assessment.localDate)}</strong>
          <span>時區：{timezone}</span>
        </p>
        <p>
          <span>
            快照 {assessment.decision.snapshotHash.slice(0, 12)} · 演算法
            dde-1.0.0
          </span>
          <span>重新整理相同快照會保留同一個決策。</span>
        </p>
      </section>
    </div>
  );
}
