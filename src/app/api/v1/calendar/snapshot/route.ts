import { previewCalendar } from "@/server/calendar/preview";

export function GET(request: Request) {
  return previewCalendar(request, "read");
}
