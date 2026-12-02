import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

const adminConfig = z.object({
  url: z.url({ protocol: /^https?$/ }),
  secretKey: z.string().min(1),
});

export function accountAdminClient() {
  const parsed = adminConfig.safeParse({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    secretKey: process.env.SUPABASE_SECRET_KEY,
  });
  if (!parsed.success) return null;
  return createClient(parsed.data.url, parsed.data.secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
