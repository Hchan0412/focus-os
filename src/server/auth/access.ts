import type { SupabaseClient, User } from "@supabase/supabase-js";

export type AccountAccess =
  | { allowed: true; role: "owner" | "member" }
  | {
      allowed: false;
      code:
        | "INVITE_REQUIRED"
        | "VERIFIED_EMAIL_REQUIRED"
        | "GOOGLE_IDENTITY_REQUIRED"
        | "UNAVAILABLE";
    };

export async function accountAccess(
  client: SupabaseClient,
  user: User,
): Promise<AccountAccess> {
  if (user.id === process.env.FOCUS_OWNER_ID)
    return { allowed: true, role: "owner" };

  const { data, error } = await client.rpc("claim_account_invite");
  if (error) return { allowed: false, code: "UNAVAILABLE" };
  if (data?.ok === true && data.role === "member")
    return { allowed: true, role: "member" };
  if (data?.code === "VERIFIED_EMAIL_REQUIRED")
    return { allowed: false, code: "VERIFIED_EMAIL_REQUIRED" };
  if (data?.code === "GOOGLE_IDENTITY_REQUIRED")
    return { allowed: false, code: "GOOGLE_IDENTITY_REQUIRED" };
  return { allowed: false, code: "INVITE_REQUIRED" };
}
