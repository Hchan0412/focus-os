import { StudioPrint } from "@/components/studio-print";
import { ClearDeletedPrivateCache } from "@/features/auth/clear-deleted-private-cache";
import { signIn, signInWithGoogle } from "@/server/auth/actions";
import { authMethods } from "@/server/auth/methods";

import "./registration.css";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  const methods = authMethods();
  const googleStatus =
    status === "oauth_denied"
      ? "Google 登入未完成。你可以再試一次。"
      : status === "oauth_failed"
        ? "未能完成 Google 登入，請稍後再試。"
        : status === "oauth_unavailable"
          ? "Google 登入服務暫時無法使用，請稍後再試。"
          : status === "invite_required"
            ? "此 Google 帳戶尚未獲得 FOCUS OS 邀請，因此沒有建立可使用的帳戶。"
            : status === "google_identity_required"
              ? "受邀帳戶必須使用 Google 登入完成啟用；密碼登入不能用來領取邀請。"
              : status === "access_unavailable"
                ? "暫時無法確認帳戶存取狀態，請稍後再試。"
                : status === "google_disabled"
                  ? "此環境未啟用 Google 登入。"
                  : null;
  const passwordStatus =
    status === "config"
      ? "登入服務尚未設定。"
      : status === "deleted"
        ? "帳戶及個人資料已刪除，本機私人快取亦已清除。"
        : status === "unavailable"
          ? "暫時無法連接登入服務，請稍後再試。"
          : status === "password_disabled"
            ? "此環境不提供帳號密碼登入。"
            : status === "denied"
              ? "無法登入，請確認帳戶及密碼。"
              : status === "invite_required"
                ? "此帳戶尚未獲得 FOCUS OS 邀請。"
                : status === "google_identity_required"
                  ? "受邀帳戶必須先使用 Google 登入完成啟用。"
                  : status === "access_unavailable"
                    ? "暫時無法確認帳戶存取狀態，請稍後再試。"
                    : null;
  return (
    <article className="registration-card" aria-labelledby="login-title">
      <div className="registration-intro">
        <div className="registration-picture">
          <StudioPrint />
        </div>
        <h1 id="login-title">登入 FOCUS OS</h1>
        <ClearDeletedPrivateCache active={status === "deleted"} />
        {methods.google && (
          <>
            <p>使用 Google 登入。日曆授權會在登入後另行詢問。</p>
            <form action={signInWithGoogle}>
              <button type="submit" className="primary-button">
                使用 Google 登入
              </button>
            </form>
          </>
        )}
        {googleStatus && <p role="alert">{googleStatus}</p>}
      </div>
      {methods.password ? (
        <section
          className="registration-fields"
          aria-labelledby="password-fallback-title"
        >
          <h2 id="password-fallback-title">備援登入</h2>
          <p>適用於帳戶遷移與本機測試。</p>
          <form action={signIn}>
            <label className="entry-line">
              <span>電郵</span>
              <input
                type="email"
                name="email"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="name@example.com"
                required
              />
            </label>
            <label className="entry-line">
              <span>密碼</span>
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                placeholder="輸入密碼"
                required
              />
            </label>
            {passwordStatus && <p role="alert">{passwordStatus}</p>}
            <button type="submit" className="registration-submit">
              登入 <span aria-hidden="true">↗</span>
            </button>
          </form>
        </section>
      ) : passwordStatus ? (
        <p role="alert">{passwordStatus}</p>
      ) : null}
      {!methods.google && !methods.password && (
        <p role="alert">目前沒有可用的登入方式，請先完成伺服器設定。</p>
      )}
    </article>
  );
}
