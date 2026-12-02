export const statisticsRangeKeys = ["7d", "30d", "1y"] as const;

export type StatisticsRangeKey = (typeof statisticsRangeKeys)[number];

export const statisticsRangeLabels: Record<StatisticsRangeKey, string> = {
  "7d": "7 天內",
  "30d": "一個月內",
  "1y": "一年內",
};

export type StatisticsSessionEvent = {
  id: string;
  taskTitle: string;
  finishedAt: string;
  localDate: string;
  durationSeconds: number;
  outcome: "completed" | "partially_completed" | "blocked" | "switched";
};

export type StatisticsCompletedTaskEvent = {
  id: string;
  title: string;
  category: string | null;
  completedAt: string;
  localDate: string;
};

export type StatisticsBucket = {
  key: string;
  label: string;
  showLabel: boolean;
  startDate: string;
  endDate: string;
  workSeconds: number;
  completedTaskCount: number;
};

export type StatisticsPeriod = {
  key: StatisticsRangeKey;
  label: string;
  startDate: string;
  endDate: string;
  totalWorkSeconds: number;
  sessionCount: number;
  completedTaskCount: number;
  activeDayCount: number;
  averageSessionSeconds: number;
  buckets: StatisticsBucket[];
  sessions: StatisticsSessionEvent[];
  completedTasks: StatisticsCompletedTaskEvent[];
};

export type StatisticsView = {
  timezone: string;
  generatedAt: string;
  periods: Record<StatisticsRangeKey, StatisticsPeriod>;
};

export type StatisticsEventInput = {
  sessions: Array<{
    id: string;
    taskTitle: string;
    finishedAt: string;
    durationSeconds: number;
    outcome: StatisticsSessionEvent["outcome"];
  }>;
  completedTasks: Array<{
    id: string;
    title: string;
    category: string | null;
    completedAt: string;
  }>;
};
