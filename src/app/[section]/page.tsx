import { notFound } from "next/navigation";
import { routes } from "@/components/routes";
export default async function Section({
  params,
}: {
  params: Promise<{ section: string }>;
}) {
  const { section } = await params;
  const route = routes.find((item) => item.slug === section);
  if (!route) notFound();
  return (
    <>
      <h1>{route.label}</h1>
      <p>此頁為導覽骨架，功能尚待開發。</p>
    </>
  );
}
