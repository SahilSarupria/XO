# Corporate sign-in: SAML, SCIM provisioning and instance operators (S8)

Larger customers manage people in one directory (Okta, Microsoft Entra ID, Google Workspace, OneLogin, JumpCloud, ...). XO meets
that directory in three places.

## 1. Sign-in through the company's identity provider

A **single sign-on connection** serves one or more email domains. It is OpenID Connect or SAML 2.0. An operator registers it with
`apps/api/scripts/manage-sso.ts`; changes take effect without a restart. People type their work address in Studio's "Single
sign-on" and are sent to their company's provider.

For SAML:

```bash
node --import tsx apps/api/scripts/manage-sso.ts add-saml --id acme --domains acme.com \
  --entity-id http://www.okta.com/exk123 --sso-url https://acme.okta.com/app/xo/exk123/sso/saml \
  --cert-files okta.pem [--auto-provision true]
```

Then give the identity provider this connection's metadata, `<api>/auth/saml/acme/metadata`. If the provider wants the values
typed in:

| Field                                  | Value                                     |
| -------------------------------------- | ----------------------------------------- |
| Audience / Entity ID / Identifier      | `<api>/auth/saml/acme`                    |
| ACS / Single sign-on URL / Reply URL   | `<api>/auth/saml/acme/acs`                |
| NameID                                 | persistent, or the email address          |
| Attribute with the address (if needed) | `email` (or name it: `--email-attribute`) |
| Assertion signature                    | signed (RSA-SHA256)                       |

`<api>` is `XO_PUBLIC_API_URL`, or `XO_PUBLIC_BASE_URL` followed by `/api` when the instance serves Studio and the API together.
During a certificate rotation, list both certificates (`--cert-files old.pem,new.pem`); remove the old one afterwards.

The rules XO applies are in `docs/studio/SIGN_IN_API_CONTRACT.md`. In short, the assertion must be signed by the connection's
certificate and come from its entity id. It must be addressed to this connection, recent, and answer the sign-in this browser
started. The address must be at one of the connection's domains. Sign-in started from the provider's own dashboard is refused.

## 2. Provisioning people with SCIM 2.0

An **owner** of the organization turns provisioning on by creating a token:
`POST /organizations/{orgId}/scim-tokens` (Studio has no screen for this yet). The token is shown once. In the directory's provisioning settings:

| Field             | Value                                               |
| ----------------- | --------------------------------------------------- |
| SCIM base URL     | `<api>/scim/v2` (the token answer gives it)         |
| Authentication    | HTTP header, Bearer token: the `xoscim_…` token     |
| Unique identifier | `userName` (the work address)                       |
| Supported actions | create, update, deactivate, delete users; no groups |

What follows:

- **Joining.** A provisioned, active user joins the organization as a member the first time they sign in. They join through a
  domain the organization verified (ADR 0077): with SSO, or Google or GitHub when the address is verified. While provisioning is
  on, **only** provisioned, active users join by the domain. Turning it on removes no one who joined before.
- **Deactivating or deleting** a user removes them from the organization and from every workspace in it, at once (their next
  request is refused), and they do not rejoin by signing in again. Workspaces they own stay, for an owner to hand over. The
  organization's last owner cannot be deprovisioned (the directory gets `409 mutability`).
- **Reactivating** a user who had joined gives their membership back, within the plan's member limit (`409` when no seat is left).
- **Plan limits.** A seat is taken when a person joins, not when they are provisioned.
- **Audit.** The organization's audit log records each change with ids and the active flag only. No names or addresses are
  recorded. The directory appears there as `scim:<tokenId>`.
- **Off.** Revoking the last token turns provisioning off; the people stay as they are.

Each organization holds up to 5 tokens and 50,000 provisioned users. Only the Users resource is offered; group push is not.

## 3. Instance operators

Operators run the instance itself (organization counts, deletion certificates, system mail, support access). The ones the
instance starts with are named in `XO_INSTANCE_OPERATORS`. An operator adds or removes others without a restart:

```http
GET    /instance/operators
POST   /instance/operators              { "identityId": "usr_…" }
DELETE /instance/operators/usr_…
```

Each change needs a recent sign-in and is recorded in the instance audit before it takes effect. The operators named in the
setting change only with the setting, and the last operator cannot be removed.
