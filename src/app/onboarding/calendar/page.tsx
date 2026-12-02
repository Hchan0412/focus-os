import { redirect } from "next/navigation";
import { GoogleCalendarSettings } from "@/app/settings/google-calendar-settings";
import {
  completeCalendarOnboarding,
  skipCalendarOnboarding,
} from "@/server/auth/actions";
import { requireUser } from "@/server/auth/session";
import { getGoogleCalendarStatus } from "@/server/calendar/google-calendar-service";

export default async function CalendarOnboarding({
  searchParams,
}: {
  searchParams: Promise<{ calendar?: string }>;
}) {
  const { client, timezone } = await requireUser({
    allowUnconfirmed: true,
  });
  if (!timezone) redirect("/settings?welcome=1");
  const calendarStatus = await getGoogleCalendarStatus(client);
  const { calendar } = await searchParams;
  const calendarMessage =
    calendar === "authorization_denied"
      ? "Google 日曆授權未完成；你仍可稍後在設定連接。"
      : calendar === "oauth_failed" || calendar === "invalid_callback"
        ? "未能完成 Google 日曆授權，請重試或稍後在設定連接。"
        : calendar === "configuration_required"
          ? "Google 日曆伺服器設定尚未完成；所有核心功能仍可使用。"
          : null;

  return (
    <>
      <p className="demo">登入完成</p>
      <h1>連接 Google 日曆，讓推薦避開忙碌時段</h1>
      <article>
        <p className="lead">
          這一步是可選的。日曆只會用「忙碌／空檔」，不會讀取或保存行程標題、地點、說明、與會者或附件。
        </p>
        <p>
          你現在也可以略過，之後隨時從設定連接。日曆授權與 Google
          登入是兩個獨立權限；撤銷日曆不會登出 FOCUS OS。
        </p>
        {calendarMessage ? <p role="alert">{calendarMessage}</p> : null}
        <GoogleCalendarSettings
          initialStatus={calendarStatus}
          returnTo="onboarding"
        />
        <div className="actions">
          <form action={completeCalendarOnboarding}>
            <button type="submit" className="primary-button">
              完成設定，前往 Focus
            </button>
          </form>
          <form action={skipCalendarOnboarding}>
            <button type="submit" className="secondary-button">
              稍後在設定連接
            </button>
          </form>
        </div>
      </article>
    </>
  );
}
