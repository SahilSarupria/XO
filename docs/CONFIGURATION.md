# Configuration reference

<!-- Generated from packages/instance/src/settings.ts by `node --import tsx packages/instance/scripts/render-config-doc.ts`. Do not edit by hand. -->

Every setting an XO instance reads. Settings come from environment variables, then the config file (`XO_CONFIG_FILE`, default
`xo.env` in the data directory), then the encrypted secrets file for secrets. The instance checks all of them at start-up and
reports every problem at once; a name that looks like an XO setting but is not one is reported with the closest known name.

With `XO_DATA_DIR` set, every storage setting defaults to a folder inside it ("In data dir" below), so one directory holds all
state. A storage setting for a feature that is off stays unset.

## Server

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `PORT` | integer 1–65535 | 4000 |  | Port the instance listens on. |
| `HOST` | string | 127.0.0.1 |  | Address to listen on. Keep loopback unless a proxy you operate sits in front (a container needs 0.0.0.0). |
| `XO_PUBLIC_BASE_URL` | https URL |  |  | The address people use to reach this instance (https, except on loopback). Printed by xo up, used for links, and its /auth/callback is an allowed sign-in return address. C14: when it is a public https address, Google Drive and Microsoft Graph tell XO of new files and mail at its /notify/ paths, so they arrive in moments rather than at the next sync. |
| `XO_PUBLIC_API_URL` | https URL | XO_PUBLIC_BASE_URL + /api |  | S8: the API's own public address, when it is not XO_PUBLIC_BASE_URL/api (the API served apart from Studio). A SAML identity provider posts to it. |
| `XO_API_CLIENT_RATE_LIMIT_PER_MINUTE` | integer 0–1000000 | 1200 |  | Requests a minute one credential (an API key, or one sign-in session) may make; 0 turns this limit off. A key of an organization whose plan names `rate.requestsPerMinute` gets that allowance, capped by this. Every authenticated answer carries RateLimit-Limit, -Remaining, -Reset and -Policy. |
| `XO_API_HSTS` | 1 \| true \| 0 \| false | 0 |  | Set to 1 when TLS is in front of the instance, so every response tells browsers to use HTTPS only. |
| `XO_API_TRUSTED_PROXY_HOPS` | integer 0–5 | 0 |  | Reverse proxies you control in front of the instance, so rate limits see the real client address. |
| `XO_STUDIO_DIR` | path |  |  | A built Studio (apps/studio/dist) to serve at / on the same port, with the API under /api. Unset: API only. |
| `XO_DEV_SIGN_IN` | 1 \| true \| 0 \| false | 1 |  | Show the access-key sign-in in the served Studio. Set 0 once another sign-in works. |
| `XO_ENV` | development \| test \| production | development |  | Deployment environment. production makes several safeguards mandatory. |
| `NODE_ENV` | string |  |  | production makes platform audit storage mandatory and refuses development package trust. |

## Storage (one data directory)

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_DATA_DIR` | path |  |  | The instance data directory. Every storage setting below defaults to a folder inside it. |
| `API_KEYS_DIR` | path | .xo-data/api-keys | `api-keys` | Access keys (hashes only). |
| `WORKSPACES_DIR` | path | .xo-data/workspaces | `workspaces` | Workspace records (who owns which workspace). |
| `WORKSPACE_DATA_DIR` | path | .xo-data/workspace-data | `workspace-data` | Everything inside workspaces: sources, compilations, packages, runs, workspace audit logs. |
| `XO_API_SESSIONS_DIR` | path |  | `sessions` | Google sign-in sessions. |
| `XO_API_SIGNIN_DIR` | path |  | `signin` | Email-link, signing-key and single sign-on state (hashed tokens, public keys, connections). |
| `XO_API_ACCOUNTS_DIR` | path |  | `accounts` | Password sign-in accounts (argon2id hashes). |
| `XO_API_PASSWORD_BINDINGS_DIR` | path |  | `oidc-bindings` | Password identity bindings (shared with Google sign-in, which requires the same folder). |
| `XO_API_PASSWORD_SESSIONS_DIR` | path |  | `sessions` | Password sign-in sessions (shared with Google sign-in, which requires the same folder). |
| `XO_API_OIDC_BINDINGS_DIR` | path |  | `oidc-bindings` | Which organisation identity maps to which XO identity. |
| `XO_EXTERNAL_EFFECTS_DIR` | path |  | `external-effects` | Durable evidence of every external effect dispatched (one filesystem, shared by every worker). |
| `XO_KNOWLEDGE_STORE` | sqlite \| postgres \| file | sqlite |  | Where the Business Knowledge Base lives. sqlite: one database file in the data directory (knowledge.sqlite), for a single instance. postgres: XO_KNOWLEDGE_DATABASE_URL, for a hosted service with several API processes or machines. file: tenant folders of JSON files (development). |
| `XO_KNOWLEDGE_DATABASE_URL` (secret) | string |  |  | PostgreSQL connection string for XO_KNOWLEDGE_STORE=postgres (backups and replication are the database's own). |
| `XO_KNOWLEDGE_DATABASE_POOL` | integer 1–200 | 10 |  | O3: connections each XO process keeps to the knowledge database (XO_KNOWLEDGE_STORE=postgres). Processes times this must stay under the database's max_connections. |
| `XO_INFERENCE_CACHE_DIR` | path |  | `inference-cache` | Cached model answers. |
| `XO_SECRETS_FILE` | path |  | `secrets.enc` | Encrypted secrets file (xo secrets set). Its key is kept outside the data directory. |
| `XO_SECRETS_KEY_FILE` | path |  |  | Where the key for the secrets file lives. Keep it out of the data directory and out of its backups. |
| `XO_SECRETS_KEY` (secret) | string |  |  | The secrets-file key itself (base64, 32 bytes), for hosts that inject it as an environment variable. |
| `XO_ORG_IMPORT_MAX_GB` | integer 1–10000 | 100 |  | S15: the largest organisation archive `POST /organizations/import` accepts, in GB (it is staged on the data volume while it is checked). |

## Sign-in

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_API_OIDC_ISSUER` | URL |  |  | Accept bearer tokens from this OIDC issuer. |
| `XO_API_OIDC_AUDIENCE` | string |  |  | The audience those tokens must carry. |
| `XO_API_OIDC_JWKS_URI` | URL |  |  | The issuer signing keys. |
| `XO_API_OIDC_CLOCK_SKEW_SECONDS` | integer 0–120 | 30 |  | Allowed clock skew. |
| `XO_API_GOOGLE_CLIENT_ID` | string |  |  | Google sign-in OAuth client id (public). |
| `XO_API_GOOGLE_CLIENT_SECRET` (secret) | string |  |  | That client secret. Read by the instance only, to redeem sign-in codes. |
| `XO_API_SIGNIN` | 1 \| true \| 0 \| false | 0 |  | Offer the Studio sign-in methods: email link, GitHub, Google in the browser, single sign-on, signing key. |
| `XO_API_GITHUB_CLIENT_ID` | string |  |  | GitHub sign-in OAuth client id (public). |
| `XO_API_GITHUB_CLIENT_SECRET` (secret) | string |  |  | That client secret. Read by the instance only, to redeem sign-in codes. |
| `XO_API_GOOGLE_ISSUER` | URL |  |  | Override of the Google issuer (tests). |
| `XO_API_GOOGLE_JWKS_URI` | URL |  |  | Override of the Google signing keys (tests). |
| `XO_API_GOOGLE_TOKEN_URI` | URL |  |  | Override of the Google token endpoint (tests). |
| `XO_API_SELF_SIGNUP` | 1 \| true \| 0 \| false | 0 |  | Anyone with a verified account may sign in. |
| `XO_API_SELF_SIGNUP_MAX_PER_DAY` | integer 1–1000000 | 200 |  | New self-created accounts per rolling 24 hours. |
| `XO_API_PASSWORD_AUTH` | 1 \| true \| 0 \| false | 0 |  | Offer password sign-in. |
| `XO_API_PASSWORD_HASH_CONCURRENCY` | integer 1–16 | 2 |  | Parallel password hashes. |
| `XO_API_PASSWORD_HASH_QUEUE_LIMIT` | integer 0–1024 | 32 |  | Waiting hashes. |
| `XO_API_PASSWORD_ARGON2_TIME_COST` | integer 2–10 | 3 |  | argon2id time cost. |
| `XO_API_PASSWORD_ARGON2_MEMORY_KIB` | integer 19456–1048576 | 65536 |  | argon2id memory cost. |
| `XO_API_KEY_MAX_AGE_DAYS` | integer 1–3650 | 365 |  | Maximum age of an access key issued without an expiry. |
| `XO_PLANS_FILE` | path | (none: one plan without limits) |  | P-3: the plans of a hosted, metered instance (xo.plans.v1): each plan's name, price and limits (runs and model calls a month, storage, connected sources, members); the default plan must be free. apps/api/config/plans.json is the shipped one. Unset: no limits (self-hosted or dedicated); the meters still count. |
| `XO_ORG_DELETION_GRACE_DAYS` | integer 0–365 | 14 |  | P-2: days between an owner asking to delete an organization and its removal. Until then every workspace of it is closed and an owner may export or cancel. |
| `XO_SUPPORT_EMAIL` | string | (none) |  | O9/M7: the support mailbox; every support request is mailed there (needs system mail). |
| `XO_ONCALL_WEBHOOK` | string | (none) |  | M7: engineering's on-call hook (https); severity 1 and 2 support requests are posted to it at once, signed, with ids and the severity only. |
| `XO_ONCALL_WEBHOOK_SECRET` | string | (none) |  | M7: the secret the on-call page is signed with (HMAC-SHA256 in x-xo-signature). At least 24 characters. |
| `XO_SUPPORT_IDENTITIES` | string | (none) |  | O9: identity ids (comma-separated) of XO support engineers an organization's owner may let in, time-boxed, through /organizations/:orgId/support-access. |
| `XO_SYSTEM_MAIL` | string | (none) |  | O7: the provider of XO's own mail (sign-up codes, invitations, notifications): smtp, postmark, resend or sendgrid. Unset: no system mail; features that need it say so. |
| `XO_SYSTEM_MAIL_FROM` | string | (none) |  | O7: the sender address, on a domain set up with the provider (SPF and DKIM). |
| `XO_SYSTEM_MAIL_SMTP_HOST` | string | (none) |  | O7, smtp: the relay host (for example email-smtp.ap-south-1.amazonaws.com). |
| `XO_SYSTEM_MAIL_SMTP_PORT` | string | 587 |  | O7, smtp: 465 (implicit TLS) or 587 (STARTTLS). Credentials only ever travel after TLS. |
| `XO_SYSTEM_MAIL_SMTP_USER` | string | (none) |  | O7, smtp: the relay user name. |
| `XO_SYSTEM_MAIL_SMTP_PASSWORD` | string | (none) |  | O7, smtp: the relay password (a secret: keep it in the operator's secret store). |
| `XO_SYSTEM_MAIL_API_KEY` | string | (none) |  | O7, postmark, resend or sendgrid: the API key or server token (a secret). |
| `XO_SYSTEM_MAIL_API_URL` | string | (the provider's own) |  | O7: a regional or proxied https API address (for example SendGrid's EU endpoint). |
| `XO_SYSTEM_MAIL_WEBHOOK_SECRET` | string | (none) |  | O7: the secret the provider's event webhook (POST /system-mail/events) is signed with: XO's HMAC, Svix (Resend) or HTTP Basic (Postmark). Hard bounces and complaints stop further mail to that address. At least 24 characters. |
| `XO_DATA_REQUEST_DUE_DAYS` | integer 1–90 | 30 |  | S3: days a data principal's request (access, correction, erasure) is due after it is recorded; overdue requests are flagged (docs/security/DPDP_GDPR_MAP.md). |
| `XO_ENCRYPT_AT_REST` | string | on in production, off in development |  | S4: on seals each workspace's documents, conversations, settings, compilations, run records and approvals with AES-256-GCM under per-workspace data keys, wrapped by the instance key (XO_CREDENTIALS_KEY) or an organization's own key, which its owner can rotate and revoke (docs/security/ENCRYPTION_AT_REST.md). on or off. |
| `XO_RETENTION_RUNS_DAYS` | integer 1–36500 | 365 |  | S12: days a finished run (its journal, manifest, batch and retry records, and its lines in the shared logs) is kept after it last changed. A run not finished is never removed. A workspace may set its own, up to XO_RETENTION_MAX_DAYS. |
| `XO_RETENTION_PREVIEWS_DAYS` | integer 1–36500 | 30 |  | S12: days a batch preview and the approvals made on it are kept. A start after that needs a fresh preview. |
| `XO_RETENTION_CONVERSATIONS_DAYS` | integer 1–36500 | 180 |  | S12: days a chat or an Ask conversation is kept after it was last used. |
| `XO_MODEL_FAILOVER_MS` | integer 1000–600000 | 10000 |  | A7: with a fallback model selected, how long the main provider has to answer before the call is abandoned and the fallback asked. With no fallback there is no such deadline. |
| `XO_MODEL_CIRCUIT_SECONDS` | integer 1–3600 | 60 |  | A7: after a provider fails, how long calls go to the other selected model first; then one call tries it again, and an answer restores it. |
| `XO_RUN_MAX_ROWS` | integer 1–200000 | 20000 |  | G2f: the most rows one run of a workflow built from a goal works on. Reads go in batches of 500 and decisions in batches of 5,000, each kept before the next; every row past the limit is accounted for as left out, with the reason. |
| `XO_SIGNING_KEY_DELAY_HOURS` | integer 0–2160 | 72 |  | X12: hours before a signer’s further key (a rotation) is in force for signing XOs; a first key is in force at once and a revoked key is refused at once. |
| `XO_RETENTION_MAX_DAYS` | integer 1–36500 | 3650 |  | S12: no workspace keeps runs, previews or conversations longer than this. Sources, approved knowledge and audit logs follow their own rules (docs/operations/RETENTION.md). |
| `XO_INSTANCE_OPERATORS` | string | (none) |  | P-1: identity ids (comma-separated) of the instance operators. They see each organization's id and counts only, never its content, and hold no organization role. |
| `XO_API_STEP_UP_MAX_AGE_MINUTES` | integer 0–1440 | 15 |  | Approvals and membership changes need a sign-in this recent (0 turns step-up off). |

## Audit

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_AUDIT_DIR` | path |  | `audit` | Durable platform audit store. Set with both retention settings, or none of them. |
| `XO_API_AUDIT_RETENTION_DAYS` | integer 1–36500 |  |  | Declared retention of workspace audit logs. Unset: none declared, nothing may be purged. |
| `XO_AUDIT_RETENTION_DAYS` | number 0.001–36500 |  |  | Platform audit default retention (days). |
| `XO_AUDIT_MIN_RETENTION_DAYS` | number 0.001–36500 |  |  | Platform audit minimum retention (days). |
| `XO_AUDIT_ANCHOR_DIR` | path |  |  | Where each workspace audit chain head is anchored. Put it on storage this host cannot rewrite, never inside the data directory. |
| `XO_AUDIT_INTEGRITY_KEY` (secret) | string |  |  | Base64, at least 32 bytes: keys the platform audit log hash chain (HMAC), so a rewrite cannot be recomputed without it. Keep it outside the data directory. |

## Package trust

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_TRUST_MODE` | enforce \| development | enforce |  | development turns package signature verification off (local development only). |
| `XO_PACKAGE_TRUST_POLICY` | path |  |  | The package trust policy file (trusted signers). |

## Models

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_MODEL_PRICES_FILE` | path | apps/api/config/model-prices.json |  | O6: model prices per million tokens (`provider/model` or `provider/*`), so model use is shown in money as well as tokens. A model with no price is counted in tokens only. |
| `XO_RESIDENCY` | strict_local \| masked_hosted \| open | strict_local |  | Where data may go when a model is asked something. strict_local: no hosted model or vision call is possible (models on this server only). masked_hosted: contracted hosted providers, typed requests only (schemas, synthetic records, filtered intent). open: anything; development only, refused in production. |
| `XO_INSTANCE_REGION` | in-mumbai \| in-hyderabad \| in-delhi \| in-pune \| in-chennai \| eu-frankfurt \| eu-ireland \| us-east \| us-west \| ap-singapore \| uk-london | (none) |  | S5: where this instance runs (GET /regions). Checked at start-up against the cloud the machine is on (AWS, Google Cloud, Azure, Oracle Cloud); GET /instance/residency lists every outside service and where it processes. |
| `XO_GOAL_RELEASE_GATE` | off \| warn \| enforce | warn |  | G2j: whether a workflow built from a goal of a kind not yet released (no passing blind set of 30 real goals of that kind) may be approved. warn: it may, and its design says the kind is not yet released. enforce: approval is refused until the kind is released. off: kinds are not checked. |
| `XO_GOAL_RELEASES` | path | apps/api/goal-releases.json |  | G2j: the release record of kinds of goal (format xo-goal-releases/1), written by `npm run eval -- --release-goals --set goal-kinds=<folder>` from a blind set of real goals. GET /instance/goal-releases shows what it releases. |
| `XO_DATA_RESIDENCY` | state \| enforce | state |  | S5, with XO_INSTANCE_REGION. state: where each service processes is stated. enforce: start-up stops unless the machine is verified (or attested) in the region’s country and every service that receives customer data processes there; a workspace may declare only a region in that country. |
| `XO_INSTANCE_LOCATION_ATTESTED` | 1 \| true \| 0 \| false | 0 |  | S5: 1 when the operator attests the machine is in XO_INSTANCE_REGION’s country and no cloud can say (a company’s own server). Stated as the operator’s, never as verified. |
| `XO_PROCESSING_LOCATIONS` | string | (none) |  | S5: the operator’s statement for services XO cannot see into, as id=COUNTRY pairs (mail=IN,knowledge-database=IN,backups=IN). Ids are those of GET /instance/residency. |
| `AZURE_OPENAI_REGION` | string | (none) |  | S5: the Azure region of the Azure OpenAI resource (centralindia), for a Standard (regional) deployment, so its processing location can be stated. |
| `XO_REGISTRY_HOSTING` | on \| off | off |  | X4: serve each organisation's catalogue of XOs to other XO instances at /registry/v1/catalogues/<organisation> (private by default: read and publish tokens its owners and admins make; public catalogues are read by anyone). Off: those addresses do not exist. |
| `XO_REGISTRY_PAYMENTS` | none \| test \| razorpay | none |  | X5: how licenses for commercial XOs in hosted catalogues are paid for. none: nothing is sold. test: an order is paid at once, into a test ledger kept apart from the real one, and its license says so (refused in production). razorpay: a Razorpay payment link (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET); add <public address>/registry/v1/payments/webhook as a Razorpay webhook. |
| `XO_REGISTRY_PLATFORM_BPS` | integer 0–5000 | 0 |  | X5: this instance's fee on each license sold from a hosted catalogue, in basis points (100 = 1%), taken before the royalty split shares out the rest. |
| `XO_ALLOW_PRIVATE_SYSTEMS` | true \| false | false |  | ADR 0094: lets XO call applications, integrations and hosted XO registries (X4) on private addresses (this machine, this network), plain HTTP included, for trying them out. Development only: refused in production. |
| `XO_SUITE_MAX_TASKS` | integer 1–200 | 40 |  | X3: tasks of an XO's test suite asked in one run on the workspace's model (each is asked twice: with the XO and without it). A longer suite is sampled the same way every time, a task from each category in turn. |
| `XO_TOKEN_VAULT_RETENTION_DAYS` | integer 1–3650 | 30 |  | How long a workflow's token vault (the map from placeholders such as CLIENT_0001 back to real values) is kept. It is erased sooner when the workflow is archived. Sealed per workspace under XO_CREDENTIALS_KEY. |
| `XO_MODEL_PRICING` | string |  |  | Prices per million tokens as JSON, by provider and model, for example {"gemini": {"gemini-3.1-flash-lite": {"input": 0.1, "output": 0.4}}}. Copy them from the provider's price page; XO ships no prices, because a stale price is worse than none. Unset or malformed: costs are not priced. |
| `XO_MODEL_PRICING_CURRENCY` | string | USD |  | The three-letter currency of XO_MODEL_PRICING (for example USD or INR). Anything else is read as USD. |
| `XO_VALUE_TOKENS_PER_BYTE` | number 0.01–10 | 0.25 |  | For the value report: how many tokens a general model would read per byte of input, to price doing the same work without XO. Outside 0 to 10: 0.25. |
| `XO_VALUE_COMPARE_MODEL` | string |  |  | For the value report, when XO used no priced model itself: the model to compare against, as provider:model (for example gemini:gemini-3.1-flash-lite). It must be in XO_MODEL_PRICING. |
| `XO_HOSTED_MODEL_PROVIDERS` | string |  |  | masked_hosted only: comma-separated hosted providers whose paid, no-training contract you have reviewed (for example anthropic). |
| `XO_INFERENCE_PROVIDER` | none \| gemini | none |  | Compile-time inference provider. |
| `GEMINI_API_KEY` (secret) | string |  |  | Gemini key. |
| `XO_GEMINI_MODEL` | string |  |  | Gemini model id. |
| `XO_GEMINI_TIMEOUT_MS` | integer 1000–300000 | 30000 |  | Gemini request timeout. |
| `XO_GEMINI_MAX_OUTPUT_TOKENS` | integer 1–65536 | 8192 |  | Output token cap. |
| `XO_GEMINI_TEMPERATURE` | number 0–2 |  |  | Default temperature. |
| `XO_GEMINI_MAX_RETRIES` | integer 0–5 | 2 |  | Retries after the first attempt. |
| `XO_GEMINI_ACK_DATA_USE_TERMS` | 1 \| true \| 0 \| false | false |  | Required in production: you checked Google data-use terms for your key tier. |
| `ANTHROPIC_API_KEY` (secret) | string |  |  | Anthropic key (chat, vision reading). |
| `OPENAI_API_KEY` (secret) | string |  |  | OpenAI key. |
| `AZURE_OPENAI_API_KEY` (secret) | string |  |  | Azure OpenAI key. |
| `AZURE_OPENAI_ENDPOINT` | URL |  |  | Azure OpenAI endpoint. |
| `OLLAMA_BASE_URL` | URL |  |  | A local Ollama server. |
| `XO_API_OLLAMA_ENABLED` | 1 \| true \| 0 \| false |  |  | Offer Ollama at its default address. |
| `XO_LOCAL_WEIGHT_ADAPTERS` | on \| off | on |  | X13: apply XOs’ LoRA weight adapters to the local (Ollama) models they were trained on. Off: XOs are used without them, or not at all where an adapter is required. |
| `XO_COMPILER_MAX_COST_USD` | number 0–10000 |  |  | Spend limit per compile. |
| `XO_COMPILER_MAX_TOTAL_TOKENS` | integer 1–1000000000 |  |  | Token limit per compile. |
| `XO_COMPILER_ALLOW_UNBOUNDED_INFERENCE` | 1 \| true \| 0 \| false |  |  | Compile with inference and no spend limit (explicit only). |
| `XO_COMPILER_ESCALATION_MODE` | gated \| always | gated |  | When the compiler asks a model. |
| `XO_COMPILER_ESCALATION_CONFIDENCE_THRESHOLD` | number 0–1 |  |  | Escalation confidence floor. |
| `XO_COMPILER_ESCALATION_AMBIGUITY_MARGIN` | number 0–1 |  |  | Escalation ambiguity margin. |
| `XO_COMPILER_ESCALATION_MIN_CONTENT_WORDS` | integer 0–100000 |  |  | Escalation minimum words. |

## Reading scans and photos

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_OCR` | local \| off | local |  | Read scanned pages and photos on this machine. |
| `XO_OCR_WORKERS` | integer 1–16 | 2 |  | OCR worker threads. |
| `XO_COMPILE_CACHE_MB` | integer 0–1048576 | 512 |  | X21: the most each workspace keeps between compilations, in megabytes: each unit's readings and the text recovered from each scanned page, so a new version of a document is read again only where it changed. Kept in the workspace (sealed with its sources when encryption at rest is on); the entries used longest ago go first; deleting a source removes what only it used. 0 turns it off (every compilation reads everything). |
| `XO_HEIC` | on \| off | on |  | Decode HEIC photos (iPhone) with libheif so they can be read; off leaves them unread, saying why. |
| `XO_OCR_VISION_PROVIDER` | string |  |  | Vision reading provider (off unless set). |
| `XO_OCR_VISION_MODEL` | string |  |  | Vision reading model. |
| `XO_OCR_VISION_SENDS_IMAGES` | yes |  |  | Confirms page images and photos may be sent to the vision provider. |
| `XO_OCR_MAX_COST_USD` | number 0–100 | 0 |  | Vision spend per document. |

## Workflows

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_SCHEDULER` | on \| off | on |  | Fire schedule triggers from this instance. One instance per data directory runs them. |
| `XO_SCHEDULE_MISSED_SLOTS` | run_latest \| skip | run_latest |  | What a schedule does about slots that passed while nothing was running (UW-15; G15: plans built from goals too). `run_latest`: run only the most recent missed slot, if it ended within 24 hours, and record the others as `skipped: missed`. `skip`: run none of them. Either way only one process fires schedules at a time (a lease in the data directory). |
| `XO_CONNECTOR_RATE_LIMITS` | string | unset: no limit set by XO (a provider that asks to slow down is still paced) |  | Calls per second XO allows per bound connector, per workspace and per process (RX-1c, ADR 0048): comma-separated `<connector>=<perSecond>[/<burst>]`, and `*=…` for every other connector, for example `mail=2/5,*=20`. A call that would wait past its step deadline fails RATE_LIMITED without being sent. Separately, when a provider answers "slow down", later calls to it wait the pause it asked for, and the refused call is tried again within its deadline (at most 5 times). An invalid value stops the instance at start-up. |
| `XO_RUN_APPROVAL` | required \| optional | required in production, otherwise optional |  | Whether a generated workflow run that can write or do something irreversible needs a person's batch approval before it starts (UW-8, ADR 0046). required: the run starts only with a batchApprovalId whose preview still matches exactly; optional: approval is up to the workflow's own approval steps. |
| `XO_MAPPING_MODEL_CALLS_PER_RUN` | number 0–50 | 0: off |  | How many model calls one workflow-extension run may make to propose column mappings that no deterministic tier found (ADR 0079). The model sees headers and value shapes only, never a value; it goes through the governed model (plan meter, daily cap, tokenisation); its answer is a proposal a person confirms. 0 leaves mapping to names, words and value shapes. |
| `XO_APPROVAL_SEPARATION` | required \| off | required in production, otherwise off |  | Whether the person who prepared a batch preview may also approve it (UW-8). required: someone else must approve it; off: anyone with the review role may. |
| `XO_READINESS_CERTIFICATE` | required \| workspace | required in production, otherwise workspace |  | required: every workflow start must present a current readiness certificate (READY, or READY with declared conditions); Studio obtains one automatically. workspace: each workspace decides (trust.requireReadinessCertificate). Refused as workspace in production unless XO_ALLOW_UNCERTIFIED_STARTS=1. |
| `XO_APPROVAL_SIGNING_KEY` (secret) | string |  |  | The Ed25519 private key (PKCS#8 DER, base64, one line) the platform signs approval decisions with on behalf of the reviewer, and its deletion certificates and compilation attestations (X21) with. Required in production; in development a key is generated once and kept in the data directory. Rotate by setting a new key and restarting: every earlier public key stays in the keyring (<data>/approval-keys/), so earlier decisions keep verifying. |
| `XO_ALLOW_UNCERTIFIED_STARTS` | 1 \| true \| 0 \| false |  |  | Allows XO_READINESS_CERTIFICATE=workspace in production (an explicit operator exception, recorded at start-up). |
| `XO_SYNC_MAX_FILES` | integer 1–1000000 | 50000 |  | K15: files one source connection (a folder or a cloud drive) lists; past it a sync is partial and nothing is retired for being absent. |
| `XO_SYNC_MAX_DEPTH` | integer 1–64 | 16 |  | K15: how many folders deep a source connection is listed. |
| `XO_SYNC_MAX_FILE_MB` | integer 1–2048 | 50 |  | K15: a file larger than this is listed as too large and never read. |
| `XO_SYNC_MAX_TOTAL_GB` | integer 1–10000 | 50 |  | K15: all files of one source connection together; the organisation’s plan storage still applies. |
| `XO_EVENT_QUEUE_MAX` | integer 0–1000 | 10 |  | RT10: events (schedule slots, new documents, application events) queued behind a workflow run that still waits; one past it is refused with the reason. 0: none are queued. |
| `XO_STEP_CONCURRENCY` | integer 1–16 |  |  | G2d: at most this many independent steps of one run at a time on this host (1 on a small host). Unset: each plan runs as many of its independent branches at once as it allows. |
| `XO_PROCEDURE_STEP_TIMEOUT_MS` | integer 1–9999999999 |  |  | Per-step timeout for procedures. Unset: none. |
| `XO_API_RUNTIME_LOCATIONS` | string |  |  | Where workflows may run, as shown in settings. |
| `XO_SANDBOX_NET_GUARD` | 1 \| true \| 0 \| false |  |  | Set by the sandbox for its own workers. |
| `XO_EXTENSION_ENGINE` | engine \| direct | engine |  | How extension runs execute: engine (the default) runs each one on the canonical Workflow IR runtime, journaled and held by emergency stops (ADR 0082); direct runs it without the engine, as a fallback only. |
| `XO_SANDBOX_TEST_HOOKS` | string |  |  | Test-only sandbox hooks. |

## Connections

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_CREDENTIALS_KEY` (secret) | string |  |  | The master key (32 bytes, base64) connection credentials are sealed under: each workspace gets its own key derived from it (AES-256-GCM, HKDF per workspace). In production connections are unavailable until it is set (a governed secret, never generated by the instance); in development a key is generated once and kept in the data directory. Losing it loses every stored connection (reconnect them); it is never written next to the credentials in production. |
| `XO_KMS` | string |  |  | S11: vault-transit keeps the instance key only wrapped by HashiCorp Vault Transit (XO_CREDENTIALS_KEY_WRAPPED); it is unwrapped into memory at start and never written down. none (or unset): XO_CREDENTIALS_KEY as before. Set one or the other, never both (docs/security/KMS.md). |
| `XO_KMS_URL` | string |  |  | S11: the Vault address (https; plain http only on this machine). |
| `XO_KMS_TOKEN` (secret) | string |  |  | S11: a Vault token allowed to decrypt with the Transit key (and encrypt and rewrap, for the operator script). Every unwrap is in Vault’s audit log under this token. |
| `XO_KMS_KEY` | string |  |  | S11: the name of the Transit key that wraps the instance key. |
| `XO_CREDENTIALS_KEY_WRAPPED` | string |  |  | S11: the instance key wrapped by the KMS (vault:vN:…), made once with `node --import tsx scripts/kms.ts wrap` in apps/api and renewed with `rewrap` after the Transit key is rotated. |
| `XO_EMAIL_MAX_ATTACHMENT_MB` | integer 1–100 | 20 |  | Largest total size of the attachments on one email, in megabytes (UW-10). A message above it is refused before anything is sent. Microsoft Graph sends are also limited to about 3 MB by the provider. |
| `XO_EMAIL_DAILY_CAP` | integer 1–100000 | 400 |  | Emails one connection may send per UTC day (UW-10). Past it, later sends are refused untried and reported as not sent. A provider that reports its own daily limit stops the rest of the batch the same way; nothing is retried automatically. |
| `XO_EMAIL_PACING_SMTP_IMAP_MS` | integer 0–600000 | 1000 |  | Minimum milliseconds between two sends on an SMTP + IMAP connection (tier 2). |
| `XO_EMAIL_PACING_SEND_ONLY_MS` | integer 0–600000 | 5000 |  | Minimum milliseconds between two sends on a send-only SMTP connection (tier 3), which has no way to check what was sent. |
| `XO_SOURCE_FOLDER_ROOTS` | string |  |  | Folders on this server that workspaces may connect as sources (comma-separated absolute paths): a connected folder must be inside one of them, judged by its real path. Unset: no folder can be connected. Connections only read; nothing in a folder is ever written, moved or deleted. |
| `XO_MAIL_MX_LOOKUP` | string |  |  | Set to "off" to stop XO looking up a domain's mail records when it suggests how to connect a mailbox (Connect a mailbox). Default: looked up, with a three-second limit. |
| `XO_OAUTH_REDIRECT_URI` | URL | http://127.0.0.1:<PORT>/oauth/callback |  | The OAuth callback address registered with each provider, ending in /oauth/callback. Must be https in production (a loopback http address is accepted in development). |
| `XO_OAUTH_GOOGLE_CLIENT_ID` | string |  |  | Google OAuth client (web application) used to connect Gmail accounts for sending (scope gmail.send only). |
| `XO_OAUTH_GOOGLE_CLIENT_SECRET` (secret) | string |  |  | That Google client's secret. |
| `XO_OAUTH_MICROSOFT_CLIENT_ID` | string |  |  | Microsoft Entra app (client) id used to connect Microsoft 365 / Outlook accounts for sending (delegated Mail.Send only). |
| `XO_OAUTH_MICROSOFT_CLIENT_SECRET` (secret) | string |  |  | That app's client secret. |
| `XO_DATABASE_DIR` | path |  |  | C11: the folder of SQLite files workspaces may declare as their own database and write back to (one row-level statement at a time, each tried and rolled back before it is approved). XO never opens a file outside it and never creates one. Unset: SQLite write-back is off; PostgreSQL databases are declared by their connection string. |
| `XO_OAUTH_MICROSOFT_TENANT` | string | common |  | Which Microsoft accounts may connect: common, organizations, consumers, or one tenant id. |

## Operations

| Setting | Accepts | Default | In data dir | What it does |
| --- | --- | --- | --- | --- |
| `XO_LOG_LEVEL` | debug \| info \| warn \| error | info |  | Least severe log line written to standard output (one JSON object per line). |
| `XO_BACKUP_STORE` | string |  |  | P-5: where off-site backups go: file:///absolute/folder (a mounted volume; the fake in tests) or s3://bucket[/prefix] (any S3-compatible store). Unset: no off-site backups, no restore drill. |
| `XO_BACKUP_S3_ENDPOINT` | https URL | https://s3.<region>.amazonaws.com |  | The S3-compatible endpoint (R2, B2, MinIO, …). |
| `XO_BACKUP_S3_REGION` | string | us-east-1 |  | The bucket region (auto for R2). |
| `XO_BACKUP_S3_ACCESS_KEY_ID` (secret) | string |  |  | Access key id for the backup bucket. |
| `XO_BACKUP_S3_SECRET_ACCESS_KEY` (secret) | string |  |  | Secret for the backup bucket. |
| `XO_BACKUP_S3_SESSION_TOKEN` (secret) | string |  |  | Session token, for temporary credentials. |
| `XO_BACKUP_ENCRYPTION_KEY` (secret) | string |  |  | P-5: 32 bytes, base64. Off-site backups are encrypted with it (AES-256-GCM in authenticated chunks) before they leave. Required in production for an s3:// store. Keep a copy off the host and out of the bucket: without it a backup cannot be restored. |
| `XO_BACKUP_INTERVAL_HOURS` | integer 0–720 | 24 |  | Hours between off-site backups; 0 turns the schedule off. |
| `XO_BACKUP_KEEP` | integer 1–1000 | 14 |  | Off-site backups kept; older ones are deleted. |
| `XO_RESTORE_DRILL_INTERVAL_HOURS` | integer 0–2160 | 168 |  | Hours between restore drills (the newest off-site backup restored into a scratch folder and checked); 0 turns them off. |
| `XO_METRICS_TOKEN` (secret) | string |  |  | Bearer token a metrics scraper sends to GET /metrics. Unset: /metrics is off. |
| `XO_CLIENT_ERRORS` | on \| off | on |  | Accept error reports from Studio at POST /client-errors (a template of the message, the route shape and the build; no content; instance log only). off removes the route. |
| `XO_FAILOVER` | on \| off | off |  | O2: high availability. on: this instance is one of an active and its standbys, on one shared data folder (XO_DATA_DIR on shared storage) and one coordination database. Only the active serves; a standby answers /health, says /readyz 503, and takes over when the active stops. |
| `XO_FAILOVER_GROUP` | string |  |  | O2: the name the active and its standbys share (letters, digits, dot, dash, underscore). Required with XO_FAILOVER=on. |
| `XO_FAILOVER_LEASE_SECONDS` | integer 5–120 | 15 |  | O2: how long the active’s lease lasts without a renewal. A standby takes over within this plus a third of it, then starts; an active that cannot renew in time stops itself. |
| `XO_COORDINATION_DATABASE_URL` (secret) | string |  |  | O2: PostgreSQL connection string for the failover lease. Defaults to XO_KNOWLEDGE_DATABASE_URL when XO_KNOWLEDGE_STORE=postgres. |
| `XO_INSTANCE_NAME` | string |  |  | O2: how this instance is named in logs and the failover status. Defaults to the host name. |
| `XO_CONFIG_FILE` | path |  |  | A KEY=VALUE settings file read at start-up (environment variables win). Default: xo.env in the data directory. |
| `XO_BILLING_PROVIDER` | razorpay |  |  | O5: the payment provider for paid plans. Unset: paid plans cannot be chosen. |
| `RAZORPAY_KEY_ID` | string |  |  | O5: the Razorpay key id (rzp_test_… or rzp_live_…). |
| `RAZORPAY_KEY_SECRET` (secret) | string |  |  | O5: the Razorpay key secret. |
| `RAZORPAY_WEBHOOK_SECRET` (secret) | string |  |  | O5: the secret Razorpay signs webhooks to POST /billing/webhook with. |
| `XO_BILLING_LEGAL_NAME` | string |  |  | O5: the supplier’s legal name on tax invoices. |
| `XO_BILLING_GSTIN` | string |  |  | O5: the supplier’s GSTIN on tax invoices (checked). |
| `XO_BILLING_ADDRESS` | string |  |  | O5: the supplier’s address on tax invoices. |
| `XO_BILLING_SAC` | string |  |  | O5: the services accounting code (six digits) on tax invoices; the operator’s accountant chooses it. |
| `XO_BILLING_INVOICE_PREFIX` | string | XO |  | O5: up to four letters or digits that start the numbers of tax invoices (PREFIX/26-27/000001). |
| `XO_BILLING_LUT` | string |  |  | O5: the letter of undertaking cited on tax invoices for zero-rated exports, if the operator has one. |

## Read by the command-line tools

`XO_HOME`, `XO_TOKEN_FILE`, `XO_SERVER_TOKEN`, `XO_WEBHOOK_SECRET`, `XO_WEBHOOK_TLS_CERT`, `XO_WEBHOOK_TLS_KEY`, `XO_WEBHOOK_BEHIND_TLS_PROXY`, `XO_APPROVAL_URL`, `XO_APPROVAL_SECRET`, `XO_DELIVERY_URL`, `XO_DELIVERY_SECRET`, `XO_ANCHOR_URL`, `XO_ANCHOR_SECRET`, `XO_PROVIDER`, `XO_MODEL`, `XO_PROVIDER_BASE_URL`, `XO_EXTRACTOR_PROVIDER`, `XO_EXTRACTOR_MODEL`, `XO_EXTRACTOR_BASE_URL`, `XO_ALLOW_CUSTOM_ENDPOINT`, `XO_CONFIG_DIR`, `XO_GEMINI_THINKING_BUDGET`, `XO_INFERENCE_ALLOW_UNDECLARED`, `XO_SANDBOX_NETWORK`, `XO_DB_URL`, `XO_OIDC_ISSUER`, `XO_OIDC_CLIENT_ID`, `XO_API_URL`. The instance knows these names and does not report them as unknown.
