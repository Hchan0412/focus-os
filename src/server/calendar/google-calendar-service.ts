import { createHash, randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type {
  CalendarSourceView,
  CalendarStatusView,
  CalendarSyncState,
} from "@/contracts/calendar-integration";
import type {
  TaskCalendarReadiness,
  TaskCalendarSyncView,
} from "@/contracts/task-calendar-sync";
import {
  formatDateInTimeZone,
  localDateTimeToIso,
  type TimedInterval,
} from "@/domain/availability";
import { RequestProblem } from "@/lib/api/request";
import {
  databaseProblem,
  requireSuccessfulMutation,
} from "@/server/repositories/mutations";
import { taskDto } from "@/server/repositories/rows";
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  exchangeGoogleAuthorizationCode,
  GOOGLE_CALENDAR_EVENTS_SCOPE,
  GoogleCalendarError,
  type GoogleCalendarEventInput,
  type GoogleCalendarSummary,
  type GoogleOAuthConfig,
  type GoogleToken,
  googleOAuthConfig,
  insertGoogleCalendarEvent,
  listGoogleCalendars,
  normalizeGoogleFreeBusy,
  queryGoogleFreeBusy,
  refreshGoogleAccessToken,
  revokeGoogleToken,
  updateGoogleCalendarEvent,
} from "./google-calendar";
import {
  googleTokenEncryptionAvailable,
  openGoogleSecret,
  type SealedGoogleSecret,
  sealGoogleSecret,
} from "./google-token-vault";

type DatabaseRow = Record<string, unknown>;

type ConnectionRow = {
  id: string;
  version: number;
  status: "connected" | "reauthorization_required" | "revoked";
  token_ciphertext: string;
  token_iv: string;
  token_tag: string;
  key_version: string;
  granted_scopes: string[];
  last_refreshed_at: string | null;
  task_sync_source_id: string | null;
};

type SourceRow = {
  id: string;
  external_calendar_id: string;
  display_name: string;
  timezone: string | null;
  access_role: string | null;
  is_selected: boolean;
  status: "healthy" | "stale" | "error";
  last_success_at: string | null;
  last_attempt_at: string | null;
  coverage_start: string | null;
  coverage_end: string | null;
  error_code: string | null;
};

type SyncResultRow = {
  sourceId: string;
  status: "success" | "failure";
  intervals: Array<{ start: string; end: string }>;
  errorCode: string | null;
};

type SourceCatalogEntry = {
  externalCalendarId: string;
  displayName: string;
  timezone: string | null;
  accessRole: string | null;
  selected: boolean;
};

const accessTokenStore = globalThis as typeof globalThis & {
  __focusGoogleAccessTokens?: Map<string, Promise<GoogleToken>>;
  __focusGoogleCalendarSyncs?: Map<string, Promise<SyncOutcome>>;
  __focusTaskCalendarSyncs?: Map<string, Promise<TaskCalendarSyncResult>>;
};
const accessTokens = accessTokenStore.__focusGoogleAccessTokens ?? new Map();
const activeSyncs = accessTokenStore.__focusGoogleCalendarSyncs ?? new Map();
const activeTaskSyncs = accessTokenStore.__focusTaskCalendarSyncs ?? new Map();
accessTokenStore.__focusGoogleAccessTokens = accessTokens;
accessTokenStore.__focusGoogleCalendarSyncs = activeSyncs;
accessTokenStore.__focusTaskCalendarSyncs = activeTaskSyncs;

export type CalendarSnapshotData = {
  status: CalendarStatusView;
  busyIntervals: TimedInterval[];
};

export type SyncOutcome = {
  state: CalendarSyncState;
  alreadyRunning: boolean;
  status: CalendarStatusView;
  successCount: number;
  failureCount: number;
};

export type TaskCalendarSyncResult = {
  synced: boolean;
  message: string;
  task: ReturnType<typeof taskDto>;
  calendarSync: TaskCalendarSyncView;
};

export function googleCalendarSyncEnabled(
  env: Record<string, string | undefined> = process.env,
) {
  return env.GOOGLE_CALENDAR_SYNC_ENABLED === "true";
}

export function googleCalendarConfigured(
  env: Record<string, string | undefined> = process.env,
) {
  return Boolean(googleOAuthConfig(env) && googleTokenEncryptionAvailable());
}

function value<T>(row: DatabaseRow, key: string) {
  return row[key] as T;
}

function sealedFromRow(
  row: Pick<
    ConnectionRow,
    "token_ciphertext" | "token_iv" | "token_tag" | "key_version"
  >,
): SealedGoogleSecret {
  return {
    ciphertext: row.token_ciphertext,
    iv: row.token_iv,
    tag: row.token_tag,
    keyVersion: row.key_version,
  };
}

function sourceView(row: DatabaseRow): CalendarSourceView {
  return {
    id: value<string>(row, "id"),
    externalCalendarId: value<string>(row, "external_calendar_id"),
    displayName: value<string>(row, "display_name"),
    timezone: value<string | null>(row, "timezone"),
    accessRole: value<string | null>(row, "access_role"),
    selected: value<boolean>(row, "is_selected"),
    status: value<CalendarSourceView["status"]>(row, "status"),
    lastSuccessAt: value<string | null>(row, "last_success_at"),
    lastAttemptAt: value<string | null>(row, "last_attempt_at"),
    coverageStart: value<string | null>(row, "coverage_start"),
    coverageEnd: value<string | null>(row, "coverage_end"),
    errorCode: value<string | null>(row, "error_code"),
  };
}

async function loadConnection(client: SupabaseClient) {
  const { data, error } = await client
    .from("calendar_connections")
    .select("*")
    .eq("provider", "google")
    .maybeSingle();
  if (error) throw databaseProblem(error);
  return data as DatabaseRow | null;
}

async function loadSources(client: SupabaseClient) {
  const { data, error } = await client
    .from("calendar_sources")
    .select("*")
    .eq("provider", "google")
    .order("is_selected", { ascending: false })
    .order("display_name", { ascending: true });
  if (error) throw databaseProblem(error);
  return (data ?? []) as DatabaseRow[];
}

async function loadLatestRun(client: SupabaseClient) {
  const { data, error } = await client
    .from("calendar_sync_runs")
    .select("*")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw databaseProblem(error);
  return data as DatabaseRow | null;
}

function latestTimestamp(values: Array<string | null>) {
  return (
    values
      .filter((entry): entry is string => Boolean(entry))
      .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null
  );
}

function derivedState(input: {
  enabled: boolean;
  configured: boolean;
  connection: DatabaseRow | null;
  sources: CalendarSourceView[];
  latestRun: CalendarStatusView["latestRun"];
  now: Date;
}): CalendarSyncState {
  if (!input.enabled) return "disabled";
  if (!input.configured) return "configuration_required";
  if (!input.connection || input.connection.status === "revoked")
    return "not_connected";
  if (input.connection.status === "reauthorization_required")
    return "reauthorization_required";
  if (input.latestRun?.status === "running") return "syncing";

  const selected = input.sources.filter((source) => source.selected);
  if (selected.length === 0) return "needs_sources";
  if (selected.some((source) => source.status !== "healthy"))
    return selected.some((source) => source.lastSuccessAt)
      ? "incomplete"
      : "error";

  const lastSuccessAt = latestTimestamp(
    selected.map((source) => source.lastSuccessAt),
  );
  if (
    !lastSuccessAt ||
    input.now.getTime() - Date.parse(lastSuccessAt) > 24 * 60 * 60_000
  )
    return "stale";
  return "ready";
}

export async function getGoogleCalendarStatus(
  client: SupabaseClient,
  options: {
    now?: Date;
    enabled?: boolean;
    configured?: boolean;
  } = {},
): Promise<CalendarStatusView> {
  const now = options.now ?? new Date();
  const [connectionRow, sourceRows, latestRunRow] = await Promise.all([
    loadConnection(client),
    loadSources(client),
    loadLatestRun(client),
  ]);
  const sources = sourceRows.map(sourceView);
  const latestRun = latestRunRow
    ? {
        id: value<string>(latestRunRow, "id"),
        status: value<"running" | "completed" | "partial" | "failed">(
          latestRunRow,
          "status",
        ),
        startedAt: value<string>(latestRunRow, "started_at"),
        completedAt: value<string | null>(latestRunRow, "completed_at"),
        failureCount: value<number>(latestRunRow, "failure_count"),
        errorCode: value<string | null>(latestRunRow, "error_code"),
      }
    : null;
  const enabled = options.enabled ?? googleCalendarSyncEnabled();
  const configured = options.configured ?? googleCalendarConfigured();
  const state = derivedState({
    enabled,
    configured,
    connection: connectionRow,
    sources,
    latestRun,
    now,
  });
  const selected = sources.filter((source) => source.selected);
  const taskSyncSourceId = connectionRow
    ? value<string | null>(connectionRow, "task_sync_source_id")
    : null;
  const taskSyncSource = sources.find(
    (source) => source.id === taskSyncSourceId,
  );
  const grantedScopes = connectionRow
    ? value<string[]>(connectionRow, "granted_scopes")
    : [];
  const lastSuccessAt = latestTimestamp(
    selected.map((source) => source.lastSuccessAt),
  );
  const coverageStart =
    selected
      .map((source) => source.coverageStart)
      .filter((entry): entry is string => Boolean(entry))
      .sort()[0] ?? null;
  const coverageEnd =
    selected
      .map((source) => source.coverageEnd)
      .filter((entry): entry is string => Boolean(entry))
      .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null;
  return {
    provider: "google",
    enabled,
    configured,
    state,
    connectionId: connectionRow ? value<string>(connectionRow, "id") : null,
    connectionVersion: connectionRow
      ? value<number>(connectionRow, "version")
      : null,
    reauthorizationRequired:
      state === "reauthorization_required" ||
      connectionRow?.status === "reauthorization_required",
    syncing: state === "syncing",
    stale: state === "stale" || state === "incomplete",
    coverageIncomplete: state === "incomplete",
    lastSuccessAt,
    lastAttemptAt: latestTimestamp(
      sources.map((source) => source.lastAttemptAt),
    ),
    coverageStart,
    coverageEnd,
    selectedSourceCount: selected.length,
    eventWriteAuthorized:
      connectionRow?.status === "connected" &&
      grantedScopes.includes(GOOGLE_CALENDAR_EVENTS_SCOPE),
    taskSyncSourceId,
    taskSyncSourceName: taskSyncSource?.displayName ?? null,
    sources,
    latestRun,
  };
}

function stateHash(state: string) {
  return createHash("sha256").update(state).digest("hex");
}

export async function beginGoogleCalendarConnection(
  client: SupabaseClient,
  userId: string,
  returnTo: "settings" | "onboarding" = "settings",
) {
  const config = googleOAuthConfig();
  const encryptionAvailable = googleTokenEncryptionAvailable();
  if (!googleCalendarSyncEnabled() || !config || !encryptionAvailable)
    throw new RequestProblem(
      503,
      "CALENDAR_CONFIGURATION_REQUIRED",
      "Google Calendar 尚未完成伺服器設定",
    );

  const nonce = randomBytes(32).toString("base64url");
  const pkce = createPkcePair((size) => randomBytes(size));
  const sealedVerifier = sealGoogleSecret(pkce.verifier);
  if (!sealedVerifier)
    throw new RequestProblem(
      503,
      "CALENDAR_CONFIGURATION_REQUIRED",
      "Google token 加密功能未就緒",
    );
  const state = [
    nonce,
    sealedVerifier.iv,
    sealedVerifier.ciphertext,
    sealedVerifier.tag,
    returnTo,
  ].join(".");
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
  const { error } = await client.rpc("begin_google_oauth_state", {
    p_state_hash: stateHash(state),
    p_user_id: userId,
    p_verifier_ciphertext: sealedVerifier.ciphertext,
    p_verifier_iv: sealedVerifier.iv,
    p_verifier_tag: sealedVerifier.tag,
    p_key_version: sealedVerifier.keyVersion,
    p_expires_at: expiresAt,
  });
  if (error) throw databaseProblem(error);
  return {
    authorizationUrl: buildGoogleAuthorizationUrl(
      config,
      state,
      pkce.challenge,
    ).toString(),
    expiresAt,
  };
}

type CalendarReturnTo = "settings" | "onboarding";

function parseOAuthState(
  state: string,
): { verifier: string; returnTo: CalendarReturnTo } | null {
  const [nonce, iv, ciphertext, tag, returnValue] = state.split(".");
  if (!nonce || nonce.length < 32 || !iv || !ciphertext || !tag) return null;
  const verifier = openGoogleSecret({
    ciphertext,
    iv,
    tag,
    keyVersion: "v1",
  });
  return verifier
    ? {
        verifier,
        returnTo:
          returnValue === "onboarding"
            ? ("onboarding" as const)
            : ("settings" as const),
      }
    : null;
}

function anonymousCalendarClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function sourceCatalog(
  calendars: GoogleCalendarSummary[],
): SourceCatalogEntry[] {
  return calendars.slice(0, 500).map((calendar) => ({
    externalCalendarId: calendar.id,
    displayName: calendar.name,
    timezone: calendar.timezone,
    accessRole: calendar.accessRole,
    selected: false,
  }));
}

function callbackRedirect(status: string, returnTo: CalendarReturnTo) {
  if (returnTo === "onboarding")
    return `/onboarding/calendar?calendar=${encodeURIComponent(status)}#google-calendar`;
  return `/settings?calendar=${encodeURIComponent(status)}#google-calendar`;
}

export async function completeGoogleCalendarConnection(formData: FormData) {
  const state = formData.get("state");
  const code = formData.get("code");
  const denied = formData.get("error");
  if (denied) return callbackRedirect("authorization_denied", "settings");
  if (typeof state !== "string" || typeof code !== "string" || !code)
    return callbackRedirect("invalid_callback", "settings");

  const parsedState = parseOAuthState(state);
  const config = googleOAuthConfig();
  const client = anonymousCalendarClient();
  if (!parsedState || !config || !client || !googleTokenEncryptionAvailable())
    return callbackRedirect(
      "configuration_required",
      parsedState?.returnTo ?? "settings",
    );
  const returnTo = parsedState.returnTo;

  try {
    const token = await exchangeGoogleAuthorizationCode(
      config,
      { code, codeVerifier: parsedState.verifier },
      timedFetch(),
    );
    const calendars = await listGoogleCalendars(
      token.accessToken,
      timedFetch(),
    );
    const sealedRefresh = sealGoogleSecret(token.refreshToken ?? "");
    if (!sealedRefresh)
      return callbackRedirect("configuration_required", returnTo);
    const { data, error } = await client.rpc(
      "complete_google_oauth_connection",
      {
        p_state_hash: stateHash(state),
        p_token_ciphertext: sealedRefresh.ciphertext,
        p_token_iv: sealedRefresh.iv,
        p_token_tag: sealedRefresh.tag,
        p_key_version: sealedRefresh.keyVersion,
        p_granted_scopes: token.scope.split(/\s+/).filter(Boolean),
        p_sources: sourceCatalog(calendars),
      },
    );
    if (error) throw error;
    if (typeof data?.connectionId === "string")
      accessTokens.delete(data.connectionId);
    return callbackRedirect("connected", returnTo);
  } catch (error) {
    if (
      error instanceof GoogleCalendarError &&
      error.code === "authorization_denied"
    )
      return callbackRedirect("authorization_denied", returnTo);
    return callbackRedirect("oauth_failed", returnTo);
  }
}

function timedFetch(timeoutMs = 8_000) {
  return (input: string | URL | Request, init?: RequestInit) =>
    fetch(input, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
}

async function accessTokenForConnection(
  client: SupabaseClient,
  config: GoogleOAuthConfig,
  connection: ConnectionRow,
) {
  const existing = accessTokens.get(connection.id);
  if (existing) return existing;

  const promise = (async () => {
    const refreshToken = openGoogleSecret(sealedFromRow(connection));
    if (!refreshToken)
      throw new GoogleCalendarError(
        "configuration",
        "伺服器無法解密 Google refresh token，請重新連接。",
      );
    const token = await refreshGoogleAccessToken(
      config,
      refreshToken,
      timedFetch(),
    );
    if (token.refreshToken && token.refreshToken !== refreshToken) {
      const sealedRefresh = sealGoogleSecret(token.refreshToken);
      if (!sealedRefresh)
        throw new GoogleCalendarError(
          "configuration",
          "伺服器無法加密輪替後的 Google refresh token，請重新連接。",
        );
      const rotate = (expectedVersion: number) =>
        client.rpc("rotate_google_calendar_refresh_token", {
          p_connection_id: connection.id,
          p_expected_version: expectedVersion,
          p_token_ciphertext: sealedRefresh.ciphertext,
          p_token_iv: sealedRefresh.iv,
          p_token_tag: sealedRefresh.tag,
          p_key_version: sealedRefresh.keyVersion,
        });
      let { data, error } = await rotate(connection.version);
      if (error) throw databaseProblem(error);
      let response = data as { ok?: boolean; code?: string };
      if (response.ok === false && response.code === "VERSION_CONFLICT") {
        const latest = (await loadConnection(client)) as ConnectionRow | null;
        if (
          latest?.id === connection.id &&
          latest.token_ciphertext === connection.token_ciphertext
        ) {
          const retry = await rotate(latest.version);
          if (retry.error) throw databaseProblem(retry.error);
          data = retry.data;
          response = data as { ok?: boolean; code?: string };
        }
      }
      if (response.ok === false && response.code !== "VERSION_CONFLICT")
        throw databaseProblem({
          code: "P0001",
          message: response.code ?? "TOKEN_ROTATION_FAILED",
        });
    }
    return token;
  })();
  accessTokens.set(connection.id, promise);
  try {
    const token = await promise;
    if (Date.parse(token.expiresAt) <= Date.now() + 60_000)
      accessTokens.delete(connection.id);
    return token;
  } catch (error) {
    accessTokens.delete(connection.id);
    throw error;
  }
}

export async function refreshGoogleCalendarSourceCatalog(
  client: SupabaseClient,
) {
  const connectionRow = await loadConnection(client);
  const config = googleOAuthConfig();
  if (connectionRow?.status !== "connected" || !config)
    throw new RequestProblem(409, "NOT_CONNECTED", "請先連接 Google Calendar");
  try {
    const token = await accessTokenForConnection(
      client,
      config,
      connectionRow as ConnectionRow,
    );
    const calendars = await listGoogleCalendars(
      token.accessToken,
      timedFetch(),
    );
    const { error } = await client.rpc("cache_google_calendar_sources", {
      p_connection_id: value<string>(connectionRow, "id"),
      p_sources: sourceCatalog(calendars),
    });
    if (error) throw databaseProblem(error);
    return getGoogleCalendarStatus(client);
  } catch (error) {
    if (
      error instanceof GoogleCalendarError &&
      error.code === "authorization_denied"
    ) {
      accessTokens.delete(value<string>(connectionRow, "id"));
      const { error: markError } = await client.rpc(
        "mark_google_calendar_reauth_required",
      );
      if (markError) throw databaseProblem(markError);
      throw new RequestProblem(
        409,
        "GOOGLE_REAUTHORIZATION_REQUIRED",
        "Google 授權已失效，請重新連接",
      );
    }
    throw error;
  }
}

export async function updateGoogleCalendarSources(
  client: SupabaseClient,
  input: {
    connectionId: string;
    expectedVersion: number;
    selectedSourceIds: string[];
    mutationId: string;
    requestHash: string;
  },
) {
  const response = await client.rpc(
    "update_google_calendar_sources_versioned",
    {
      p_connection_id: input.connectionId,
      p_selected_source_ids: input.selectedSourceIds,
      p_expected_version: input.expectedVersion,
      p_mutation_id: input.mutationId,
      p_request_hash: input.requestHash,
    },
  );
  if (response.error) throw databaseProblem(response.error);
  requireSuccessfulMutation(response.data as Record<string, unknown>);
  return getGoogleCalendarStatus(client);
}

export async function updateGoogleTaskCalendarDestination(
  client: SupabaseClient,
  input: {
    connectionId: string;
    expectedVersion: number;
    destinationSourceId: string | null;
    mutationId: string;
    requestHash: string;
  },
) {
  const response = await client.rpc("set_google_task_calendar_destination", {
    p_connection_id: input.connectionId,
    p_destination_source_id: input.destinationSourceId,
    p_expected_version: input.expectedVersion,
    p_mutation_id: input.mutationId,
    p_request_hash: input.requestHash,
  });
  if (response.error) throw databaseProblem(response.error);
  requireSuccessfulMutation(response.data as Record<string, unknown>);
  return getGoogleCalendarStatus(client);
}

async function completeFailedRun(
  client: SupabaseClient,
  runId: string,
  sources: SourceRow[],
  errorCode: string,
) {
  const { error } = await client.rpc("complete_calendar_sync", {
    p_run_id: runId,
    p_status: "failed",
    p_error_code: errorCode,
    p_source_results: sources.map((source) => ({
      sourceId: source.id,
      status: "failure",
      intervals: [],
      errorCode,
    })),
  });
  if (error) throw databaseProblem(error);
}

function failureCode(error: unknown) {
  if (error instanceof GoogleCalendarError) {
    if (error.code === "authorization_denied") return "authorization_denied";
    if (error.status === 429) return "rate_limited";
    if (error.status && error.status >= 500) return "google_unavailable";
    return error.code;
  }
  if (error instanceof DOMException && error.name === "TimeoutError")
    return "timeout";
  return "calendar_sync_failed";
}

async function runGoogleCalendarSync(
  client: SupabaseClient,
  options: { timezone: string; now?: Date },
): Promise<SyncOutcome> {
  const now = options.now ?? new Date();
  const localDate = formatDateInTimeZone(now, options.timezone);
  const coverageStart =
    localDateTimeToIso(localDate, "00:00", options.timezone) ??
    now.toISOString();
  const coverageEnd =
    localDateTimeToIso(
      new Date(Date.parse(coverageStart) + 14 * 86_400_000)
        .toISOString()
        .slice(0, 10),
      "00:00",
      options.timezone,
    ) ?? new Date(Date.parse(coverageStart) + 14 * 86_400_000).toISOString();
  const config = googleOAuthConfig();
  const connectionRow = await loadConnection(client);
  if (connectionRow?.status !== "connected" || !config)
    throw new RequestProblem(409, "NOT_CONNECTED", "請先連接 Google Calendar");
  const sourceRows = (await loadSources(client))
    .map((row) => ({
      ...(row as unknown as SourceRow),
    }))
    .filter((source) => source.is_selected);
  if (sourceRows.length === 0)
    throw new RequestProblem(
      422,
      "CALENDAR_SOURCE_REQUIRED",
      "請至少選擇一個 Google 日曆",
    );

  const begin = await client.rpc("begin_calendar_sync", {
    p_coverage_start: coverageStart,
    p_coverage_end: coverageEnd,
  });
  if (begin.error) throw databaseProblem(begin.error);
  const beginData = begin.data as Record<string, unknown>;
  if (beginData.ok === false)
    throw new RequestProblem(
      409,
      String(beginData.code ?? "SYNC_FAILED"),
      "目前無法開始日曆同步",
    );
  if (beginData.started !== true) {
    return {
      state: "syncing",
      alreadyRunning: true,
      status: await getGoogleCalendarStatus(client, { now }),
      successCount: 0,
      failureCount: 0,
    };
  }
  const runId = String(beginData.runId);

  let accessToken: GoogleToken;
  try {
    accessToken = await accessTokenForConnection(
      client,
      config,
      connectionRow as ConnectionRow,
    );
  } catch (error) {
    const code = failureCode(error);
    if (code === "authorization_denied") {
      const { error: markError } = await client.rpc(
        "mark_google_calendar_reauth_required",
      );
      if (markError) throw databaseProblem(markError);
    }
    await completeFailedRun(client, runId, sourceRows, code);
    return {
      state:
        code === "authorization_denied" ? "reauthorization_required" : "error",
      alreadyRunning: false,
      status: await getGoogleCalendarStatus(client, { now }),
      successCount: 0,
      failureCount: sourceRows.length,
    };
  }

  const results: SyncResultRow[] = [];
  for (let offset = 0; offset < sourceRows.length; offset += 50) {
    const batch = sourceRows.slice(offset, offset + 50);
    try {
      const response = await queryGoogleFreeBusy(
        accessToken.accessToken,
        {
          timeMin: coverageStart,
          timeMax: coverageEnd,
          timeZone: options.timezone,
          calendarIds: batch.map((source) => source.external_calendar_id),
        },
        timedFetch(),
      );
      const normalized = normalizeGoogleFreeBusy(
        response,
        batch.map((source) => source.external_calendar_id),
      );
      const intervalsByExternalId = new Map<
        string,
        Array<{ start: string; end: string }>
      >();
      for (const interval of normalized.intervals) {
        const values = intervalsByExternalId.get(interval.calendarId) ?? [];
        values.push({ start: interval.start, end: interval.end });
        intervalsByExternalId.set(interval.calendarId, values);
      }
      const failed = new Map(
        normalized.failures.map((failure) => [
          failure.calendarId,
          failure.reasons[0] ?? "google_calendar_error",
        ]),
      );
      for (const source of batch) {
        results.push({
          sourceId: source.id,
          status: failed.has(source.external_calendar_id)
            ? "failure"
            : "success",
          intervals:
            intervalsByExternalId.get(source.external_calendar_id) ?? [],
          errorCode: failed.get(source.external_calendar_id) ?? null,
        });
      }
    } catch (error) {
      const code = failureCode(error);
      for (const source of batch)
        results.push({
          sourceId: source.id,
          status: "failure",
          intervals: [],
          errorCode: code,
        });
    }
  }

  const successCount = results.filter(
    (result) => result.status === "success",
  ).length;
  const failureCount = results.length - successCount;
  const runStatus =
    successCount === 0 ? "failed" : failureCount > 0 ? "partial" : "completed";
  const authFailure = results.some(
    (result) => result.errorCode === "authorization_denied",
  );
  if (authFailure) {
    accessTokens.delete(value<string>(connectionRow, "id"));
    const { error } = await client.rpc("mark_google_calendar_reauth_required");
    if (error) throw databaseProblem(error);
  }
  const completed = await client.rpc("complete_calendar_sync", {
    p_run_id: runId,
    p_status: runStatus,
    p_error_code:
      failureCount > 0
        ? (results.find((result) => result.errorCode)?.errorCode ??
          "partial_failure")
        : null,
    p_source_results: results,
  });
  if (completed.error) throw databaseProblem(completed.error);
  const status = await getGoogleCalendarStatus(client, { now });
  return {
    state: status.state,
    alreadyRunning: false,
    status,
    successCount,
    failureCount,
  };
}

export async function syncGoogleCalendar(
  client: SupabaseClient,
  options: {
    userId: string;
    timezone: string;
    now?: Date;
    trigger?: "daily_open" | "manual" | "on_demand";
  },
) {
  const key = `${options.userId}:${formatDateInTimeZone(
    options.now ?? new Date(),
    options.timezone,
  )}`;
  const current = activeSyncs.get(key);
  if (current) {
    const outcome = await current;
    return { ...outcome, alreadyRunning: true };
  }
  const promise = runGoogleCalendarSync(client, options);
  activeSyncs.set(key, promise);
  try {
    return await promise;
  } finally {
    activeSyncs.delete(key);
  }
}

export async function ensureDailyGoogleCalendarSync(
  client: SupabaseClient,
  options: { userId?: string; timezone: string; now?: Date },
) {
  const now = options.now ?? new Date();
  const userId =
    options.userId ?? (await client.auth.getUser()).data.user?.id ?? null;
  if (!userId) return getGoogleCalendarStatus(client, { now });
  const status = await getGoogleCalendarStatus(client, { now });
  if (
    status.state === "disabled" ||
    status.state === "configuration_required" ||
    status.state === "not_connected" ||
    status.state === "reauthorization_required" ||
    status.selectedSourceCount === 0
  )
    return status;

  const localDate = formatDateInTimeZone(now, options.timezone);
  const lastSuccessDate = status.lastSuccessAt
    ? formatDateInTimeZone(new Date(status.lastSuccessAt), options.timezone)
    : null;
  if (lastSuccessDate === localDate) return status;
  if (
    status.latestRun &&
    formatDateInTimeZone(
      new Date(status.latestRun.startedAt),
      options.timezone,
    ) === localDate &&
    now.getTime() - Date.parse(status.latestRun.startedAt) < 10 * 60_000
  )
    return status;

  try {
    return (
      await syncGoogleCalendar(client, {
        ...options,
        userId,
        trigger: "daily_open",
      })
    ).status;
  } catch {
    return getGoogleCalendarStatus(client, { now });
  }
}

export async function calendarSnapshotData(
  client: SupabaseClient,
  options: { now: Date; coverageEnd: string },
): Promise<CalendarSnapshotData> {
  const status = await getGoogleCalendarStatus(client, { now: options.now });
  if (status.selectedSourceCount === 0 || status.state === "disabled")
    return { status, busyIntervals: [] };
  const { data, error } = await client
    .from("calendar_busy_intervals")
    .select("starts_at, ends_at")
    .gt("ends_at", options.now.toISOString())
    .lt("starts_at", options.coverageEnd)
    .order("starts_at", { ascending: true })
    .limit(5_000);
  if (error) throw databaseProblem(error);
  return {
    status,
    busyIntervals: (data ?? []).map((row) => ({
      startsAt: value<string>(row, "starts_at"),
      endsAt: value<string>(row, "ends_at"),
    })),
  };
}

export async function disconnectGoogleCalendar(
  client: SupabaseClient,
  options: { failOnRevocationError?: boolean } = {},
) {
  const connection = (await loadConnection(client)) as ConnectionRow | null;
  if (!connection)
    throw new RequestProblem(404, "NOT_FOUND", "找不到 Google Calendar 連接");
  const refreshToken = openGoogleSecret(sealedFromRow(connection));
  if (refreshToken) {
    try {
      await revokeGoogleToken(refreshToken, timedFetch());
    } catch {
      // Local credentials are cleared even when Google revoke is temporarily unavailable.
      if (options.failOnRevocationError)
        throw new RequestProblem(
          503,
          "GOOGLE_REVOCATION_FAILED",
          "Google 授權暫時未能撤銷；為避免遺失最後的有效憑證，帳戶尚未刪除。",
        );
    }
  } else if (options.failOnRevocationError) {
    throw new RequestProblem(
      503,
      "GOOGLE_REVOCATION_FAILED",
      "伺服器無法解密 Google 憑證，未能安全撤銷授權。",
    );
  }
  accessTokens.delete(connection.id);
  const { data, error } = await client.rpc("revoke_google_calendar_connection");
  if (error) throw databaseProblem(error);
  const response = data as Record<string, unknown>;
  if (response.ok === false)
    throw new RequestProblem(404, "NOT_FOUND", "找不到 Google Calendar 連接");
  return getGoogleCalendarStatus(client);
}

export function taskCalendarReadiness(
  status: CalendarStatusView,
): TaskCalendarReadiness {
  if (!status.enabled)
    return {
      state: "disabled",
      destinationSourceId: null,
      destinationName: null,
      message: "Google Calendar 任務同步尚未啟用。",
    };
  if (!status.configured)
    return {
      state: "configuration_required",
      destinationSourceId: null,
      destinationName: null,
      message: "Google Calendar 伺服器設定尚未完成。",
    };
  if (!status.connectionId || status.state === "not_connected")
    return {
      state: "not_connected",
      destinationSourceId: null,
      destinationName: null,
      message: "請先在設定頁連接 Google Calendar。",
    };
  if (status.reauthorizationRequired)
    return {
      state: "needs_reauth",
      destinationSourceId: status.taskSyncSourceId,
      destinationName: status.taskSyncSourceName,
      message: "Google 授權已失效，請在設定頁重新連接。",
    };
  if (!status.eventWriteAuthorized)
    return {
      state: "needs_reauth",
      destinationSourceId: status.taskSyncSourceId,
      destinationName: status.taskSyncSourceName,
      message: "目前只有日曆讀取權限；請在設定頁重新授權任務同步。",
    };
  if (!status.taskSyncSourceId)
    return {
      state: "needs_destination",
      destinationSourceId: null,
      destinationName: null,
      message: "請在設定頁選擇任務要寫入的 Google 日曆。",
    };
  return {
    state: "ready",
    destinationSourceId: status.taskSyncSourceId,
    destinationName: status.taskSyncSourceName,
    message: `任務會同步到「${status.taskSyncSourceName ?? "所選日曆"}」。`,
  };
}

export async function getGoogleTaskCalendarReadiness(client: SupabaseClient) {
  return taskCalendarReadiness(await getGoogleCalendarStatus(client));
}

function taskCalendarEventInput(
  task: Record<string, unknown>,
  timezone: string,
): GoogleCalendarEventInput {
  return {
    title: value<string>(task, "title"),
    description: value<string | null>(task, "description"),
    status: value<string>(task, "status"),
    startAt: value<string>(task, "calendar_start_at"),
    endAt: value<string>(task, "calendar_end_at"),
    timezone,
    taskId: value<string>(task, "id"),
  };
}

function calendarSyncView(row: Record<string, unknown>): TaskCalendarSyncView {
  return {
    sourceId: value<string>(row, "sourceId"),
    externalEventId: value<string | null>(row, "externalEventId"),
    externalEventUrl: value<string | null>(row, "externalEventUrl"),
    status: value<TaskCalendarSyncView["status"]>(row, "status"),
    syncedTaskVersion: value<number>(row, "syncedTaskVersion"),
    lastSyncedAt: value<string | null>(row, "lastSyncedAt"),
    lastAttemptAt: value<string | null>(row, "lastAttemptAt"),
    errorCode: value<string | null>(row, "errorCode"),
  };
}

async function completeTaskCalendarSyncFailure(
  client: SupabaseClient,
  input: {
    taskId: string;
    expectedVersion: number;
    mutationId: string;
    requestHash: string;
    sourceId: string;
    existingEventId: string | null;
    status: "needs_reauth" | "error";
    errorCode: string;
  },
) {
  const { data, error } = await client.rpc(
    "complete_task_google_calendar_sync",
    {
      p_task_id: input.taskId,
      p_expected_version: input.expectedVersion,
      p_mutation_id: input.mutationId,
      p_request_hash: input.requestHash,
      p_source_id: input.sourceId,
      p_external_event_id: input.existingEventId,
      p_external_event_url: null,
      p_event_etag: null,
      p_status: input.status,
      p_error_code: input.errorCode,
    },
  );
  if (error) throw databaseProblem(error);
  const response = data as Record<string, unknown>;
  requireSuccessfulMutation(response);
  return {
    synced: false,
    message:
      input.status === "needs_reauth"
        ? "Google 授權已失效，任務未同步；請到設定頁重新連接。"
        : "未能同步到 Google Calendar；任務本身已安全保存，可以重試。",
    task: taskDto(value<Record<string, unknown>>(response, "task")),
    calendarSync: calendarSyncView(
      value<Record<string, unknown>>(response, "calendarSync"),
    ),
  } satisfies TaskCalendarSyncResult;
}

export async function syncTaskToGoogleCalendar(
  client: SupabaseClient,
  input: {
    taskId: string;
    expectedVersion: number;
    mutationId: string;
    requestHash: string;
    timezone: string;
  },
) {
  const currentUser = await client.auth.getUser();
  const userId = currentUser.data.user?.id;
  if (!userId) throw new RequestProblem(401, "UNAUTHENTICATED", "請先登入");
  const key = `${userId}:${input.taskId}`;
  const active = activeTaskSyncs.get(key);
  if (active) return active;

  const operation = (async (): Promise<TaskCalendarSyncResult> => {
    const begin = await client.rpc("begin_task_google_calendar_sync", {
      p_task_id: input.taskId,
      p_expected_version: input.expectedVersion,
      p_mutation_id: input.mutationId,
      p_request_hash: input.requestHash,
    });
    if (begin.error) throw databaseProblem(begin.error);
    const beginData = begin.data as Record<string, unknown>;
    requireSuccessfulMutation(beginData);
    if (beginData.completed === true) {
      const stored = value<Record<string, unknown>>(beginData, "result");
      return {
        synced: true,
        message: "這個任務已同步到 Google Calendar。",
        task: taskDto(value<Record<string, unknown>>(stored, "task")),
        calendarSync: calendarSyncView(
          value<Record<string, unknown>>(stored, "calendarSync"),
        ),
      };
    }

    const task = value<Record<string, unknown>>(beginData, "task");
    const sourceId = value<string>(beginData, "sourceId");
    const externalCalendarId = value<string>(beginData, "externalCalendarId");
    const existingEvent = value<Record<string, unknown> | null>(
      beginData,
      "existingEvent",
    );
    const existingEventId = existingEvent
      ? value<string | null>(existingEvent, "externalEventId")
      : null;
    const existingSourceId = existingEvent
      ? value<string>(existingEvent, "sourceId")
      : null;
    const connection = (await loadConnection(client)) as ConnectionRow | null;
    const config = googleOAuthConfig();
    if (connection?.status !== "connected" || !config)
      throw new RequestProblem(
        409,
        "NOT_CONNECTED",
        "請先連接 Google Calendar",
      );
    if (!connection.granted_scopes.includes(GOOGLE_CALENDAR_EVENTS_SCOPE))
      return completeTaskCalendarSyncFailure(client, {
        taskId: input.taskId,
        expectedVersion: input.expectedVersion,
        mutationId: input.mutationId,
        requestHash: input.requestHash,
        sourceId,
        existingEventId,
        status: "needs_reauth",
        errorCode: "calendar.events_scope_required",
      });

    let token: GoogleToken;
    try {
      token = await accessTokenForConnection(client, config, connection);
    } catch (error) {
      const code = failureCode(error);
      if (code === "authorization_denied") {
        accessTokens.delete(connection.id);
        await client.rpc("mark_google_calendar_reauth_required");
      }
      return completeTaskCalendarSyncFailure(client, {
        taskId: input.taskId,
        expectedVersion: input.expectedVersion,
        mutationId: input.mutationId,
        requestHash: input.requestHash,
        sourceId,
        existingEventId,
        status: code === "authorization_denied" ? "needs_reauth" : "error",
        errorCode: code,
      });
    }

    const eventInput = taskCalendarEventInput(task, input.timezone);
    try {
      let event: Awaited<ReturnType<typeof insertGoogleCalendarEvent>>;
      if (existingEventId && existingSourceId === sourceId) {
        try {
          event = await updateGoogleCalendarEvent(
            token.accessToken,
            externalCalendarId,
            existingEventId,
            eventInput,
            timedFetch(),
          );
        } catch (error) {
          if (
            error instanceof GoogleCalendarError &&
            error.code === "not_found"
          ) {
            event = await insertGoogleCalendarEvent(
              token.accessToken,
              externalCalendarId,
              eventInput,
              timedFetch(),
            );
          } else {
            throw error;
          }
        }
      } else {
        event = await insertGoogleCalendarEvent(
          token.accessToken,
          externalCalendarId,
          eventInput,
          timedFetch(),
        );
      }

      const completed = await client.rpc("complete_task_google_calendar_sync", {
        p_task_id: input.taskId,
        p_expected_version: input.expectedVersion,
        p_mutation_id: input.mutationId,
        p_request_hash: input.requestHash,
        p_source_id: sourceId,
        p_external_event_id: event.id,
        p_external_event_url: event.htmlLink,
        p_event_etag: event.etag,
        p_status: "synced",
        p_error_code: null,
      });
      if (completed.error) throw databaseProblem(completed.error);
      const response = completed.data as Record<string, unknown>;
      requireSuccessfulMutation(response);
      return {
        synced: true,
        message: "任務已同步到 Google Calendar。",
        task: taskDto(value<Record<string, unknown>>(response, "task")),
        calendarSync: calendarSyncView(
          value<Record<string, unknown>>(response, "calendarSync"),
        ),
      };
    } catch (error) {
      const code = failureCode(error);
      if (code === "authorization_denied") {
        accessTokens.delete(connection.id);
        await client.rpc("mark_google_calendar_reauth_required");
      }
      return completeTaskCalendarSyncFailure(client, {
        taskId: input.taskId,
        expectedVersion: input.expectedVersion,
        mutationId: input.mutationId,
        requestHash: input.requestHash,
        sourceId,
        existingEventId,
        status: code === "authorization_denied" ? "needs_reauth" : "error",
        errorCode: code,
      });
    }
  })();

  activeTaskSyncs.set(key, operation);
  try {
    return await operation;
  } finally {
    activeTaskSyncs.delete(key);
  }
}
