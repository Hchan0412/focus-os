"use server";

import { redirect } from "next/navigation";
import { credentials, timezone } from "@/contracts/auth";
import { requireOwner, sessionClient } from "./session";

export async function signIn(form: FormData) {
  const input = credentials.safeParse({
    email: form.get("email"),
    password: form.get("password"),
  });
  if (!input.success) redirect("/login?status=denied");
  const client = await sessionClient(true);
  if (!client) redirect("/login?status=config");
  const { data, error } = await client.auth.signInWithPassword(input.data);
  if (error)
    redirect(
      error.status && error.status < 500
        ? "/login?status=denied"
        : "/login?status=unavailable",
    );
  if (!data.user || data.user.id !== process.env.FOCUS_OWNER_ID) {
    await client.auth.signOut({ scope: "local" });
    redirect("/login?status=denied");
  }
  redirect(
    timezone.safeParse(data.user.user_metadata.timezone).success
      ? "/focus"
      : "/settings",
  );
}

export async function signOut() {
  const { client } = await requireOwner({
    writable: true,
    allowUnconfirmed: true,
  });
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) redirect("/settings?status=logout");
  redirect("/login");
}

export async function confirmTimezone(form: FormData) {
  const { client, user } = await requireOwner({
    writable: true,
    allowUnconfirmed: true,
  });
  const value = timezone.safeParse(form.get("timezone"));
  if (!value.success) redirect("/settings?status=invalid");
  const { error: profileError } = await client
    .from("profiles")
    .update({ timezone: value.data })
    .eq("user_id", user.id);
  if (profileError) redirect("/settings?status=failed");
  const { error } = await client.auth.updateUser({
    data: { timezone: value.data },
  });
  if (error) redirect("/settings?status=failed");
  redirect("/focus");
}
