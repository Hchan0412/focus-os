import { z } from "zod";

export const calendarSourceSelection = z
  .object({
    expectedVersion: z.number().int().positive(),
    selectedSourceIds: z
      .array(z.uuid())
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length, "日曆來源不可重複"),
  })
  .strict();

export const calendarSyncRequest = z
  .object({
    trigger: z.enum(["daily_open", "manual", "on_demand"]).default("manual"),
  })
  .strict();

export const calendarConnectRequest = z
  .object({
    returnTo: z.enum(["settings", "onboarding"]).default("settings"),
  })
  .strict();

export const calendarSyncStates = [
  "disabled",
  "configuration_required",
  "not_connected",
  "needs_sources",
  "syncing",
  "ready",
  "stale",
  "incomplete",
  "reauthorization_required",
  "error",
] as const;

export type CalendarSyncState = (typeof calendarSyncStates)[number];

export type CalendarSourceView = {
  id: string;
  externalCalendarId: string;
  displayName: string;
  timezone: string | null;
  accessRole: string | null;
  selected: boolean;
  status: "healthy" | "stale" | "error";
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  coverageStart: string | null;
  coverageEnd: string | null;
  errorCode: string | null;
};

export type CalendarStatusView = {
  provider: "google";
  enabled: boolean;
  configured: boolean;
  state: CalendarSyncState;
  connectionId: string | null;
  connectionVersion: number | null;
  reauthorizationRequired: boolean;
  syncing: boolean;
  stale: boolean;
  coverageIncomplete: boolean;
  lastSuccessAt: string | null;
  lastAttemptAt: string | null;
  coverageStart: string | null;
  coverageEnd: string | null;
  selectedSourceCount: number;
  eventWriteAuthorized: boolean;
  taskSyncSourceId: string | null;
  taskSyncSourceName: string | null;
  sources: CalendarSourceView[];
  latestRun: {
    id: string;
    status: "running" | "completed" | "partial" | "failed";
    startedAt: string;
    completedAt: string | null;
    failureCount: number;
    errorCode: string | null;
  } | null;
};
