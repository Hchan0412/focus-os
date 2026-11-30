import { signIn } from "@/server/auth/actions";

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  const { status } = await searchParams;
  return (
    <article>
      <h1>登入 FOCUS OS</h1>
      <form action={signIn}>
        <label>
          電郵
          <input type="email" name="email" autoComplete="username" required />
        </label>
        <label>
          密碼
          <input
            type="password"
            name="password"
            autoComplete="current-password"
            required
          />
        </label>
        {status && (
          <p role="alert">
            {status === "config"
              ? "登入服務尚未設定。"
              : status === "unavailable"
                ? "暫時無法連接登入服務，請稍後再試。"
                : "無法登入，請確認帳戶及密碼。"}
          </p>
        )}
        <button type="submit">登入</button>
      </form>
    </article>
  );
}
