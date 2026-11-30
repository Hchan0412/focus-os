import { type CookieMethodsServer, createServerClient } from "@supabase/ssr";
import { authConfig } from "@/contracts/auth";

export function configuration() {
  const env = process.env;
  return authConfig.safeParse({
    url: env.NEXT_PUBLIC_SUPABASE_URL,
    key: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ownerId: process.env.FOCUS_OWNER_ID,
  });
}

export function authClient(cookies: CookieMethodsServer) {
  const config = configuration();
  if (!config.success) return null;
  return createServerClient(config.data.url, config.data.key, {
    cookies,
    cookieOptions: {
      httpOnly: true,
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" &&
        !["localhost", "127.0.0.1"].includes(new URL(config.data.url).hostname),
    },
  });
}
