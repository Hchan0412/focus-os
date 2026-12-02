import { PwaRuntime } from "@/features/pwa/pwa-runtime";
import { DataControls } from "@/features/settings/data-controls";
import {
  type AccountInviteView,
  InviteControls,
} from "@/features/settings/invite-controls";
import { SignOutButton } from "@/features/settings/sign-out-button";
import { aiRuntime, publicAiStatus } from "@/server/ai/runtime";
import { confirmTimezone, linkGoogleIdentity } from "@/server/auth/actions";
import { accountAdminClient } from "@/server/auth/admin";
import { authMethods } from "@/server/auth/methods";
import { googleReauthenticationConfigured } from "@/server/auth/reauth";
import { requireUser } from "@/server/auth/session";
import { getGoogleCalendarStatus } from "@/server/calendar/google-calendar-service";
import { profileDto } from "@/server/repositories/rows";
import { AiSettings } from "./ai-settings";
import { GoogleCalendarSettings } from "./google-calendar-settings";
import { TimezoneField } from "./timezone-field";

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{
    status?: string;
    calendar?: string;
    google?: string;
    account?: string;
    welcome?: string;
    invite?: string;
  }>;
}) {
  const { client, user, timezone, isOwner } = await requireUser({
    allowUnconfirmed: true,
  });
  const admin = isOwner ? accountAdminClient() : null;
  const invitesResult = admin
    ? await admin
        .from("account_invites")
        .select("id,email,status,created_at,accepted_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
    : null;
  const invites: AccountInviteView[] = (invitesResult?.data ?? []).map(
    (row) => ({
      id: row.id as string,
      email: row.email as string,
      status: row.status as AccountInviteView["status"],
      createdAt: row.created_at as string,
      acceptedAt: row.accepted_at as string | null,
    }),
  );
  const profileResult = await client.from("profiles").select("*").single();
  const profile = profileResult.error
    ? {
        aiConsent: false,
        version: 1,
      }
    : profileDto(profileResult.data);
  const { status, calendar, google, account, welcome, invite } =
    await searchParams;
  const methods = authMethods();
  const googleIdentity = user.identities?.some(
    (identity) => identity.provider === "google",
  );
  const calendarStatus = await getGoogleCalendarStatus(client).catch(
    () => null,
  );
  const calendarMessage =
    calendar === "connected"
      ? "Google Calendar 已連接。請選擇一個或多個同步來源。"
      : calendar === "authorization_denied"
        ? "Google 授權未完成或已失效；目前按未列入日曆的時間估算。"
        : calendar === "configuration_required"
          ? "Google Calendar 伺服器設定未完成。"
          : calendar === "oauth_failed" || calendar === "invalid_callback"
            ? "未能完成 Google 授權，請重新連接。"
            : null;
  const googleMessage =
    google === "linked"
      ? "Google 登入已連接到同一個 FOCUS OS 帳戶；現有任務與設定沒有改變。"
      : google === "link_failed"
        ? "未能連接 Google 登入，請稍後再試。"
        : google === "oauth_denied"
          ? "Google 登入連接未完成。"
          : google === "config"
            ? "Google 登入伺服器設定未完成。"
            : null;
  const inviteMessage =
    invite === "created"
      ? "邀請已建立；對方下一次使用同一 email 的 Google 帳戶登入時會自動啟用。"
      : invite === "revoked"
        ? "邀請已撤銷。"
        : invite === "invalid"
          ? "請輸入有效的電郵地址。"
          : invite === "unavailable"
            ? "伺服器未設定邀請管理所需的 secret。"
            : invite === "failed"
              ? "未能完成邀請操作，請再試一次。"
              : null;
  const accountMessage =
    account === "reauth_failed"
      ? "密碼驗證失敗，帳戶尚未刪除。"
      : account === "confirmation_invalid"
        ? "請完整輸入 DELETE MY ACCOUNT。"
        : account === "google_unlinked"
          ? "請先連接 Google 登入身分，才可使用 Google 重新驗證。"
          : account === "oauth_denied"
            ? "Google 重新驗證未完成，帳戶尚未刪除。"
            : account === "oauth_failed"
              ? "未能完成 Google 重新驗證，帳戶尚未刪除。"
              : account === "config" || account === "google_disabled"
                ? "Google 重新驗證伺服器設定未完成，帳戶尚未刪除。"
                : account === "google_reauth_start_failed" ||
                    account === "google_reauth_failed"
                  ? "未能完成 Google 重新驗證，帳戶尚未刪除。"
                  : account === "delete_failed"
                    ? "Google 授權撤銷或帳戶刪除失敗，帳戶尚未刪除。"
                    : account === "password_disabled"
                      ? "此環境不提供密碼重新驗證。"
                      : account === "password_unavailable"
                        ? "此帳戶沒有可使用的舊密碼，請改用 Google 重新驗證。"
                        : null;
  return (
    <>
      <h1>設定</h1>
      <article>
        <p>{user.email}</p>
        {welcome ? (
          <p className="status-card">
            登入成功。請先確認工作時區，下一步可選擇是否連接 Google 日曆。
          </p>
        ) : null}
        <form action={confirmTimezone}>
          <p>
            {timezone
              ? "已確認的時區將用於判斷工作日期。"
              : "請確認瀏覽器建議的時區，或輸入自己的工作時區。"}
          </p>
          <TimezoneField saved={timezone} />
          {status && (
            <p role="alert">
              {status === "invalid"
                ? "請輸入有效的 IANA 時區名稱。"
                : "未能完成操作，請再試一次。"}
            </p>
          )}
          <button type="submit">確認時區</button>
        </form>
        {!googleIdentity && methods.google && methods.password ? (
          <section id="google-sign-in" aria-labelledby="google-sign-in-title">
            <h2 id="google-sign-in-title">連接 Google 登入</h2>
            <p>
              將 Google 身分連接到目前的 FOCUS OS 帳戶，保留相同使用者
              ID、任務及設定。此項與下方的 Google Calendar 授權分開。
            </p>
            <form action={linkGoogleIdentity}>
              <button type="submit">連接 Google 登入</button>
            </form>
          </section>
        ) : null}
        {googleMessage ? (
          <p
            className="settings-message"
            role={google === "link_failed" ? "alert" : "status"}
          >
            {googleMessage}
          </p>
        ) : null}
        {isOwner ? (
          <>
            <InviteControls invites={invites} configured={Boolean(admin)} />
            {inviteMessage ? (
              <p
                className="settings-message"
                role={invite === "failed" ? "alert" : "status"}
              >
                {inviteMessage}
              </p>
            ) : null}
          </>
        ) : null}
        <AiSettings
          initialConsent={profile.aiConsent}
          initialVersion={profile.version}
          status={publicAiStatus(aiRuntime())}
        />
        {calendarStatus ? (
          <GoogleCalendarSettings initialStatus={calendarStatus} />
        ) : (
          <section id="google-calendar" className="google-calendar-settings">
            <h2>Google Calendar</h2>
            <p role="alert">
              日曆狀態暫時無法讀取；目前按未列入日曆的時間估算。
            </p>
          </section>
        )}
        {calendarMessage ? (
          <p
            className="settings-message"
            role={calendar?.includes("denied") ? "alert" : "status"}
          >
            {calendarMessage}
          </p>
        ) : null}
        <PwaRuntime userId={user.id} placement="settings" />
        {accountMessage ? (
          <p className="settings-message" role="alert">
            {accountMessage}
          </p>
        ) : null}
        <DataControls
          googleReauthenticationAvailable={
            methods.google &&
            googleReauthenticationConfigured() &&
            Boolean(googleIdentity)
          }
          passwordFallbackEnabled={methods.password}
        />
        <SignOutButton />
      </article>
    </>
  );
}
