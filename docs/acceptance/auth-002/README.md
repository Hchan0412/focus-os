# AUTH-002 invite-only Google account provisioning

Status: accepted by the product owner on 2026-12-02.

## What to check

- The owner can add an invited Google email in `/settings`.
- A user with a valid Auth session but no invite is rejected from every private
  page.
- An invited email alone is not enough: the authenticated user must also have a
  Google identity. Password authentication cannot claim or hijack an invite.
- A new Google identity matching a pending invite is automatically allowed and
  keeps its own isolated profile and data.
- The existing owner does not need an invite and keeps the original Auth UUID.
- Revoking an invite ends access on the next protected request.

## Automated evidence

- The owner invite-management UI was checked on desktop and mobile.
- A disposable password-only user with a matching invite received
  `GOOGLE_IDENTITY_REQUIRED`, confirming that an email address alone cannot
  claim access.
- A valid uninvited authenticated session was rejected from all private routes.
- `pnpm lint`: PASS, 203 files.
- `pnpm exec tsc --noEmit`: PASS.
- `pnpm test`: PASS, 104/104.
- `pnpm exec next build --webpack`: PASS, 36 static pages.
- Full Playwright regression: PASS, 42/42.
- Disposable account deletion: PASS, 1/1 with the duplicate mobile run skipped.
- AUTH-001 focused onboarding/login: PASS, 4/4.
- Local migrations `034`–`037` applied; database lint reported only the three
  established unused-variable warnings and no schema errors.

## Known limits

- Google-owned screens are not captured automatically; the product owner
  completed the interactive new-account consent and accepted the flow.
- Supabase public sign-up is enabled globally to permit invited Google users.
  The email provider is also enabled so pre-provisioned password fallback users
  can sign in. An uninvited email/password Auth row can therefore be created,
  but it cannot access FOCUS OS or claim an invite without a matching Google
  identity. A Supabase Auth `before_user_created` hook should be added before a
  fully public launch.
