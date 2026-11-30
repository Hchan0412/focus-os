import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { timezone } from "@/contracts/auth";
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

export async function requireOwner(
  options: { writable?: boolean; allowUnconfirmed?: boolean } = {},
) {
  const client = await sessionClient(options.writable);
  if (!client) redirect("/login?status=config");
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user || user.id !== process.env.FOCUS_OWNER_ID)
    redirect("/login");
  const saved = timezone.safeParse(user.user_metadata.timezone);
  if (!saved.success && !options.allowUnconfirmed) redirect("/settings");
  return { client, user, timezone: saved.data };
}
