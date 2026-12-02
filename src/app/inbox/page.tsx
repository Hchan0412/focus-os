import { headers } from "next/headers";
import { parsedInboxDraft } from "@/contracts/ai";
import {
  type InboxItemView,
  InboxWorkspace,
} from "@/features/inbox/inbox-workspace";
import { requireUser } from "@/server/auth/session";
import { inboxDto } from "@/server/repositories/rows";
import { deviceFromUserAgent } from "@/server/services/assessments";
import {
  buildOverview,
  prepareTradeoffDecisionInbox,
} from "@/server/services/overview";

export default async function Inbox() {
  const { client, timezone } = await requireUser();
  const requestHeaders = await headers();
  let decisionPreparationError: string | undefined;
  try {
    const overview = await buildOverview(client, {
      timezone: timezone ?? "UTC",
      device: deviceFromUserAgent(requestHeaders.get("user-agent")),
    });
    await prepareTradeoffDecisionInbox(client, overview);
  } catch {
    decisionPreparationError =
      "承諾風險暫時未能重新核對；已保存的收件匣內容仍可處理。";
  }
  const [inboxResult, taskResult] = await Promise.all([
    client
      .from("inbox_items")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50),
    client.from("tasks").select("id, title").limit(500),
  ]);
  const taskTitles = new Map(
    (taskResult.data ?? []).map((task) => [task.id, task.title]),
  );

  const items: InboxItemView[] = (inboxResult.data ?? []).map((row) => {
    const item = inboxDto(row);
    const parsed = parsedInboxDraft.safeParse(item.parsedDraft);
    return {
      ...item,
      parsedDraft: parsed.success ? parsed.data : null,
      linkedTaskTitle: item.linkedTaskId
        ? (taskTitles.get(item.linkedTaskId) ?? null)
        : null,
    };
  });
  const initialLoadError =
    inboxResult.error || taskResult.error
      ? "暫時無法讀取已保存的收件匣。你仍可輸入原文，系統會保留失敗時的文字。"
      : decisionPreparationError;

  return (
    <>
      <header className="page-header letter-header">
        <p className="eyebrow">需要你回答或確認的事</p>
        <h1>待處理收件箱</h1>
        <p className="page-summary">
          回答 AI
          追問或回報方案進展，系統會把有根據的內容更新到任務；原始快速記錄仍可分類及建立任務。
        </p>
      </header>
      <InboxWorkspace
        initialItems={items}
        initialLoadError={initialLoadError}
        timezone={timezone ?? "UTC"}
      />
    </>
  );
}
