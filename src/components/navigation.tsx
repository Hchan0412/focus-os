"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { routes } from "./routes";

export function Navigation() {
  const path = usePathname();
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const current = routes.find(
    ({ slug }) => path === `/${slug}` || path.startsWith(`/${slug}/`),
  );
  const loggedOut = path === "/login";

  return (
    <header className="studio-masthead">
      {loggedOut ? (
        <strong className="studio-logo">Focus OS</strong>
      ) : (
        <Link
          className="studio-logo"
          href="/focus"
          aria-label="FOCUS OS 專注首頁"
        >
          Focus OS
        </Link>
      )}
      {!loggedOut && (
        <>
          <button
            type="button"
            className="menu-trigger"
            aria-label="開啟選單"
            aria-controls="studio-menu"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => {
              dialog.current?.showModal();
              setOpen(true);
            }}
          >
            <span aria-hidden="true">Menu</span>
            <span className="menu-lines" aria-hidden="true" />
          </button>
          <dialog
            className="studio-menu"
            id="studio-menu"
            ref={dialog}
            aria-label="主要選單"
            onClose={() => setOpen(false)}
          >
            <div className="menu-top">
              <span className="studio-logo">Focus OS</span>
              <button
                type="button"
                className="menu-trigger"
                aria-label="關閉選單"
                onClick={() => dialog.current?.close()}
              >
                Close <span aria-hidden="true">×</span>
              </button>
            </div>
            <nav className="tag-line" aria-label="主要導覽">
              {routes.map(({ slug, label }) => (
                <Link
                  key={slug}
                  href={`/${slug}`}
                  aria-label={label}
                  aria-current={current?.slug === slug ? "page" : undefined}
                  onNavigate={() => dialog.current?.close()}
                >
                  <span className="tag-paper">
                    <span
                      className={`tag-sticker sticker-${slug}`}
                      aria-hidden="true"
                    />
                    <span className="tag-label">{label}</span>
                    <span className="tag-english" lang="en" aria-hidden="true">
                      {slug}
                    </span>
                  </span>
                </Link>
              ))}
            </nav>
          </dialog>
        </>
      )}
    </header>
  );
}
