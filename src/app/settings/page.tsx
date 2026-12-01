import Link from "next/link";
import { PwaRuntime } from "@/features/pwa/pwa-runtime";
import { DataControls } from "@/features/settings/data-controls";
import { SignOutButton } from "@/features/settings/sign-out-button";
import { aiRuntime, publicAiStatus } from "@/server/ai/runtime";
import { confirmTimezone } from "@/server/auth/actions";
import { requireOwner } from "@/server/auth/session";
import { getGoogleCalendarStatus } from "@/server/calendar/google-calendar-service";
import { profileDto } from "@/server/repositories/rows";
import { AiSettings } from "./ai-settings";
import { GoogleCalendarSettings } from "./google-calendar-settings";
import { TimezoneField } from "./timezone-field";

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; calendar?: string }>;
}) {
  const { client, user, timezone } = await requireOwner({
    allowUnconfirmed: true,
  });
  const profileResult = await client.from("profiles").select("*").single();
  const profile = profileResult.error
    ? {
        aiConsent: false,
        version: 1,
      }
    : profileDto(profileResult.data);
  const { status, calendar } = await searchParams;
  const calendarStatus = await getGoogleCalendarStatus(client).catch(
    () => null,
  );
  const calendarMessage =
    calendar === "connected"
      ? "Google Calendar 已連接。請選擇一個或多個同步來源。"
      : calendar === "authorization_denied"
        ? "Google 授權未完成或已失效；手動容量仍可使用。"
        : calendar === "configuration_required"
          ? "Google Calendar 伺服器設定未完成。"
          : calendar === "oauth_failed" || calendar === "invalid_callback"
            ? "未能完成 Google 授權，請重新連接。"
            : null;
  return (
    <>
      <h1>設定</h1>
      <article>
        <p>{user.email}</p>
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
            <p role="alert">日曆狀態暫時無法讀取；手動容量仍可使用。</p>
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
        <div className="settings-capacity-link">
          <div>
            <h2>輸入工作容量</h2>
            <p>設定每日分鐘、可用時段及手動忙碌區間；不需要日曆授權。</p>
          </div>
          <Link className="primary-link" href="/capacity">
            開啟容量頁
          </Link>
        </div>
        <PwaRuntime userId={user.id} placement="settings" />
        <DataControls />
        <SignOutButton />
      </article>
    </>
  );
}
