# DEV-021–023 acceptance

This directory records the PWA, data-control and final MVP acceptance evidence. The automated checks use disposable loopback Supabase accounts and Chromium desktop/mobile viewports.

## DEV-021 PWA and offline inbox

| Check | Result |
| --- | --- |
| Manifest name, start URL, standalone display, 192/512/maskable icons | PASS |
| Service Worker caches only versioned static assets and offline shell; excludes API, auth and private SSR HTML | PASS by implementation and offline request test |
| Offline reload shows the last saved recommendation | PASS, Chromium desktop and mobile |
| Offline original text is saved in account-scoped IndexedDB | PASS |
| Reconnect sends the same UUID once and only creates one inbox row | PASS, desktop and mobile |
| Logout clears IndexedDB entries and active account metadata | PASS, desktop and mobile |
| iPhone Add to Home Screen and Mac Add to Dock on physical devices | `NOT RUN`; requires an interactive Safari/device verification session |

![Offline desktop](pwa-offline-desktop.png)

![Offline mobile](pwa-offline-mobile.png)

## DEV-022 data controls and deployment preparation

| Check | Result |
| --- | --- |
| Authenticated JSON export downloads and contains task/inbox data | PASS |
| Export excludes Google token ciphertext, server key and password | PASS |
| Wrong password returns `401 REAUTHENTICATION_FAILED` and leaves account intact | PASS |
| Exact confirmation plus password deletes Auth user and cascades app rows | PASS on an independent disposable owner |
| Google revocation is attempted before account deletion and failure is fail-closed | PASS; live hosted Google revocation completed and Google Account no longer lists Focus OS |
| Local DB backup/restore and DEV-022 migration presence | PASS; 10 profiles, 61 tasks and 18 inbox rows restored; migrations 029 and 030 present |
| Local/test is isolated in loopback origins | PASS |
| Hosted Preview static shell | PASS; login, manifest, Service Worker and offline shell load over HTTPS |
| Hosted Preview database isolation | PASS; Preview uses a new `focus-os-test` project and disposable owner |
| Hosted authenticated MVP journey | PASS; capture → recommendation → session → completion → next recommendation |
| Remote migration history and schema | PASS; 30/30 migrations synchronized, 21 public tables |
| Hosted Google OAuth, multi-calendar source selection and FreeBusy sync | PASS; selected 2 calendars and synced 14-day coverage |
| Google token revocation | PASS; FOCUS OS status became revoked, busy intervals became 0, and Google linked apps no longer lists Focus OS |
| Vercel Development/Production isolation | `NOT RUN`; those Vercel environments contain no application variables |
| Frozen Shortcuts env credentials removed from Vercel Preview | PASS; all four legacy names are absent |
| Underlying legacy Supabase test secret rotated/deleted | `NOT RUN`; removing the Vercel copy does not rotate the source credential |
| Existing Vercel Protection Bypass for Automation revoked | PASS; final count is 0 and original SSO mode is restored |

![Data controls desktop](data-controls-desktop.png)

Retention, deployment configuration and the restore command are recorded in [deployment.md](../../deployment.md).

Hosted Google Calendar screenshots are intentionally excluded from the public
repository because they contained the real account email and personal calendar
labels. The verification result is recorded in text instead.

## DEV-023 full MVP acceptance matrix

Status meanings: `PASS` has executed evidence, `PARTIAL` has automated or local evidence but an unresolved required platform/device check, and `NOT RUN` has no valid execution evidence.

| Requirement | Current status | Evidence or gap |
| --- | --- | --- |
| FR-01 Web, responsive and PWA | PARTIAL | Chromium desktop/mobile and PWA install manifest pass; physical Mac/iPhone/iPad installation not run |
| FR-02 Capture, AI/local parse and confirmation | PASS | Existing AI and inbox E2E plus current offline capture checks |
| FR-03 Daily assessment without forced schedule | PASS | Existing deterministic decision tests and E2E |
| FR-04 One recommendation or no action | PASS | T01–T06/T20 automated coverage |
| FR-05 AI primary with confirmed override | PASS | Existing AI fallback and switch tests |
| FR-06 Ask before delay/overrun and do not silently replace work | PASS | Existing session/feedback/risk tests |
| FR-07 Capacity tradeoffs | PASS | Existing overview/tradeoff tests |
| FR-08 Suggested target date separate from hard deadline | PASS | Existing parser/task tests |
| FR-09 Suggested session length, non-forced stop | PASS | Existing Focus/session tests |
| FR-10 Decompose work into next actions | PASS | Existing Focus help flow |
| FR-11 Record sessions and actual work | PASS locally | Session integration and E2E; live lock-screen device test not run |
| FR-12 Calendar integration and runtime failures | PARTIAL | Live hosted OAuth/FreeBusy/revocation and failure automation pass; physical-device calendar UX remains unverified |
| FR-13 Cross-device consistency | PARTIAL | Chromium multi-window takeover passes; physical iPhone lock-screen/device test not run |
| FR-14 Manual capacity always available | PASS | Capacity and calendar-failure E2E |
| FR-15 Personal account access and data control | PASS locally | Auth isolation, export and disposable-account deletion pass |
| NFR-01 Open to recommendation ≤10s with p50/p95 | `NOT RUN` | No production-like latency sample |
| NFR-02 Capture in ≤15s | PASS | Existing timed E2E and current offline path |
| NFR-03 One recommendation | PASS | Focus E2E |
| NFR-04 Understandable failure and offline state | PASS | Offline/error-state E2E |
| NFR-05 One active session | PASS locally | DB race/integration test; physical devices not run |
| NFR-06 Account isolation and no browser secrets | PASS | Existing RLS/API tests, export scan and client boundary review |
| NFR-07 Real Safari/iPhone PWA/Mac Safari/PWA/iPad | `NOT RUN` | Requires physical-device checks |
| NFR-08 Traceable recommendations | PASS | Snapshot/hash/version tests |
| NFR-09 Calendar failure does not block core recommendation | PASS locally | Calendar failure fixtures and E2E |
| NFR-10 Freshness/coverage/reauthorization state | PASS locally | Calendar status tests |
| T01–T13 | PASS locally/automation | Existing decision, AI and session suites |
| T14 Offline inbox reconnect dedupe | PASS | Current desktop/mobile E2E |
| T15–T18 | PASS locally/automation | Existing version, RLS, calendar failure and manual fallback suites |
| T19 Account/cache switch cleanup | PASS | Current logout cache-count check and account deletion E2E |
| T20 No suitable work | PASS | Existing no-action E2E |
| T21–T22 OAuth/token/calendar failure behavior | PASS | Automated failure cases plus live hosted formal OAuth, FreeBusy sync and Google revocation |

### Full MVP smoke result

The end-to-end journey `login → capture → recommendation → work session → feedback → next recommendation` is covered by the existing Playwright suite. The current change adds offline capture/reconnect, export, failed reauthentication and disposable-account deletion to the same production build.

Executed on 2026-12-01:

- `pnpm test:e2e`: main desktop/mobile suite 32/32 PASS.
- Disposable account-deletion suite: 1/1 executed PASS; one duplicate mobile project skipped because the account is intentionally deleted once.
- `pnpm test`: 80/80 PASS.
- Data integrations: DEV-005 4/4, DEV-006 1/1, DEV-007 2/2, DEV-008 2/2, DEV-009–011 1/1, DEV-012–014 1/1, DEV-015–017 1/1, DEV-018–020 3/3 and Google client 5/5 PASS.
- `pnpm lint`, `pnpm typecheck`, webpack production build and `supabase db lint --local` PASS. SQL lint retains three existing unused-variable warnings and reports no schema errors.

Physical Mac Safari, iPhone PWA install/lock-screen recovery, iPad Safari, hosted Production configuration, provider backup retention and real p50/p95 measurements remain `NOT RUN`. DEV-023 is therefore locally, hosted-Preview and OAuth verified, but not yet a complete real-device or Production acceptance.

### Visual acceptance

The user-facing checks are: open `/focus`, use the installation/status bar, go offline and reload to see the saved recommendation, save one sentence offline, reconnect and find exactly one inbox row, then open `/settings` to download JSON or use the guarded delete control. The screenshots above show the actual offline and data-control layouts. Password, tokens and server secrets are not displayed.
- Hosted Preview static requests: login/manifest/Service Worker/offline shell 4/4 PASS; private export without login returns 401.
- Hosted authenticated flow, Google multi-calendar sync, private export scan and live token revocation PASS.
