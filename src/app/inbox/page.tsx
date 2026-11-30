import { InboxWorkspace } from "@/features/inbox/inbox-workspace";
import { requireOwner } from "@/server/auth/session";
import { inboxDto } from "@/server/repositories/rows";

export default async function Inbox() {
  const { client, timezone } = await requireOwner();
  const { data, error } = await client
    .from("inbox_items")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  const items = (data ?? []).map(inboxDto);
  const initialLoadError = error
    ? "暫時無法讀取已保存的收件匣。你仍可輸入原文，系統會保留失敗時的文字。"
    : undefined;

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">快速捕捉</p>
        <h1>收件匣</h1>
        <p className="page-summary">
          先把原文放下。分類、任務細節或 AI 整理都可以稍後再做。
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
