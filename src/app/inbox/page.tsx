import { parsedInboxDraft } from "@/contracts/ai";
import {
  type InboxItemView,
  InboxWorkspace,
} from "@/features/inbox/inbox-workspace";
import { requireOwner } from "@/server/auth/session";
import { inboxDto } from "@/server/repositories/rows";

export default async function Inbox() {
  const { client, timezone } = await requireOwner();
  const { data, error } = await client
    .from("inbox_items")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  const items: InboxItemView[] = (data ?? []).map((row) => {
    const item = inboxDto(row);
    const parsed = parsedInboxDraft.safeParse(item.parsedDraft);
    return {
      ...item,
      parsedDraft: parsed.success ? parsed.data : null,
    };
  });
  const initialLoadError = error
    ? "暫時無法讀取已保存的收件匣。你仍可輸入原文，系統會保留失敗時的文字。"
    : undefined;

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">整理稍後再處理的事</p>
        <h1>收件匣</h1>
        <p className="page-summary">
          查看從專注頁快速記下的內容，再分類或建立為任務。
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
