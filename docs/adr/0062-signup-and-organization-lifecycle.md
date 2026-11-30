# ADR 0062: self-serve sign-up and an organization's lifecycle (P-2)

- Status: accepted
- Date: 2026-11-30

## Decision

1. **Sign-up.**
   - Google sign-in already self-provisions a personal identity when `XO_API_SELF_SIGNUP=1`.
   - P-2 adds email sign-up for password instances: `POST /signup/email` mails a six-digit code (15 minutes, five tries, kept
     as a digest), and the answer is the same whether or not the address has an account. `POST /signup/email/verify` then makes a
     password account bound to a new `usr_` identity, signs the person in, and makes their first organization if they name one.
   - Both paths count against `XO_API_SELF_SIGNUP_MAX_PER_DAY`.
   - Signing in never implies an organization.
2. **System mail is a port** (`SystemMail`). Tests use `FakeMailSink`, and the hosted instance's adapter is a wave T choice.
   Without an adapter, email sign-up answers 412 (not available), and an invite returns its code to the inviter only.
3. **Invites.**
   - An owner or admin invites with a role; only an owner invites an owner.
   - The code is shown once, kept as a digest, valid 7 days, single use, and never listed.
   - `POST /invites/accept` joins the signed-in person with that role, recorded in the organization's audit log.
4. **Export.**
   - An owner exports everything the organization holds as one archive: the organization record and audit log, each
     workspace's record and files, and each knowledge base, copied and verified through `copyKnowledge` into a file store.
   - Invites (secret digests) and the live database file are left out.
   - `importOrganization` restores an archive into another instance, refusing anything that already exists.
5. **Deletion.**
   - An owner asks for deletion with the organization's exact name, which starts a grace period (`XO_ORG_DELETION_GRACE_DAYS`,
     default 14).
   - During it nothing is removed and every workspace is closed (404); owners may export or cancel.
   - After it, the instance removes the workspace records and directories and the organization's directory (record, audit log,
     invites, database). It checks hourly and at start-up.
   - The instance audit keeps one `organization.deleted` event with ids and counts.

## Proof

`apps/api/test/organization-lifecycle.test.ts`:

- **Email sign-up:** a wrong code is refused, the code works only once, and an existing address is told to sign in.
- **Mail:** sign-up is unavailable without mail.
- **Invites:** single use, never listed.
- **Export round-trip:** export → import into a fresh instance → export again gives the same files and digests, the audit
  logs aside (which record the export itself). The restored owner reaches the workspace.
- **Deletion:** the organization is closed during the grace period and can be cancelled. After it, the purge removes the
  workspace files, the workspace record and the organization's directory, read from the store.

## Consequences

- **Sign-up journey:** the J10 journey in Studio's visual suite belongs to Studio (S1). The API it needs is here.
- **PostgreSQL:** with `XO_KNOWLEDGE_STORE=postgres`, deletion does not remove the knowledge rows yet.
- **Size:** exports are one JSON document, refused over 512 MB.
- **Instance audit:** events about a deleted organization's workspaces stay, carrying ids and counts only, as the instance
  audit always does.
