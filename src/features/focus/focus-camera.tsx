"use client";

import Link from "next/link";
import { useState } from "react";
import { StudioPrint } from "@/components/studio-print";

import { QuickCapture } from "./quick-capture";

const photos = [
  { image: "/art/focus-window.webp", label: "開始專注", href: null },
  { image: "/art/inbox-window.webp", label: "打開收件匣", href: "/inbox" },
  { image: "/art/tasks-window.webp", label: "查看任務", href: "/tasks" },
] as const;

export function FocusCamera({
  userId,
  onStart,
}: {
  userId: string;
  onStart: () => void;
}) {
  const [exposure, setExposure] = useState(0);
  const photo = photos[exposure % photos.length];
  const previous = photos[(exposure + photos.length - 1) % photos.length];
  const print = (
    <>
      <StudioPrint src={photo.image} />
      <span className="print-caption">{photo.label}</span>
    </>
  );

  return (
    <div className="instant-camera">
      <button
        type="button"
        className="camera-body"
        aria-label="按快門，換下一張相紙"
        onClick={() => setExposure((n) => n + 1)}
      />
      <div className="camera-sheet">
        <QuickCapture userId={userId} multiline />
        <div
          className="film-slot"
          key={exposure}
          data-developed={exposure > 0 || undefined}
        >
          {exposure > 0 && (
            <span className="camera-film old-film" aria-hidden="true">
              <StudioPrint src={previous.image} />
              <span className="print-caption">{previous.label}</span>
            </span>
          )}
          {photo.href ? (
            <Link className="camera-film" href={photo.href}>
              {print}
            </Link>
          ) : (
            <button
              className="camera-film"
              type="button"
              onClick={onStart}
              aria-label="開始，顯示現在要做的工作"
            >
              {print}
            </button>
          )}
        </div>
      </div>
      <span className="visually-hidden" role="status">
        第 {(exposure % photos.length) + 1} 張，共三張。{photo.label}
      </span>
    </div>
  );
}
