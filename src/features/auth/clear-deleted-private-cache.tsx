"use client";

import { useEffect } from "react";
import { clearPrivateCache } from "@/features/pwa/private-cache";

export function ClearDeletedPrivateCache({ active }: { active: boolean }) {
  useEffect(() => {
    if (active) void clearPrivateCache();
  }, [active]);
  return null;
}
