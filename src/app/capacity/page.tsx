import Link from "next/link";
import { formatDateInTimeZone } from "@/domain/availability";
import {
  type AvailabilityView,
  CapacityWorkspace,
} from "@/features/capacity/capacity-workspace";
import { requireOwner } from "@/server/auth/session";
import { availabilityDto } from "@/server/repositories/rows";

export default async function Capacity() {
  const { client, timezone } = await requireOwner();
  const ownerTimezone = timezone ?? "UTC";
  const localDate = formatDateInTimeZone(new Date(), ownerTimezone);
  const { data, error } = await client
    .from("availability_days")
    .select("*")
    .eq("local_date", localDate)
    .maybeSingle();

  return (
    <>
      <header className="page-header">
        <p className="eyebrow">先定義今天真正可用的時間</p>
        <h1>工作容量</h1>
        <p className="page-summary">
          填寫每日分鐘、明確可用時段及手動忙碌區間。未知與 0
          分鐘會分開處理，沒有日曆授權也能使用。
        </p>
        <div className="actions">
          <Link className="secondary-button" href="/settings">
            返回設定
          </Link>
          <Link className="secondary-button" href="/focus">
            前往專注
          </Link>
        </div>
      </header>
      <CapacityWorkspace
        initialDate={localDate}
        timezone={ownerTimezone}
        initialAvailability={
          data ? (availabilityDto(data) as AvailabilityView) : null
        }
        initialLoadError={
          error ? "暫時無法讀取今天的容量，仍可重新整理再試。" : undefined
        }
      />
    </>
  );
}
