/**
 * UW-17 (ADR 0023, rule 1) — every setting an XO instance reads, in one place, validated at start-up.
 *
 * The registry is data: name, group, kind, default, what it does. `resolveSettings` reads the environment, an optional config file
 * and the instance data directory, and returns the effective environment together with EVERY problem found at once (a person fixing a
 * deployment should not have to restart once per typo). Names that look like XO settings but are not known are reported with the
 * closest known name. The features keep their own semantic parsers (OIDC, OCR, audit, ...); this layer catches shape errors, unknown
 * names and values a feature would otherwise silently read as "off".
 */

export type SettingGroup =
  'server' | 'storage' | 'sign-in' | 'audit' | 'trust' | 'models' | 'reading' | 'workflows' | 'connections' | 'operations';

export type SettingKind =
  | { readonly type: 'string' }
  | { readonly type: 'path' }
  | { readonly type: 'url'; readonly httpsUnlessLoopback?: boolean }
  | { readonly type: 'integer'; readonly min: number; readonly max: number }
  | { readonly type: 'number'; readonly min: number; readonly max: number }
  /** A closed set of exact spellings. Anything else is refused (never silently read as off). */
  | { readonly type: 'enum'; readonly values: readonly string[] };

export interface SettingSpec {
  readonly name: string;
  readonly group: SettingGroup;
  readonly kind: SettingKind;
  readonly description: string;
  /** The value the feature uses when the setting is unset, as documentation. Not applied by this layer. */
  readonly defaultText?: string;
  /** A credential: never printed, and may come from the secret provider instead of the environment. */
  readonly secret?: boolean;
  /** Filled from `XO_DATA_DIR` (this path inside it) when unset, so all state lives in one directory. */
  readonly inDataDir?: string;
  /** Only filled from the data directory when every one of these settings is set (a feature that is off stays off). */
  readonly inDataDirWhen?: readonly string[];
  /** `cli`: read by the command-line tools, not by the instance. Known, so it is not reported as unknown. */
  readonly scope?: 'instance' | 'cli';
}

const FLAG_1 = { type: 'enum', values: ['1', 'true', '0', 'false'] } as const;
const ON_OFF = { type: 'enum', values: ['on', 'off'] } as const;
const PATH = { type: 'path' } as const;
const STR = { type: 'string' } as const;
const int = (min: number, max: number) => ({ type: 'integer', min, max }) as const;
const num = (min: number, max: number) => ({ type: 'number', min, max }) as const;

export const SETTINGS: readonly SettingSpec[] = [
  // ---------------------------------------------------------------- server
  { name: 'PORT', group: 'server', kind: int(1, 65535), defaultText: '4000', description: 'Port the instance listens on.' },
  {
    name: 'HOST',
    group: 'server',
    kind: STR,
    defaultText: '127.0.0.1',
    description: 'Address to listen on. Keep loopback unless a proxy you operate sits in front (a container needs 0.0.0.0).',
  },
  {
    name: 'XO_PUBLIC_BASE_URL',
    group: 'server',
    kind: { type: 'url', httpsUnlessLoopback: true },
    description:
      'The address people use to reach this instance (https, except on loopback). Printed by xo up, used for links, and its /auth/callback is an allowed sign-in return address. C14: when it is a public https address, Google Drive and Microsoft Graph tell XO of new files and mail at its /notify/ paths, so they arrive in moments rather than at the next sync.',
  },
  {
    name: 'XO_PUBLIC_API_URL',
    group: 'server',
    kind: { type: 'url', httpsUnlessLoopback: true },
    defaultText: 'XO_PUBLIC_BASE_URL + /api',
    description:
      "S8: the API's own public address, when it is not XO_PUBLIC_BASE_URL/api (the API served apart from Studio). A SAML identity provider posts to it.",
  },
  {
    name: 'XO_API_CLIENT_RATE_LIMIT_PER_MINUTE',
    group: 'server',
    kind: int(0, 1000000),
    defaultText: '1200',
    description:
      'Requests a minute one credential (an API key, or one sign-in session) may make; 0 turns this limit off. A key of an organization whose plan names `rate.requestsPerMinute` gets that allowance, capped by this. Every authenticated answer carries RateLimit-Limit, -Remaining, -Reset and -Policy.',
  },
  {
    name: 'XO_API_HSTS',
    group: 'server',
    kind: FLAG_1,
    defaultText: '0',
    description: 'Set to 1 when TLS is in front of the instance, so every response tells browsers to use HTTPS only.',
  },
  {
    name: 'XO_API_TRUSTED_PROXY_HOPS',
    group: 'server',
    kind: int(0, 5),
    defaultText: '0',
    description: 'Reverse proxies you control in front of the instance, so rate limits see the real client address.',
  },
  {
    name: 'XO_STUDIO_DIR',
    group: 'server',
    kind: PATH,
    description: 'A built Studio (apps/studio/dist) to serve at / on the same port, with the API under /api. Unset: API only.',
  },
  {
    name: 'XO_DEV_SIGN_IN',
    group: 'server',
    kind: FLAG_1,
    defaultText: '1',
    description: 'Show the access-key sign-in in the served Studio. Set 0 once another sign-in works.',
  },
  {
    name: 'XO_ENV',
    group: 'server',
    kind: { type: 'enum', values: ['development', 'test', 'production'] },
    defaultText: 'development',
    description: 'Deployment environment. production makes several safeguards mandatory.',
  },
  {
    name: 'NODE_ENV',
    group: 'server',
    kind: STR,
    description: 'production makes platform audit storage mandatory and refuses development package trust.',
  },
  {
    name: 'XO_LOG_LEVEL',
    group: 'operations',
    kind: { type: 'enum', values: ['debug', 'info', 'warn', 'error'] },
    defaultText: 'info',
    description: 'Least severe log line written to standard output (one JSON object per line).',
  },
  {
    name: 'XO_BACKUP_STORE',
    group: 'operations',
    kind: STR,
    description:
      'P-5: where off-site backups go: file:///absolute/folder (a mounted volume; the fake in tests) or s3://bucket[/prefix] (any S3-compatible store). Unset: no off-site backups, no restore drill.',
  },
  {
    name: 'XO_BACKUP_S3_ENDPOINT',
    group: 'operations',
    kind: { type: 'url', httpsUnlessLoopback: true },
    defaultText: 'https://s3.<region>.amazonaws.com',
    description: 'The S3-compatible endpoint (R2, B2, MinIO, …).',
  },
  {
    name: 'XO_BACKUP_S3_REGION',
    group: 'operations',
    kind: STR,
    defaultText: 'us-east-1',
    description: 'The bucket region (auto for R2).',
  },
  { name: 'XO_BACKUP_S3_ACCESS_KEY_ID', group: 'operations', kind: STR, secret: true, description: 'Access key id for the backup bucket.' },
  { name: 'XO_BACKUP_S3_SECRET_ACCESS_KEY', group: 'operations', kind: STR, secret: true, description: 'Secret for the backup bucket.' },
  {
    name: 'XO_BACKUP_S3_SESSION_TOKEN',
    group: 'operations',
    kind: STR,
    secret: true,
    description: 'Session token, for temporary credentials.',
  },
  {
    name: 'XO_BACKUP_ENCRYPTION_KEY',
    group: 'operations',
    kind: STR,
    secret: true,
    description:
      'P-5: 32 bytes, base64. Off-site backups are encrypted with it (AES-256-GCM in authenticated chunks) before they leave. Required in production for an s3:// store. Keep a copy off the host and out of the bucket: without it a backup cannot be restored.',
  },
  {
    name: 'XO_BACKUP_INTERVAL_HOURS',
    group: 'operations',
    kind: int(0, 720),
    defaultText: '24',
    description: 'Hours between off-site backups; 0 turns the schedule off.',
  },
  {
    name: 'XO_BACKUP_KEEP',
    group: 'operations',
    kind: int(1, 1000),
    defaultText: '14',
    description: 'Off-site backups kept; older ones are deleted.',
  },
  {
    name: 'XO_RESTORE_DRILL_INTERVAL_HOURS',
    group: 'operations',
    kind: int(0, 2160),
    defaultText: '168',
    description: 'Hours between restore drills (the newest off-site backup restored into a scratch folder and checked); 0 turns them off.',
  },
  {
    name: 'XO_METRICS_TOKEN',
    group: 'operations',
    kind: STR,
    secret: true,
    description: 'Bearer token a metrics scraper sends to GET /metrics. Unset: /metrics is off.',
  },
  {
    name: 'XO_CLIENT_ERRORS',
    group: 'operations',
    kind: ON_OFF,
    defaultText: 'on',
    description:
      'Accept error reports from Studio at POST /client-errors (a template of the message, the route shape and the build; no content; instance log only). off removes the route.',
  },
  {
    name: 'XO_SCHEDULER',
    group: 'workflows',
    kind: ON_OFF,
    defaultText: 'on',
    description: 'Fire schedule triggers from this instance. One instance per data directory runs them.',
  },
  {
    name: 'XO_FAILOVER',
    group: 'operations',
    kind: ON_OFF,
    defaultText: 'off',
    description:
      'O2: high availability. on: this instance is one of an active and its standbys, on one shared data folder (XO_DATA_DIR on shared storage) and one coordination database. Only the active serves; a standby answers /health, says /readyz 503, and takes over when the active stops.',
  },
  {
    name: 'XO_FAILOVER_GROUP',
    group: 'operations',
    kind: STR,
    description: 'O2: the name the active and its standbys share (letters, digits, dot, dash, underscore). Required with XO_FAILOVER=on.',
  },
  {
    name: 'XO_FAILOVER_LEASE_SECONDS',
    group: 'operations',
    kind: int(5, 120),
    defaultText: '15',
    description:
      'O2: how long the active’s lease lasts without a renewal. A standby takes over within this plus a third of it, then starts; an active that cannot renew in time stops itself.',
  },
  {
    name: 'XO_COORDINATION_DATABASE_URL',
    group: 'operations',
    kind: STR,
    secret: true,
    description:
      'O2: PostgreSQL connection string for the failover lease. Defaults to XO_KNOWLEDGE_DATABASE_URL when XO_KNOWLEDGE_STORE=postgres.',
  },
  {
    name: 'XO_INSTANCE_NAME',
    group: 'operations',
    kind: STR,
    description: 'O2: how this instance is named in logs and the failover status. Defaults to the host name.',
  },
  {
    name: 'XO_SCHEDULE_MISSED_SLOTS',
    group: 'workflows',
    kind: { type: 'enum', values: ['run_latest', 'skip'] },
    defaultText: 'run_latest',
    description:
      'What a schedule does about slots that passed while nothing was running (UW-15; G15: plans built from goals too). `run_latest`: run only the most recent missed slot, if it ended within 24 hours, and record the others as `skipped: missed`. `skip`: run none of them. Either way only one process fires schedules at a time (a lease in the data directory).',
  },
  {
    name: 'XO_CONNECTOR_RATE_LIMITS',
    group: 'workflows',
    kind: STR,
    defaultText: 'unset: no limit set by XO (a provider that asks to slow down is still paced)',
    description:
      'Calls per second XO allows per bound connector, per workspace and per process (RX-1c, ADR 0048): comma-separated `<connector>=<perSecond>[/<burst>]`, and `*=…` for every other connector, for example `mail=2/5,*=20`. A call that would wait past its step deadline fails RATE_LIMITED without being sent. Separately, when a provider answers "slow down", later calls to it wait the pause it asked for, and the refused call is tried again within its deadline (at most 5 times). An invalid value stops the instance at start-up.',
  },
  {
    name: 'XO_RUN_APPROVAL',
    group: 'workflows',
    kind: { type: 'enum', values: ['required', 'optional'] },
    defaultText: 'required in production, otherwise optional',
    description:
      "Whether a generated workflow run that can write or do something irreversible needs a person's batch approval before it starts (UW-8, ADR 0046). required: the run starts only with a batchApprovalId whose preview still matches exactly; optional: approval is up to the workflow's own approval steps.",
  },
  {
    name: 'XO_MAPPING_MODEL_CALLS_PER_RUN',
    group: 'workflows',
    kind: num(0, 50),
    defaultText: '0: off',
    description:
      'How many model calls one workflow-extension run may make to propose column mappings that no deterministic tier found (ADR 0079). The model sees headers and value shapes only, never a value; it goes through the governed model (plan meter, daily cap, tokenisation); its answer is a proposal a person confirms. 0 leaves mapping to names, words and value shapes.',
  },
  {
    name: 'XO_APPROVAL_SEPARATION',
    group: 'workflows',
    kind: { type: 'enum', values: ['required', 'off'] },
    defaultText: 'required in production, otherwise off',
    description:
      'Whether the person who prepared a batch preview may also approve it (UW-8). required: someone else must approve it; off: anyone with the review role may.',
  },
  {
    name: 'XO_CONFIG_FILE',
    group: 'operations',
    kind: PATH,
    description: 'A KEY=VALUE settings file read at start-up (environment variables win). Default: xo.env in the data directory.',
  },

  // ---------------------------------------------------------------- storage (one data directory)
  {
    name: 'XO_DATA_DIR',
    group: 'storage',
    kind: PATH,
    description: 'The instance data directory. Every storage setting below defaults to a folder inside it.',
  },
  {
    name: 'API_KEYS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'api-keys',
    defaultText: '.xo-data/api-keys',
    description: 'Access keys (hashes only).',
  },
  {
    name: 'WORKSPACES_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'workspaces',
    defaultText: '.xo-data/workspaces',
    description: 'Workspace records (who owns which workspace).',
  },
  {
    name: 'WORKSPACE_DATA_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'workspace-data',
    defaultText: '.xo-data/workspace-data',
    description: 'Everything inside workspaces: sources, compilations, packages, runs, workspace audit logs.',
  },
  {
    name: 'XO_API_SESSIONS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'sessions',
    inDataDirWhen: ['XO_API_GOOGLE_CLIENT_ID', 'XO_API_SIGNIN'],
    description: 'Google sign-in sessions.',
  },
  {
    name: 'XO_API_SIGNIN_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'signin',
    inDataDirWhen: ['XO_API_SIGNIN'],
    description: 'Email-link, signing-key and single sign-on state (hashed tokens, public keys, connections).',
  },
  {
    name: 'XO_API_ACCOUNTS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'accounts',
    inDataDirWhen: ['XO_API_PASSWORD_AUTH'],
    description: 'Password sign-in accounts (argon2id hashes).',
  },
  {
    name: 'XO_API_PASSWORD_BINDINGS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'oidc-bindings',
    inDataDirWhen: ['XO_API_PASSWORD_AUTH'],
    description: 'Password identity bindings (shared with Google sign-in, which requires the same folder).',
  },
  {
    name: 'XO_API_PASSWORD_SESSIONS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'sessions',
    inDataDirWhen: ['XO_API_PASSWORD_AUTH'],
    description: 'Password sign-in sessions (shared with Google sign-in, which requires the same folder).',
  },
  {
    name: 'XO_API_OIDC_BINDINGS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'oidc-bindings',
    description: 'Which organisation identity maps to which XO identity.',
  },
  {
    name: 'XO_AUDIT_DIR',
    group: 'audit',
    kind: PATH,
    inDataDir: 'audit',
    inDataDirWhen: ['XO_AUDIT_RETENTION_DAYS', 'XO_AUDIT_MIN_RETENTION_DAYS'],
    description: 'Durable platform audit store. Set with both retention settings, or none of them.',
  },
  {
    name: 'XO_EXTERNAL_EFFECTS_DIR',
    group: 'storage',
    kind: PATH,
    inDataDir: 'external-effects',
    description: 'Durable evidence of every external effect dispatched (one filesystem, shared by every worker).',
  },
  {
    name: 'XO_READINESS_CERTIFICATE',
    group: 'workflows',
    kind: { type: 'enum', values: ['required', 'workspace'] },
    defaultText: 'required in production, otherwise workspace',
    description:
      'required: every workflow start must present a current readiness certificate (READY, or READY with declared conditions); Studio obtains one automatically. workspace: each workspace decides (trust.requireReadinessCertificate). Refused as workspace in production unless XO_ALLOW_UNCERTIFIED_STARTS=1.',
  },
  {
    name: 'XO_APPROVAL_SIGNING_KEY',
    group: 'workflows',
    kind: STR,
    secret: true,
    description:
      'The Ed25519 private key (PKCS#8 DER, base64, one line) the platform signs approval decisions with on behalf of the reviewer, and its deletion certificates and compilation attestations (X21) with. Required in production; in development a key is generated once and kept in the data directory. Rotate by setting a new key and restarting: every earlier public key stays in the keyring (<data>/approval-keys/), so earlier decisions keep verifying.',
  },
  {
    name: 'XO_CREDENTIALS_KEY',
    group: 'connections',
    kind: STR,
    secret: true,
    description:
      'The master key (32 bytes, base64) connection credentials are sealed under: each workspace gets its own key derived from it (AES-256-GCM, HKDF per workspace). In production connections are unavailable until it is set (a governed secret, never generated by the instance); in development a key is generated once and kept in the data directory. Losing it loses every stored connection (reconnect them); it is never written next to the credentials in production.',
  },
  {
    name: 'XO_KMS',
    group: 'connections',
    kind: STR,
    description:
      'S11: vault-transit keeps the instance key only wrapped by HashiCorp Vault Transit (XO_CREDENTIALS_KEY_WRAPPED); it is unwrapped into memory at start and never written down. none (or unset): XO_CREDENTIALS_KEY as before. Set one or the other, never both (docs/security/KMS.md).',
  },
  {
    name: 'XO_KMS_URL',
    group: 'connections',
    kind: STR,
    description: 'S11: the Vault address (https; plain http only on this machine).',
  },
  {
    name: 'XO_KMS_TOKEN',
    group: 'connections',
    kind: STR,
    secret: true,
    description:
      'S11: a Vault token allowed to decrypt with the Transit key (and encrypt and rewrap, for the operator script). Every unwrap is in Vault’s audit log under this token.',
  },
  {
    name: 'XO_KMS_KEY',
    group: 'connections',
    kind: STR,
    description: 'S11: the name of the Transit key that wraps the instance key.',
  },
  {
    name: 'XO_CREDENTIALS_KEY_WRAPPED',
    group: 'connections',
    kind: STR,
    description:
      'S11: the instance key wrapped by the KMS (vault:vN:…), made once with `node --import tsx scripts/kms.ts wrap` in apps/api and renewed with `rewrap` after the Transit key is rotated.',
  },
  {
    name: 'XO_EMAIL_MAX_ATTACHMENT_MB',
    group: 'connections',
    kind: { type: 'integer', min: 1, max: 100 },
    defaultText: '20',
    description:
      'Largest total size of the attachments on one email, in megabytes (UW-10). A message above it is refused before anything is sent. Microsoft Graph sends are also limited to about 3 MB by the provider.',
  },
  {
    name: 'XO_EMAIL_DAILY_CAP',
    group: 'connections',
    kind: { type: 'integer', min: 1, max: 100000 },
    defaultText: '400',
    description:
      'Emails one connection may send per UTC day (UW-10). Past it, later sends are refused untried and reported as not sent. A provider that reports its own daily limit stops the rest of the batch the same way; nothing is retried automatically.',
  },
  {
    name: 'XO_EMAIL_PACING_SMTP_IMAP_MS',
    group: 'connections',
    kind: { type: 'integer', min: 0, max: 600000 },
    defaultText: '1000',
    description: 'Minimum milliseconds between two sends on an SMTP + IMAP connection (tier 2).',
  },
  {
    name: 'XO_EMAIL_PACING_SEND_ONLY_MS',
    group: 'connections',
    kind: { type: 'integer', min: 0, max: 600000 },
    defaultText: '5000',
    description: 'Minimum milliseconds between two sends on a send-only SMTP connection (tier 3), which has no way to check what was sent.',
  },
  {
    name: 'XO_SOURCE_FOLDER_ROOTS',
    group: 'connections',
    kind: STR,
    description:
      'Folders on this server that workspaces may connect as sources (comma-separated absolute paths): a connected folder must be inside one of them, judged by its real path. Unset: no folder can be connected. Connections only read; nothing in a folder is ever written, moved or deleted.',
  },
  {
    name: 'XO_MAIL_MX_LOOKUP',
    group: 'connections',
    kind: STR,
    description:
      'Set to "off" to stop XO looking up a domain\'s mail records when it suggests how to connect a mailbox (Connect a mailbox). Default: looked up, with a three-second limit.',
  },
  {
    name: 'XO_OAUTH_REDIRECT_URI',
    group: 'connections',
    kind: { type: 'url' },
    defaultText: 'http://127.0.0.1:<PORT>/oauth/callback',
    description:
      'The OAuth callback address registered with each provider, ending in /oauth/callback. Must be https in production (a loopback http address is accepted in development).',
  },
  {
    name: 'XO_OAUTH_GOOGLE_CLIENT_ID',
    group: 'connections',
    kind: STR,
    description: 'Google OAuth client (web application) used to connect Gmail accounts for sending (scope gmail.send only).',
  },
  { name: 'XO_OAUTH_GOOGLE_CLIENT_SECRET', group: 'connections', kind: STR, secret: true, description: "That Google client's secret." },
  {
    name: 'XO_OAUTH_MICROSOFT_CLIENT_ID',
    group: 'connections',
    kind: STR,
    description: 'Microsoft Entra app (client) id used to connect Microsoft 365 / Outlook accounts for sending (delegated Mail.Send only).',
  },
  { name: 'XO_OAUTH_MICROSOFT_CLIENT_SECRET', group: 'connections', kind: STR, secret: true, description: "That app's client secret." },
  {
    name: 'XO_DATABASE_DIR',
    group: 'connections',
    kind: PATH,
    description:
      'C11: the folder of SQLite files workspaces may declare as their own database and write back to (one row-level statement at a time, each tried and rolled back before it is approved). XO never opens a file outside it and never creates one. Unset: SQLite write-back is off; PostgreSQL databases are declared by their connection string.',
  },
  {
    name: 'XO_OAUTH_MICROSOFT_TENANT',
    group: 'connections',
    kind: STR,
    defaultText: 'common',
    description: 'Which Microsoft accounts may connect: common, organizations, consumers, or one tenant id.',
  },
  {
    name: 'XO_ALLOW_UNCERTIFIED_STARTS',
    group: 'workflows',
    kind: FLAG_1,
    description: 'Allows XO_READINESS_CERTIFICATE=workspace in production (an explicit operator exception, recorded at start-up).',
  },
  {
    name: 'XO_KNOWLEDGE_STORE',
    group: 'storage',
    kind: { type: 'enum', values: ['sqlite', 'postgres', 'file'] },
    defaultText: 'sqlite',
    description:
      'Where the Business Knowledge Base lives. sqlite: one database file in the data directory (knowledge.sqlite), for a single instance. postgres: XO_KNOWLEDGE_DATABASE_URL, for a hosted service with several API processes or machines. file: tenant folders of JSON files (development).',
  },
  {
    name: 'XO_KNOWLEDGE_DATABASE_URL',
    group: 'storage',
    kind: STR,
    secret: true,
    description: "PostgreSQL connection string for XO_KNOWLEDGE_STORE=postgres (backups and replication are the database's own).",
  },
  {
    name: 'XO_KNOWLEDGE_DATABASE_POOL',
    group: 'storage',
    kind: int(1, 200),
    defaultText: '10',
    description:
      "O3: connections each XO process keeps to the knowledge database (XO_KNOWLEDGE_STORE=postgres). Processes times this must stay under the database's max_connections.",
  },
  { name: 'XO_INFERENCE_CACHE_DIR', group: 'storage', kind: PATH, inDataDir: 'inference-cache', description: 'Cached model answers.' },
  {
    name: 'XO_SECRETS_FILE',
    group: 'storage',
    kind: PATH,
    inDataDir: 'secrets.enc',
    description: 'Encrypted secrets file (xo secrets set). Its key is kept outside the data directory.',
  },
  {
    name: 'XO_SECRETS_KEY_FILE',
    group: 'storage',
    kind: PATH,
    description: 'Where the key for the secrets file lives. Keep it out of the data directory and out of its backups.',
  },
  {
    name: 'XO_SECRETS_KEY',
    group: 'storage',
    kind: STR,
    secret: true,
    description: 'The secrets-file key itself (base64, 32 bytes), for hosts that inject it as an environment variable.',
  },

  // ---------------------------------------------------------------- sign-in
  { name: 'XO_API_OIDC_ISSUER', group: 'sign-in', kind: { type: 'url' }, description: 'Accept bearer tokens from this OIDC issuer.' },
  { name: 'XO_API_OIDC_AUDIENCE', group: 'sign-in', kind: STR, description: 'The audience those tokens must carry.' },
  { name: 'XO_API_OIDC_JWKS_URI', group: 'sign-in', kind: { type: 'url' }, description: 'The issuer signing keys.' },
  { name: 'XO_API_OIDC_CLOCK_SKEW_SECONDS', group: 'sign-in', kind: int(0, 120), defaultText: '30', description: 'Allowed clock skew.' },
  { name: 'XO_API_GOOGLE_CLIENT_ID', group: 'sign-in', kind: STR, description: 'Google sign-in OAuth client id (public).' },
  {
    name: 'XO_API_GOOGLE_CLIENT_SECRET',
    group: 'sign-in',
    kind: STR,
    secret: true,
    description: 'That client secret. Read by the instance only, to redeem sign-in codes.',
  },
  {
    name: 'XO_API_SIGNIN',
    group: 'sign-in',
    kind: FLAG_1,
    defaultText: '0',
    description: 'Offer the Studio sign-in methods: email link, GitHub, Google in the browser, single sign-on, signing key.',
  },
  { name: 'XO_API_GITHUB_CLIENT_ID', group: 'sign-in', kind: STR, description: 'GitHub sign-in OAuth client id (public).' },
  {
    name: 'XO_API_GITHUB_CLIENT_SECRET',
    group: 'sign-in',
    kind: STR,
    secret: true,
    description: 'That client secret. Read by the instance only, to redeem sign-in codes.',
  },
  { name: 'XO_API_GOOGLE_ISSUER', group: 'sign-in', kind: { type: 'url' }, description: 'Override of the Google issuer (tests).' },
  { name: 'XO_API_GOOGLE_JWKS_URI', group: 'sign-in', kind: { type: 'url' }, description: 'Override of the Google signing keys (tests).' },
  {
    name: 'XO_API_GOOGLE_TOKEN_URI',
    group: 'sign-in',
    kind: { type: 'url' },
    description: 'Override of the Google token endpoint (tests).',
  },
  {
    name: 'XO_API_SELF_SIGNUP',
    group: 'sign-in',
    kind: FLAG_1,
    defaultText: '0',
    description: 'Anyone with a verified account may sign in.',
  },
  {
    name: 'XO_API_SELF_SIGNUP_MAX_PER_DAY',
    group: 'sign-in',
    kind: int(1, 1_000_000),
    defaultText: '200',
    description: 'New self-created accounts per rolling 24 hours.',
  },
  { name: 'XO_API_PASSWORD_AUTH', group: 'sign-in', kind: FLAG_1, defaultText: '0', description: 'Offer password sign-in.' },
  {
    name: 'XO_API_PASSWORD_HASH_CONCURRENCY',
    group: 'sign-in',
    kind: int(1, 16),
    defaultText: '2',
    description: 'Parallel password hashes.',
  },
  { name: 'XO_API_PASSWORD_HASH_QUEUE_LIMIT', group: 'sign-in', kind: int(0, 1024), defaultText: '32', description: 'Waiting hashes.' },
  { name: 'XO_API_PASSWORD_ARGON2_TIME_COST', group: 'sign-in', kind: int(2, 10), defaultText: '3', description: 'argon2id time cost.' },
  {
    name: 'XO_API_PASSWORD_ARGON2_MEMORY_KIB',
    group: 'sign-in',
    kind: int(19_456, 1_048_576),
    defaultText: '65536',
    description: 'argon2id memory cost.',
  },
  {
    name: 'XO_API_KEY_MAX_AGE_DAYS',
    group: 'sign-in',
    kind: int(1, 3650),
    defaultText: '365',
    description: 'Maximum age of an access key issued without an expiry.',
  },
  {
    name: 'XO_PLANS_FILE',
    group: 'sign-in',
    kind: PATH,
    defaultText: '(none: one plan without limits)',
    description:
      "P-3: the plans of a hosted, metered instance (xo.plans.v1): each plan's name, price and limits (runs and model calls a month, storage, connected sources, members); the default plan must be free. apps/api/config/plans.json is the shipped one. Unset: no limits (self-hosted or dedicated); the meters still count.",
  },
  {
    name: 'XO_ORG_IMPORT_MAX_GB',
    group: 'storage',
    kind: int(1, 10000),
    defaultText: '100',
    description:
      'S15: the largest organisation archive `POST /organizations/import` accepts, in GB (it is staged on the data volume while it is checked).',
  },
  {
    name: 'XO_MODEL_PRICES_FILE',
    group: 'models',
    kind: PATH,
    defaultText: 'apps/api/config/model-prices.json',
    description:
      'O6: model prices per million tokens (`provider/model` or `provider/*`), so model use is shown in money as well as tokens. A model with no price is counted in tokens only.',
  },
  {
    name: 'XO_BILLING_PROVIDER',
    group: 'operations',
    kind: { type: 'enum', values: ['razorpay'] },
    description: 'O5: the payment provider for paid plans. Unset: paid plans cannot be chosen.',
  },
  { name: 'RAZORPAY_KEY_ID', group: 'operations', kind: STR, description: 'O5: the Razorpay key id (rzp_test_… or rzp_live_…).' },
  { name: 'RAZORPAY_KEY_SECRET', group: 'operations', kind: STR, secret: true, description: 'O5: the Razorpay key secret.' },
  {
    name: 'RAZORPAY_WEBHOOK_SECRET',
    group: 'operations',
    kind: STR,
    secret: true,
    description: 'O5: the secret Razorpay signs webhooks to POST /billing/webhook with.',
  },
  { name: 'XO_BILLING_LEGAL_NAME', group: 'operations', kind: STR, description: 'O5: the supplier’s legal name on tax invoices.' },
  { name: 'XO_BILLING_GSTIN', group: 'operations', kind: STR, description: 'O5: the supplier’s GSTIN on tax invoices (checked).' },
  { name: 'XO_BILLING_ADDRESS', group: 'operations', kind: STR, description: 'O5: the supplier’s address on tax invoices.' },
  {
    name: 'XO_BILLING_SAC',
    group: 'operations',
    kind: STR,
    description: 'O5: the services accounting code (six digits) on tax invoices; the operator’s accountant chooses it.',
  },
  {
    name: 'XO_BILLING_INVOICE_PREFIX',
    group: 'operations',
    kind: STR,
    defaultText: 'XO',
    description: 'O5: up to four letters or digits that start the numbers of tax invoices (PREFIX/26-27/000001).',
  },
  {
    name: 'XO_BILLING_LUT',
    group: 'operations',
    kind: STR,
    description: 'O5: the letter of undertaking cited on tax invoices for zero-rated exports, if the operator has one.',
  },
  {
    name: 'XO_SYNC_MAX_FILES',
    group: 'workflows',
    kind: int(1, 1_000_000),
    defaultText: '50000',
    description:
      'K15: files one source connection (a folder or a cloud drive) lists; past it a sync is partial and nothing is retired for being absent.',
  },
  {
    name: 'XO_SYNC_MAX_DEPTH',
    group: 'workflows',
    kind: int(1, 64),
    defaultText: '16',
    description: 'K15: how many folders deep a source connection is listed.',
  },
  {
    name: 'XO_SYNC_MAX_FILE_MB',
    group: 'workflows',
    kind: int(1, 2048),
    defaultText: '50',
    description: 'K15: a file larger than this is listed as too large and never read.',
  },
  {
    name: 'XO_SYNC_MAX_TOTAL_GB',
    group: 'workflows',
    kind: int(1, 10_000),
    defaultText: '50',
    description: 'K15: all files of one source connection together; the organisation’s plan storage still applies.',
  },
  {
    name: 'XO_EVENT_QUEUE_MAX',
    group: 'workflows',
    kind: int(0, 1000),
    defaultText: '10',
    description:
      'RT10: events (schedule slots, new documents, application events) queued behind a workflow run that still waits; one past it is refused with the reason. 0: none are queued.',
  },
  {
    name: 'XO_STEP_CONCURRENCY',
    group: 'workflows',
    kind: int(1, 16),
    description:
      'G2d: at most this many independent steps of one run at a time on this host (1 on a small host). Unset: each plan runs as many of its independent branches at once as it allows.',
  },
  {
    name: 'XO_ORG_DELETION_GRACE_DAYS',
    group: 'sign-in',
    kind: int(0, 365),
    defaultText: '14',
    description:
      'P-2: days between an owner asking to delete an organization and its removal. Until then every workspace of it is closed and an owner may export or cancel.',
  },
  {
    name: 'XO_SUPPORT_EMAIL',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'O9/M7: the support mailbox; every support request is mailed there (needs system mail).',
  },
  {
    name: 'XO_ONCALL_WEBHOOK',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description:
      "M7: engineering's on-call hook (https); severity 1 and 2 support requests are posted to it at once, signed, with ids and the severity only.",
  },
  {
    name: 'XO_ONCALL_WEBHOOK_SECRET',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'M7: the secret the on-call page is signed with (HMAC-SHA256 in x-xo-signature). At least 24 characters.',
  },
  {
    name: 'XO_SUPPORT_IDENTITIES',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description:
      "O9: identity ids (comma-separated) of XO support engineers an organization's owner may let in, time-boxed, through /organizations/:orgId/support-access.",
  },
  {
    name: 'XO_SYSTEM_MAIL',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description:
      "O7: the provider of XO's own mail (sign-up codes, invitations, notifications): smtp, postmark, resend or sendgrid. Unset: no system mail; features that need it say so.",
  },
  {
    name: 'XO_SYSTEM_MAIL_FROM',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'O7: the sender address, on a domain set up with the provider (SPF and DKIM).',
  },
  {
    name: 'XO_SYSTEM_MAIL_SMTP_HOST',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'O7, smtp: the relay host (for example email-smtp.ap-south-1.amazonaws.com).',
  },
  {
    name: 'XO_SYSTEM_MAIL_SMTP_PORT',
    group: 'sign-in',
    kind: STR,
    defaultText: '587',
    description: 'O7, smtp: 465 (implicit TLS) or 587 (STARTTLS). Credentials only ever travel after TLS.',
  },
  {
    name: 'XO_SYSTEM_MAIL_SMTP_USER',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'O7, smtp: the relay user name.',
  },
  {
    name: 'XO_SYSTEM_MAIL_SMTP_PASSWORD',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: "O7, smtp: the relay password (a secret: keep it in the operator's secret store).",
  },
  {
    name: 'XO_SYSTEM_MAIL_API_KEY',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description: 'O7, postmark, resend or sendgrid: the API key or server token (a secret).',
  },
  {
    name: 'XO_SYSTEM_MAIL_API_URL',
    group: 'sign-in',
    kind: STR,
    defaultText: "(the provider's own)",
    description: "O7: a regional or proxied https API address (for example SendGrid's EU endpoint).",
  },
  {
    name: 'XO_SYSTEM_MAIL_WEBHOOK_SECRET',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description:
      "O7: the secret the provider's event webhook (POST /system-mail/events) is signed with: XO's HMAC, Svix (Resend) or HTTP Basic (Postmark). Hard bounces and complaints stop further mail to that address. At least 24 characters.",
  },
  {
    name: 'XO_DATA_REQUEST_DUE_DAYS',
    group: 'sign-in',
    kind: int(1, 90),
    defaultText: '30',
    description:
      "S3: days a data principal's request (access, correction, erasure) is due after it is recorded; overdue requests are flagged (docs/security/DPDP_GDPR_MAP.md).",
  },
  {
    name: 'XO_ENCRYPT_AT_REST',
    group: 'sign-in',
    kind: STR,
    defaultText: 'on in production, off in development',
    description:
      "S4: on seals each workspace's documents, conversations, settings, compilations, run records and approvals with AES-256-GCM under per-workspace data keys, wrapped by the instance key (XO_CREDENTIALS_KEY) or an organization's own key, which its owner can rotate and revoke (docs/security/ENCRYPTION_AT_REST.md). on or off.",
  },
  {
    name: 'XO_RETENTION_RUNS_DAYS',
    group: 'sign-in',
    kind: int(1, 36500),
    defaultText: '365',
    description:
      'S12: days a finished run (its journal, manifest, batch and retry records, and its lines in the shared logs) is kept after it last changed. A run not finished is never removed. A workspace may set its own, up to XO_RETENTION_MAX_DAYS.',
  },
  {
    name: 'XO_RETENTION_PREVIEWS_DAYS',
    group: 'sign-in',
    kind: int(1, 36500),
    defaultText: '30',
    description: 'S12: days a batch preview and the approvals made on it are kept. A start after that needs a fresh preview.',
  },
  {
    name: 'XO_RETENTION_CONVERSATIONS_DAYS',
    group: 'sign-in',
    kind: int(1, 36500),
    defaultText: '180',
    description: 'S12: days a chat or an Ask conversation is kept after it was last used.',
  },
  {
    name: 'XO_MODEL_FAILOVER_MS',
    group: 'sign-in',
    kind: int(1000, 600000),
    defaultText: '10000',
    description:
      'A7: with a fallback model selected, how long the main provider has to answer before the call is abandoned and the fallback asked. With no fallback there is no such deadline.',
  },
  {
    name: 'XO_MODEL_CIRCUIT_SECONDS',
    group: 'sign-in',
    kind: int(1, 3600),
    defaultText: '60',
    description:
      'A7: after a provider fails, how long calls go to the other selected model first; then one call tries it again, and an answer restores it.',
  },
  {
    name: 'XO_RUN_MAX_ROWS',
    group: 'sign-in',
    kind: int(1, 200000),
    defaultText: '20000',
    description:
      'G2f: the most rows one run of a workflow built from a goal works on. Reads go in batches of 500 and decisions in batches of 5,000, each kept before the next; every row past the limit is accounted for as left out, with the reason.',
  },
  {
    name: 'XO_SIGNING_KEY_DELAY_HOURS',
    group: 'sign-in',
    kind: int(0, 2160),
    defaultText: '72',
    description:
      'X12: hours before a signer’s further key (a rotation) is in force for signing XOs; a first key is in force at once and a revoked key is refused at once.',
  },
  {
    name: 'XO_RETENTION_MAX_DAYS',
    group: 'sign-in',
    kind: int(1, 36500),
    defaultText: '3650',
    description:
      'S12: no workspace keeps runs, previews or conversations longer than this. Sources, approved knowledge and audit logs follow their own rules (docs/operations/RETENTION.md).',
  },
  {
    name: 'XO_INSTANCE_OPERATORS',
    group: 'sign-in',
    kind: STR,
    defaultText: '(none)',
    description:
      "P-1: identity ids (comma-separated) of the instance operators. They see each organization's id and counts only, never its content, and hold no organization role.",
  },
  {
    name: 'XO_API_STEP_UP_MAX_AGE_MINUTES',
    group: 'sign-in',
    kind: int(0, 1440),
    defaultText: '15',
    description: 'Approvals and membership changes need a sign-in this recent (0 turns step-up off).',
  },

  // ---------------------------------------------------------------- audit
  {
    name: 'XO_API_AUDIT_RETENTION_DAYS',
    group: 'audit',
    kind: int(1, 36500),
    description: 'Declared retention of workspace audit logs. Unset: none declared, nothing may be purged.',
  },
  { name: 'XO_AUDIT_RETENTION_DAYS', group: 'audit', kind: num(0.001, 36500), description: 'Platform audit default retention (days).' },
  { name: 'XO_AUDIT_MIN_RETENTION_DAYS', group: 'audit', kind: num(0.001, 36500), description: 'Platform audit minimum retention (days).' },
  {
    name: 'XO_AUDIT_ANCHOR_DIR',
    group: 'audit',
    kind: PATH,
    description:
      'Where each workspace audit chain head is anchored. Put it on storage this host cannot rewrite, never inside the data directory.',
  },
  {
    name: 'XO_AUDIT_INTEGRITY_KEY',
    group: 'audit',
    kind: STR,
    secret: true,
    description:
      'Base64, at least 32 bytes: keys the platform audit log hash chain (HMAC), so a rewrite cannot be recomputed without it. Keep it outside the data directory.',
  },

  // ---------------------------------------------------------------- trust
  {
    name: 'XO_TRUST_MODE',
    group: 'trust',
    kind: { type: 'enum', values: ['enforce', 'development'] },
    defaultText: 'enforce',
    description: 'development turns package signature verification off (local development only).',
  },
  { name: 'XO_PACKAGE_TRUST_POLICY', group: 'trust', kind: PATH, description: 'The package trust policy file (trusted signers).' },

  // ---------------------------------------------------------------- residency (UW-14)
  {
    name: 'XO_RESIDENCY',
    group: 'models',
    kind: { type: 'enum', values: ['strict_local', 'masked_hosted', 'open'] },
    defaultText: 'strict_local',
    description:
      'Where data may go when a model is asked something. strict_local: no hosted model or vision call is possible (models on this server only). masked_hosted: contracted hosted providers, typed requests only (schemas, synthetic records, filtered intent). open: anything; development only, refused in production.',
  },
  {
    name: 'XO_INSTANCE_REGION',
    group: 'models',
    kind: {
      type: 'enum',
      values: [
        'in-mumbai',
        'in-hyderabad',
        'in-delhi',
        'in-pune',
        'in-chennai',
        'eu-frankfurt',
        'eu-ireland',
        'us-east',
        'us-west',
        'ap-singapore',
        'uk-london',
      ],
    },
    defaultText: '(none)',
    description:
      'S5: where this instance runs (GET /regions). Checked at start-up against the cloud the machine is on (AWS, Google Cloud, Azure, Oracle Cloud); GET /instance/residency lists every outside service and where it processes.',
  },
  {
    name: 'XO_GOAL_RELEASE_GATE',
    group: 'models',
    kind: { type: 'enum', values: ['off', 'warn', 'enforce'] },
    defaultText: 'warn',
    description:
      'G2j: whether a workflow built from a goal of a kind not yet released (no passing blind set of 30 real goals of that kind) may be approved. warn: it may, and its design says the kind is not yet released. enforce: approval is refused until the kind is released. off: kinds are not checked.',
  },
  {
    name: 'XO_GOAL_RELEASES',
    group: 'models',
    kind: PATH,
    defaultText: 'apps/api/goal-releases.json',
    description:
      'G2j: the release record of kinds of goal (format xo-goal-releases/1), written by `npm run eval -- --release-goals --set goal-kinds=<folder>` from a blind set of real goals. GET /instance/goal-releases shows what it releases.',
  },
  {
    name: 'XO_DATA_RESIDENCY',
    group: 'models',
    kind: { type: 'enum', values: ['state', 'enforce'] },
    defaultText: 'state',
    description:
      'S5, with XO_INSTANCE_REGION. state: where each service processes is stated. enforce: start-up stops unless the machine is verified (or attested) in the region’s country and every service that receives customer data processes there; a workspace may declare only a region in that country.',
  },
  {
    name: 'XO_INSTANCE_LOCATION_ATTESTED',
    group: 'models',
    kind: FLAG_1,
    defaultText: '0',
    description:
      'S5: 1 when the operator attests the machine is in XO_INSTANCE_REGION’s country and no cloud can say (a company’s own server). Stated as the operator’s, never as verified.',
  },
  {
    name: 'XO_PROCESSING_LOCATIONS',
    group: 'models',
    kind: STR,
    defaultText: '(none)',
    description:
      'S5: the operator’s statement for services XO cannot see into, as id=COUNTRY pairs (mail=IN,knowledge-database=IN,backups=IN). Ids are those of GET /instance/residency.',
  },
  {
    name: 'AZURE_OPENAI_REGION',
    group: 'models',
    kind: STR,
    defaultText: '(none)',
    description:
      'S5: the Azure region of the Azure OpenAI resource (centralindia), for a Standard (regional) deployment, so its processing location can be stated.',
  },
  {
    name: 'XO_REGISTRY_HOSTING',
    group: 'models',
    kind: { type: 'enum', values: ['on', 'off'] },
    defaultText: 'off',
    description:
      "X4: serve each organisation's catalogue of XOs to other XO instances at /registry/v1/catalogues/<organisation> (private by default: read and publish tokens its owners and admins make; public catalogues are read by anyone). Off: those addresses do not exist.",
  },
  {
    name: 'XO_REGISTRY_PAYMENTS',
    group: 'models',
    kind: { type: 'enum', values: ['none', 'test', 'razorpay'] },
    defaultText: 'none',
    description:
      'X5: how licenses for commercial XOs in hosted catalogues are paid for. none: nothing is sold. test: an order is paid at once, into a test ledger kept apart from the real one, and its license says so (refused in production). razorpay: a Razorpay payment link (RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET); add <public address>/registry/v1/payments/webhook as a Razorpay webhook.',
  },
  {
    name: 'XO_REGISTRY_PLATFORM_BPS',
    group: 'models',
    kind: int(0, 5000),
    defaultText: '0',
    description:
      "X5: this instance's fee on each license sold from a hosted catalogue, in basis points (100 = 1%), taken before the royalty split shares out the rest.",
  },
  {
    name: 'XO_ALLOW_PRIVATE_SYSTEMS',
    group: 'models',
    kind: { type: 'enum', values: ['true', 'false'] },
    defaultText: 'false',
    description:
      'ADR 0094: lets XO call applications, integrations and hosted XO registries (X4) on private addresses (this machine, this network), plain HTTP included, for trying them out. Development only: refused in production.',
  },
  {
    name: 'XO_SUITE_MAX_TASKS',
    group: 'models',
    kind: int(1, 200),
    defaultText: '40',
    description:
      "X3: tasks of an XO's test suite asked in one run on the workspace's model (each is asked twice: with the XO and without it). A longer suite is sampled the same way every time, a task from each category in turn.",
  },
  {
    name: 'XO_TOKEN_VAULT_RETENTION_DAYS',
    group: 'models',
    kind: int(1, 3650),
    defaultText: '30',
    description:
      "How long a workflow's token vault (the map from placeholders such as CLIENT_0001 back to real values) is kept. It is erased sooner when the workflow is archived. Sealed per workspace under XO_CREDENTIALS_KEY.",
  },
  {
    name: 'XO_MODEL_PRICING',
    group: 'models',
    kind: STR,
    description:
      'Prices per million tokens as JSON, by provider and model, for example {"gemini": {"gemini-3.1-flash-lite": {"input": 0.1, "output": 0.4}}}. Copy them from the provider\'s price page; XO ships no prices, because a stale price is worse than none. Unset or malformed: costs are not priced.',
  },
  {
    name: 'XO_MODEL_PRICING_CURRENCY',
    group: 'models',
    kind: STR,
    defaultText: 'USD',
    description: 'The three-letter currency of XO_MODEL_PRICING (for example USD or INR). Anything else is read as USD.',
  },
  {
    name: 'XO_VALUE_TOKENS_PER_BYTE',
    group: 'models',
    kind: { type: 'number', min: 0.01, max: 10 },
    defaultText: '0.25',
    description:
      'For the value report: how many tokens a general model would read per byte of input, to price doing the same work without XO. Outside 0 to 10: 0.25.',
  },
  {
    name: 'XO_VALUE_COMPARE_MODEL',
    group: 'models',
    kind: STR,
    description:
      'For the value report, when XO used no priced model itself: the model to compare against, as provider:model (for example gemini:gemini-3.1-flash-lite). It must be in XO_MODEL_PRICING.',
  },
  {
    name: 'XO_HOSTED_MODEL_PROVIDERS',
    group: 'models',
    kind: STR,
    description:
      'masked_hosted only: comma-separated hosted providers whose paid, no-training contract you have reviewed (for example anthropic).',
  },

  // ---------------------------------------------------------------- models
  {
    name: 'XO_INFERENCE_PROVIDER',
    group: 'models',
    kind: { type: 'enum', values: ['none', 'gemini'] },
    defaultText: 'none',
    description: 'Compile-time inference provider.',
  },
  { name: 'GEMINI_API_KEY', group: 'models', kind: STR, secret: true, description: 'Gemini key.' },
  { name: 'XO_GEMINI_MODEL', group: 'models', kind: STR, description: 'Gemini model id.' },
  { name: 'XO_GEMINI_TIMEOUT_MS', group: 'models', kind: int(1000, 300_000), defaultText: '30000', description: 'Gemini request timeout.' },
  { name: 'XO_GEMINI_MAX_OUTPUT_TOKENS', group: 'models', kind: int(1, 65_536), defaultText: '8192', description: 'Output token cap.' },
  { name: 'XO_GEMINI_TEMPERATURE', group: 'models', kind: num(0, 2), description: 'Default temperature.' },
  { name: 'XO_GEMINI_MAX_RETRIES', group: 'models', kind: int(0, 5), defaultText: '2', description: 'Retries after the first attempt.' },
  {
    name: 'XO_GEMINI_ACK_DATA_USE_TERMS',
    group: 'models',
    kind: FLAG_1,
    defaultText: 'false',
    description: 'Required in production: you checked Google data-use terms for your key tier.',
  },
  { name: 'ANTHROPIC_API_KEY', group: 'models', kind: STR, secret: true, description: 'Anthropic key (chat, vision reading).' },
  { name: 'OPENAI_API_KEY', group: 'models', kind: STR, secret: true, description: 'OpenAI key.' },
  { name: 'AZURE_OPENAI_API_KEY', group: 'models', kind: STR, secret: true, description: 'Azure OpenAI key.' },
  { name: 'AZURE_OPENAI_ENDPOINT', group: 'models', kind: { type: 'url' }, description: 'Azure OpenAI endpoint.' },
  { name: 'OLLAMA_BASE_URL', group: 'models', kind: { type: 'url' }, description: 'A local Ollama server.' },
  { name: 'XO_API_OLLAMA_ENABLED', group: 'models', kind: FLAG_1, description: 'Offer Ollama at its default address.' },
  {
    name: 'XO_LOCAL_WEIGHT_ADAPTERS',
    group: 'models',
    kind: { type: 'enum', values: ['on', 'off'] },
    defaultText: 'on',
    description:
      'X13: apply XOs’ LoRA weight adapters to the local (Ollama) models they were trained on. Off: XOs are used without them, or not at all where an adapter is required.',
  },
  { name: 'XO_COMPILER_MAX_COST_USD', group: 'models', kind: num(0, 10_000), description: 'Spend limit per compile.' },
  { name: 'XO_COMPILER_MAX_TOTAL_TOKENS', group: 'models', kind: int(1, 1_000_000_000), description: 'Token limit per compile.' },
  {
    name: 'XO_COMPILER_ALLOW_UNBOUNDED_INFERENCE',
    group: 'models',
    kind: FLAG_1,
    description: 'Compile with inference and no spend limit (explicit only).',
  },
  {
    name: 'XO_COMPILER_ESCALATION_MODE',
    group: 'models',
    kind: { type: 'enum', values: ['gated', 'always'] },
    defaultText: 'gated',
    description: 'When the compiler asks a model.',
  },
  { name: 'XO_COMPILER_ESCALATION_CONFIDENCE_THRESHOLD', group: 'models', kind: num(0, 1), description: 'Escalation confidence floor.' },
  { name: 'XO_COMPILER_ESCALATION_AMBIGUITY_MARGIN', group: 'models', kind: num(0, 1), description: 'Escalation ambiguity margin.' },
  { name: 'XO_COMPILER_ESCALATION_MIN_CONTENT_WORDS', group: 'models', kind: int(0, 100_000), description: 'Escalation minimum words.' },

  // ---------------------------------------------------------------- reading scans and photos
  {
    name: 'XO_OCR',
    group: 'reading',
    kind: { type: 'enum', values: ['local', 'off'] },
    defaultText: 'local',
    description: 'Read scanned pages and photos on this machine.',
  },
  { name: 'XO_OCR_WORKERS', group: 'reading', kind: int(1, 16), defaultText: '2', description: 'OCR worker threads.' },
  {
    name: 'XO_COMPILE_CACHE_MB',
    group: 'reading',
    kind: int(0, 1048576),
    defaultText: '512',
    description:
      "X21: the most each workspace keeps between compilations, in megabytes: each unit's readings and the text recovered from each scanned page, so a new version of a document is read again only where it changed. Kept in the workspace (sealed with its sources when encryption at rest is on); the entries used longest ago go first; deleting a source removes what only it used. 0 turns it off (every compilation reads everything).",
  },
  {
    name: 'XO_HEIC',
    group: 'reading',
    kind: { type: 'enum', values: ['on', 'off'] },
    defaultText: 'on',
    description: 'Decode HEIC photos (iPhone) with libheif so they can be read; off leaves them unread, saying why.',
  },
  { name: 'XO_OCR_VISION_PROVIDER', group: 'reading', kind: STR, description: 'Vision reading provider (off unless set).' },
  { name: 'XO_OCR_VISION_MODEL', group: 'reading', kind: STR, description: 'Vision reading model.' },
  {
    name: 'XO_OCR_VISION_SENDS_IMAGES',
    group: 'reading',
    kind: { type: 'enum', values: ['yes'] },
    description: 'Confirms page images and photos may be sent to the vision provider.',
  },
  { name: 'XO_OCR_MAX_COST_USD', group: 'reading', kind: num(0, 100), defaultText: '0', description: 'Vision spend per document.' },

  // ---------------------------------------------------------------- workflows
  {
    name: 'XO_PROCEDURE_STEP_TIMEOUT_MS',
    group: 'workflows',
    kind: int(1, 9_999_999_999),
    description: 'Per-step timeout for procedures. Unset: none.',
  },
  { name: 'XO_API_RUNTIME_LOCATIONS', group: 'workflows', kind: STR, description: 'Where workflows may run, as shown in settings.' },
  { name: 'XO_SANDBOX_NET_GUARD', group: 'workflows', kind: FLAG_1, description: 'Set by the sandbox for its own workers.' },
  {
    name: 'XO_EXTENSION_ENGINE',
    group: 'workflows',
    kind: { type: 'enum', values: ['engine', 'direct'] },
    defaultText: 'engine',
    description:
      'How extension runs execute: engine (the default) runs each one on the canonical Workflow IR runtime, journaled and held by emergency stops (ADR 0082); direct runs it without the engine, as a fallback only.',
  },
  { name: 'XO_SANDBOX_TEST_HOOKS', group: 'workflows', kind: STR, description: 'Test-only sandbox hooks.' },

  // ---------------------------------------------------------------- command-line tools (known, not instance settings)
  ...[
    'XO_HOME',
    'XO_TOKEN_FILE',
    'XO_SERVER_TOKEN',
    'XO_WEBHOOK_SECRET',
    'XO_WEBHOOK_TLS_CERT',
    'XO_WEBHOOK_TLS_KEY',
    'XO_WEBHOOK_BEHIND_TLS_PROXY',
    'XO_APPROVAL_URL',
    'XO_APPROVAL_SECRET',
    'XO_DELIVERY_URL',
    'XO_DELIVERY_SECRET',
    'XO_ANCHOR_URL',
    'XO_ANCHOR_SECRET',
    'XO_PROVIDER',
    'XO_MODEL',
    'XO_PROVIDER_BASE_URL',
    'XO_EXTRACTOR_PROVIDER',
    'XO_EXTRACTOR_MODEL',
    'XO_EXTRACTOR_BASE_URL',
    'XO_ALLOW_CUSTOM_ENDPOINT',
    'XO_CONFIG_DIR',
    'XO_GEMINI_THINKING_BUDGET',
    'XO_INFERENCE_ALLOW_UNDECLARED',
    'XO_SANDBOX_NETWORK',
    'XO_DB_URL',
    'XO_OIDC_ISSUER',
    'XO_OIDC_CLIENT_ID',
    'XO_API_URL',
  ].map((name): SettingSpec => ({ name, group: 'operations', kind: STR, scope: 'cli', description: 'Read by the command-line tools.' })),
];

/** Families read by prefix (connector secrets for the CLI's flow runner). */
const KNOWN_PREFIXES: readonly string[] = ['XO_SECRET_'];

const BY_NAME: ReadonlyMap<string, SettingSpec> = new Map(SETTINGS.map((s) => [s.name, s]));

export function settingSpec(name: string): SettingSpec | undefined {
  return BY_NAME.get(name);
}

export type Env = Readonly<Record<string, string | undefined>>;

export interface SettingsProblem {
  readonly name: string;
  readonly message: string;
}

export interface ResolvedSettings {
  /** The effective environment: the process environment, then the config file, then data-directory defaults. */
  readonly env: Readonly<Record<string, string>>;
  /** Where each effective value came from. */
  readonly sources: Readonly<Record<string, 'environment' | 'config-file' | 'data-dir' | 'secrets'>>;
  readonly errors: readonly SettingsProblem[];
  readonly warnings: readonly SettingsProblem[];
  readonly configFile?: string;
  readonly dataDir?: string;
}

export interface ResolveSettingsOptions {
  /** Contents of the config file, already read (the caller owns I/O). */
  readonly configFile?: { readonly path: string; readonly text: string };
  /** Secrets from the secret provider, applied only where the environment and config file leave a secret unset. */
  readonly secrets?: Readonly<Record<string, string>>;
  /** `path.join`-like, injected so this module stays pure. */
  readonly joinPath: (...parts: string[]) => string;
}

/** `KEY=VALUE` lines; `#` comments; optional matching quotes; `export ` prefix tolerated. Problems are reported, not skipped silently. */
export function parseEnvFile(text: string): { readonly values: Record<string, string>; readonly problems: readonly string[] } {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (m === null) {
      problems.push(`line ${i + 1} is not KEY=VALUE`);
      return;
    }
    let v = m[2]!;
    const quoted = /^(['"])(.*)\1$/.exec(v);
    if (quoted !== null) v = quoted[2]!;
    else v = v.replace(/\s+#.*$/, '').trim();
    if (values[m[1]!] !== undefined) problems.push(`line ${i + 1}: ${m[1]} is set twice; the later value is used`);
    values[m[1]!] = v;
  });
  return { values, problems };
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function checkValue(spec: SettingSpec, raw: string): string | undefined {
  const v = raw.trim();
  if (v !== raw && spec.kind.type !== 'string') return 'has leading or trailing spaces';
  if (/[\u0000-\u001f\u007f]/.test(raw)) return 'contains control characters (a stray newline from copying?)';
  switch (spec.kind.type) {
    case 'string':
    case 'path':
      return undefined;
    case 'url': {
      let u: URL;
      try {
        u = new URL(v);
      } catch {
        return 'is not a valid URL';
      }
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return 'must be an http(s) URL';
      if (u.username !== '' || u.password !== '') return 'must not contain credentials';
      if (spec.kind.httpsUnlessLoopback === true && u.protocol !== 'https:' && !LOOPBACK_HOSTS.has(u.hostname))
        return 'must be https (plain http is only allowed on loopback)';
      return undefined;
    }
    case 'integer': {
      if (!/^-?\d+$/.test(v)) return `must be a whole number from ${spec.kind.min} to ${spec.kind.max}`;
      const n = Number(v);
      return n < spec.kind.min || n > spec.kind.max ? `must be a whole number from ${spec.kind.min} to ${spec.kind.max}` : undefined;
    }
    case 'number': {
      const n = Number(v);
      if (v === '' || !Number.isFinite(n) || n < spec.kind.min || n > spec.kind.max)
        return `must be a number from ${spec.kind.min} to ${spec.kind.max}`;
      return undefined;
    }
    case 'enum':
      return spec.kind.values.includes(v) ? undefined : `must be one of: ${spec.kind.values.join(', ')}`;
  }
}

/** Plain Levenshtein, for "did you mean". */
function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

export function closestSetting(name: string): string | undefined {
  let best: { name: string; d: number } | undefined;
  for (const s of SETTINGS) {
    const d = distance(name, s.name);
    if (best === undefined || d < best.d) best = { name: s.name, d };
  }
  return best !== undefined && best.d <= Math.max(2, Math.floor(name.length / 5)) ? best.name : undefined;
}

/** A setting that turns a feature on counts as on when set to anything but empty, 0, false or off. */
const featureOn = (v: string | undefined): boolean => v !== undefined && !['', '0', 'false', 'off'].includes(v.trim().toLowerCase());

/** An empty value means unset, wherever it comes from. */
const isSet = (v: string | undefined): boolean => v !== undefined && v.trim() !== '';

const looksLikeOurs = (name: string): boolean => name.startsWith('XO_') && !KNOWN_PREFIXES.some((p) => name.startsWith(p));

export function resolveSettings(processEnv: Env, options: ResolveSettingsOptions): ResolvedSettings {
  const errors: SettingsProblem[] = [];
  const warnings: SettingsProblem[] = [];
  const env: Record<string, string> = {};
  const sources: Record<string, 'environment' | 'config-file' | 'data-dir' | 'secrets'> = {};

  for (const [k, v] of Object.entries(processEnv)) {
    if (v === undefined) continue;
    env[k] = v;
    sources[k] = 'environment';
  }
  if (options.configFile !== undefined) {
    const parsed = parseEnvFile(options.configFile.text);
    for (const p of parsed.problems) warnings.push({ name: 'XO_CONFIG_FILE', message: `${options.configFile.path}: ${p}` });
    for (const [k, v] of Object.entries(parsed.values)) {
      if (isSet(env[k])) continue; // the environment wins (an empty value is unset: compose passes `${X:-}` through as "")
      env[k] = v;
      sources[k] = 'config-file';
      if (settingSpec(k)?.secret === true)
        warnings.push({
          name: k,
          message: `is a secret kept in plain text in ${options.configFile.path}; move it with "xo secrets set ${k}"`,
        });
    }
  }
  for (const [k, v] of Object.entries(options.secrets ?? {})) {
    if (settingSpec(k)?.secret !== true) {
      warnings.push({ name: k, message: 'is in the secrets file but is not a secret setting; it is ignored' });
      continue;
    }
    if (isSet(env[k])) continue;
    env[k] = v;
    sources[k] = 'secrets';
  }

  const dataDir = env['XO_DATA_DIR'];
  if (dataDir !== undefined && dataDir.trim() !== '') {
    for (const s of SETTINGS) {
      if (s.inDataDir === undefined || (env[s.name] ?? '').trim() !== '') continue;
      if (s.inDataDirWhen !== undefined && !s.inDataDirWhen.every((n) => featureOn(env[n]))) continue;
      env[s.name] = options.joinPath(dataDir, s.inDataDir);
      sources[s.name] = 'data-dir';
    }
  }

  for (const [name, value] of Object.entries(env)) {
    // An empty value means unset everywhere in XO (`FOO=` in an env file, `${FOO:-}` in compose): nothing to check.
    if (value.trim() === '') continue;
    const spec = settingSpec(name);
    if (spec === undefined) {
      if (looksLikeOurs(name)) {
        const near = closestSetting(name);
        warnings.push({ name, message: `is not an XO setting${near !== undefined ? ` (did you mean ${near}?)` : ''}; it is ignored` });
      }
      continue;
    }
    if (spec.scope === 'cli') continue;
    const problem = checkValue(spec, value);
    // Only values that cannot carry a credential are echoed (numbers, choices, paths); a URL may embed one, a string may be one.
    const echo = spec.secret !== true && ['integer', 'number', 'enum', 'path'].includes(spec.kind.type);
    if (problem !== undefined) errors.push({ name, message: `${problem}${echo ? ` (got "${value.slice(0, 80)}")` : ''}` });
  }

  // Cross-setting rules that would otherwise surface one restart at a time.
  const auditSet = ['XO_AUDIT_DIR', 'XO_AUDIT_RETENTION_DAYS', 'XO_AUDIT_MIN_RETENTION_DAYS'].filter((n) => (env[n] ?? '') !== '');
  if (auditSet.length !== 0 && auditSet.length !== 3)
    errors.push({
      name: 'XO_AUDIT_DIR',
      message:
        'is one of three platform audit settings (with XO_AUDIT_RETENTION_DAYS and XO_AUDIT_MIN_RETENTION_DAYS) that must all be set together, or none (with XO_DATA_DIR, the folder is filled in)',
    });
  const anchor = env['XO_AUDIT_ANCHOR_DIR'];
  if (anchor !== undefined && dataDir !== undefined && isInside(anchor, dataDir))
    errors.push({
      name: 'XO_AUDIT_ANCHOR_DIR',
      message: 'must be outside the data directory (an anchor next to the log it attests proves nothing)',
    });
  const keyFile = env['XO_SECRETS_KEY_FILE'];
  if (keyFile !== undefined && dataDir !== undefined && isInside(keyFile, dataDir))
    errors.push({
      name: 'XO_SECRETS_KEY_FILE',
      message: 'must be outside the data directory, so a copy of the data is not also a copy of its key',
    });
  // Rules the instance would otherwise only hit after creating its data directory.
  if (env['NODE_ENV'] === 'production' && auditSet.length === 0)
    errors.push({
      name: 'XO_AUDIT_RETENTION_DAYS',
      message:
        'is required in production, with XO_AUDIT_MIN_RETENTION_DAYS (and XO_AUDIT_DIR unless XO_DATA_DIR is set): no audit retention is assumed',
    });
  if (env['XO_TRUST_MODE'] !== 'development' && (env['XO_PACKAGE_TRUST_POLICY'] ?? '').trim() === '')
    errors.push({
      name: 'XO_PACKAGE_TRUST_POLICY',
      message:
        'is required: name the operator trust-policy file (for local development only, XO_TRUST_MODE=development turns verification off)',
    });
  if (env['XO_RESIDENCY'] === 'open' && (env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production'))
    errors.push({
      name: 'XO_RESIDENCY',
      message: 'open is for development only and is refused in production (use strict_local or masked_hosted)',
    });
  if (env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true' && (env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production'))
    errors.push({
      name: 'XO_ALLOW_PRIVATE_SYSTEMS',
      message: 'is for development only and is refused in production (every system XO calls is a public HTTPS host)',
    });
  if (env['XO_REGISTRY_PAYMENTS'] === 'test' && (env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production'))
    errors.push({
      name: 'XO_REGISTRY_PAYMENTS',
      message: 'test is for trials only and is refused in production (no money moves; use razorpay)',
    });
  if (
    env['XO_REGISTRY_PAYMENTS'] === 'razorpay' &&
    ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'].some((n) => (env[n] ?? '').trim() === '')
  )
    errors.push({
      name: 'XO_REGISTRY_PAYMENTS',
      message: 'razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET',
    });
  if (env['XO_DATA_RESIDENCY'] === 'enforce' && (env['XO_INSTANCE_REGION'] ?? '').trim() === '')
    errors.push({ name: 'XO_DATA_RESIDENCY', message: 'enforce needs XO_INSTANCE_REGION: the region whose country data must stay in' });
  if (env['XO_RESIDENCY'] === 'masked_hosted' && (env['XO_HOSTED_MODEL_PROVIDERS'] ?? '').trim() === '')
    errors.push({
      name: 'XO_HOSTED_MODEL_PROVIDERS',
      message: 'is required with XO_RESIDENCY=masked_hosted: name the hosted providers whose contract you have reviewed',
    });
  if ((env['XO_HOSTED_MODEL_PROVIDERS'] ?? '').trim() !== '' && env['XO_RESIDENCY'] !== 'masked_hosted')
    warnings.push({ name: 'XO_HOSTED_MODEL_PROVIDERS', message: 'is ignored unless XO_RESIDENCY=masked_hosted' });
  if (
    (env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production') &&
    env['XO_READINESS_CERTIFICATE'] === 'workspace' &&
    env['XO_ALLOW_UNCERTIFIED_STARTS'] !== '1' &&
    env['XO_ALLOW_UNCERTIFIED_STARTS'] !== 'true'
  )
    errors.push({
      name: 'XO_READINESS_CERTIFICATE',
      message:
        'workspace is refused in production: every start needs a readiness certificate (set XO_ALLOW_UNCERTIFIED_STARTS=1 to make an explicit exception)',
    });
  if ((env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production') && (env['XO_APPROVAL_SIGNING_KEY'] ?? '').trim() === '')
    errors.push({
      name: 'XO_APPROVAL_SIGNING_KEY',
      message:
        'is required in production: the key approval decisions are signed with must be governed (a secret, rotated deliberately), not generated by the instance',
    });
  if (
    (env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production') &&
    (env['XO_OAUTH_REDIRECT_URI'] ?? '').trim() !== '' &&
    !(env['XO_OAUTH_REDIRECT_URI'] ?? '').startsWith('https://')
  )
    errors.push({ name: 'XO_OAUTH_REDIRECT_URI', message: 'must be https in production' });
  if (env['XO_FAILOVER'] === 'on') {
    const group = (env['XO_FAILOVER_GROUP'] ?? '').trim();
    if (!/^[A-Za-z0-9._-]{1,60}$/.test(group))
      errors.push({
        name: 'XO_FAILOVER_GROUP',
        message: 'is required with XO_FAILOVER=on (letters, digits, dot, dash, underscore; at most 60)',
      });
    if (dataDir === undefined)
      errors.push({ name: 'XO_DATA_DIR', message: 'is required with XO_FAILOVER=on: the active and its standbys share one data folder' });
    const coordination =
      (env['XO_COORDINATION_DATABASE_URL'] ?? '').trim() !== '' ||
      (env['XO_KNOWLEDGE_STORE'] === 'postgres' && (env['XO_KNOWLEDGE_DATABASE_URL'] ?? '').trim() !== '');
    if (!coordination)
      errors.push({
        name: 'XO_COORDINATION_DATABASE_URL',
        message: 'is required with XO_FAILOVER=on (or XO_KNOWLEDGE_STORE=postgres with XO_KNOWLEDGE_DATABASE_URL)',
      });
    if (env['XO_SCHEDULER'] === 'off')
      errors.push({ name: 'XO_SCHEDULER', message: 'must be on with XO_FAILOVER=on: the active picks up the runs the old one left' });
  }
  if (env['XO_KNOWLEDGE_STORE'] === 'postgres' && (env['XO_KNOWLEDGE_DATABASE_URL'] ?? '').trim() === '')
    errors.push({ name: 'XO_KNOWLEDGE_DATABASE_URL', message: 'is required with XO_KNOWLEDGE_STORE=postgres' });
  if ((env['XO_ENV'] === 'production' || env['NODE_ENV'] === 'production') && env['XO_KNOWLEDGE_STORE'] === 'file')
    errors.push({
      name: 'XO_KNOWLEDGE_STORE',
      message: 'file is for development only; use sqlite (one instance) or postgres (a hosted service) in production',
    });
  if (env['XO_ENV'] === 'production' && env['XO_TRUST_MODE'] === 'development')
    errors.push({ name: 'XO_TRUST_MODE', message: 'development package trust is refused when XO_ENV=production' });

  return {
    env,
    sources,
    errors,
    warnings,
    ...(options.configFile !== undefined ? { configFile: options.configFile.path } : {}),
    ...(dataDir !== undefined ? { dataDir } : {}),
  };
}

function isInside(child: string, parent: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const c = norm(child);
  const p = norm(parent);
  return c === p || c.startsWith(`${p}/`);
}

/** For `xo config check`: each instance setting with its effective value (secrets redacted) and where it came from. */
export function describeSettings(resolved: ResolvedSettings): readonly {
  readonly name: string;
  readonly group: SettingGroup;
  readonly value?: string;
  readonly source?: string;
  readonly defaultText?: string;
}[] {
  return SETTINGS.filter((s) => s.scope !== 'cli').map((s) => {
    const value = resolved.env[s.name];
    return {
      name: s.name,
      group: s.group,
      ...(value !== undefined ? { value: s.secret === true ? '(set, hidden)' : value, source: resolved.sources[s.name] } : {}),
      ...(s.defaultText !== undefined ? { defaultText: s.defaultText } : {}),
    };
  });
}

/** The configuration reference (docs/CONFIGURATION.md), generated so it cannot drift from what the instance accepts. */
export function renderConfigurationReference(): string {
  const groups: readonly [SettingGroup, string][] = [
    ['server', 'Server'],
    ['storage', 'Storage (one data directory)'],
    ['sign-in', 'Sign-in'],
    ['audit', 'Audit'],
    ['trust', 'Package trust'],
    ['models', 'Models'],
    ['reading', 'Reading scans and photos'],
    ['workflows', 'Workflows'],
    ['connections', 'Connections'],
    ['operations', 'Operations'],
  ];
  const kindText = (k: SettingKind): string => {
    switch (k.type) {
      case 'integer':
      case 'number':
        return `${k.type} ${k.min}–${k.max}`;
      case 'enum':
        return k.values.join(' \\| ');
      case 'url':
        return k.httpsUnlessLoopback === true ? 'https URL' : 'URL';
      default:
        return k.type;
    }
  };
  const out: string[] = [
    '# Configuration reference',
    '',
    '<!-- Generated from packages/instance/src/settings.ts by `node --import tsx packages/instance/scripts/render-config-doc.ts`. Do not edit by hand. -->',
    '',
    'Every setting an XO instance reads. Settings come from environment variables, then the config file (`XO_CONFIG_FILE`, default',
    '`xo.env` in the data directory), then the encrypted secrets file for secrets. The instance checks all of them at start-up and',
    'reports every problem at once; a name that looks like an XO setting but is not one is reported with the closest known name.',
    '',
    'With `XO_DATA_DIR` set, every storage setting defaults to a folder inside it ("In data dir" below), so one directory holds all',
    'state. A storage setting for a feature that is off stays unset.',
  ];
  for (const [group, title] of groups) {
    const rows = SETTINGS.filter((s) => s.group === group && s.scope !== 'cli');
    if (rows.length === 0) continue;
    out.push('', `## ${title}`, '', '| Setting | Accepts | Default | In data dir | What it does |', '| --- | --- | --- | --- | --- |');
    for (const s of rows)
      out.push(
        `| \`${s.name}\`${s.secret === true ? ' (secret)' : ''} | ${kindText(s.kind)} | ${s.defaultText ?? ''} | ${s.inDataDir !== undefined ? `\`${s.inDataDir}\`` : ''} | ${s.description.replace(/\|/g, '\\|')} |`,
      );
  }
  out.push(
    '',
    '## Read by the command-line tools',
    '',
    SETTINGS.filter((s) => s.scope === 'cli')
      .map((s) => `\`${s.name}\``)
      .join(', ') + '. The instance knows these names and does not report them as unknown.',
    '',
  );
  return out.join('\n');
}
