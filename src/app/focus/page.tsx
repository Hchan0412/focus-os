import { headers } from "next/headers";
import { FocusCard } from "@/features/focus/focus-card";
import { requireOwner } from "@/server/auth/session";
import {
  type AssessmentEnvelope,
  deviceFromUserAgent,
  evaluateDailyAssessment,
} from "@/server/services/assessments";
import {
  activeSessionView,
  type SessionView,
} from "@/server/services/sessions";

export default async function Focus() {
  const { client, timezone, user } = await requireOwner();
  const requestHeaders = await headers();
  const device = deviceFromUserAgent(requestHeaders.get("user-agent"));
  let assessment: AssessmentEnvelope | null = null;
  let activeSession: SessionView | null = null;
  let loadError: string | undefined;
  try {
    [assessment, activeSession] = await Promise.all([
      evaluateDailyAssessment(client, {
        trigger: "daily_open",
        device,
        timezone: timezone ?? "UTC",
      }),
      activeSessionView(client),
    ]);
  } catch {
    loadError =
      "暫時無法建立今日評估。已保存的任務與容量不會被刪除，請稍後重新整理。";
  }

  return (
    <FocusCard
      assessment={assessment}
      activeSession={activeSession}
      deviceType={device}
      loadError={loadError}
      userId={user.id}
    />
  );
}
