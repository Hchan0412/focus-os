import { headers } from "next/headers";
import { FocusCard } from "@/features/focus/focus-card";
import { requireOwner } from "@/server/auth/session";
import {
  type AssessmentEnvelope,
  deviceFromUserAgent,
  evaluateDailyAssessment,
} from "@/server/services/assessments";

export default async function Focus() {
  const { client, timezone } = await requireOwner();
  const requestHeaders = await headers();
  const device = deviceFromUserAgent(requestHeaders.get("user-agent"));
  let assessment: AssessmentEnvelope | null = null;
  let loadError: string | undefined;
  try {
    assessment = await evaluateDailyAssessment(client, {
      trigger: "daily_open",
      device,
      timezone: timezone ?? "UTC",
    });
  } catch {
    loadError =
      "暫時無法建立今日評估。已保存的任務與容量不會被刪除，請稍後重新整理。";
  }

  return (
    <>
      <header className="page-header focus-header">
        <p className="eyebrow">今天只呈現一項可做的下一步</p>
        <h1>目前專注</h1>
        <p className="page-summary">
          依承諾、期限、依賴與可工作容量判斷。沒有合適工作時，不會虛構任務。
        </p>
      </header>
      <FocusCard
        assessment={assessment}
        device={device}
        loadError={loadError}
        timezone={timezone ?? "UTC"}
      />
    </>
  );
}
