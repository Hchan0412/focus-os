# FOCUS OS deployment and data controls

This document records the deployable configuration boundary, account data lifecycle and the latest backup/restore rehearsal. It does not claim that a hosted production environment exists.

## Environment separation

| Environment | Purpose | Current verification |
| --- | --- | --- |
| local | Developer loopback Supabase and localhost app | PASS; app and DB use separate loopback origins |
| test | Disposable E2E users and local integration data | PASS; test users are created and removed per run |
| Preview | Hosted pre-production review | PASS; `https://focus-os-dev-004.vercel.app` uses a separate `focus-os-test` Supabase project and disposable owner |
| Production | Real owner data | `NOT RUN`; Vercel `production` and `development` currently contain no application variables |

`APP_ENV`, `APP_ORIGIN`, `NEXT_PUBLIC_SUPABASE_URL` and `FOCUS_OWNER_ID` must be set independently for each deployed environment. `src/contracts/deployment.ts` rejects localhost or HTTP origins outside local/test and rejects shared app/Supabase origins or owner IDs when an environment set is audited.

Account deletion does not require a service-role key. The primary flow uses a fresh Google sign-in, verifies a short-lived AES-GCM encrypted HttpOnly intent for the same owner, revokes Google Calendar access, then calls `delete_current_account()`. The authenticated password endpoint remains as a migration fallback while `AUTH_PASSWORD_FALLBACK_ENABLED=true`. The `SECURITY DEFINER` RPC derives the owner from `auth.uid()`, accepts no user ID parameter and deletes only the current Auth row; foreign keys cascade the owner's application rows.

Google sign-in uses Supabase Auth with a dedicated OAuth client. Google Calendar uses a separate OAuth client and callback. Linking a Google identity during migration preserves the existing `auth.users.id`, so all task, session and calendar foreign keys remain intact. Disconnecting Calendar does not sign the user out.

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact public app origin used to build `/auth/callback` |
| `AUTH_GOOGLE_ENABLED` | Shows and permits Google sign-in |
| `AUTH_PASSWORD_FALLBACK_ENABLED` | Allows password login and password deletion while account migration or local tests require it; Production should normally be `false` |
| `AUTH_REAUTH_SECRET` | Server-only Base64 32-byte key for short-lived account-deletion reauthentication intents |
| `SUPABASE_SECRET_KEY` | Server-only key used by the owner-only invite-management actions; never expose it to the browser |
| `AUTH_GOOGLE_LOGIN_CLIENT_ID` / `AUTH_GOOGLE_LOGIN_CLIENT_SECRET` | Local Supabase Google Auth provider credentials from the dedicated Login OAuth client; never reuse the Calendar client |

The Supabase organization now has two isolated projects:

| Project | Purpose | Database state |
| --- | --- | --- |
| `main` / `PRODUCTION` | Existing owner data | Not migrated or modified by DEV-021–023 testing |
| `focus-os-test` | Preview and automated hosted acceptance | 30 migrations applied; 21 public tables; one disposable owner |

The test project is in Tokyo (`ap-northeast-1`). `supabase migration list --remote` shows all 30 local/remote versions synchronized. Remote `db lint` reports only the three established unused-variable warnings and no schema errors. No production profile, Auth user, OAuth token or task was read or modified during hosted acceptance.

## Data export, retention and deletion

`GET /api/v1/export` returns an authenticated JSON attachment. It contains profile/settings, tasks, inbox and follow-up records, availability, recommendations, AI usage metadata, progress notes, work sessions/feedback, estimation profiles, tradeoff proposals and selected calendar metadata/busy intervals. Google refresh-token ciphertext, OAuth state/verifier material, mutation receipts and server credentials are excluded.

`DELETE /api/v1/account` requires the current password and the exact phrase `DELETE MY ACCOUNT`. It first attempts Google token revocation. If a connected Google credential cannot be revoked, deletion stops so the final effective credential is not discarded without a successful remote revocation attempt. With no Google connection, Auth `deleteUser` cascades all public rows through their `auth.users` foreign keys.

| Data | Retention |
| --- | --- |
| Active profile/task/inbox/session data | Until the account is deleted; MVP has no automatic expiry |
| Mutation receipts | Created with a 30-day expiry timestamp; no scheduled cleanup job is currently deployed |
| AI usage metadata | Until account deletion; prompts and task originals are not stored |
| Production backups | Target maximum 7 days; provider actual retention must be checked before release |
| Backup copies after account deletion | Not immediately erased; they expire under the provider's documented backup window |

Account deletion is irreversible in the live database. It cannot be tested against the primary owner account during routine E2E; the automated flow provisions an independent disposable owner and deletes that account only.

## Backup restore rehearsal

Run only against the isolated loopback database:

```sh
pnpm test:backup
```

The rehearsal streams a custom-format dump for `public`, `auth` and `supabase_migrations`, restores it into a fresh temporary database, checks data and migration presence, and removes that temporary database. It creates no intermediate backup file.

2026-12-01 local result: `PASS`; restored 10 profiles, 61 tasks and 18 inbox items; migrations `202612010029` and `202612010030` were present; intermediate files: 0.

## Hosted Preview status

The current working tree was deployed to Vercel Preview on 2026-12-01 and assigned to the stable test alias `https://focus-os-dev-004.vercel.app`; Production was not deployed.

Hosted checks through the authenticated Vercel access path:

| Check | Result |
| --- | --- |
| `/login` | PASS, HTTP 200 |
| `/manifest.webmanifest` | PASS, HTTP 200, `application/manifest+json` |
| `/sw.js` | PASS, HTTP 200, `application/javascript` |
| `/offline.html` | PASS, HTTP 200 |
| `/api/v1/export` without login | PASS, HTTP 401 and `private, no-store` |
| Isolated owner password login and `/focus` | PASS |
| One-row remote schema/migration check | PASS; 21 public tables and 30 migration versions |
| Export functions and account-delete RPC | PASS; both functions resolve remotely |

Preview variables now include `APP_ENV=preview`, the fixed `APP_ORIGIN`, the formal Google callback path, `GOOGLE_CALENDAR_SYNC_ENABLED=true`, the isolated Supabase URL/publishable key and disposable owner UUID. DeepSeek uses a server-only API key with `AI_ENABLED=true`, the configured daily token limit and per-minute rate limit. The old Google Calendar PoC flag is false.

The Google web OAuth client now authorizes `https://focus-os-dev-004.vercel.app/api/v1/calendar/google/callback`.

### Preview latency

The Preview originally ran Functions in Vercel `iad1` while the Supabase test project was in Tokyo (`ap-northeast-1`). Every page navigation performed several cross-Pacific database requests and took roughly 2.1–3.5 seconds. `vercel.json` now pins Functions to `hnd1`.

Measured on the same isolated account after moving to Tokyo:

| Page | Before | After |
| --- | ---: | ---: |
| 收件匣 | 2474 ms | 733 ms |
| 任務 | 2072 ms | 909 ms |
| 總覽 | 2720 ms | 901 ms |
| 設定 | 2866 ms | 509 ms |
| 專注 | 3468 ms | 739 ms |

Task creation no longer waits for `clarifyTask`. The confirm transaction responds first, then Next.js `after()` generates questions in the background. Final interaction sample:

- original text saved and acknowledged: 1109 ms;
- AI draft ready: 2679 ms;
- task creation response: 387 ms.

Live hosted acceptance on 2026-12-01:

- Logged into the isolated owner and completed capture → recommendation → session → completion → next recommendation.
- Connected Google through the formal callback with only CalendarList read-only and FreeBusy scopes.
- Selected two calendars and synced 2026-12-01 through 2026-12-14; status reached `已同步`.
- Downloaded JSON with one task and one calendar connection; token ciphertext and the login password were absent.
- Revoked the Google connection from FOCUS OS; source statuses became `connection_revoked`, the connection row is `revoked`, and busy intervals dropped to 0.
- Google Account → Linked apps showed zero `Focus-os` connections after revocation.

Vercel SSO was temporarily disabled for Google's cross-site POST callback, then restored immediately to the original `all_except_custom_domains` mode. A public request now returns the Vercel SSO redirect.

Fresh-project migration defect found and fixed: `202612010010_dev009_011_decision_metadata_fix.sql` now uses idempotent column/constraint creation because the current `202612010008` baseline already contains those columns.

## Legacy Shortcuts cleanup

The frozen Shortcuts receiver requires `CALENDAR_UPLOAD_HASH`, `CALENDAR_READ_HASH`, `CALENDAR_TEST_SUPABASE_URL` and `CALENDAR_TEST_SUPABASE_SECRET`, and only runs when `VERCEL_ENV=preview`.

All four values were removed from Vercel Preview on 2026-12-01 after the formal Google Calendar path replaced Shortcuts. A follow-up read-only Vercel environment listing showed those names absent and only the formal Google/Supabase/FOCUS settings remained.

The existing Vercel Protection Bypass for Automation was revoked. A final read-only check reports `protectionBypass.enabled=false`, `count=0`; the original `all_except_custom_domains` SSO protection remains enabled.

Known limitation: removing `CALENDAR_TEST_SUPABASE_SECRET` from Vercel does not rotate a credential at its source Supabase project. The original value is no longer present in Vercel, the repository or the local environment, and no matching legacy project remains in the visible organization, so source-side rotation cannot be proven from the available account. No production key was rotated or exposed.
