import { headers } from "next/headers";
import { OverviewWorkspace } from "@/features/overview/overview-workspace";
import { requireOwner } from "@/server/auth/session";
import { deviceFromUserAgent } from "@/server/services/assessments";
import { buildOverview, type OverviewView } from "@/server/services/overview";

export default async function Overview() {
  const { client, timezone } = await requireOwner();
  const requestHeaders = await headers();
  let overview: OverviewView | null = null;
  let loadError: string | undefined;
  try {
    overview = await buildOverview(client, {
      timezone: timezone ?? "UTC",
      device: deviceFromUserAgent(requestHeaders.get("user-agent")),
    });
  } catch {
    loadError =
      "暫時無法建立風險總覽。已保存的任務與容量不會被刪除，請稍後重新整理。";
  }
  return (
    <>
      <header className="page-header">
        <p className="eyebrow">看清缺口，再由你取捨</p>
        <h1>風險總覽</h1>
        <p className="page-summary">
          顯示哪些承諾短缺多少時間、可行方案及後果；不會自動改期限或偷偷增加工時。
        </p>
      </header>
      <OverviewWorkspace
        initialOverview={overview}
        initialLoadError={loadError}
      />
    </>
  );
}
