import { z } from "zod";

export const taskCalendarSyncRequest = z
  .object({
    expectedVersion: z.number().int().positive(),
  })
  .strict();

export const calendarTaskSyncDestination = z
  .object({
    expectedVersion: z.number().int().positive(),
    destinationSourceId: z.uuid().nullable(),
  })
  .strict();

export const taskCalendarSyncStates = [
  "synced",
  "pending",
  "needs_reauth",
  "error",
] as const;

export type TaskCalendarSyncState = (typeof taskCalendarSyncStates)[number];

export type TaskCalendarSyncView = {
  sourceId: string;
  externalEventId: string | null;
  externalEventUrl: string | null;
  status: TaskCalendarSyncState;
  syncedTaskVersion: number;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  errorCode: string | null;
};

export type TaskCalendarReadiness = {
  state:
    | "ready"
    | "disabled"
    | "configuration_required"
    | "not_connected"
    | "needs_reauth"
    | "needs_destination";
  destinationSourceId: string | null;
  destinationName: string | null;
  message: string;
};
