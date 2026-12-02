"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { routes } from "./routes";
export function Navigation() {
  const path = usePathname();
  if (path === "/login") return null;
  return (
    <aside>
      <strong className="brand">FOCUS OS</strong>
      <nav aria-label="主要導覽">
        {routes.map(({ slug, label }) => {
          const href = `/${slug}`;
          return (
            <Link
              key={href}
              href={href}
              aria-current={
                path === href ||
                (slug === "overview" && path.startsWith("/overview/"))
                  ? "page"
                  : undefined
              }
            >
              {label}
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
