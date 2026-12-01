import type { Metadata, Viewport } from "next";
import { Navigation } from "@/components/navigation";
import "./globals.css";
export const metadata: Metadata = {
  title: "FOCUS OS",
  description: "現在可以開始的一件工作",
  manifest: "/manifest.webmanifest",
  applicationName: "FOCUS OS",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "FOCUS OS",
  },
  icons: {
    icon: "/icons/focus-os.svg",
    apple: "/icons/focus-os-192.png",
  },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f5f4ef" },
    { media: "(prefers-color-scheme: dark)", color: "#171b19" },
  ],
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>
        <a className="skip" href="#main">
          跳到主要內容
        </a>
        <Navigation />
        <main id="main">{children}</main>
      </body>
    </html>
  );
}
