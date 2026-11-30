import type { Metadata } from "next";
import { cookies } from "next/headers";
import { requireOwner } from "@/server/auth/session";
import {
  type GoogleCalendarSummary,
  googleCalendarPocEnabled,
  googleOAuthConfig,
  listGoogleCalendars,
  refreshGoogleAccessToken,
} from "@/server/calendar/google-calendar";
import {
  disconnectGoogleCalendarPoc,
  refreshAndSyncGoogleFreeBusy,
  syncGoogleFreeBusy,
} from "@/server/calendar/google-poc-actions";
import {
  GOOGLE_POC_REFRESH_COOKIE,
  openGooglePocRefreshSession,
} from "@/server/calendar/google-poc-crypto";
import {
  type GooglePocResult,
  getPocResult,
  getPocToken,
  savePocToken,
} from "@/server/calendar/google-poc-store";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Google Calendar PoC | FOCUS OS",
  robots: { index: false, follow: false },
};

const statusMessages: Record<string, string> = {
  connected: "Google 授權成功；憑證只存在伺服器記憶體或加密 HttpOnly Cookie。",
  denied: "Google 授權被取消，沒有保存任何憑證。",
  state: "授權 state 無效或已使用，請重新開始。",
  missing_code: "Google 未回傳授權碼，請重新開始。",
  invalid_request: "Google callback 格式無效，請重新開始。",
  oauth_failed: "未能完成 Google 授權碼交換，請再試一次。",
  configuration: "Google OAuth 設定不完整。",
};

export default async function GoogleCalendarPoc({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const enabled = googleCalendarPocEnabled();
  if (!enabled)
    return (
      <>
        <h1>Google Calendar PoC</h1>
        <article>
          <p className="status-card">
            此 PoC 已停用。設定 <code>GOOGLE_CALENDAR_POC_ENABLED=true</code>{" "}
            後才會啟用。
          </p>
        </article>
      </>
    );
  const { user, timezone } = await requireOwner({ allowUnconfirmed: true });
  const config = googleOAuthConfig();
  let token = getPocToken(user.id);
  const result = getPocResult(user.id);
  let calendars: GoogleCalendarSummary[] = [];
  let calendarError: string | null = null;
  const encryptedCookie = (await cookies()).get(
    GOOGLE_POC_REFRESH_COOKIE,
  )?.value;
  const cookieSession = encryptedCookie
    ? openGooglePocRefreshSession(encryptedCookie)
    : null;
  if (cookieSession?.userId === user.id && config) {
    try {
      token = await refreshGoogleAccessToken(
        config,
        cookieSession.refreshToken,
      );
    } catch {
      token = null;
      calendarError =
        "Google 授權已失效，請重新連接；目前未把失效連線視為同步成功。";
    }
  }
  if (
    token &&
    config &&
    Date.parse(token.expiresAt) <= Date.now() + 60_000 &&
    token.refreshToken
  ) {
    try {
      token = await refreshGoogleAccessToken(config, token.refreshToken);
      savePocToken(user.id, token);
    } catch {
      calendarError =
        "Google 授權已失效，請重新連接；目前未把失效連線視為同步成功。";
    }
  }
  if (token && !calendarError) {
    try {
      calendars = await listGoogleCalendars(token.accessToken);
    } catch {
      calendarError =
        "未能列出 Google 日曆。Access token 可能已失效，請重新連接；不要忽略此錯誤。";
    }
  }
  return (
    <>
      <h1>Google Calendar PoC</h1>
      <article>
        <p className="demo">DEV-004 · OAuth + FreeBusy</p>
        <h2>只讀忙碌時段</h2>
        <p className="lead">
          這個 PoC 只要求 FreeBusy 與日曆清單權限，不會新增、修改或刪除 Google
          Calendar 行程。
        </p>
        {status &&
          statusMessages[status] &&
          (token || status !== "connected") && (
            <p className="status-card" role="status">
              {statusMessages[status]}
            </p>
          )}
        {!config && (
          <p className="status-card" role="alert">
            <strong>尚未完成設定：</strong>需要 GOOGLE_CLIENT_ID 與
            GOOGLE_OAUTH_REDIRECT_URI；若 Console 提供 client secret，也填入
            GOOGLE_CLIENT_SECRET。
          </p>
        )}
        {!timezone && (
          <p className="status-card" role="alert">
            請先在設定確認工作時區，才能建立 FreeBusy 查詢範圍。
          </p>
        )}
        <dl>
          <dt>FOCUS OS 帳戶</dt>
          <dd>{user.email}</dd>
          <dt>Google 連接</dt>
          <dd>{token ? "已連接（伺服器工作階段）" : "尚未連接"}</dd>
          {token && (
            <>
              <dt>Access token 到期</dt>
              <dd>{token.expiresAt}</dd>
              <dt>已授權 scopes</dt>
              <dd>{token.scope}</dd>
            </>
          )}
        </dl>
        {!token ? (
          <div className="actions">
            <a className="primary-link" href="/api/dev/google-calendar/start">
              連接 Google Calendar
            </a>
          </div>
        ) : (
          <>
            {calendarError && (
              <p className="status-card failure" role="alert">
                {calendarError}
              </p>
            )}
            {calendars.length > 0 && (
              <form action={syncGoogleFreeBusy}>
                <fieldset className="calendar-list">
                  <legend>選擇同步來源</legend>
                  <p>
                    可多選；一次最多查詢 50 個。未選取的其他 Google 日曆不會進入
                    FOCUS OS。
                  </p>
                  {calendars.map((calendar) => (
                    <label className="calendar-option" key={calendar.id}>
                      <input
                        defaultChecked={calendar.selected || calendar.primary}
                        name="calendarId"
                        type="checkbox"
                        value={calendar.id}
                      />
                      <span>
                        <strong>{calendar.name}</strong>
                        <small>
                          {calendar.timezone ?? "時區未知"} ·{" "}
                          {calendar.accessRole ?? "存取角色未知"}
                        </small>
                      </span>
                    </label>
                  ))}
                </fieldset>
                <div className="actions">
                  <button type="submit">同步所選日曆</button>
                  <button
                    className="secondary-button"
                    formAction={refreshAndSyncGoogleFreeBusy}
                    type="submit"
                  >
                    更新 Token 並查詢
                  </button>
                </div>
              </form>
            )}
            {result && <PocResult result={result} />}
            <form action={disconnectGoogleCalendarPoc}>
              <div className="actions">
                <button className="secondary-button" type="submit">
                  撤銷並清除 Google 連接
                </button>
              </div>
            </form>
          </>
        )}
      </article>
    </>
  );
}

function PocResult({ result }: { result: GooglePocResult }) {
  return (
    <section
      aria-live="polite"
      className={`poc-result ${result.kind === "error" ? "failure" : "success"}`}
    >
      <h3>{result.kind === "error" ? "需要處理" : "PoC 通過"}</h3>
      <p>{result.message}</p>
      <dl>
        <dt>產生時間</dt>
        <dd>{result.generatedAt}</dd>
        <dt>Access token 更新</dt>
        <dd>{result.refreshedAccessToken ? "PASS" : "未執行"}</dd>
        {result.coverageStart && result.coverageEnd && (
          <>
            <dt>Coverage</dt>
            <dd>
              {result.coverageStart} → {result.coverageEnd}
            </dd>
          </>
        )}
        {result.intervalCount !== undefined && (
          <>
            <dt>忙碌區間</dt>
            <dd>
              原始 {result.intervalCount} 筆；合併後{" "}
              {result.mergedIntervalCount ?? 0} 筆
            </dd>
          </>
        )}
      </dl>
      {result.failures && result.failures.length > 0 && (
        <ul>
          {result.failures.map((failure) => (
            <li key={failure.calendarId}>
              {failure.calendarId}: {failure.reasons.join(", ")}
            </li>
          ))}
        </ul>
      )}
      {result.intervals && result.intervals.length > 0 && (
        <div className="interval-list">
          <h3>合併後忙碌時段（最多顯示 20 筆）</h3>
          <ul>
            {result.intervals.map((interval) => (
              <li key={`${interval.start}-${interval.end}`}>
                {interval.start} → {interval.end} ·{" "}
                {interval.calendarIds.length} 個來源
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
