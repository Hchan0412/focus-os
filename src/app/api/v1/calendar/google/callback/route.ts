import { type NextRequest, NextResponse } from "next/server";
import { handleApi } from "@/lib/api/handler";
import { completeGoogleCalendarConnection } from "@/server/calendar/google-calendar-service";

export async function POST(request: NextRequest) {
  return handleApi(async () => {
    const formData = await request.formData();
    const location = await completeGoogleCalendarConnection(formData);
    return NextResponse.redirect(new URL(location, request.url), 303);
  });
}
