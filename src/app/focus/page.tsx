import { FocusCard } from "@/features/focus/focus-card";
import { requireOwner } from "@/server/auth/session";
export default async function Focus() {
  await requireOwner();
  return (
    <>
      <h1>目前專注</h1>
      <FocusCard />
    </>
  );
}
