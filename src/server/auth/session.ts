import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { timezone } from "@/contracts/auth";
import { accountAccess } from "./access";
import { authClient } from "./client";

export async function sessionClient(writable = false) {
  const store = await cookies();
  return authClient({
    getAll: () => store.getAll(),
    ...(writable && {
      setAll: (updates) => {
        for (const { name, value, options } of updates)
          store.set(name, value, options);
      },
    }),
  });
}

export async function requireUser(
  options: { writable?: boolean; allowUnconfirmed?: boolean } = {},
) {
  const client = await sessionClient(options.writable);
  if (!client) redirect("/login?status=config");
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user) redirect("/login");
  const access = await accountAccess(client, user);
  if (!access.allowed) {
    await client.auth.signOut({ scope: "local" });
    redirect(
      access.code === "UNAVAILABLE"
        ? "/login?status=access_unavailable"
        : access.code === "GOOGLE_IDENTITY_REQUIRED"
          ? "/login?status=google_identity_required"
          : "/login?status=invite_required",
    );
  }
  const saved = timezone.safeParse(user.user_metadata.timezone);
  if (!saved.success && !options.allowUnconfirmed) redirect("/settings");
  return {
    client,
    user,
    timezone: saved.data,
    role: access.role,
    isOwner: access.role === "owner",
  };
}

export async function requireOwner(
  options: { writable?: boolean; allowUnconfirmed?: boolean } = {},
) {
  const current = await requireUser(options);
  if (!current.isOwner) redirect("/login?status=denied");
  return current;
}
