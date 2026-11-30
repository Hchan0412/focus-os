export type CalendarProviderId = "google" | "shortcuts" | "caldav";

export type CalendarSourceSummary = {
  id: string;
  name: string;
  timezone: string | null;
  selected: boolean;
  accessRole: string | null;
};

export type CalendarBusyInterval = {
  sourceId: string;
  start: string;
  end: string;
};

export type CalendarSyncFailure = {
  sourceId: string;
  reasons: string[];
};

export type CalendarSyncStatus =
  | "healthy"
  | "stale"
  | "incomplete"
  | "reauthorization_required"
  | "error";

export type CalendarBusyResult = {
  provider: CalendarProviderId;
  intervals: CalendarBusyInterval[];
  failures: CalendarSyncFailure[];
  coverageStart: string;
  coverageEnd: string;
  generatedAt: string;
  lastSuccessAt: string | null;
  status: CalendarSyncStatus;
  confidence: "confirmed" | "estimated" | "unknown";
};

export type CalendarProviderContext = {
  userId: string;
};

export type CalendarBusyRequest = {
  from: string;
  to: string;
  timezone: string;
  sourceIds: string[];
};

export interface CalendarProvider {
  readonly id: CalendarProviderId;
  listSources(
    context: CalendarProviderContext,
  ): Promise<CalendarSourceSummary[]>;
  getBusyIntervals(
    context: CalendarProviderContext,
    request: CalendarBusyRequest,
  ): Promise<CalendarBusyResult>;
}
