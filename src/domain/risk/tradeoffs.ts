import type { OverviewCommitment, OverviewOption } from "@/contracts/overview";
import { formatDuration } from "@/lib/time/duration";

function optionFor(
  commitment: OverviewCommitment,
  affectedTaskIds: string[],
): OverviewOption[] {
  const idSuffix = commitment.taskId;
  return [
    {
      id: `reduce-scope-${idSuffix}`,
      kind: "reduce_scope",
      title: `縮減「${commitment.title}」範圍`,
      summary: `把非必要範圍縮至可交付部分，模型顯示可節省 ${formatDuration(commitment.shortfallMin)}。`,
      affectedTaskIds,
      requiredChange: `由你確認「${commitment.title}」可少做哪些部分；目前任務內容未改變。`,
      estimatedMinutesSaved: commitment.shortfallMin,
      currentShortfallMin: commitment.shortfallMin,
      projectedShortfallMin: Math.max(
        0,
        commitment.shortfallMin - commitment.shortfallMin,
      ),
      consequence: "承諾範圍會縮小；需由你確認相關人士接受較小的交付。",
      assumptions: [
        "只計入目前剩餘工時與日曆中的已知空檔。",
        "縮減內容由你確認，不由系統猜測。",
      ],
      nextAction: `列出「${commitment.title}」可以延後的範圍，交由你確認。`,
    },
    {
      id: `add-capacity-${idSuffix}`,
      kind: "add_capacity",
      title: `為「${commitment.title}」增加可用時間`,
      summary: `在期限前增加至少 ${formatDuration(commitment.shortfallMin)}可工作時間，模型可補回落差。`,
      affectedTaskIds,
      requiredChange: `由你改期或移除至少 ${formatDuration(commitment.shortfallMin)}的日曆行程，讓真實空檔增加。`,
      estimatedMinutesSaved: commitment.shortfallMin,
      currentShortfallMin: commitment.shortfallMin,
      projectedShortfallMin: 0,
      consequence: "需要實際犧牲或重排其他時間；系統不會自行增加工時。",
      assumptions: [
        "新增時間必須是真正可工作的時段，而非日曆空白。",
        "若新增時段被其他忙碌行程佔用，缺口可能再次出現。",
      ],
      nextAction: "由你調整 Google Calendar 行程；系統不會自行改動日曆。",
    },
    {
      id: `negotiate-deadline-${idSuffix}`,
      kind: "negotiate_deadline",
      title: `協商「${commitment.title}」期限`,
      summary: `保留目前工作範圍，先向相關人士提出延期或重新分期。`,
      affectedTaskIds,
      requiredChange: `由你聯絡相關人士並取得同意；真實期限目前仍是 ${commitment.deadlineDate}。`,
      estimatedMinutesSaved: commitment.shortfallMin,
      currentShortfallMin: commitment.shortfallMin,
      projectedShortfallMin: 0,
      consequence: "可能影響承諾、關係或後續交付；未經確認前期限不會改變。",
      assumptions: [
        "延期是否可行由相關人士決定。",
        "本方案只建立待確認行動，不發送訊息或修改期限。",
      ],
      nextAction: "準備延期或分期理由，先由你確認再聯絡相關人士。",
    },
  ];
}

export function proposeTradeoffs(
  commitments: readonly OverviewCommitment[],
): OverviewOption[] {
  const actionable = commitments
    .filter(
      (commitment) =>
        commitment.shortfallMin > 0 &&
        !commitment.uncertain &&
        (commitment.risk === "high" || commitment.risk === "overdue"),
    )
    .sort(
      (left, right) =>
        right.shortfallMin - left.shortfallMin ||
        left.deadlineDate.localeCompare(right.deadlineDate) ||
        left.taskId.localeCompare(right.taskId),
    );
  const primary = actionable[0];
  if (!primary) return [];
  const related = actionable
    .filter(
      (commitment) =>
        commitment.shortfallMin > 0 &&
        commitment.deadlineDate === primary.deadlineDate,
    )
    .map((commitment) => commitment.taskId);
  return optionFor(primary, related.length > 0 ? related : [primary.taskId]);
}
