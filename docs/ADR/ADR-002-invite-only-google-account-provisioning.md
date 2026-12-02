# ADR-002: Invite-only Google account provisioning

- Date: 2026-12-02
- Status: Accepted by the product owner

## Context

The first Google sign-in release supported only the pre-provisioned owner. A
new Google identity received `signup_disabled`. The owner wants an unused
Google account to receive a new FOCUS OS account on first login, while retaining
cross-account isolation and avoiding unrestricted public registration.

## Decision

1. FOCUS OS keeps a single owner identified by `FOCUS_OWNER_ID`.
2. The owner can create, list and revoke email invitations in `/settings`.
3. Supabase sign-up is enabled so an invited Google identity can be created.
4. Email and password providers remain enabled for pre-provisioned migration
   accounts, but password authentication cannot claim an invitation.
5. `claim_account_invite()` accepts only a verified email with a pending invite
   and a linked Google identity. It records the exact Auth UUID.
6. Every protected page and API resolves access through the owner/invite gate,
   not the UI alone.
7. Revoking an invite clears the accepted UUID and causes the next protected
   request to be rejected.

## Consequences

- A new invited Google user gets a profile, timezone onboarding and optional
  calendar setup automatically.
- An uninvited authenticated user cannot reach FOCUS data.
- The alpha allows uninvited email/password Auth rows to exist at the Supabase
  layer, but they have no FOCUS access and cannot claim an invite without Google.
- Before unrestricted public registration, add a Supabase Auth
  `before_user_created` hook or equivalent server-side rejection to prevent
  uninvited Auth-row creation.

## Verification

- Owner can create and see a pending invite on desktop and mobile.
- A matching invited password user receives `GOOGLE_IDENTITY_REQUIRED`.
- A valid uninvited session is rejected from private pages and APIs.
- A matching Google identity can claim a pending invite and finish onboarding.
- Revocation and user deletion preserve account/data isolation.
