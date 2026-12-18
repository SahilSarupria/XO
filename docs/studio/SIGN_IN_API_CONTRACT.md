# Sign-in API contract (email link, GitHub, Google, single sign-on, signing key)

This is the wire contract between the Studio sign-in page and the XO API. Every route below is **unauthenticated**,
rate limited per client address, and answers `Cache-Control: no-store`. Errors use the API's usual envelope
`{ "error": { "code": "XO_…", "message": "…" } }`. A successful sign-in always returns the same **session** body that
`/auth/session` and `/auth/password/login` already return:

```json
{ "accessCredential": "xoas_…", "accessExpiresAt": "ISO", "refreshCredential": "xoar_…", "refreshExpiresAt": "ISO" }
```

From there nothing changes: `/auth/refresh`, `/auth/logout`, bindings, authorization on every request.

## 1. `GET /auth/providers`

What this server can do, so the page can tell a person "not set up here" instead of failing late.

`200 { "emailLink": bool, "google": bool, "github": bool, "sso": bool, "signingKey": bool }`

- `emailLink`: a mail service is configured on this instance.
- `google`: `XO_API_GOOGLE_CLIENT_ID` and `XO_API_GOOGLE_CLIENT_SECRET` are set.
- `github`: `XO_API_GITHUB_CLIENT_ID` and `XO_API_GITHUB_CLIENT_SECRET` are set.
- `sso`: at least one single sign-on connection exists.
- `signingKey`: always `true` when sessions are available.

## 2. Email link (no codes)

`POST /auth/email-link  { "email": "priya@lawfirm.com" }`

- `202 { "sent": true, "expiresInMinutes": 15, "resendAfterSeconds": 60 }`. **Always** the same answer whether or not the
  address has an account, and also while the 60 second resend cooldown is running (nothing is sent then).
- `400 XO_INVALID_ARGUMENT` when `email` is not an address. The page validates first and shows its own sentence.
- `412 XO_PRECONDITION_FAILED` when this instance has no mail service.
- `429 XO_AUTH_RATE_LIMITED`.

The mail holds one link: `${XO_PUBLIC_BASE_URL}/auth/email#token=<43 base64url chars>`. The token is in the **fragment** so
it never reaches a server log or a `Referer`. It works once and expires after 15 minutes. Opening the link does nothing by
itself (mail scanners open links); Studio's `/auth/email` page reads the fragment and calls:

`POST /auth/email-link/verify  { "token": "…" }`

- `201` session. A first-time address gets its own personal identity (`usr_…`) when self sign-up is on
  (`XO_API_SELF_SIGNUP=1`); a company-domain address joins its organization exactly as Google sign-in does.
- `401 XO_AUTH_TOKEN_INVALID` "this sign-in link is not valid or has expired" (unknown, used, expired: one answer).
- `403 XO_AUTH_IDENTITY_UNBOUND` when the address has no account and self sign-up is off.
- `429 XO_AUTH_RATE_LIMITED`.

## 3. GitHub, Google and single sign-on (browser redirect flow)

The API owns the OAuth client secret, the PKCE verifier and the `state`; Studio only carries the browser to the provider
and back.

`POST /auth/oauth/start  { "provider": "github" | "google" | "sso", "redirectUri": "…", "email"?: "…" }`

- `redirectUri` must be exactly `${XO_PUBLIC_BASE_URL}/auth/callback` or a desktop loopback `http://127.0.0.1:<1024-65535>/callback`.
- `email` is required for `sso` (its domain selects the organization's connection) and ignored otherwise.
- `201 { "authorizationUrl": "https://…", "state": "…", "expiresAt": "ISO" }`. Studio navigates the browser to
  `authorizationUrl` (the desktop app opens it in the system browser).
- `400 XO_INVALID_ARGUMENT` (bad provider, bad redirect URI, missing email for sso).
- `404 XO_NOT_FOUND` for `sso` when no connection covers that domain ("single sign-on is not set up for this address").
- `501 XO_UNIMPLEMENTED` when that provider is not configured on this server.
- `429 XO_AUTH_RATE_LIMITED`.

The provider sends the browser to `redirectUri?code=…&state=…` (or `?error=…&state=…`). Studio's `/auth/callback` page then calls:

`POST /auth/oauth/complete  { "state": "…", "code": "…" }`

- `201` session. `state` is single use (consumed whether or not the rest succeeds) and lives 10 minutes.
- `401 XO_AUTH_CHALLENGE_INVALID` unknown, used or expired state. `401 XO_AUTH_TOKEN_INVALID` the provider refused the code.
- `403 XO_AUTH_IDENTITY_UNBOUND` not authorized here (self sign-up off and no binding).
- `503 XO_AUTH_PROVIDER_UNAVAILABLE` the provider could not be reached.

Identities: Google `(https://accounts.google.com, sub)` exactly as today; GitHub `(https://github.com, <numeric user id>)`;
single sign-on `(<connection issuer>, sub)`, or `(saml:<idp entity id>, NameID)` for a SAML connection. A GitHub or single
sign-on identity that proves a verified company-domain address joins that organization (ADR 0077). Nothing the provider issues
is kept.

### SAML 2.0 connections (S8)

Studio does nothing different: `start` with `provider: "sso"` returns the identity provider's sign-in URL (an AuthnRequest,
HTTP-Redirect binding, with `RelayState` = `state`). The provider posts to the API, not to Studio:

`POST /auth/saml/{connectionId}/acs` (form: `SAMLResponse`, `RelayState`), unauthenticated, rate limited.

- `303` to `redirectUri?code=xosaml.…&state=…`; Studio's callback page calls `complete` with them as with any provider. The
  code is single use, lives 10 minutes and redeems only with its own `state`.
- `303` to `redirectUri?error=<code>&state=…` when the response is refused: `saml_invalid` (signature, issuer, audience, time,
  or it does not answer this sign-in's request), `saml_wrong_domain`, `saml_no_address`, `saml_transient_id`, `saml_not_set_up`.
  Never the provider's own text.
- `400` (a short text page, no redirect) when `RelayState` names no pending sign-in for that connection: expired, already used,
  or started at the provider (IdP-initiated sign-in is not accepted).
- `413` over 1 MB; `429` rate limited.

`GET /auth/saml/{connectionId}/metadata`: the service-provider metadata to configure the identity provider with
(`application/samlmetadata+xml`): entity id `<api>/auth/saml/{connectionId}`, ACS `<api>/auth/saml/{connectionId}/acs`, where
`<api>` is `XO_PUBLIC_API_URL`, else `${XO_PUBLIC_BASE_URL}/api`. `404` for an unknown or non-SAML connection; `501` when neither
address is set.

The assertion must be signed with one of the connection's certificates (up to 4, for a rotation), come from its entity id, name
this connection as its audience, be inside its time window (2 minutes of skew) and at most 10 minutes old, answer the request
this browser's sign-in sent (consumed once, shared by every process using `XO_API_SIGNIN_DIR`), carry an assertion id not seen
before, a non-transient NameID, and an address at one of the connection's domains. Encrypted assertions and signed requests are
not offered.

## 4. Signing key

A person who holds a registered Ed25519 signing key signs in by proving they hold it. The private key never leaves the device.

1. `POST /auth/login-challenge {}` → `201 { challengeId, nonce, expiresAt }` (the existing route, available on every instance
   that has sessions).
2. Studio signs the UTF-8 bytes `xo-signin-v1:<challengeId>:<nonce>` with the private key (WebCrypto Ed25519).
3. `POST /auth/signing-key/session  { "challengeId": "…", "publicKey": "<raw 32 bytes, base64url>", "signature": "<64 bytes, base64url>" }`
   - `201` session (issuer `xo:signing-key`, subject = the key's fingerprint `sha256(raw public key)` in hex).
   - `401 XO_AUTH_TOKEN_INVALID` one generic answer for an unknown key, a revoked key and a wrong signature.
   - `401 XO_AUTH_CHALLENGE_INVALID`, `429 XO_AUTH_RATE_LIMITED`.

Keys are registered by a signed-in person (their key then signs in as **their** principal) or by an operator:

- `POST /auth/signing-keys  { "publicKey": "<base64url raw>" | "publicKeyPem": "<SPKI PEM>", "label": "Laptop" }` (authenticated) → `201 { fingerprint, label, createdAt }`
- `GET /auth/signing-keys` (authenticated) → `200 { keys: [{ fingerprint, label, createdAt }] }` (own keys only)
- `DELETE /auth/signing-keys/:fingerprint` (authenticated, own keys only) → `204`
- `scripts/manage-signing-keys.ts` for operators.

## 5. Studio routes the flows return to

- `/auth/callback?code=…&state=…` (or `?error=…`) finishes GitHub, Google and single sign-on (section 3).
- `/auth/email#token=…` finishes the email link (section 2).

Both are Studio pages (the static server already answers any extension-less path with `index.html`).
