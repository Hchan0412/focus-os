# DEV-015–017 acceptance evidence

Status: accepted by the product owner on 2026-12-01 after local automated and visual verification.

## What to check

- `/focus` creates one server-side work session only after “開始專注”; the timer is derived from server interval timestamps rather than incrementing a local counter.
- The session area contains only one timer and its controls; it does not repeat the task title, status badge or suggested duration already shown above.
- Reopening or refreshing resumes the same unfinished session.
- A second browser/device sees that another device owns the session and must explicitly take over. The old device's stale update is rejected.
- In the old window, takeover restricts write access but the server-derived timer continues to display. That window must explicitly take over before it can operate the session again.
- A taken-over window hides pause, complete, end, switch and all feedback/end forms; “接管此工作階段” is its only session action.
- Widths up to 1024 CSS pixels use the bottom navigation so narrow split-screen/private windows keep the full Focus card usable.
- Takeover and post-finish next-work screens keep the established Focus recommendation layout instead of switching to a reduced session-only view.
- While an unfinished session is visible, every opened window reconciles with the server every five seconds and immediately on focus, reconnect or visibility recovery. If another device finishes it, the old window stops its timer and explains why.
- An old finish form can be submitted after another device has already finished; it returns the finished session without recording duplicate time.
- Pause closes the current activity interval; resume opens a new interval. Paused time is not counted.
- Completing the session records active seconds once, marks the task completed and sets remaining work to zero.
- Ending unfinished work requires only a progress note. Remaining minutes are optional, and there is no separate outcome selector.
- When suggested time is reached, the UI asks whether to continue, report progress, adjust remaining time or finish. It never auto-stops the session.
- “切換工作” previews the next eligible task first. Only “確認切換” ends the current session, records the reason and starts the new task.
- Leaving or locking the device does not pause work. It also does not add a separate finish confirmation: clicking “結束專注” records the server-derived elapsed time and saves progress.

## Automated evidence

| Check | Result |
| --- | --- |
| `pnpm lint` | PASS, 132 files |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS, 63/63 |
| `pnpm test:sessions` | PASS, concurrent start, pause/resume, takeover, idempotent finish, feedback, switch and long-gap confirmation |
| `pnpm exec supabase db lint --local` | PASS with 2 unused-variable warnings on completed RPCs; no schema errors |
| `pnpm exec next build --webpack` | PASS |
| Playwright desktop and mobile | PASS, 24/24 including session timer, takeover, old-window reconciliation, partial completion and confirmed switch |

## Visual evidence

- [Running session, desktop](session-running-desktop.png)
- [Running session, mobile](session-running-mobile.png)
- [Partial-completion form, desktop](session-feedback-desktop.png)
- [Partial-completion form, mobile](session-feedback-mobile.png)
- [Confirmed switch preview, desktop](session-switch-desktop.png)
- [Confirmed switch preview, mobile](session-switch-mobile.png)
- [Takeover keeps the normal Focus layout, desktop](session-takeover-desktop.png)
- [Takeover keeps the normal Focus layout, mobile](session-takeover-mobile.png)
- [Old window stops after another device finishes, desktop](session-stale-finished-desktop.png)
- [Old window stops after another device finishes, mobile](session-stale-finished-mobile.png)
- [Original window still shows server time after takeover, desktop](session-old-window-running-desktop.png)
- [Original window still shows server time after takeover, mobile](session-old-window-running-mobile.png)
- [Next work keeps the established Focus layout, desktop](session-next-work-desktop.png)
- [Next work keeps the established Focus layout, mobile](session-next-work-mobile.png)
- [Narrow private window after takeover, desktop](session-takeover-narrow-desktop.png)
- [Newly opened tab before any reload, desktop](session-new-tab-initial-desktop.png)

## Known limits

- Chromium desktop and mobile viewport tests passed. Safari, physical iPhone lock-screen recovery and iPad smoke testing remain `NOT RUN`.
- Supabase Realtime is not used yet. Open windows poll the authoritative session every five seconds and reconcile immediately after focus, reconnect or visibility recovery; cross-tab push is not implemented.
- Staging/production migrations and deployment remain `NOT RUN`. The migration has only been applied to the isolated local Supabase database.
