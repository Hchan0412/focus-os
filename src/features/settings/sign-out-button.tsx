"use client";

import { useTransition } from "react";
import { clearPrivateCache } from "@/features/pwa/private-cache";
import { signOut } from "@/server/auth/actions";

export function SignOutButton() {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        startTransition(async () => {
          await clearPrivateCache().catch(() => undefined);
          await signOut();
        });
      }}
    >
      {pending ? "登出中…" : "登出並清除本機私人快取"}
    </button>
  );
}
