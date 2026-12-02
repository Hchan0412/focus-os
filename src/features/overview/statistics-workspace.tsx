"use client";

import { type CSSProperties, useState } from "react";
import {
  type StatisticsBucket,
  type StatisticsPeriod,
  type StatisticsRangeKey,
  type StatisticsView,
  statisticsRangeKeys,
} from "@/contracts/statistics";
import { formatDuration } from "@/lib/time/duration";

const outcomeLabels = {
  completed: "完成任務",
  partially_completed: "部分完成",
  blocked: "受阻結束",
  switched: "切換工作",
} as const;

function recordedDuration(seconds: number) {
  if (seconds === 0) return "0 分鐘";
  if (seconds < 60) return "少於 1 分鐘";
  return formatDuration(seconds / 60);
}

function dateLabel(date: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  }).format(new Date(`${date}T00:00:00Z`));
}

function eventDateTime(value: string, timezone: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: timezone,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function rangeLabel(period: StatisticsPeriod) {
  return `${dateLabel(period.startDate)} — ${dateLabel(period.endDate)}`;
}

function bucketLabel(bucket: StatisticsBucket, range: StatisticsRangeKey) {
  return range === "1y"
    ? `${bucket.key.replace("-", " 年 ")} 月`
    : dateLabel(bucket.startDate);
}

function bucketAriaLabel(bucket: StatisticsBucket, range: StatisticsRangeKey) {
  return `${bucketLabel(bucket, range)}：工作 ${recordedDuration(bucket.workSeconds)}，完成 ${bucket.completedTaskCount} 項任務`;
}

export function StatisticsWorkspace({
  statistics,
}: {
  statistics: StatisticsView;
}) {
  const [range, setRange] = useState<StatisticsRangeKey>("7d");
  const period = statistics.periods[range];
  const maximumWorkSeconds = Math.max(
    1,
    ...period.buckets.map((bucket) => bucket.workSeconds),
  );

  return (
    <div className="statistics-workspace">
      <section className="statistics-toolbar" aria-labelledby="stats-period">
        <div>
          <p className="eyebrow">回顧實際投入，不用猜</p>
          <h2 id="stats-period">{period.label}的工作節奏</h2>
          <p>
            {rangeLabel(period)} · 時區 {statistics.timezone}
          </p>
        </div>
        <fieldset className="statistics-range-filter" aria-label="統計期間">
          <legend className="visually-hidden">統計期間</legend>
          {statisticsRangeKeys.map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={range === key}
              onClick={() => setRange(key)}
            >
              {statistics.periods[key].label}
            </button>
          ))}
        </fieldset>
      </section>

      <section
        className="statistics-metrics"
        aria-label={`${period.label}摘要`}
      >
        <article>
          <span>總工作時間</span>
          <strong>{recordedDuration(period.totalWorkSeconds)}</strong>
          <small>只計已結束專注階段</small>
        </article>
        <article>
          <span>工作階段</span>
          <strong>{period.sessionCount} 次</strong>
          <small>{period.activeDayCount} 個有紀錄的日子</small>
        </article>
        <article>
          <span>完成任務</span>
          <strong>{period.completedTaskCount} 項</strong>
          <small>以完成時間記錄</small>
        </article>
        <article>
          <span>平均每次</span>
          <strong>{recordedDuration(period.averageSessionSeconds)}</strong>
          <small>總工作時間 ÷ 工作階段</small>
        </article>
      </section>

      <section
        className="statistics-chart-panel"
        aria-labelledby="work-chart-title"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">工作時間圖表</p>
            <h2 id="work-chart-title">投入時間分佈</h2>
          </div>
          <p className="section-note">
            柱高代表工作時間；柱上標記代表當日／當月完成的任務數。
          </p>
        </div>
        {period.sessionCount === 0 ? (
          <p className="overview-empty">
            這個期間還沒有已結束的工作階段。完成一次專注後，圖表會自動出現。
          </p>
        ) : (
          <div
            className="statistics-chart"
            style={
              {
                "--bucket-count": period.buckets.length,
              } as CSSProperties
            }
          >
            <div className="statistics-chart-scale" aria-hidden="true">
              <span>{recordedDuration(maximumWorkSeconds)}</span>
              <span>0</span>
            </div>
            <div className="statistics-bars" aria-hidden="true">
              {period.buckets.map((bucket) => {
                const height =
                  bucket.workSeconds === 0
                    ? 0
                    : Math.max(
                        4,
                        (bucket.workSeconds / maximumWorkSeconds) * 100,
                      );
                return (
                  <div
                    className="statistics-bucket"
                    key={bucket.key}
                    title={bucketAriaLabel(bucket, range)}
                  >
                    <span className="statistics-completed-marker">
                      {bucket.completedTaskCount > 0
                        ? `✓ ${bucket.completedTaskCount}`
                        : ""}
                    </span>
                    <div className="statistics-bar-track">
                      <div
                        className={`statistics-bar${bucket.workSeconds === 0 ? " empty" : ""}`}
                        style={{ height: `${height}%` }}
                      />
                    </div>
                    <span className="statistics-bucket-label">
                      {bucket.showLabel ? bucket.label : ""}
                    </span>
                  </div>
                );
              })}
            </div>
            <ul className="visually-hidden">
              {period.buckets.map((bucket) => (
                <li key={bucket.key}>{bucketAriaLabel(bucket, range)}</li>
              ))}
            </ul>
          </div>
        )}
        <details className="statistics-data-table">
          <summary>查看圖表數據</summary>
          <div>
            <table>
              <thead>
                <tr>
                  <th scope="col">期間</th>
                  <th scope="col">工作時間</th>
                  <th scope="col">完成任務</th>
                </tr>
              </thead>
              <tbody>
                {period.buckets.map((bucket) => (
                  <tr key={bucket.key}>
                    <th scope="row">{bucketLabel(bucket, range)}</th>
                    <td>{recordedDuration(bucket.workSeconds)}</td>
                    <td>{bucket.completedTaskCount} 項</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>

      <div className="statistics-history-grid">
        <section aria-labelledby="session-history-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">每次投入</p>
              <h2 id="session-history-title">工作紀錄</h2>
            </div>
            <span className="statistics-count">{period.sessionCount} 次</span>
          </div>
          {period.sessions.length === 0 ? (
            <p className="overview-empty">這個期間沒有工作紀錄。</p>
          ) : (
            <ol className="statistics-history-list">
              {period.sessions.map((session) => (
                <li key={session.id}>
                  <div className="statistics-history-copy">
                    <strong>{session.taskTitle}</strong>
                    <span>
                      {eventDateTime(session.finishedAt, statistics.timezone)}
                      {" · "}
                      {outcomeLabels[session.outcome]}
                    </span>
                  </div>
                  <b>{recordedDuration(session.durationSeconds)}</b>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-labelledby="completed-history-title">
          <div className="section-heading">
            <div>
              <p className="eyebrow">完成紀錄</p>
              <h2 id="completed-history-title">完成任務</h2>
            </div>
            <span className="statistics-count">
              {period.completedTaskCount} 項
            </span>
          </div>
          {period.completedTasks.length === 0 ? (
            <p className="overview-empty">這個期間沒有完成任務。</p>
          ) : (
            <ol className="statistics-history-list completed">
              {period.completedTasks.map((task) => (
                <li key={task.id}>
                  <div className="statistics-history-copy">
                    <strong>{task.title}</strong>
                    <span>
                      {eventDateTime(task.completedAt, statistics.timezone)}
                      {task.category ? ` · ${task.category}` : ""}
                    </span>
                  </div>
                  <b>
                    <span className="visually-hidden">已完成</span>
                    <span aria-hidden="true">✓</span>
                  </b>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <p className="statistics-footnote">
        工作時間以伺服器已結束的專注階段為準，暫停時間不計入。完成時間依最近一次轉為「已完成」的時刻記錄；重開後再完成只會保留一次。
      </p>
    </div>
  );
}
