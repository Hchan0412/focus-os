"use client";

import { useEffect, useRef, useState } from "react";
import {
  cachedOutboxCount,
  ensurePrivateCacheAccount,
  flushInboxOutbox,
  loadCachedRecommendation,
} from "./private-cache";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice?: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type RuntimeState = {
  online: boolean;
  standalone: boolean;
  lastSavedAt: string | null;
  pendingCaptures: number;
  updateReady: boolean;
};

function formatSavedAt(value: string | null) {
  if (!value) return "尚未有本機推薦快取";
  return new Intl.DateTimeFormat("zh-HK", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function isStale(value: string | null) {
  return Boolean(value && Date.now() - Date.parse(value) > 24 * 60 * 60_000);
}

function installInstructions() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(agent))
    return "在 Safari 按「分享」，再選「加入主畫面」。";
  if (/Macintosh/i.test(agent) && /Safari/i.test(agent))
    return "在 Safari 選「檔案」→「加入 Dock」。";
  return "在瀏覽器選單選擇「安裝 FOCUS OS」或「安裝應用程式」。";
}

export function PwaRuntime({
  userId,
  placement = "focus",
}: {
  userId: string;
  placement?: "focus" | "settings";
}) {
  const installDialog = useRef<HTMLDialogElement>(null);
  const installPrompt = useRef<InstallPromptEvent | null>(null);
  const [installMessage, setInstallMessage] = useState(
    "在瀏覽器選單選擇「安裝 FOCUS OS」或「安裝應用程式」。",
  );
  const [state, setState] = useState<RuntimeState>({
    online: true,
    standalone: false,
    lastSavedAt: null,
    pendingCaptures: 0,
    updateReady: false,
  });
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setInstallMessage(installInstructions());
  }, []);

  useEffect(() => {
    let active = true;
    let registration: ServiceWorkerRegistration | null = null;

    async function refresh() {
      const [snapshot, pending] = await Promise.all([
        loadCachedRecommendation(userId),
        cachedOutboxCount(userId),
      ]);
      if (!active) return;
      setState((current) => ({
        ...current,
        lastSavedAt: snapshot?.savedAt ?? null,
        pendingCaptures: pending,
      }));
    }

    async function flush() {
      if (!navigator.onLine) return;
      const result = await flushInboxOutbox(userId);
      if (!active) return;
      setState((current) => ({
        ...current,
        pendingCaptures: result.remaining,
      }));
      if (result.sent > 0) {
        setMessage(
          `已將 ${result.sent} 條離線原文同步到收件匣；相同 UUID 不會重複建立。`,
        );
        window.dispatchEvent(
          new CustomEvent("focus-outbox-flushed", {
            detail: { sent: result.sent },
          }),
        );
      }
    }

    function updateConnectionState() {
      if (!active) return;
      setState((current) => ({ ...current, online: navigator.onLine }));
      if (navigator.onLine) void flush();
    }

    function handlePrompt(event: Event) {
      event.preventDefault();
      installPrompt.current = event as InstallPromptEvent;
    }

    function handleFlushed() {
      void refresh();
    }

    async function register() {
      await ensurePrivateCacheAccount(userId);
      await refresh();
      if (!("serviceWorker" in navigator)) return;
      try {
        registration = await navigator.serviceWorker.register("/sw.js", {
          scope: "/",
          updateViaCache: "none",
        });
        if (registration.waiting && active)
          setState((current) => ({ ...current, updateReady: true }));
        registration.addEventListener("updatefound", () => {
          const worker = registration?.installing;
          worker?.addEventListener("statechange", () => {
            if (
              worker.state === "installed" &&
              navigator.serviceWorker.controller &&
              active
            )
              setState((current) => ({ ...current, updateReady: true }));
          });
        });
      } catch {
        if (active) setMessage("瀏覽器未能啟用離線外殼；線上功能仍可使用。");
      }
      if (navigator.onLine) void flush();
    }

    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    setState((current) => ({
      ...current,
      online: navigator.onLine,
      standalone,
    }));
    void register();
    window.addEventListener("online", updateConnectionState);
    window.addEventListener("offline", updateConnectionState);
    window.addEventListener("focus", updateConnectionState);
    window.addEventListener("beforeinstallprompt", handlePrompt);
    window.addEventListener("focus-outbox-flushed", handleFlushed);

    return () => {
      active = false;
      window.removeEventListener("online", updateConnectionState);
      window.removeEventListener("offline", updateConnectionState);
      window.removeEventListener("focus", updateConnectionState);
      window.removeEventListener("beforeinstallprompt", handlePrompt);
      window.removeEventListener("focus-outbox-flushed", handleFlushed);
    };
  }, [userId]);

  async function install() {
    if (installPrompt.current) {
      await installPrompt.current.prompt();
      const choice = await installPrompt.current.userChoice;
      installPrompt.current = null;
      if (choice?.outcome === "accepted") {
        setMessage("已開始安裝 FOCUS OS。");
        return;
      }
    }
    installDialog.current?.showModal();
  }

  async function applyUpdate() {
    const registration = await navigator.serviceWorker.ready;
    registration.waiting?.postMessage({ type: "SKIP_WAITING" });
    window.location.reload();
  }

  const stale = isStale(state.lastSavedAt);
  return (
    <section
      className={`pwa-runtime pwa-runtime-${placement}`}
      aria-label="PWA 與離線狀態"
    >
      <div className="pwa-runtime-row">
        <span
          className={`pwa-connection ${state.online ? "online" : "offline"}`}
        >
          {state.online ? "已連線" : "離線"}
        </span>
        <span className="pwa-meta">
          最近推薦快取：{formatSavedAt(state.lastSavedAt)}
          {stale ? "（已過 24 小時，可能過期）" : ""}
        </span>
        <span className="pwa-meta">
          {state.pendingCaptures > 0
            ? `${state.pendingCaptures} 條原文待同步`
            : "沒有待同步原文"}
        </span>
        {state.standalone ? (
          <span className="pwa-installed">已以 App 模式開啟</span>
        ) : (
          <button type="button" onClick={() => void install()}>
            安裝至主畫面／Dock
          </button>
        )}
        {state.updateReady ? (
          <button type="button" onClick={() => void applyUpdate()}>
            更新並重新載入
          </button>
        ) : null}
      </div>
      {message ? (
        <p className="pwa-message" role="status">
          {message}
        </p>
      ) : null}
      <dialog ref={installDialog}>
        <h2>安裝 FOCUS OS</h2>
        <p>{installMessage}</p>
        <p>
          安裝後仍會使用同一個 HTTPS
          網址及登入狀態；離線只保留最近推薦與未同步原文。
        </p>
        <form method="dialog">
          <button type="submit">知道了</button>
        </form>
      </dialog>
    </section>
  );
}
