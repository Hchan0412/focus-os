import type { SupabaseClient } from "@supabase/supabase-js";
import { getGoogleCalendarStatus } from "./google-calendar-service";
import type {
  CalendarBusyRequest,
  CalendarBusyResult,
  CalendarProvider,
  CalendarProviderContext,
  CalendarSourceSummary,
} from "./provider";

export class GoogleCalendarProvider implements CalendarProvider {
  readonly id = "google" as const;

  constructor(private readonly client: SupabaseClient) {}

  async listSources(
    _context: CalendarProviderContext,
  ): Promise<CalendarSourceSummary[]> {
    const status = await getGoogleCalendarStatus(this.client);
    return status.sources.map((source) => ({
      id: source.id,
      name: source.displayName,
      timezone: source.timezone,
      selected: source.selected,
      accessRole: source.accessRole,
    }));
  }

  async getBusyIntervals(
    _context: CalendarProviderContext,
    request: CalendarBusyRequest,
  ): Promise<CalendarBusyResult> {
    const status = await getGoogleCalendarStatus(this.client);
    const sourceById = new Map(
      status.sources.map((source) => [source.id, source]),
    );
    const selectedIds = new Set(
      request.sourceIds.filter((id) => sourceById.get(id)?.selected),
    );
    const { data, error } = await this.client
      .from("calendar_busy_intervals")
      .select("source_id, starts_at, ends_at")
      .gt("ends_at", request.from)
      .lt("starts_at", request.to)
      .order("starts_at", { ascending: true })
      .limit(5_000);
    if (error) throw error;
    const intervals = (data ?? [])
      .filter((row) => selectedIds.has(row.source_id))
      .map((row) => ({
        sourceId: row.source_id,
        start: row.starts_at,
        end: row.ends_at,
      }));
    const failures = [...selectedIds].flatMap((sourceId) => {
      const source = sourceById.get(sourceId);
      return source && source.status !== "healthy"
        ? [
            {
              sourceId,
              reasons: [source.errorCode ?? source.status],
            },
          ]
        : [];
    });
    return {
      provider: "google",
      intervals,
      failures,
      coverageStart: status.coverageStart ?? request.from,
      coverageEnd: status.coverageEnd ?? request.to,
      generatedAt: new Date().toISOString(),
      lastSuccessAt: status.lastSuccessAt,
      status:
        status.state === "reauthorization_required"
          ? "reauthorization_required"
          : failures.length > 0
            ? "incomplete"
            : status.stale
              ? "stale"
              : "healthy",
      confidence: status.coverageIncomplete ? "estimated" : "confirmed",
    };
  }
}
