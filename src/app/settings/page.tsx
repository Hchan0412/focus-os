import Link from "next/link";
import { aiRuntime, publicAiStatus } from "@/server/ai/runtime";
import { confirmTimezone, signOut } from "@/server/auth/actions";
import { requireOwner } from "@/server/auth/session";
import { profileDto } from "@/server/repositories/rows";
import { AiSettings } from "./ai-settings";
import { TimezoneField } from "./timezone-field";

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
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
  const { status } = await searchParams;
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
        <div className="settings-capacity-link">
          <div>
            <h2>輸入工作容量</h2>
            <p>設定每日分鐘、可用時段及手動忙碌區間；不需要日曆授權。</p>
          </div>
          <Link className="primary-link" href="/capacity">
            開啟容量頁
          </Link>
        </div>
        <form action={signOut}>
          <button type="submit">登出</button>
        </form>
      </article>
    </>
  );
}
