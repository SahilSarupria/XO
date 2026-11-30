# ADR 0064: public-internet hardening (P-4)

- Status: accepted
- Date: 2026-11-30

## Decision

1. **Limits per credential, not only per address.** Behind a proxy or a shared NAT many people have one address, and one
   client can spend all of it. Both servers now also count requests per credential, after authentication:
   - the API: per sign-in session family, or per API key / OIDC token (keyed by a hash of the header, never the credential),
     `XO_API_CLIENT_RATE_LIMIT_PER_MINUTE`, default 1200, `0` off; 429 `XO_CLIENT_RATE_LIMITED` with `Retry-After`;
   - `xo serve`: per token id, `--client-rate-limit`, default 600; 429 `CLIENT_RATE_LIMITED`, audited with the client id.

   The per-address limits before authentication stay: they are what protects sign-in from guessing. Both tables are bounded.

2. **Security headers on every API response**, applied where a response is written, so refusals, 404s and errors carry them
   too: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, and a
   `default-src 'none'` CSP unless the route set its own (Studio's pages do). HSTS only when the operator says TLS is in front
   (`XO_API_HSTS=1`), because HSTS over plain HTTP on a development host is a trap.
3. **Certificate renewal without a restart** in `xo serve`: `reloadTls` calls `setSecureContext`; the CLI calls it on `SIGHUP`
   and when the certificate files change. A pair that does not load is refused and the old one kept. Open connections keep
   their certificate; new ones get the new one.
4. **A tamper-evident, rotating refusal log** for `xo serve` (`--audit-key-file`): each line carries a sequence number, the
   hash of the previous line and an HMAC. Rotation renames the file and the new file continues the chain, also across restarts.
   `xo audit-log verify` checks the files as one chain. An HMAC rather than a signature keeps it dependency-free and fast; the
   price is that the verifier holds the same key as the writer. What it cannot do (rewrite by a key holder, truncation of the
   newest lines) is written in `docs/SERVER_HARDENING.md`.
5. **Scans as CI jobs** (`.github/workflows/security.yml`): `npm audit` (production dependencies, high and above) and a
   repo-native secret scan (`scripts/scan-secrets.mjs`: high-signal patterns, no download, findings name the kind and line,
   never the value) are gates. gitleaks over the full history and an OWASP ZAP API scan of a built instance run alongside,
   informational until their first runs are reviewed, then they become gates. Weekly, so new advisories surface without a change.
6. **A threat model** (`docs/security/THREAT_MODEL.md`), STRIDE per route group, with each control tied to the test that holds
   it and the residual risk named. A new route group adds a section.

## Not decided here

- An independent review. This wave makes the surface reviewable; it does not substitute for one.
- Limits shared across processes (a shared store); limits stay per process until P-5 runs more than one.
- Binding a token to a client certificate; request signing.

## Consequences

`operate.public-internet` moves to tested: each control above has a test (`apps/api/test/api-hardening.test.ts`,
`packages/server/test/public-internet.test.ts`, `apps/cli/test/token-serve.test.ts`). It is still not claimed reviewed.
