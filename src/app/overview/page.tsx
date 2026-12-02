import { StatisticsWorkspace } from "@/features/overview/statistics-workspace";
import { requireOwner } from "@/server/auth/session";
import { buildStatisticsView } from "@/server/services/statistics";

export default async function Overview() {
  const { client, timezone } = await requireOwner();
  let statistics = null;
  let statisticsError: string | undefined;
  try {
    statistics = await buildStatisticsView(client, {
      timezone: timezone ?? "UTC",
    });
  } catch {
    statisticsError =
      "暫時無法讀取數據統計。已保存的工作紀錄不會被刪除，請稍後重新整理。";
  }
  return (
    <>
      <header className="page-header">
        <p className="eyebrow">看你真正投入了多久</p>
        <h1>總覽</h1>
        <p className="page-summary">
          查看每次工作時間、完成任務及 7 天、一個月、一年的投入趨勢。
        </p>
      </header>

      <section
        className="overview-statistics-section"
        aria-labelledby="overview-statistics-title"
      >
        <div className="section-heading">
          <div>
            <p className="eyebrow">工作紀錄</p>
            <h2 id="overview-statistics-title">數據統計</h2>
          </div>
          <p className="section-note">
            切換期間後，數字、圖表與下方紀錄會同步更新。
          </p>
        </div>
        {statistics ? (
          <StatisticsWorkspace statistics={statistics} />
        ) : (
          <p className="overview-empty" role="alert">
            {statisticsError ?? "暫時無法讀取數據統計。"}
          </p>
        )}
      </section>
    </>
  );
}
