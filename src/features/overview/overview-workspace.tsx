"use client";

import { useState } from "react";
import type { OverviewCommitment, OverviewOption } from "@/contracts/overview";
import { formatDuration } from "@/lib/time/duration";
import type { OverviewView } from "@/server/services/overview";

type ApiResponse<T> = {
  data?: T;
  error?: { message?: string };
};

function formatDate(value: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T00:00:00Z`));
}

function riskLabel(risk: OverviewCommitment["risk"]) {
  if (risk === "overdue") return "已逾期";
  if (risk === "high") return "短缺";
  if (risk === "medium") return "緩衝偏低";
  if (risk === "unknown") return "不確定";
  return "低風險";
}

function ProposalCard({
  option,
  busy,
  selected,
  blocked,
  onSelect,
}: {
  option: OverviewOption;
  busy: boolean;
  selected: boolean;
  blocked: boolean;
  onSelect: () => void;
}) {
  return (
    <article
      className={`tradeoff-option tradeoff-${option.kind}${selected ? " selected" : ""}`}
    >
      <p className="eyebrow">
        {option.kind === "reduce_scope"
          ? "縮減範圍"
          : option.kind === "add_capacity"
            ? "增加可用時間"
            : "協商期限"}
      </p>
      <h3>{option.title}</h3>
      <p>{option.summary}</p>
      <dl>
        <div>
          <dt>目前短缺</dt>
          <dd>{formatDuration(option.currentShortfallMin)}</dd>
        </div>
        <div>
          <dt>模型調整後</dt>
          <dd>{formatDuration(option.projectedShortfallMin)}</dd>
        </div>
      </dl>
      <p>
        <strong>需要你確認：</strong>
        {option.requiredChange}
      </p>
      <p>
        <strong>後果：</strong>
        {option.consequence}
      </p>
      <details>
        <summary>查看假設與下一步</summary>
        <ul>
          {option.assumptions.map((assumption) => (
            <li key={assumption}>{assumption}</li>
          ))}
        </ul>
        <p>{option.nextAction}</p>
      </details>
      <button
        type="button"
        className="primary-button"
        disabled={busy || blocked}
        onClick={onSelect}
      >
        {busy
          ? "建立中…"
          : selected
            ? "已選擇此方案"
            : blocked
              ? "已有待確認方案"
              : "選擇此方案，建立待確認行動"}
      </button>
    </article>
  );
}

function nextStepFor(option: OverviewOption) {
  if (option.kind === "add_capacity")
    return {
      href: "/settings#google-calendar",
      label: "管理 Google Calendar 行程",
      instruction:
        "要增加真實容量，需由你改期或移除日曆行程；系統不會自行改動日曆。",
    };
  return {
    href: `/tasks?taskId=${encodeURIComponent(option.affectedTaskIds[0] ?? "")}`,
    label:
      option.kind === "negotiate_deadline"
        ? "前往任務頁調整真實期限"
        : "前往任務頁確認縮減後範圍",
    instruction:
      option.kind === "negotiate_deadline"
        ? "只有在你已取得相關人士同意後，才由你在任務頁修改真實期限。"
        : "由你確認實際可縮減的內容，並在任務頁更新剩餘工時或任務範圍。",
  };
}

function PendingTradeoffPanel({
  proposal,
  resolving,
  onMoveToInbox,
  onDismiss,
}: {
  proposal: NonNullable<OverviewView["latestPendingProposal"]>;
  resolving: boolean;
  onMoveToInbox: () => void;
  onDismiss: () => void;
}) {
  const nextStep = nextStepFor(proposal.selectedOption);
  return (
    <section className="pending-tradeoff" aria-labelledby="pending-title">
      <div className="pending-tradeoff-heading">
        <div>
          <p className="eyebrow">已建立待確認行動</p>
          <h3 id="pending-title">{proposal.selectedOption.title}</h3>
        </div>
        <span className="pending-badge">下一步</span>
      </div>
      <p>
        <strong>現在要做：</strong>
        {proposal.selectedOption.requiredChange}
      </p>
      <p>
        <strong>完成後效果：</strong>
        {proposal.selectedOption.nextAction}
      </p>
      <p className="pending-consequence">
        {proposal.selectedOption.consequence}
      </p>
      {proposal.snapshotChanged ? (
        <p className="pending-warning" role="alert">
          任務或日曆已在你建立方案後更新。請重新核對，完成後再標記或取消此行動。
        </p>
      ) : null}
      <div className="pending-next-step">
        <p>{nextStep.instruction}</p>
        <a className="primary-link" href={nextStep.href}>
          {nextStep.label}
        </a>
      </div>
      <div className="actions pending-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={resolving}
          onClick={onDismiss}
        >
          {resolving ? "處理中…" : "取消方案"}
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={resolving}
          onClick={onMoveToInbox}
        >
          {resolving ? "處理中…" : "確認方案並轉到待處理收件箱"}
        </button>
      </div>
    </section>
  );
}

export function OverviewWorkspace({
  initialOverview,
  initialLoadError,
}: {
  initialOverview: OverviewView | null;
  initialLoadError?: string;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [resolving, setResolving] = useState(false);
  const [message, setMessage] = useState<string | null>(
    initialLoadError ?? null,
  );
  const [error, setError] = useState(Boolean(initialLoadError));

  async function selectOption(option: OverviewOption) {
    if (!overview || busyId) return;
    setBusyId(option.id);
    setMessage(null);
    setError(false);
    try {
      const response = await fetch(
        `/api/v1/tradeoffs/${encodeURIComponent(option.id)}/select`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({ expectedSnapshot: overview.snapshotHash }),
        },
      );
      const body = (await response.json().catch(() => null)) as ApiResponse<{
        proposalId: string;
        version?: number;
        snapshotHash?: string;
        selectedOptionId: string;
        selectedOption?: OverviewOption;
        createdAt: string;
        note?: string;
      }> | null;
      if (!response.ok || !body?.data)
        throw new Error(body?.error?.message ?? "未能建立待確認行動。");
      setOverview((current) =>
        current
          ? {
              ...current,
              latestPendingProposal: {
                id: body.data?.proposalId ?? "",
                version: body.data?.version ?? 1,
                snapshotHash: body.data?.snapshotHash ?? current.snapshotHash,
                snapshotChanged: false,
                selectedOptionId: body.data?.selectedOptionId ?? option.id,
                selectedOption: body.data?.selectedOption ?? option,
                createdAt: body.data?.createdAt ?? new Date().toISOString(),
              },
            }
          : current,
      );
      setMessage(
        body.data.note ?? "已建立待確認行動；沒有修改期限、承諾或日曆。",
      );
    } catch (selectError) {
      setError(true);
      setMessage(
        selectError instanceof Error
          ? selectError.message
          : "未能建立待確認行動。",
      );
    } finally {
      setBusyId(null);
    }
  }

  async function resolvePending(action: "inbox" | "dismiss") {
    const proposal = overview?.latestPendingProposal;
    if (!proposal || resolving) return;
    setResolving(true);
    setMessage(null);
    setError(false);
    try {
      const response = await fetch(
        `/api/v1/tradeoffs/${encodeURIComponent(proposal.id)}/resolve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Idempotency-Key": crypto.randomUUID(),
          },
          body: JSON.stringify({
            action,
            expectedVersion: proposal.version,
          }),
        },
      );
      const body = (await response.json().catch(() => null)) as ApiResponse<{
        status: string;
        note?: string;
        inboxItem?: { id: string };
      }> | null;
      if (!response.ok || !body?.data)
        throw new Error(body?.error?.message ?? "未能更新待確認行動。");
      setOverview((current) =>
        current ? { ...current, latestPendingProposal: null } : current,
      );
      if (action === "inbox" && body.data.inboxItem?.id) {
        window.location.assign(
          `/inbox#followup-${encodeURIComponent(body.data.inboxItem.id)}`,
        );
        return;
      }
      setMessage(body.data.note ?? "已取消待確認方案。");
    } catch (resolveError) {
      setError(true);
      setMessage(
        resolveError instanceof Error
          ? resolveError.message
          : "未能更新待確認行動。",
      );
    } finally {
      setResolving(false);
    }
  }

  if (!overview)
    return (
      <p className="overview-empty" role="alert">
        {message ?? "暫時無法建立風險總覽。"}
      </p>
    );

  return (
    <div className="overview-workspace">
      <section
        className="overview-summary"
        aria-labelledby="overview-risk-title"
      >
        <div>
          <p className="eyebrow">不是時間表，是取捨</p>
          <h2 id="overview-risk-title">
            {overview.totalShortfallMin > 0
              ? `目前共有 ${formatDuration(overview.totalShortfallMin)}承諾缺口`
              : "目前沒有已確認的工時短缺"}
          </h2>
          <p>
            {overview.totalShortfallMin > 0
              ? `${overview.affectedCount} 項承諾需要處理。所有方案都只建立待確認行動，不會自動改期限。`
              : "這不代表所有工作一定準時；未知空檔與未知剩餘工時仍會標示。"}
          </p>
        </div>
        <dl>
          <div>
            <dt>今日已知空檔</dt>
            <dd>
              {overview.capacity.effectiveMinutes == null
                ? "未知"
                : formatDuration(overview.capacity.effectiveMinutes)}
            </dd>
          </div>
          <div>
            <dt>資料信心</dt>
            <dd>
              {overview.capacity.confidence === "confirmed"
                ? "已確認"
                : overview.capacity.confidence === "estimated"
                  ? "估計"
                  : "未知"}
            </dd>
          </div>
        </dl>
      </section>

      {overview.uncertainty.length > 0 ? (
        <section
          className="overview-uncertainty"
          aria-labelledby="uncertainty-title"
        >
          <h2 id="uncertainty-title">資料不確定性</h2>
          <ul>
            {overview.uncertainty.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="commitments-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">真實期限優先</p>
            <h2 id="commitments-title">承諾缺口</h2>
          </div>
          <p className="section-note">
            以現有任務與日曆空檔重新模擬；不把未知當成零。
          </p>
        </div>
        {overview.commitments.length === 0 ? (
          <p className="overview-empty">目前沒有需要顯示的真實期限風險。</p>
        ) : (
          <div className="commitment-list">
            {overview.commitments.map((commitment) => (
              <article
                className={`commitment-card risk-${commitment.risk}`}
                key={commitment.taskId}
              >
                <div className="commitment-heading">
                  <span>{riskLabel(commitment.risk)}</span>
                  <span>{formatDate(commitment.deadlineDate)}</span>
                </div>
                <h3>{commitment.title}</h3>
                <p>{commitment.reason}</p>
                <dl>
                  <div>
                    <dt>剩餘工時</dt>
                    <dd>
                      {commitment.remainingMin == null
                        ? "未知"
                        : formatDuration(commitment.remainingMin)}
                    </dd>
                  </div>
                  <div>
                    <dt>短缺</dt>
                    <dd>
                      {commitment.shortfallMin > 0
                        ? formatDuration(commitment.shortfallMin)
                        : commitment.uncertain
                          ? "未能確定"
                          : "0 分鐘"}
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        )}
      </section>

      <section aria-labelledby="tradeoff-title">
        <div className="section-heading">
          <div>
            <p className="eyebrow">由你決定</p>
            <h2 id="tradeoff-title">可行取捨方案</h2>
          </div>
          <p className="section-note">
            只保存選擇與下一步；不代你延期、縮約或增加工時。
          </p>
        </div>
        {overview.latestPendingProposal ? (
          <PendingTradeoffPanel
            proposal={overview.latestPendingProposal}
            resolving={resolving}
            onMoveToInbox={() => void resolvePending("inbox")}
            onDismiss={() => void resolvePending("dismiss")}
          />
        ) : null}
        {overview.options.length === 0 ? (
          <p className="overview-empty">
            沒有可用數值證實的短缺方案。請先確認剩餘工時、期限或日曆行程。
          </p>
        ) : (
          <div className="tradeoff-grid">
            {overview.options.map((option) => (
              <ProposalCard
                key={option.id}
                option={option}
                busy={busyId === option.id}
                selected={
                  overview.latestPendingProposal?.selectedOptionId === option.id
                }
                blocked={Boolean(overview.latestPendingProposal)}
                onSelect={() => void selectOption(option)}
              />
            ))}
          </div>
        )}
        {message ? (
          <p
            className={`settings-message ${error ? "error" : ""}`}
            role={error ? "alert" : "status"}
          >
            {message}
          </p>
        ) : null}
      </section>

      <section
        className="calibration-panel"
        aria-labelledby="calibration-title"
      >
        <div>
          <p className="eyebrow">DEV-020 估時校準</p>
          <h2 id="calibration-title">同類工作的實際倍率</h2>
          <p>
            至少 5 筆可靠完成樣本才啟用；只影響新估算，不覆寫已確認的剩餘工時。
          </p>
        </div>
        {overview.calibration.length === 0 ? (
          <p>目前沒有達到 5 筆可靠樣本的類別，新任務仍使用預設倍率。</p>
        ) : (
          <ul>
            {overview.calibration.map((profile) => (
              <li key={profile.category}>
                <strong>{profile.category}</strong>
                <span>{profile.sampleCount} 筆樣本</span>
                <span>×{profile.factor.toFixed(2)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
