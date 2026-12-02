import { type NextRequest, NextResponse } from "next/server";
import { authClient } from "@/server/auth/client";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const client = authClient({
    getAll: () => request.cookies.getAll(),
    setAll(updates, headers) {
      for (const { name, value } of updates) request.cookies.set(name, value);
      response = NextResponse.next({ request });
      for (const { name, value, options } of updates)
        response.cookies.set(name, value, options);
      for (const [name, value] of Object.entries(headers))
        response.headers.set(name, value);
    },
  });
  // Refresh before Server Components read the cookies. Pages verify ownership independently.
  if (client) await client.auth.getClaims();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    "/",
    "/login",
    "/auth/callback",
    "/focus",
    "/inbox",
    "/tasks",
    "/capacity",
    "/overview",
    "/settings",
    "/onboarding/calendar",
    "/dev/google-calendar-poc",
  ],
};
