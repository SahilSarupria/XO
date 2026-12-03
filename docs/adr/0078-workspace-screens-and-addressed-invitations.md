# ADR 0078: the workspace screens, and invitations addressed to an email

- Status: proposed (written by Claude with the workspace screen redesign; for the owner to accept or change)
- Date: 2026-12-04

## Context

The workspace screen design shows who is signed in, invitations waiting for them, when each workspace was last opened, a way to
leave a workspace, and inviting teammates by email while creating one. The platform could do none of these: an invitation was
only a secret link, and no email address was kept (ADR 0077: an address was used for one decision and then dropped).

## Decision

- **This changes ADR 0077.** When a sign-in method says an address is verified, the platform keeps it against the identity, in
  `<data root>/_people/`. An unverified address is never kept. Access-key and password sign-ins have none.
- The same store keeps when each person last opened each workspace, and which invitations are addressed to an address (the
  file name is a SHA-256 of the address).
- An invitation may name an email. It then has no token: only a person signed in with that verified address can accept or
  decline it. It grants publisher, reviewer or viewer, never admin, as link invitations do. An inviter may make 30 an hour.
- A member who did not create the workspace may leave it. Organization membership is not changed.
- The region offered when creating a workspace is described as where its data is meant to stay, not where it is guaranteed to
  be, because residency is declared and an admin can change it.

## Consequences

- `_people/` holds personal data. Organization export and deletion do not cover it yet.
- No mail adapter is configured from the environment, so no invitation email is sent today. The screens say so: the person sees
  the invitation when they sign in. Setting a mail adapter and `XO_PUBLIC_BASE_URL` turns the notice on.
- People already signed in have no stored address until they next sign in.
