import type { Metadata } from "next";
import { Navigation } from "@/components/navigation";
import "./globals.css";
export const metadata: Metadata = {
  title: "FOCUS OS",
  description: "現在可以開始的一件工作",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>
        <a className="skip" href="#main">
          跳到主要內容
        </a>
        <aside>
          <strong className="brand">FOCUS OS</strong>
          <Navigation />
        </aside>
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
