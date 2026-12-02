import type { AccountInviteStatus } from "@/contracts/auth-invite";
import {
  createAccountInvite,
  revokeAccountInvite,
} from "@/server/auth/actions";

export type AccountInviteView = {
  id: string;
  email: string;
  status: AccountInviteStatus;
  createdAt: string;
  acceptedAt: string | null;
};

function statusText(status: AccountInviteStatus) {
  if (status === "accepted") return "已啟用";
  if (status === "revoked") return "已撤銷";
  return "待首次登入";
}

export function InviteControls({
  invites,
  configured,
}: {
  invites: AccountInviteView[];
  configured: boolean;
}) {
  return (
    <section
      id="account-invites"
      className="invite-controls"
      aria-labelledby="account-invites-title"
    >
      <p className="eyebrow">邀請制帳戶</p>
      <h2 id="account-invites-title">允許新的 Google 帳戶首次登入</h2>
      <p>
        只有在此列出的已驗證 Google
        email，第一次登入時才會建立並啟用帳戶。未受邀帳戶會被拒絕。
      </p>
      {configured ? (
        <form action={createAccountInvite}>
          <label>
            Google 帳戶 email
            <input
              type="email"
              name="email"
              maxLength={254}
              autoComplete="off"
              required
            />
          </label>
          <button type="submit">加入邀請</button>
        </form>
      ) : (
        <p role="alert">
          伺服器未設定 `SUPABASE_SECRET_KEY`，邀請管理暫時停用。
        </p>
      )}
      {invites.length > 0 ? (
        <div className="invite-list">
          {invites.map((invite) => (
            <article key={invite.id} className="invite-row">
              <div>
                <strong>{invite.email}</strong>
                <small>{statusText(invite.status)}</small>
              </div>
              {invite.status !== "revoked" ? (
                <form action={revokeAccountInvite}>
                  <input type="hidden" name="inviteId" value={invite.id} />
                  <button type="submit" className="danger-button">
                    撤銷
                  </button>
                </form>
              ) : null}
            </article>
          ))}
        </div>
      ) : (
        <p>尚未加入任何邀請。</p>
      )}
    </section>
  );
}
