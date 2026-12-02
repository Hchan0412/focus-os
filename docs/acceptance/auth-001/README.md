# AUTH-001 Google login and optional calendar onboarding

Status: accepted by the product owner on 2026-12-02.

## What to check

- `/login` shows Google as the primary action.
- Password appears only as an explicit migration/test fallback.
- An existing owner can link Google to the same FOCUS OS user without replacing
  the `auth.users.id`.
- First login confirms the IANA timezone and then opens
  `/onboarding/calendar`.
- Calendar connection is optional; “稍後在設定連接” goes directly to `/focus`.
- Calendar authorization remains separate from Google sign-in and can be revoked
  without signing the user out.
- Account deletion can use a fresh Google reauthentication when configured, or
  the old password fallback while migration is enabled.

## Automated evidence

The focused Playwright test provisions a disposable loopback Supabase user with
calendar onboarding incomplete, logs in through the password fallback, verifies
the Google button, confirms the timezone, checks the optional calendar screen,
skips it, then signs in again and verifies the completed onboarding is not shown.
The same test verifies that a cancelled Google callback returns to `/login`
without creating an application session.

The test writes desktop and mobile screenshots in this directory. Google provider
exchange itself requires configured Supabase Google credentials and is recorded
separately when available.

| Check | Result |
| --- | --- |
| `pnpm lint` | PASS, 199 files |
| `pnpm exec tsc --noEmit` | PASS |
| `pnpm test` | PASS, 103/103 |
| `pnpm exec next build --webpack` | PASS, 36 static pages including `/auth/callback` and `/onboarding/calendar` |
| Full Playwright regression | PASS, 40/40 |
| Disposable account deletion | PASS, 1/1 with the mobile duplicate intentionally skipped |
| AUTH-001 focused Playwright | PASS, 4/4 (cancelled login plus onboarding, desktop/mobile) |
| Calendar/risk/estimation integration | PASS, 3/3 |

## Known limits

- Google-owned consent screens are not captured automatically; the product
  owner completed the interactive consent and accepted the flow.
- Real Google Calendar connection from onboarding and live Google account
  deletion reauthentication remain `NOT RUN`.
- Physical Safari/iPhone/iPad verification and Production deployment remain
  `NOT RUN`.
