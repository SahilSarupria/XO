# ADR 0077: verified company domains, and the customer's own identity provider

- Status: accepted (decided by Claude under the owner's delegation, 1 December 2026)
- Date: 2026-12-01

## Context

The pilot's people should not need an operator to bind each sign-in by hand. `docs/studio/SELF_ONBOARDING.md` designed company
domains (step 3), but they were not built. Readiness gate R3 asks for the customer's own identity provider.

## Decision

**Company domains.**

- An organization owner claims a domain, and XO gives a value to publish as the DNS TXT record `_xo-verify.<domain>`.
- An owner or admin asks XO to check the record. Once it is found, the domain is verified.
- After that, a person who signs in with a verified address at the domain joins the organization as a member. This happens on
  their first sign-in, and also for anyone already signed up. A revoked binding is never brought back this way.
- **Guards:**
  - A public mail domain (Gmail, Outlook, Hotmail, Rediffmail and others) can never be claimed.
  - Only one organization can hold a domain at a time.
  - A personal organization cannot claim a domain.
  - With Google, the account must belong to that Google Workspace (`hd` equals the domain), not merely carry an address there.
  - The scheduler checks every verified domain again once a day. A missing record pauses joining until the record is back.
  - New identities made this way count against the self-sign-up daily cap.
- **The address is used for this decision only.** The ID-token verifier now returns `email`, `email_verified` and `hd` for it. They
  are never stored or logged, and the organization's audit records ids only.

**The customer's identity provider.** People can sign in through any OpenID Connect provider, Microsoft Entra ID included. This
already worked through the generic path: Studio signs in at the provider, and the API verifies its access tokens with
`XO_API_OIDC_ISSUER` and `XO_API_OIDC_AUDIENCE`. For Entra:

- the issuer is `https://login.microsoftonline.com/<tenant id>/v2.0`;
- the app registration must issue v2 access tokens (`accessTokenAcceptedVersion: 2`);
- the audience is the app's API (`api://…`).

Those people are bound by an operator, or they join through a company domain once the provider's session sign-in is used.

## Consequences

- Aastha's colleagues at instaraksha.com (Google Workspace) join Aastha's organization by signing in with Google, once the
  domain is verified.
- SAML is not built. A customer whose identity provider speaks only SAML needs a bridge (most offer OIDC).
- A plan's member limit is not checked when someone joins by domain. Plans are applied only on instances that name a plans file.
