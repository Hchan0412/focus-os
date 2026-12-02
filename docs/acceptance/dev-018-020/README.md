# DEV-018–020 implementation evidence

Status: accepted by the product owner on 2026-12-01 after local automated, integration and visual verification.

## What is implemented

- DEV-018 stores a Google connection per FOCUS owner, persists only an AES-256-GCM encrypted refresh token, uses a short-lived single-use server-bound OAuth state with PKCE, lists and selects up to 50 calendars, batches FreeBusy, and displays ready/syncing/stale/incomplete/reauthorization states.
- Partial FreeBusy failure preserves the failed source's last successful intervals and marks it stale; it is never interpreted as free time. Manual capacity and deterministic recommendations remain available when Google is disabled, unavailable or invalid.
- `/overview` shows work-time and completed-task statistics only. Deadline commitments, remaining work and shortfall are evaluated when the attention inbox opens.
- Scope, capacity and deadline options are sent to the attention inbox. The inbox presents all choices with consequences, assumptions, a model-adjusted shortfall and a next action; selecting one creates the follow-up action without changing the task automatically.
- DEV-020 refreshes category estimation profiles from the most recent 20 reliable completed samples, requires at least 5 samples, and clamps the median `actual / original` factor to 1.0–3.0. New task estimates use this factor; confirmed remaining minutes are not overwritten.

## Automated evidence

| Check | Result |
| --- | --- |
| `pnpm lint` | PASS, 161 files |
| `pnpm typecheck` | PASS after `next typegen` |
| `pnpm test` | PASS, 74/74 |
| `pnpm test:calendar-risk-estimation` | PASS, 3/3 integration tests |
| `pnpm exec supabase db lint --local` | PASS, no schema errors; 3 pre-existing unused-variable warnings |
| `pnpm exec next build --webpack` | PASS, 29 static pages and all new API routes generated |
| `pnpm build` (Turbopack) | FAIL in this agent sandbox: child process could not bind a local port (`Operation not permitted`); webpack build passed |
| Playwright desktop + mobile | PASS, 28/28 |

The integration workflow checks:

- OAuth state can be consumed once only and persists an encrypted token field without returning it.
- Multiple selected sources trigger only one running sync; successful and failed sources are recorded separately.
- Cross-account reads return no calendar, busy interval or tradeoff data.
- A tradeoff selection has `pending_confirmation` status and leaves task deadline, remaining work and status unchanged; it can later be marked resolved or dismissed with optimistic version checking.
- Five reliable 1.5–1.9 samples produce factor 1.7; cancelled and `estimate_changed` samples are excluded; confirmed remaining work stays unchanged.

## Visual evidence

- [Risk overview, desktop](overview-desktop.png)
- [Risk overview, mobile](overview-mobile.png)
- [Google Calendar setup and status, desktop](calendar-settings-desktop.png)
- [Google Calendar setup and status, mobile](calendar-settings-mobile.png)
- [Trade-off follow-up inbox, desktop](inbox-followups-desktop.png)
- [Trade-off follow-up inbox, mobile](inbox-followups-mobile.png)

## Known limits / NOT RUN

- Real Google OAuth consent, live CalendarList/FreeBusy against this new callback and Google-side token revocation are `NOT RUN`: the local environment has Google client credentials but no 32-byte `GOOGLE_TOKEN_ENCRYPTION_KEY`, sync is disabled, and the existing redirect URI still points to the DEV-004 PoC callback.
- The screenshots therefore show the safe “setup incomplete” state. They do not claim a live calendar connection.
- Safari, physical iPhone/iPad, Vercel cron, staging/production migrations and deployment are `NOT RUN`.
- Single-flight is enforced in process memory and by one running sync row per user. Multi-instance callers that do not share process memory receive the existing `syncing` status rather than starting a duplicate.
