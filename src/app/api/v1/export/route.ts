import { NextResponse } from "next/server";
import { handleApi } from "@/lib/api/handler";
import { apiError } from "@/lib/api/response";
import { apiUser } from "@/server/auth/api";

export async function GET() {
  return handleApi(async (currentRequestId) => {
    const authenticated = await apiUser();
    if (!authenticated.ok)
      return apiError(
        authenticated.status,
        authenticated.code,
        authenticated.message,
        { requestId: currentRequestId },
      );
    const { data, error } = await authenticated.client.rpc(
      "export_account_data",
    );
    if (error)
      return apiError(
        503,
        "EXPORT_UNAVAILABLE",
        "目前未能匯出資料，請稍後再試。",
        { requestId: currentRequestId },
      );
    const payload = {
      data: {
        account: {
          id: authenticated.user.id,
          email: authenticated.user.email ?? null,
        },
        ...(data as Record<string, unknown>),
      },
      requestId: currentRequestId,
    };
    return new NextResponse(JSON.stringify(payload), {
      headers: {
        "Cache-Control": "private, no-store, max-age=0",
        "Content-Disposition": `attachment; filename="focus-os-export-${new Date()
          .toISOString()
          .slice(0, 10)}.json"`,
        "Content-Type": "application/json; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
