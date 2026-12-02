import {
  type StatisticsBucket,
  type StatisticsCompletedTaskEvent,
  type StatisticsEventInput,
  type StatisticsPeriod,
  type StatisticsRangeKey,
  type StatisticsSessionEvent,
  statisticsRangeKeys,
  statisticsRangeLabels,
} from "@/contracts/statistics";

const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const dailyLabelFormatter = new Intl.DateTimeFormat("zh-HK", {
  timeZone: "UTC",
  month: "numeric",
  day: "numeric",
});
const monthlyLabelFormatter = new Intl.DateTimeFormat("zh-HK", {
  timeZone: "UTC",
  year: "2-digit",
  month: "2-digit",
});

function formatterFor(timezone: string) {
  const cached = dateFormatterCache.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  dateFormatterCache.set(timezone, formatter);
  return formatter;
}

export function localDateKey(value: string | Date, timezone: string) {
  const date = typeof value === "string" ? new Date(value) : value;
  const parts = formatterFor(timezone).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value;
  const month = parts.find((part) => part.type === "month")?.value;
  const day = parts.find((part) => part.type === "day")?.value;
  if (!year || !month || !day) throw new Error("Unable to derive local date");
  return `${year}-${month}-${day}`;
}

function addDays(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days, 12));
  return [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, "0"),
    String(date.getUTCDate()).padStart(2, "0"),
  ].join("-");
}

function addMonths(dateKey: string, months: number) {
  const [year, month] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + months, 1, 12));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

function utcDate(dateKey: string) {
  return new Date(`${dateKey}T00:00:00Z`);
}

function endOfMonth(dateKey: string) {
  const [year, month] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0, 12)).toISOString().slice(0, 10);
}

function dailyBuckets(startDate: string, endDate: string) {
  const buckets: StatisticsBucket[] = [];
  for (
    let dateKey = startDate, index = 0;
    dateKey <= endDate;
    dateKey = addDays(dateKey, 1), index += 1
  ) {
    buckets.push({
      key: dateKey,
      label: dailyLabelFormatter.format(utcDate(dateKey)),
      showLabel: index % 5 === 0,
      startDate: dateKey,
      endDate: dateKey,
      workSeconds: 0,
      completedTaskCount: 0,
    });
  }
  return buckets;
}

function monthlyBuckets(startDate: string, endDate: string) {
  const buckets: StatisticsBucket[] = [];
  for (
    let monthKey = `${startDate.slice(0, 7)}-01`, index = 0;
    monthKey <= endDate;
    monthKey = addMonths(monthKey, 1), index += 1
  ) {
    buckets.push({
      key: monthKey.slice(0, 7),
      label: monthlyLabelFormatter.format(utcDate(monthKey)),
      showLabel: index % 3 === 0,
      startDate: monthKey,
      endDate: endOfMonth(monthKey),
      workSeconds: 0,
      completedTaskCount: 0,
    });
  }
  return buckets;
}

function rangeStart(today: string, range: StatisticsRangeKey) {
  if (range === "7d") return addDays(today, -6);
  if (range === "30d") return addDays(today, -29);
  return addMonths(today, -11);
}

function chartBucketKey(range: StatisticsRangeKey, localDate: string) {
  return range === "1y" ? localDate.slice(0, 7) : localDate;
}

function within(date: string, start: string, end: string) {
  return date >= start && date <= end;
}

function buildPeriod(
  range: StatisticsRangeKey,
  today: string,
  input: StatisticsEventInput,
  timezone: string,
): StatisticsPeriod {
  const startDate = rangeStart(today, range);
  const buckets =
    range === "1y"
      ? monthlyBuckets(startDate, today)
      : dailyBuckets(startDate, today);
  const bucketMap = new Map(buckets.map((bucket) => [bucket.key, bucket]));

  const sessions = input.sessions
    .map<StatisticsSessionEvent>((session) => ({
      ...session,
      finishedAt: new Date(session.finishedAt).toISOString(),
      localDate: localDateKey(session.finishedAt, timezone),
    }))
    .filter((session) => within(session.localDate, startDate, today))
    .sort((left, right) => right.finishedAt.localeCompare(left.finishedAt));

  const completedTasks = input.completedTasks
    .map<StatisticsCompletedTaskEvent>((task) => ({
      ...task,
      completedAt: new Date(task.completedAt).toISOString(),
      localDate: localDateKey(task.completedAt, timezone),
    }))
    .filter((task) => within(task.localDate, startDate, today))
    .sort((left, right) => right.completedAt.localeCompare(left.completedAt));

  for (const session of sessions) {
    const bucket = bucketMap.get(chartBucketKey(range, session.localDate));
    if (bucket) bucket.workSeconds += Math.max(0, session.durationSeconds);
  }
  for (const task of completedTasks) {
    const bucket = bucketMap.get(chartBucketKey(range, task.localDate));
    if (bucket) bucket.completedTaskCount += 1;
  }

  const totalWorkSeconds = sessions.reduce(
    (total, session) => total + Math.max(0, session.durationSeconds),
    0,
  );
  return {
    key: range,
    label: statisticsRangeLabels[range],
    startDate,
    endDate: today,
    totalWorkSeconds,
    sessionCount: sessions.length,
    completedTaskCount: completedTasks.length,
    activeDayCount: new Set(sessions.map((session) => session.localDate)).size,
    averageSessionSeconds:
      sessions.length === 0
        ? 0
        : Math.round(totalWorkSeconds / sessions.length),
    buckets,
    sessions,
    completedTasks,
  };
}

export function buildStatisticsPeriods(
  input: StatisticsEventInput,
  options: { timezone: string; now?: Date },
) {
  const now = options.now ?? new Date();
  const today = localDateKey(now, options.timezone);
  return Object.fromEntries(
    statisticsRangeKeys.map((range) => [
      range,
      buildPeriod(range, today, input, options.timezone),
    ]),
  ) as Record<StatisticsRangeKey, StatisticsPeriod>;
}
