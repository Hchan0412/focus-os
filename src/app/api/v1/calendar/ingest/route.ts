import { previewCalendar } from "@/server/calendar/preview";

export function POST(request: Request) {
  return previewCalendar(request, "upload");
}
