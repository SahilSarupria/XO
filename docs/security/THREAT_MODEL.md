# Threat model (P-4)

This is the threat model for running XO where strangers can reach it: the hosted API (`apps/api`, `xo instance serve`) and the
run server (`xo serve`, `packages/server`). It is written per route group, using STRIDE (Spoofing, Tampering, Repudiation,
Information disclosure, Denial of service, Elevation of privilege). Each row names the control and, where there is one, the test
that holds it. "Residual" is what is still open; those items are copied into `docs/KNOWN_LIMITATIONS.md`.

It has not been reviewed by anyone independent of the authors. Treat it as the authors' map, not an assessment.

## Assets and trust boundaries

- **Assets:** workspace documents and the rules compiled from them; run inputs and results; connector credentials (the vault);
  sign-in sessions, API keys and run-server tokens; the audit trails; billing state.
- **Boundaries:** the internet ↔ the TLS terminator; the terminator ↔ the API process; organization ↔ organization (P-1: the
  tenant boundary); workspace ↔ workspace inside one organization; the API ↔ hosted model providers (data protection, UW-14e);
  the API ↔ connector targets (the customer's own systems); the host ↔ the data directory.
- **Actors:** an anonymous visitor; a signed-up person with no organization of interest; a member of another organization; a
  member with a lower role; a stolen credential; a malicious document author (prompt injection through uploaded text); an
  operator with host access (trusted, out of scope except for audit evidence).

## Cross-cutting controls

| Control                                                                                                                                                                                                                                                         | Where                             | Held by                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------- |
| Security headers on every response, refusals and 404s included: `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, `default-src 'none'` CSP unless a page sets its own, HSTS when `XO_API_HSTS=1` | `apps/api/src/http/hardening.ts`  | `apps/api/test/api-hardening.test.ts`                                         |
| Per-address limits before authentication; per-credential limit after it (`XO_API_CLIENT_RATE_LIMIT_PER_MINUTE`, per API key or per sign-in session family)                                                                                                      | API middleware; `packages/server` | `api-hardening.test.ts`; `packages/server/test/public-internet.test.ts`       |
| Organization isolation: every workspace, member list, audit log and knowledge store resolves through the caller's organizations; another tenant's ids answer 404, never 403                                                                                     | P-1 (ADR 0061)                    | `organization-isolation.test.ts` (probes generated from the OpenAPI document) |
| Plan limits (when `XO_PLANS_FILE` is set): runs, model calls, storage, connections, members; refusals are plain 402s with the limit named                                                                                                                       | P-3 (ADR 0063)                    | `plans-and-metering.test.ts`                                                  |
| Audit: ids and counts only — no recipients, cell values, argument values, digests, document content or prompt text                                                                                                                                              | `@xo/audit`                       | the audit vocabulary tests                                                    |
| Dependency and secret scanning on every change and weekly                                                                                                                                                                                                       | `.github/workflows/security.yml`  | CI                                                                            |

## Route groups

### Public: `/health`, `/ready`, `/readyz`, `/metrics`, `/openapi.json`, `/plans`

|     | Threat                             | Control                                                                 | Residual                                |
| --- | ---------------------------------- | ----------------------------------------------------------------------- | --------------------------------------- |
| I   | Health or metrics reveal internals | Health answers status only; the OpenAPI document is the public contract | `/metrics` content is reviewed with P-5 |
| D   | Flooding cheap routes              | Per-address limit; quiet routes are not logged per request              | Limits are per process                  |

### Sign-in and sign-up: `/auth/*`, `/signup/*`, `/invites/accept`

|     | Threat                              | Control                                                                                                                                                                                                               | Residual                                                              |
| --- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| S   | Credential stuffing, guessing       | Per-address limits; sign-up limited to 10 a minute per address; the e-mail address must be verified before an account exists                                                                                          | Distributed guessing from many addresses is slowed, not stopped       |
| S   | Session theft                       | Sessions are short-lived bearer credentials, revoked by session family (sign-out revokes exactly that session); step-up for sensitive actions (UW-1); the per-credential limit caps what a stolen one can do a minute | A stolen live session works until it expires or is revoked            |
| T   | Invite replay or forgery            | Invite codes are random, shown once, single-use and expire; accepting one is audited                                                                                                                                  | A code works for whoever holds it until it is used or expires         |
| I   | Account enumeration through sign-up | Sign-up answers the same way whether or not the address is known                                                                                                                                                      | Timing is not equalised                                               |
| D   | Mail bombing through sign-up        | The sign-up limit per address                                                                                                                                                                                         | Many addresses can still send verification mail to one victim, slowly |

### Tenancy: `/organizations/*`, `/instance/*`, `/billing/webhook`

|     | Threat                                                     | Control                                                                                                       | Residual                                                                 |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| E   | A member acts as an admin; an admin removes the last owner | Role checks per route; the last owner cannot be removed or demoted                                            | —                                                                        |
| E   | Reaching `/instance/*` without being an operator           | `XO_INSTANCE_OPERATORS` only                                                                                  | Operators are named by identity, not by a separate credential            |
| S   | A forged billing webhook upgrades a plan                   | Webhooks are verified by the billing provider's signature before anything changes                             | Only the fake provider is wired; a real adapter must keep the same check |
| R   | "I never deleted that organization"                        | Deletion needs the organization's name typed, has a grace period, and is audited at request, cancel and purge | —                                                                        |
| I   | An export leaks another tenant                             | Export reads only the organization's own workspaces and knowledge                                             | —                                                                        |

### Workspace content: `/workspaces/{id}/sources`, `uploads`, `source-versions`, `compilations`, `knowledge`, `rule-readings`, `rulings`, `business-map`, `entity-resolutions`, `intelligence`, `discovery`

|     | Threat                                                                       | Control                                                                                                                                                        | Residual                             |
| --- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| E   | Another tenant reads a document                                              | Organization isolation (above)                                                                                                                                 | —                                    |
| T   | Prompt injection in an uploaded document changes what runs                   | Model readings are proposals until a person approves them; executable use is gated by the knowledge state (`executableKnowledge`); rules run deterministically | A reviewer can approve a bad reading |
| I   | Document text reaches a hosted model provider against the workspace's wishes | Data protection per workspace (`masked_hosted` fails closed; `local` keeps calls on the host)                                                                  | Masking is pattern-based             |
| D   | Huge or many uploads                                                         | Body size caps; storage limit per plan                                                                                                                         | —                                    |

### Running: `executions`, `procedures`, `procedure-executions`, `workflows`, `workflow-executions`, `generated-workflows`, `matching-runs`, `decision-runs`, `workflow-entities`, `human-tasks`, `standing-approvals`, `waivers`, `emergency-stops`, `control`, `runtime`, `readiness-certificates`

|     | Threat                               | Control                                                                                                                           | Residual |
| --- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | -------- |
| E   | Running with effects no one approved | Effects need a readiness certificate and approvals; standing approvals are scoped and expire; an emergency stop halts a workspace | —        |
| T   | Replaying a run request              | Idempotent run ids                                                                                                                | —        |
| R   | "The system did it"                  | Each run records who started it and how they signed in                                                                            | —        |
| D   | Run floods; model-call floods        | Per-credential limit; monthly run and model-call limits per plan; daily caps in `xo serve`                                        | —        |

### Connections and secrets: `source-connections`, `credentials`, `connector-bindings`, `email`

|     | Threat                                               | Control                                                                                                                                                                  | Residual                                                                                                                                                    |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I   | Reading a stored connector credential                | Credentials are sealed per workspace under `XO_CREDENTIALS_KEY` (none is generated in production); OAuth consents are claimed once; credentials never enter audit events | Host access with the key reads them                                                                                                                         |
| T   | Server-side request forgery through a connection URL | Provider calls go through a pinned transport; webhook connectors resolve once and connect to that address (no DNS-rebinding race)                                        | The older `http` connector resolves then connects by name (KNOWN_LIMITATIONS); which private ranges a connection may reach is the operator's network policy |
| D   | Many connections                                     | Connection limit per plan                                                                                                                                                | —                                                                                                                                                           |

### Evidence: `/organizations/{id}/audit/events`, `/workspaces/{id}/audit-bundles`, `data-protection`

|     | Threat                               | Control                                                        | Residual                                                        |
| --- | ------------------------------------ | -------------------------------------------------------------- | --------------------------------------------------------------- |
| I   | The audit trail itself leaks content | Ids and counts only                                            | —                                                               |
| T   | Audit records edited after the fact  | Durable audit sinks are append-only and required in production | The API's sink is not hash-chained; the run server's is (below) |

### Packages and registry: `registry`, `packages`, `/packages`, `/compiler`

|     | Threat                                       | Control                                                                       | Residual |
| --- | -------------------------------------------- | ----------------------------------------------------------------------------- | -------- |
| T   | A tampered package is loaded                 | Package signatures and the trust store; production refuses untrusted packages | —        |
| E   | Publishing into another workspace's registry | Organization isolation                                                        | —        |

### The run server: `xo serve` (`/v1/*`)

|     | Threat                                       | Control                                                                                                                                                     | Residual                                                                                                                     |
| --- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| S   | A guessed or stolen token                    | Per-client scoped tokens with expiry and live revocation; lockout after failures; mTLS optional                                                             | Bearer tokens replay if TLS is defeated; no binding to a client certificate                                                  |
| T   | Editing the refusal log to hide an attack    | `--audit-key-file`: every line HMAC-signed and hash-chained; rotation continues the chain; `xo audit-log verify` finds an edited, removed or reordered line | Someone with the key can rewrite the whole chain; cutting the newest lines is detectable only against the last shipped `seq` |
| D   | One client spends everyone's share           | Per-token limit after authentication (`--client-rate-limit`, default 600/min) on top of the per-address limit                                               | Limits are per process                                                                                                       |
| D   | An expired certificate takes the server down | Certificates reload on SIGHUP or when the files change; a bad pair is refused and the old one kept                                                          | No OCSP stapling                                                                                                             |

## How this is kept true

A change that adds a route group adds a section here. The security workflow runs on every change; the ZAP baseline and gitleaks
jobs are informational until their first reviewed runs, then become gates.
