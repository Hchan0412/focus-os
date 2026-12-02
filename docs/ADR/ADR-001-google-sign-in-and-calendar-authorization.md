# ADR-001: Google sign-in and calendar authorization stay separate

- Date: 2026-12-02
- Status: Accepted by the product owner

## Context

FOCUS OS currently authenticates the allowlisted owner with Supabase email and
password. The product already integrates Google Calendar through a separate
OAuth flow with only FreeBusy and CalendarList read-only scopes.

The owner asked whether authentication should move to Google and whether the
calendar connection should happen immediately after login. Combining both
purposes into one OAuth grant would make calendar denial, refresh-token expiry
and calendar revocation affect the ability to authenticate.

## Decision

1. Supabase Auth uses Google as the primary identity provider.
2. Email and password remain an explicit fallback for migration, local tests or
   break-glass use. Production defaults to Google-only UI.
3. An existing owner links Google to the current `auth.users.id`; FOCUS OS does
   not create a replacement Auth user and migrate data by assumption.
4. After timezone confirmation, first login shows `/onboarding/calendar`. The
   user may connect Google Calendar or continue to `/focus` without it.
5. Calendar authorization remains a second, explicit OAuth flow with only
   `calendar.freebusy` and `calendar.calendarlist.readonly`.
6. Login and Calendar use separate Google OAuth clients in the same Google Cloud
   project. The calendar callback cannot create or upgrade a FOCUS session.
7. Account deletion can use a fresh Google reauthentication. The callback must
   verify a short-lived encrypted intent and the same owner UUID before deletion.

## Alternatives considered

- Keep password login and only reduce calendar setup friction: rejected because
  it does not address the requested authentication simplification.
- Authenticate and request calendar scopes in one Google consent: rejected
  because rejecting or revoking calendar access would become coupled to login.
- Create a new Google Auth user and copy all rows: rejected because all private
  tables, RLS and history use the original `auth.users.id`.
- Force calendar connection during onboarding: rejected because core Focus
  functions must remain available when the user declines or Google fails.

## Consequences

- Existing owners need a one-time identity-linking step while password fallback
  is enabled.
- Automated tests may inject password identities only in isolated local/test
  environments.
- The product has a dependency on Google availability for its primary login;
  a password break-glass identity may be retained until the owner accepts the
  operational risk.
- Login refresh tokens and Calendar refresh tokens remain independently stored,
  revoked and audited.

## Verification

- Allowed Google identity resolves to the pre-existing owner UUID.
- A valid non-owner Auth session is rejected from every private page.
- Declining calendar onboarding still permits the complete core Focus flow.
- Revoking Google Calendar leaves the FOCUS session active.
- Login and Calendar callbacks, scopes and OAuth clients are distinct.
- Account deletion through Google succeeds only with a valid short-lived
  reauthentication intent for the same owner.
