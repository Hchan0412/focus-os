import type { ParsedInboxDraft } from "@/contracts/ai";
import { type InboxKind, maxTaskEstimateMin } from "@/contracts/domain";
import { formatDateInTimeZone } from "@/domain/availability";

const weekdayNames: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

const deadlinePattern =
  /(截止|到期|deadline|之前|前要|前交|要交|提交|送出|交|回覆|面試|考試)/i;
const invitationPattern = /(邀請|聚會|飯局|出席|參加|會議)/i;
const inspirationPattern = /(靈感|想法|點子|也許可以|不如)/i;
const workPattern = /(完成|寫|做|準備|回覆|整理|提交|交|預約|購買)/i;

function addDays(localDate: string, days: number) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days))
    .toISOString()
    .slice(0, 10);
}

function weekday(localDate: string) {
  const [year, month, day] = localDate.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function localDate(year: number, month: number, day: number) {
  const value = new Date(Date.UTC(year, month - 1, day));
  if (
    value.getUTCFullYear() !== year ||
    value.getUTCMonth() !== month - 1 ||
    value.getUTCDate() !== day
  )
    return null;
  return value.toISOString().slice(0, 10);
}

function upcomingWeekday(today: string, targetDay: number) {
  const difference = (targetDay - weekday(today) + 7) % 7;
  return addDays(today, difference);
}

function nextWeekWeekday(today: string, targetDay: number) {
  const currentDay = weekday(today);
  const daysUntilNextMonday = currentDay === 1 ? 7 : (8 - currentDay) % 7 || 7;
  const nextMonday = addDays(today, daysUntilNextMonday);
  const targetOffset = targetDay === 0 ? 6 : targetDay - 1;
  return addDays(nextMonday, targetOffset);
}

function parseDateExpression(rawText: string, today: string) {
  const explicit = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(rawText);
  if (explicit) {
    const value = localDate(
      Number(explicit[1]),
      Number(explicit[2]),
      Number(explicit[3]),
    );
    if (value) return { value, evidence: explicit[0] };
  }

  const chineseExplicit = /(\d{4})年(\d{1,2})月(\d{1,2})[日號]?/.exec(rawText);
  if (chineseExplicit) {
    const value = localDate(
      Number(chineseExplicit[1]),
      Number(chineseExplicit[2]),
      Number(chineseExplicit[3]),
    );
    if (value) return { value, evidence: chineseExplicit[0] };
  }

  const monthDay = /(\d{1,2})月(\d{1,2})[日號]?/.exec(rawText);
  if (monthDay) {
    const year = Number(today.slice(0, 4));
    const value = localDate(year, Number(monthDay[1]), Number(monthDay[2]));
    if (value) return { value, evidence: monthDay[0] };
  }

  const relativeWeekday =
    /(下(?:個)?(?:星期|週|禮拜)|(?:本|這)?(?:星期|週|禮拜))([一二三四五六日天])/.exec(
      rawText,
    );
  if (relativeWeekday) {
    const targetDay = weekdayNames[relativeWeekday[2]];
    const nextWeek = relativeWeekday[1].startsWith("下");
    return {
      value: nextWeek
        ? nextWeekWeekday(today, targetDay)
        : upcomingWeekday(today, targetDay),
      evidence: relativeWeekday[0],
    };
  }

  if (/(今天|今日)/.test(rawText))
    return {
      value: today,
      evidence: /(今天|今日)/.exec(rawText)?.[0] ?? "今天",
    };
  if (/(明天|明日)/.test(rawText))
    return {
      value: addDays(today, 1),
      evidence: /(明天|明日)/.exec(rawText)?.[0] ?? "明天",
    };
  if (/(後天|後日)/.test(rawText))
    return {
      value: addDays(today, 2),
      evidence: /(後天|後日)/.exec(rawText)?.[0] ?? "後天",
    };
  return null;
}

function parseEstimate(rawText: string) {
  const hours = /(\d+(?:\.\d+)?)\s*(?:小時|鐘頭|hr|hours?)/i.exec(rawText);
  if (hours)
    return Math.max(
      1,
      Math.min(maxTaskEstimateMin, Math.ceil(Number(hours[1]) * 60)),
    );
  const days =
    /(?:需要|預計|大概|大約|預估|花費|要用|會用|用|花)\s*(\d+)\s*(?:天|日)(?:\s*(?:完成|工作|時間|份量))?|(\d+)\s*(?:天|日)\s*(?:完成|工作|時間|份量)/i.exec(
      rawText,
    );
  if (days) {
    const value = Number(days[1] ?? days[2]);
    return Math.max(
      1,
      Math.min(maxTaskEstimateMin, Math.ceil(value * 24 * 60)),
    );
  }
  if (/半(?:個)?小時/.test(rawText)) return 30;
  const minutes = /(\d+)\s*(?:分鐘|分|min|minutes?)/i.exec(rawText);
  if (minutes)
    return Math.max(1, Math.min(maxTaskEstimateMin, Number(minutes[1])));
  return null;
}

function detectKind(rawText: string): InboxKind {
  if (invitationPattern.test(rawText)) return "invitation";
  if (inspirationPattern.test(rawText)) return "inspiration";
  if (workPattern.test(rawText)) return "work";
  return "unsorted";
}

export function inferTaskCategory(rawText: string, kind: InboxKind) {
  if (
    /(功課|作業|考試|論文|學校|課堂|學期|教授|老師|assignment|coursework|RCM)/i.test(
      rawText,
    )
  )
    return "學業";
  if (/(客戶|公司|老闆|同事|會議|提案|匯報|報告|專案)/.test(rawText))
    return "工作";
  if (/(家務|清潔|洗衣|買餸|購物|預約|診所|屋企)/.test(rawText)) return "個人";
  if (/(朋友|聚會|飯局|生日|婚禮|邀請)/.test(rawText)) return "社交";
  if (kind === "work") return "工作";
  if (kind === "inspiration") return "靈感";
  return null;
}

function titleFromText(rawText: string, dateEvidence: string | null) {
  let title = rawText.replace(/\s+/g, " ").trim();
  if (dateEvidence) title = title.replace(dateEvidence, " ");
  title = title
    .replace(
      /(半(?:個)?小時|\d+(?:\.\d+)?\s*(?:小時|鐘頭|hr|hours?)|(\d+)\s*(?:分鐘|分|min|minutes?))/gi,
      " ",
    )
    .replace(
      /(?:需要|預計|大概|大約|預估|花費|要用|會用|用|花)?\s*\d+\s*(?:天|日)\s*(?:完成|工作|時間|份量)?/gi,
      " ",
    )
    .replace(/(預計|大約|約|需要)\s*$/i, "")
    .replace(/^[，,。；;：:\s]+|[，,。；;：:\s]+$/g, "")
    .replace(/^(要|需要)\s*/, "")
    .trim();
  const fallback = rawText.replace(/\s+/g, " ").trim();
  return Array.from(title || fallback || "未命名任務")
    .slice(0, 200)
    .join("");
}

export function parseTaskText(
  rawText: string,
  options: { now: Date; timezone: string },
): ParsedInboxDraft {
  const today = formatDateInTimeZone(options.now, options.timezone);
  const parsedDate = parseDateExpression(rawText, today);
  const hasExplicitDeadline = deadlinePattern.test(rawText);
  const hasSoftDateIntent = /(希望|想|目標|理想|打算)/.test(rawText);
  const deadlineKind =
    parsedDate && hasExplicitDeadline
      ? "hard"
      : parsedDate && !hasSoftDateIntent
        ? "none"
        : "none";
  const targetDate =
    parsedDate && deadlineKind === "none" ? parsedDate.value : null;
  const assumptions: string[] = [];
  if (parsedDate && deadlineKind === "none")
    assumptions.push("日期先存為建議目標日期，不是真實期限；之後仍可修改。");
  if (parsedDate && deadlineKind !== "none")
    assumptions.push("請確認這是你真正不可移動的期限。");
  if (!parseEstimate(rawText))
    assumptions.push("原文未提供估時，建立後可再補充。");

  return {
    schemaVersion: 1,
    title: titleFromText(rawText, parsedDate?.evidence ?? null),
    description: null,
    category: inferTaskCategory(rawText, detectKind(rawText)),
    kind: detectKind(rawText),
    commitmentDraft: "unaccepted",
    deadlineKind,
    deadlineLocalDate:
      deadlineKind === "none" ? null : (parsedDate?.value ?? null),
    targetDate,
    originalEstimateMin: parseEstimate(rawText),
    dateEvidence: parsedDate?.evidence ?? null,
    assumptions,
    source: "deterministic",
    ai: {
      requested: false,
      used: false,
      model: null,
      promptVersion: null,
      latencyMs: null,
      usage: null,
      fallbackReason: "AI 尚未啟用或未獲同意，使用本地解析。",
    },
  };
}

export function formatDraftDate(localDateValue: string) {
  return new Intl.DateTimeFormat("zh-HK", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "long",
  }).format(new Date(`${localDateValue}T00:00:00Z`));
}
