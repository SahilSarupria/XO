import { suppressedContacts } from './protection/data-requests.js';
import { HOOK_PUBLIC_PREFIX } from './routes/inbound-hook-routes.js';
import { BOTH_SIDES_PUBLIC_PREFIX } from './routes/both-sides-routes.js';
import { PROOF_PUBLIC_PREFIX } from './routes/proof-routes.js';
import { DESK_PUBLIC_PREFIX } from './routes/desk-routes.js';
import { GATHER_PUBLIC_PREFIX } from './gather/store.js';
import { STEPS_PUBLIC_PREFIX } from './roads/store.js';
import { WEIGH_PUBLIC_PREFIX } from './choices/store.js';
import { PRICE_PUBLIC_PREFIX } from './sums/store.js';
import { AGREED_PUBLIC_PREFIX } from './meetings/store.js';
import { DO_PUBLIC_PREFIX } from './routines/store.js';
import { WHERE_PUBLIC_PREFIX } from './tracks/store.js';
import { INSIDE_PUBLIC_PATHS, INSIDE_PUBLIC_PREFIXES } from './routes/inside-routes.js';
import { PLUG_PUBLIC_PATHS } from './routes/plug-routes.js';
import { accountsOn } from './inside/accounts.js';
import { sendLedgerDir } from './email/send-ledger.js';
import type { SendContext } from './ledgers/sending.js';
import { companyDomainJoin } from './organizations/domain-join.js';

/** V11: the plans file (XO_PLANS_FILE) the domain join checks seats against. */
function plansFileOf(env: Readonly<Record<string, string | undefined>>): { readonly plansFile?: string } {
  const f = (env['XO_PLANS_FILE'] ?? '').trim();
  return f !== '' ? { plansFile: f } : {};
}
import { peopleStoreFor } from './people/people-store.js';
import type { TxtResolver } from './organizations/domains.js';
import { randomBytes } from 'node:crypto';
import { envProviderFactory, guardedFactory } from './chat/model-provider.js';
import { countUnfinishedComposedExecutions } from '@xo/instance';
import { createMailAdapter } from './email/mail-adapter.js';
import { parseConnectorRateLimits } from './workflow-controls/connector-rate-limits.js';
import { workspaceAttachmentStore } from './email/attachments.js';
import { confirmedContactEmails } from './email/confirmed-contacts.js';
import { readRecipientRules } from './email/recipient-rules.js';
import { FsSourceConnectionStore } from './source-connections/store.js';
import type { ExternalToolAdapter } from '@xo/adapters';
import { AGENT_PATHS } from './routes/agent-routes.js';
import { APP_PATHS } from './routes/application-routes.js';
import { runWithProtection } from '@xo/ai-core';
import { DataProtection, workspaceIdOfPath } from './protection/data-protection.js';
import { DEVELOPMENT_TRUST_WARNING, assertTrustPolicyAllowedHere, loadOperatorTrustPolicy, type PackageTrustPolicy } from '@xo/package-sdk';
import { join, resolve } from 'node:path';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { Result } from '@xo/types';
import { AuditError, ErrorCode, XoError } from '@xo/errors';
import type { Logger } from '@xo/logger';
import { LocalFsBlobStore } from '@xo/storage';
import type { ApiRequest, ApiResponse } from './http/types.js';
import { Router } from './http/router.js';
import { BodyTooLargeError, readRawBody, parseJsonBody } from './http/body.js';
import { errorToResponse } from './http/error-mapping.js';
import { writeResponse } from './http/respond.js';
import { createAuthMiddleware, type OidcAuthDeps } from './http/auth.js';
import type { ApiKeyStore } from './auth/api-key-store.interface.js';
import { FsApiKeyStore } from './auth/fs-api-key-store.js';
import type { WorkspaceRecord, WorkspaceStore } from './workspace/workspace.js';
import { FsWorkspaceStore } from './workspace/fs-workspace-store.js';
import type { WorkspaceDataConfig } from './workspace/workspace-context.js';
import { loadConfig } from './config.js';
import type { ConnectService } from '@xo/connect';
import type { PermissionPolicy } from '@xo/permissions';
import { createAuthorizationPoint, type AuthorizationPoint } from './auth/authorization-point.js';
import { parseStepUpMaxAgeMinutes } from './auth/step-up.js';
import { extractionFromEnv, type CompileExtraction } from './compilations/extraction-tiers.js';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { auditAnchorSinkFromEnv, type AuditAnchorSink } from './audit/anchor.js';
import { AuditAccessController, NonProductionAuditSink, type AuditSink } from '@xo/audit';
import { EI_AUDIT_EXTENSION_SCHEMAS, createConnectRuntime, type ConnectRuntime } from '@xo/connect';
import { establishAuthenticatedPrincipal } from '@xo/permissions';
import { AuditService } from './audit/audit-service.js';
import type { ExternalToolWiring } from '@xo/runtime';

import { loadOidcConfig } from './auth/oidc/config.js';
import { createOidcVerifier } from './auth/oidc/verifier.js';
import { parseTrustedProxyHops, resolveClientAddress } from './http/client-address.js';
import { createSessionAuth, loadSessionAuthConfig, type SessionAuthBundle, type SessionAuthOptions } from './auth/session/index.js';
import { loadPasswordAuthConfig } from './auth/password/config.js';
import {
  createPasswordOnlySessionStores,
  createPasswordService,
  createPasswordStores,
  type PasswordAuthBundle,
  type PasswordAuthOptions,
} from './auth/password/bundle.js';
import { SessionLifecycle } from './auth/session/lifecycle.js';
import { createRateLimiter } from './auth/session/rate-limiter.js';
import { registerPlatformRoutes } from './routes/platform-routes.js';
import type { SessionGate } from './auth/session/gate.js';
import { loadCredentialsConfig, OAUTH_CALLBACK_PATH, type CredentialsConfig } from './credentials/credentials.js';
import { PASSWORD_PUBLIC_PATHS, registerPasswordAuthRoutes, registerSessionLifecycleRoutes } from './routes/auth-password-routes.js';
import { registerEmailSignupRoutes, SIGNUP_PUBLIC_PATHS } from './lifecycle/email-signup.js';
import { BILLING_PUBLIC_PATHS, registerPlanRoutes } from './plans/domain/plan-routes.js';
import { registerSampleRoutes } from './samples/sample-routes.js';
import { registerSandboxRoutes } from './sandbox/sandbox-routes.js';
import type { BillingProvider } from './plans/billing.js';
import { billingFromEnv } from './plans/razorpay.js';
import { planRateLimits } from './plans/plans.js';
import { clientRateLimit, parseClientRateLimit, parseHsts, withSecurityHeaders } from './http/hardening.js';
import { purgeDueOrganizations } from './lifecycle/organization-lifecycle.js';
import { instanceRetention } from './protection/retention.js';
import { encryptionMode, orgLocked } from './protection/encryption.js';
import type { SystemMail } from './lifecycle/system-mail.js';
import { createSystemMail, MailSuppressions, systemMailConfig } from './lifecycle/system-mail-providers.js';
import { registerSystemMailRoutes, SYSTEM_MAIL_PUBLIC_PATHS } from './routes/system-mail-routes.js';
import { registerSupportRoutes, SUPPORT_PUBLIC_PATHS } from './routes/support-routes.js';
import { registerInstanceOperatorRoutes } from './routes/instance-operator-routes.js';
import { SCIM_PUBLIC_PREFIX } from './routes/scim-routes.js';
import { registerResidencyRoutes } from './routes/residency-routes.js';
import { registerGoalReleaseRoutes } from './routes/goal-release-routes.js';
import { registerAuthSessionRoutes } from './routes/auth-session-routes.js';
import { SAML_PUBLIC_PREFIX, SIGNIN_PUBLIC_PATHS, registerSigninRoutes } from './routes/auth-signin-routes.js';
import { loadSigninConfig } from './auth/signin/config.js';
import { createSigninAuth } from './auth/signin/bundle.js';
import { createCodeExchanger } from './auth/session/code-exchanger.js';
import { createIdTokenVerifier } from './auth/session/id-token-verifier.js';
import { FsIdentityBindingStore } from './auth/oidc/fs-binding-store.js';
import type { IdentityBindingStore } from './auth/oidc/binding-store.interface.js';
import { FsSessionStore } from './auth/session/session-store.js';
import { registerRoutes, type RegisterRoutesDeps } from './routes/index.js';
import type { StudioStatic } from './instance/studio-static.js';
import type { InstanceMetrics } from './instance/metrics.js';
import type { ReadinessProbe } from './instance/readiness.js';
import { knowledgeStoreConfig } from './knowledge/knowledge-store-config.js';

export { knowledgeStoreConfig };

export interface ServerDeps {
  readonly logger?: Logger;
  /** P1.0 M5 — injected trust policy (tests/embedders). When omitted the policy is resolved from the environment by `loadOperatorTrustPolicy()`, which fails closed (startup aborts) unless a policy file or the explicit development mode is configured. */
  readonly packageTrustPolicy?: PackageTrustPolicy;
  /** Test seam: replaces the DNS lookup / HTTPS transport the URL importer uses. Production leaves this unset. */
  readonly importFetch?: RegisterRoutesDeps['importFetch'];
  /** Test seam: replaces how chat turns a provider id into a model provider. */
  readonly chatProviderFactory?: RegisterRoutesDeps['chatProviderFactory'];
  /** Customer intelligence chat: plug the C6 Knowledge SDK and the capability runtime in here. */
  readonly intelligenceKnowledge?: RegisterRoutesDeps['intelligenceKnowledge'];
  readonly intelligenceCapabilities?: RegisterRoutesDeps['intelligenceCapabilities'];
  /**
   * Injected directly when a caller already has one (e.g.
   * `test-helpers.ts`'s `TestServer`, which provisions a temp-dir-backed
   * store per test run). Takes precedence over `apiKeysDir` below when
   * both are given.
   */
  readonly apiKeyStore?: ApiKeyStore;
  /**
   * Directory to build a default `FsApiKeyStore` from when `apiKeyStore`
   * isn't supplied. Defaults to `loadConfig().apiKeysDir` (which itself
   * reads `API_KEYS_DIR`) — see `config.ts` for why this one directory
   * is server-wide config rather than a per-request query parameter.
   */
  readonly apiKeysDir?: string;
  /** Same injection seam as `apiKeyStore`, for the workspace ownership store — see `workspace/fs-workspace-store.ts`. */
  readonly workspaceStore?: WorkspaceStore;
  /** Directory to build a default `FsWorkspaceStore` from when `workspaceStore` isn't supplied. Defaults to `loadConfig().workspacesDir` (`WORKSPACES_DIR`). */
  readonly workspacesDir?: string;
  /** P1.1 M3 closeout (D2): per-step procedure timeout in ms. Omitted -> `XO_PROCEDURE_STEP_TIMEOUT_MS`; unset there too -> NO timeout (no default). */
  readonly procedureStepTimeoutMs?: number;
  /** TEST-ONLY (D2): delay-only hook awaited inside the timed step work; see ProcedureRunnerContext. */
  readonly testBeforeStepExecute?: () => Promise<void>;
  /** P1.1 M4: explicit host-owned external_tool adapter wiring (programmatic only: no env var, HTTP or manifest path sets it). Absent => external_tool steps cannot execute. */
  readonly externalTools?: ExternalToolWiring;
  /** ADR 0030 — adapters that carry out the workspace connector bindings of generated workflows (by adapter id). */
  readonly connectorAdapters?: ReadonlyMap<string, ExternalToolAdapter>;
  /**
   * UW-16a (ADR 0051): receives the workspace data configuration the API runs with (adapters, certificate and approval policy), so
   * the in-process scheduler prepares previews and starts runs under the same rules as a request.
   */
  readonly onDataConfig?: (config: WorkspaceDataConfig) => void;
  /** UW-10c: per-workspace adapters. Default: the `email` adapter (message.send). */
  readonly adapterFactories?: ReadonlyMap<string, (workspace: WorkspaceRecord) => ExternalToolAdapter>;
  /** Tests: DNS TXT lookups for company domains. */
  readonly domainTxtResolver?: TxtResolver;
  /** Tests: where chasers are sent (fake Gmail or Graph servers, with private networks allowed). */
  readonly emailEndpoints?: SendContext['endpoints'];
  /** ADR 0030 — overrides `XO_READINESS_CERTIFICATE` (tests). */
  readonly readinessCertificate?: 'required' | 'workspace';
  /** UW-8 — overrides `XO_RUN_APPROVAL` and `XO_APPROVAL_SEPARATION` (tests). */
  readonly runApproval?: 'required' | 'optional';
  readonly approvalSeparation?: 'required' | 'off';
  /** Root directory workspace-scoped package/registry data lives under (see `workspace/workspace-context.ts`). Defaults to `loadConfig().workspaceDataDir` (`WORKSPACE_DATA_DIR`). */
  readonly workspaceDataDir?: string;
  /** UW-1 — path of the persisted operator policy. Default `<workspaceDataDir>/_instance/policy.json`. */
  readonly instancePolicyPath?: string;
  /** UW-1 — how often the operator policy file is re-read, in ms (0 disables; default 10000). */
  readonly instancePolicyReloadMs?: number;
  /** UW-1 — maximum age of an API key issued without an expiry. Default: `loadConfig().apiKeyMaxAgeDays` (365). */
  readonly apiKeyMaxAgeDays?: number;
  /** UW-1 — a prebuilt authorization point (see `createAuthorizationPoint`); when given, the three policy options above are ignored. */
  readonly authorization?: AuthorizationPoint;
  /** UW-1 — where workspace audit chain heads are anchored. Default: a file sink in `XO_AUDIT_ANCHOR_DIR`, or none. */
  readonly auditAnchor?: AuditAnchorSink;
  /** UW-3 — how compiles read pages and photos with no text layer. Default: `extractionFromEnv` (local OCR on, vision off). */
  readonly extraction?: CompileExtraction;
  /** UW-14 — residency (`XO_RESIDENCY`): where data may go when a model is asked something. Default: from the environment. */
  readonly residency?: ResidencyPolicy;
  /** UW-17 — the built Studio, served at `/` with the API under `/api` on the same port. Absent: API only, at the root. */
  readonly studio?: StudioStatic;
  /** UW-17 — request metrics, and `GET /metrics` for a scraper holding `metricsToken`. */
  readonly metrics?: InstanceMetrics;
  readonly metricsToken?: string;
  /** UW-17 — readiness checks reported by `/readyz` (names only) and `/ready` (with reasons). */
  readonly readiness?: ReadinessProbe;
  /** UW-1 — minutes within which a person must have signed in to approve or change membership (0 = off). Default `XO_API_STEP_UP_MAX_AGE_MINUTES` or 15. */
  readonly stepUpMaxAgeMinutes?: number;
  /**
   * P1.0 M2 — the server-side authorization policy (operator-supplied
   * `@xo/permissions` rules, optionally matching `principalId`/`principalKind`).
   * Default: `RuleBasedPolicy([])` — deny everything that declares a permission.
   * Capabilities that explicitly declare no permissions still require an
   * authenticated principal. There is no client-side input to this policy.
   */
  readonly permissionPolicy?: PermissionPolicy;
  /**
   * P1.0 M4 — the durable audit sink. REQUIRED when `NODE_ENV=production` (startup fails without it: no silent
   * unaudited or volatile operation in production). When omitted outside production, an explicit volatile
   * `NonProductionAuditSink` is used and a warning is logged.
   */
  readonly auditSink?: AuditSink;
  /** Principal kinds that may even be considered for `audit.read`/`audit.purge` (default `['service']`; the policy still decides). */
  readonly auditAccessKinds?: readonly ('human' | 'service')[];
  /** C7 — optional Connect application service (see `@xo/connect`). Supplied by the host's composition root. */
  readonly connect?: ConnectService;
  /**
   * C7 — when set (and no `connect` is supplied) the server builds the Connect service itself, from ITS permission manager and ITS audit
   * sink, with Connect's durable state in this directory. A host-supplied `auditSink` MUST have been created with
   * `EI_AUDIT_EXTENSION_SCHEMAS` (exported by `@xo/connect`), or every Connect operation fails closed.
   */
  readonly connectStateDir?: string;
  /**
   * The service principal Connect's durable state runs as (default `xo-connect`). The policy MUST allow it `audit.read`: starting the
   * durable store needs a single-use audit read grant for it, and without one every Connect operation fails closed.
   */
  /**
   * Let Connect read folders on THIS machine (default false). Enable only for a single-machine deployment where the API runs next to the
   * user's folders (self-hosted desktop, development). A hosted API must leave it off: it cannot see a user's computer and must not let
   * users point it at paths on the server.
   */
  readonly connectLocalFolders?: boolean;
  readonly connectServiceId?: string;
  /** Receives the Connect runtime built from `connectStateDir`, so the host can `await runtime.close()` at shutdown. */
  readonly onConnectRuntime?: (runtime: ConnectRuntime) => void;
  /**
   * OIDC bearer-token authentication, injected directly (tests, embedding). When
   * absent, it is built from `env` (`XO_API_OIDC_*`, see `auth/oidc/config.ts`):
   * unset => OIDC off (API keys only); partially or invalidly set => this
   * function THROWS, so the process fails to start rather than running with
   * weaker authentication than configured.
   */
  readonly oidc?: OidcAuthDeps;
  /**
   * Google sign-in → XO sessions. Injected by tests; in production it is built from the environment
   * (`XO_API_GOOGLE_CLIENT_ID`, see `auth/session/config.ts`) and is off when that is unset.
   */
  readonly sessionAuth?: SessionAuthBundle;
  /** Test-only tuning for the environment-built session auth (clocks, limits, key-fetch timing). */
  readonly sessionAuthOptions?: SessionAuthOptions;
  /** Test-only tuning for password sign-in (injected clock / limiter). Password sign-in itself is enabled by `XO_API_PASSWORD_AUTH=1` in `env`. */
  readonly passwordAuthOptions?: PasswordAuthOptions;
  /** P-2: the adapter for mail XO itself sends (sign-up codes, invites). Absent: email sign-up says it is not available; invites return their code to the inviter only. */
  readonly systemMail?: SystemMail;
  /** Tests: the on-call hook on loopback (O9/M7 escalation). */
  readonly oncallEgress?: { readonly allowPrivateNetwork?: boolean; readonly allowedPorts?: readonly number[] };
  /** P-3: the billing provider's adapter. Absent: paid plans cannot be chosen (the provider is a wave T choice). */
  readonly billing?: BillingProvider;
  /** Environment OIDC configuration is read from. Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** UW-9 — connection credentials (tests inject a key, clients and a fake provider transport). `null`: unavailable. */
  readonly credentials?: CredentialsConfig | null;
}

function buildApiRequest(
  incoming: IncomingMessage,
  params: Readonly<Record<string, string>>,
  url: URL,
  trustedProxyHops: number,
): ApiRequest {
  let cachedBody: Promise<Buffer> | undefined;
  const clientAddress = resolveClientAddress(incoming.socket.remoteAddress, incoming.headers['x-forwarded-for'], trustedProxyHops);
  const rawBody = (): Promise<Buffer> => {
    cachedBody ??= readRawBody(incoming);
    return cachedBody;
  };

  return {
    method: incoming.method ?? 'GET',
    path: url.pathname,
    params,
    query: url.searchParams,
    headers: incoming.headers,
    ...(clientAddress !== undefined ? { remoteAddress: clientAddress } : {}),
    rawBody,
    rawBodyLimited: async (maxBytes: number): Promise<Buffer> => {
      cachedBody ??= readRawBody(incoming, maxBytes);
      const buffer = await cachedBody;
      if (buffer.length > maxBytes) throw new BodyTooLargeError(maxBytes);
      return buffer;
    },
    json: async <T>(): Promise<Result<T, XoError>> => {
      const buffer = await rawBody();
      return parseJsonBody<T>(buffer);
    },
    bodyStream: () => incoming as AsyncIterable<Buffer>,
  };
}

function buildSessionAuthFromEnv(deps: ServerDeps, gate?: SessionGate): SessionAuthBundle | undefined {
  const config = loadSessionAuthConfig(deps.env ?? process.env); // throws on invalid/incomplete configuration
  if (config === undefined) return undefined;
  deps.logger?.info(`Google sign-in enabled (issuer ${config.issuer}); XO sessions stored under the configured sessions directory`);
  const dataRootDir = deps.workspaceDataDir ?? loadConfig().workspaceDataDir;
  return createSessionAuth(config, {
    domainJoin: companyDomainJoin(dataRootDir, plansFileOf(deps.env ?? process.env)),
    onVerifiedAddress: (identityId, email) => peopleStoreFor(dataRootDir).setVerifiedEmail(identityId, email),
    ...deps.sessionAuthOptions,
    ...(gate !== undefined ? { gate } : {}),
  });
}

function buildOidcFromEnv(deps: ServerDeps): OidcAuthDeps | undefined {
  const config = loadOidcConfig(deps.env ?? process.env); // throws on invalid/incomplete configuration
  if (config === undefined) return undefined;
  deps.logger?.info(`OIDC bearer authentication enabled for issuer ${config.issuer} (audience ${config.audience})`);
  return {
    verifier: createOidcVerifier(config),
    bindings: new FsIdentityBindingStore(config.bindingsDir),
  };
}

/**
 * Builds the router with every route registered, but doesn't bind a
 * socket — `createHttpServer()` below does that. Split out so tests can
 * exercise route resolution/handlers without a real listener when they
 * want to (most tests here use a real loopback listener instead, since
 * this sandbox's `node:http` loopback networking works — see
 * README.md's "Testing" section for why that's the approach taken).
 */
export function buildRouter(deps: ServerDeps = {}): Router {
  // O5: the billing provider the host gave, else the one the environment names (Razorpay), else none (paid plans unavailable)
  const billing = deps.billing ?? billingFromEnv(deps.env ?? process.env);
  // P1.1 M4: consequential external effects may never run over volatile dispatch evidence in production. Checked FIRST so no other
  // configuration can mask it; `ledgerDurability` is derived from the ledger itself, never from a flag the host could set independently.
  if (deps.externalTools !== undefined && process.env['NODE_ENV'] === 'production' && deps.externalTools.ledgerDurability !== 'durable') {
    throw new XoError(
      ErrorCode.CONFIG_INVALID_VALUE,
      'external tools require a durable dispatch-evidence ledger in production (see createDurableExternalToolWiring); startup aborted',
    );
  }
  const apiKeyStore = deps.apiKeyStore ?? new FsApiKeyStore(new LocalFsBlobStore(deps.apiKeysDir ?? loadConfig().apiKeysDir));
  const workspaceStore =
    deps.workspaceStore ?? new FsWorkspaceStore(new LocalFsBlobStore(deps.workspacesDir ?? loadConfig().workspacesDir));
  // P1.0 M5: the trust configuration is operator configuration, resolved by the same function the CLI uses. A missing, unreadable, invalid or contradictory configuration aborts startup (fail closed) — it is never read as "development mode"; that exists only when asked for by name (XO_TRUST_MODE=development).
  let packageTrustPolicy = deps.packageTrustPolicy;
  if (packageTrustPolicy === undefined) {
    const loaded = loadOperatorTrustPolicy();
    if (!loaded.ok) throw loaded.error;
    packageTrustPolicy = loaded.value;
  }
  // Injected policies get the same production guard as environment-resolved ones: no entry point is the permissive one.
  const allowed = assertTrustPolicyAllowedHere(packageTrustPolicy);
  if (!allowed.ok) throw allowed.error;
  if (packageTrustPolicy.mode === 'development') {
    deps.logger?.warn(DEVELOPMENT_TRUST_WARNING);
  }
  const auditAnchor = deps.auditAnchor ?? auditAnchorSinkFromEnv(deps.env ?? process.env); // throws on an invalid value
  if (auditAnchor === undefined && process.env['NODE_ENV'] === 'production') {
    deps.logger?.warn('audit anchoring is off: set XO_AUDIT_ANCHOR_DIR to storage this host cannot rewrite (see docs/operations)');
  }
  // UW-14: where data may go when a model is asked something. Resolved once; throws on an unsafe value (open in production).
  const residency = deps.residency ?? resolveResidency(deps.env ?? process.env);
  const dataRootDir = deps.workspaceDataDir ?? loadConfig().workspaceDataDir;
  // ADR 0052: composed executions left unfinished can no longer be resumed. Say so once at start-up (workspace ids and counts only).
  if (deps.logger !== undefined) {
    const log = deps.logger;
    void countUnfinishedComposedExecutions(dataRootDir).then(
      (counts) => {
        if (Object.keys(counts).length > 0) log.warn(`composed_executions_unfinished ${JSON.stringify(counts)}`);
      },
      () => undefined,
    );
  }
  // O7: XO's own mail (sign-up codes, invitations, notifications) through the configured provider; tests inject a sink
  const systemMailCfg = systemMailConfig(deps.env ?? process.env);
  const systemMail: SystemMail | undefined =
    deps.systemMail ??
    (systemMailCfg !== undefined ? createSystemMail(systemMailCfg, { suppressions: new MailSuppressions(dataRootDir) }) : undefined);
  let credentialsLoaded: Promise<CredentialsConfig | undefined> | undefined;
  // UW-10c: the `email` adapter is built per workspace, from that workspace's confirmed contacts, recipient rules and sources.
  const emailAdapterFactory = (workspace: WorkspaceRecord): ExternalToolAdapter =>
    createMailAdapter({
      env: deps.env ?? process.env,
      attachments: workspaceAttachmentStore(workspace, workspaceDataConfig),
      ledgerDir: sendLedgerDir(workspaceDataConfig.dataRootDir, workspace.workspaceId),
      suppressed: () => suppressedContacts(workspace, workspaceDataConfig),
      recipientPolicy: async () => {
        const rules = await readRecipientRules(workspace, workspaceDataConfig);
        return {
          confirmed: await confirmedContactEmails(
            workspace,
            workspaceDataConfig,
            new FsSourceConnectionStore(workspace, workspaceDataConfig),
          ),
          rules: { addresses: rules.addresses, domains: rules.domains },
        };
      },
    });
  // RX-1c: an invalid connector rate limit stops start-up here, visibly, rather than at the first call.
  parseConnectorRateLimits((deps.env ?? process.env)['XO_CONNECTOR_RATE_LIMITS']);
  const plansFile = ((deps.env ?? process.env)['XO_PLANS_FILE'] ?? '').trim();
  // S12: invalid retention settings fail start-up rather than at the first sweep
  instanceRetention(deps.env ?? process.env);
  const workspaceDataConfig: WorkspaceDataConfig = {
    // S4: sealed at rest by default in production
    encryption: encryptionMode(deps.env ?? process.env),
    dataRootDir,
    ...(plansFile !== '' ? { plansFile } : {}),
    listOrgWorkspaces: async (orgId: string) => {
      const r = workspaceStore.listByOrg === undefined ? undefined : await workspaceStore.listByOrg(orgId);
      return r?.ok === true ? r.value : [];
    },
    // UW-9: injected (tests), or loaded once from the instance environment.
    credentials:
      deps.credentials !== undefined
        ? async () => deps.credentials ?? undefined
        : () => (credentialsLoaded ??= loadCredentialsConfig(dataRootDir, deps.env ?? process.env)),
    packageTrustPolicy,
    ...(auditAnchor !== undefined ? { auditAnchor } : {}),
    // UW-3: local OCR for scans and photos by default; throws on invalid configuration so startup fails visibly.
    // UW-14: a hosted vision tier is refused unless residency allows sending page images.
    extraction: deps.extraction ?? extractionFromEnv(deps.env ?? process.env, undefined, residency),
    preExecution: {
      connectorAdapters: deps.connectorAdapters ?? new Map(),
      adapterFactories: deps.adapterFactories ?? new Map([['email', emailAdapterFactory]]),
      certificatePolicy: deps.readinessCertificate ?? readinessCertificatePolicy(deps.env ?? process.env),
      runApproval: deps.runApproval ?? productionDefault(deps.env ?? process.env, 'XO_RUN_APPROVAL', ['required', 'optional'] as const),
      approvalSeparation:
        deps.approvalSeparation ?? productionDefault(deps.env ?? process.env, 'XO_APPROVAL_SEPARATION', ['required', 'off'] as const),
    },
    knowledgeStore: knowledgeStoreConfig(deps.env ?? process.env),
    // ADR 0055: governed model steps reach a model only through the residency guard, like chat and intent proposals.
    models: {
      providerFor: guardedFactory(deps.chatProviderFactory ?? envProviderFactory(deps.env ?? process.env, residency), residency),
    },
  };
  deps.onDataConfig?.(workspaceDataConfig);
  const oidc = deps.oidc ?? buildOidcFromEnv(deps);
  const router = new Router();
  // Password sign-in (off unless XO_API_PASSWORD_AUTH=1). Its stores and session gate come first: the gate must be
  // handed to the session layer before that layer's stores are built.
  const passwordConfig = loadPasswordAuthConfig(deps.env ?? process.env); // throws on invalid/partial configuration
  const passwordStores = passwordConfig !== undefined ? createPasswordStores(passwordConfig, deps.passwordAuthOptions) : undefined;
  const gate = passwordStores?.gate;
  if (passwordConfig !== undefined && deps.sessionAuth === undefined) {
    // Both sign-in methods share ONE session store and ONE binding store; a mismatch would silently strand password accounts.
    const google = loadSessionAuthConfig(deps.env ?? process.env);
    if (
      google !== undefined &&
      (resolve(google.sessionsDir) !== resolve(passwordConfig.sessionsDir) ||
        resolve(google.bindingsDir) !== resolve(passwordConfig.bindingsDir))
    ) {
      throw new XoError(
        ErrorCode.CONFIG_INVALID_VALUE,
        'XO_API_PASSWORD_SESSIONS_DIR and XO_API_PASSWORD_BINDINGS_DIR must name the same directories as XO_API_SESSIONS_DIR and XO_API_OIDC_BINDINGS_DIR when Google and password sign-in are both enabled',
      );
    }
  }

  const sessionAuth = deps.sessionAuth ?? buildSessionAuthFromEnv(deps, gate);
  // One session store and one binding store however a person signs in: Google's when it is configured, else password-only ones.
  let passwordSessions: { sessions: FsSessionStore; bindings: IdentityBindingStore } | undefined;
  let passwordBundle: PasswordAuthBundle | undefined;
  if (passwordConfig !== undefined && passwordStores !== undefined) {
    passwordSessions =
      sessionAuth !== undefined
        ? { sessions: sessionAuth.sessions, bindings: sessionAuth.bindings }
        : createPasswordOnlySessionStores(passwordConfig);
    passwordBundle = createPasswordService(passwordStores, passwordSessions, deps.passwordAuthOptions);
    deps.logger?.info(
      'Password sign-in enabled: accounts are operator-created, there is no self-registration, and recovery is operator-assisted',
    );
  }
  // The sign-in page's methods (email link, GitHub, single sign-on, signing key; Google through the browser). Off unless XO_API_SIGNIN=1.
  // They share ONE session store and ONE binding store with Google and password sign-in; with neither on, they get their own.
  const signinConfig = loadSigninConfig(deps.env ?? process.env); // throws on invalid configuration
  const googleConfig = signinConfig !== undefined ? loadSessionAuthConfig(deps.env ?? process.env) : undefined;
  const signinOwnStores =
    signinConfig !== undefined && sessionAuth === undefined && passwordSessions === undefined
      ? { sessions: new FsSessionStore(signinConfig.sessionsDir), bindings: new FsIdentityBindingStore(signinConfig.bindingsDir) }
      : undefined;
  const sessionsForAuth = sessionAuth ?? passwordSessions ?? signinOwnStores;
  const signinBundle =
    signinConfig !== undefined && sessionsForAuth !== undefined
      ? createSigninAuth(signinConfig, {
          sessions: sessionsForAuth.sessions,
          bindings: sessionsForAuth.bindings,
          challengesDir: googleConfig?.sessionsDir ?? passwordConfig?.sessionsDir ?? signinConfig.sessionsDir,
          mail: systemMail,
          domainJoin: companyDomainJoin(deps.workspaceDataDir ?? loadConfig().workspaceDataDir, plansFileOf(deps.env ?? process.env)),
          onVerifiedAddress: (identityId, email) =>
            peopleStoreFor(deps.workspaceDataDir ?? loadConfig().workspaceDataDir).setVerifiedEmail(identityId, email),
          ...(gate !== undefined ? { gate } : {}),
          google: googleConfig,
          oidc: { exchanger: (c) => createCodeExchanger(c), verifier: (c) => createIdTokenVerifier(c) },
          env: deps.env ?? process.env,
        })
      : undefined;
  if (signinBundle !== undefined)
    deps.logger?.info('Sign-in page methods enabled (email link, GitHub, single sign-on, signing key); each works only once it is set up');
  // P-2: self-serve email sign-up, only with password sign-in and XO_API_SELF_SIGNUP=1
  const emailSignup = passwordBundle !== undefined && /^(1|true)$/i.test(((deps.env ?? process.env)['XO_API_SELF_SIGNUP'] ?? '').trim());
  router.use(
    createAuthMiddleware({
      apiKeyStore,
      apiKeyMaxAgeDays: deps.apiKeyMaxAgeDays ?? loadConfig().apiKeyMaxAgeDays,
      ...(oidc !== undefined ? { oidc } : {}),
      ...(sessionsForAuth !== undefined
        ? { sessions: { store: sessionsForAuth.sessions, bindings: sessionsForAuth.bindings, ...(gate !== undefined ? { gate } : {}) } }
        : {}),
      // UW-9: the OAuth callback carries no API key (the provider's redirect); its state parameter is the binding.
      extraPublicPaths: [
        ...(passwordBundle !== undefined ? PASSWORD_PUBLIC_PATHS : []),
        ...(emailSignup ? SIGNUP_PUBLIC_PATHS : []),
        ...(signinBundle !== undefined ? SIGNIN_PUBLIC_PATHS : []),
        ...(billing !== undefined ? BILLING_PUBLIC_PATHS : []),
        ...(systemMailCfg?.webhookSecret !== undefined ? SYSTEM_MAIL_PUBLIC_PATHS : []),
        ...SUPPORT_PUBLIC_PATHS,
        OAUTH_CALLBACK_PATH,
        ...AGENT_PATHS,
        // ADR 0093: an attached application's own key (xoapp.…) is checked by those routes, never a person's credential
        ...APP_PATHS,
        // ADR 0123: where a person's assistant asks, with the credential it got when the person signed in
        ...INSIDE_PUBLIC_PATHS,
        // ADR 0130: who XO is, read by whoever signs people in to an app they plug in
        ...PLUG_PUBLIC_PATHS,
      ],
      // C5: inbound webhooks prove themselves by their system's signature over the bytes received, never by a credential
      // S8: a SAML identity provider posts to its connection's ACS; the sign-in's state and request id are the binding
      // S8: SCIM requests prove themselves with the organization's provisioning token, checked by those routes
      // ADR 0101: the other company's page: the link's own secret opens one request and nothing else
      extraPublicPrefixes: [
        HOOK_PUBLIC_PREFIX,
        SCIM_PUBLIC_PREFIX,
        BOTH_SIDES_PUBLIC_PREFIX,
        // ADR 0106: a proof's page, opened by its link's own secret, and the page that checks a file against its seal
        PROOF_PUBLIC_PREFIX,
        // ADR 0118: where another company or its assistant asks; the address's own secret opens one company's questions and nothing else
        DESK_PUBLIC_PREFIX,
        // ADR 0147: somebody's own page, where they give what they were asked for; the link opens that page and nothing else
        GATHER_PUBLIC_PREFIX,
        // ADR 0154: somebody's own steps of a plan, where they say how far they are; the link opens that page and nothing else
        STEPS_PUBLIC_PREFIX,
        // ADR 0159: somebody's own page, where they say what counts for them; the link opens that page and nothing else
        WEIGH_PUBLIC_PREFIX,
        // ADR 0163: a price page of the business; the link opens that page and nothing else
        PRICE_PUBLIC_PREFIX,
        // ADR 0166: what somebody said they would do in a meeting; the link opens that page and nothing else
        AGREED_PUBLIC_PREFIX,
        // ADR 0169: a list to go through, one step at a time; the link opens that list and nothing else
        DO_PUBLIC_PREFIX,
        // ADR 0175: to add something, or to see where one's own stands; the link opens that page and nothing else
        WHERE_PUBLIC_PREFIX,
        // ADR 0123: signing in from an assistant, and where an assistant looks for how
        ...INSIDE_PUBLIC_PREFIXES,
        ...(signinBundle !== undefined ? [SAML_PUBLIC_PREFIX] : []),
      ],
    }),
  );
  // UW-1 (ADR 0010): the instance's single authorization point (see auth/authorization-point.ts). A host that also runs the scheduler
  // builds it once and passes it here, so scheduled runs and HTTP routes are decided by the same object.
  const authorization =
    deps.authorization ??
    createAuthorizationPoint({
      dataRootDir: workspaceDataConfig.dataRootDir,
      ...(deps.instancePolicyPath !== undefined ? { instancePolicyPath: deps.instancePolicyPath } : {}),
      ...(deps.permissionPolicy !== undefined ? { permissionPolicy: deps.permissionPolicy } : {}),
      ...(deps.instancePolicyReloadMs !== undefined ? { reloadMs: deps.instancePolicyReloadMs } : {}),
      onError: (message) => deps.logger?.error(message),
    });
  const permissionManager = authorization.permissionManager;
  // UW-1 step-up: throws on an invalid value, so a misconfiguration stops startup instead of silently turning the check off.
  const stepUpMaxAgeMinutes =
    deps.stepUpMaxAgeMinutes ?? parseStepUpMaxAgeMinutes((deps.env ?? process.env)['XO_API_STEP_UP_MAX_AGE_MINUTES']);
  // P-4: one client cannot spend everyone's share: a per-credential limit, after authentication
  // D9: each key of an organization gets its plan's allowance a minute (within the instance limit); every answer says where it stands
  const planRate = planRateLimits({ dataRootDir, ...plansFileOf(deps.env ?? process.env) });
  router.use(
    clientRateLimit(
      parseClientRateLimit((deps.env ?? process.env)['XO_API_CLIENT_RATE_LIMIT_PER_MINUTE']),
      Date.now,
      50_000,
      async (req) => (req.principal?.orgId !== undefined ? planRate(req.principal.orgId) : undefined),
    ),
  );
  router.use(async (req, next) => {
    req.permissionManager = permissionManager;
    req.workspaceDataConfig = workspaceDataConfig;
    req.stepUpMaxAgeMinutes = stepUpMaxAgeMinutes;
    return next();
  });
  if (deps.auditSink === undefined && process.env['NODE_ENV'] === 'production') {
    throw new AuditError(ErrorCode.AUDIT_CONFIG_INVALID, 'a durable audit sink is required in production (see XO_AUDIT_* configuration)');
  }
  const auditSink = deps.auditSink ?? new NonProductionAuditSink(undefined, { extensionSchemas: EI_AUDIT_EXTENSION_SCHEMAS });
  if (auditSink.mode === 'non-production') {
    deps.logger?.warn('AUDIT IS RUNNING IN NON-PRODUCTION MODE: audit events are volatile (process memory only) and are NOT durable');
  }
  const audit = new AuditService(auditSink, (info) => deps.logger?.error(`audit write failed (${info.phase}): ${info.code}`));
  // UW-14e (ADR 0037): every /workspaces/{id}/… request runs inside that workspace's protection context, so any model request it
  // makes is checked against the workspace's own values before it can leave for a hosted provider (fail-closed in masked_hosted).
  const dataProtection = new DataProtection(workspaceStore, workspaceDataConfig, audit);
  router.use(async (req, next) => {
    const workspaceId = workspaceIdOfPath(req.path);
    return workspaceId === undefined ? next() : runWithProtection(dataProtection.contextFor(req, workspaceId), next);
  });
  // S4: a workspace whose organization revoked its key is locked: every route of it answers 423 until the key is supplied again
  if (workspaceDataConfig.encryption === 'on')
    router.use(async (req, next) => {
      const workspaceId = workspaceIdOfPath(req.path);
      if (workspaceId === undefined) return next();
      const w = await workspaceStore.get(workspaceId);
      if (w.ok && (await orgLocked(workspaceDataConfig, w.value.orgId)))
        return errorToResponse(
          new XoError(
            ErrorCode.ENCRYPTION_KEY_REVOKED,
            'this workspace is locked: its organization revoked its encryption key; an owner can supply the key again to unlock it',
          ),
        );
      return next();
    });
  const auditAccess = new AuditAccessController({
    permissionManager,
    ...(deps.auditAccessKinds !== undefined ? { allowedPrincipalKinds: deps.auditAccessKinds } : {}),
  });
  const procedureStepTimeoutMs = deps.procedureStepTimeoutMs ?? loadConfig().procedureStepTimeoutMs;
  let connect = deps.connect;
  if (connect === undefined && deps.connectStateDir !== undefined) {
    const svc = establishAuthenticatedPrincipal({ kind: 'service', id: deps.connectServiceId ?? 'xo-connect' });
    if (!svc.ok) throw svc.error;
    const runtime = createConnectRuntime({
      permissionManager,
      auditSink,
      stateDir: join(deps.connectStateDir, 'connect'),
      localFolders: deps.connectLocalFolders === true,
      durable: {
        dir: join(deps.connectStateDir, 'ei'),
        readGrant: async () => {
          const granted = await auditAccess.authorize(svc.value, 'read');
          if (!granted.ok) throw granted.error;
          return granted.value;
        },
        principal: svc.value,
      },
    });
    deps.onConnectRuntime?.(runtime);
    connect = runtime.service;
  }
  registerRoutes(router, {
    residency,
    dataProtection,
    env: deps.env ?? process.env,
    ...(systemMail !== undefined ? { systemMail } : {}),
    workspaceStore,
    workspaceDataConfig,
    permissionManager,
    audit,
    auditSink,
    auditAccess,
    ...(procedureStepTimeoutMs !== undefined ? { procedureStepTimeoutMs } : {}),
    ...(deps.testBeforeStepExecute !== undefined ? { testBeforeStepExecute: deps.testBeforeStepExecute } : {}),
    ...(deps.externalTools !== undefined ? { externalTools: deps.externalTools } : {}),
    ...(connect !== undefined ? { connect } : {}),
    ...(deps.importFetch !== undefined ? { importFetch: deps.importFetch } : {}),
    ...(deps.chatProviderFactory !== undefined ? { chatProviderFactory: deps.chatProviderFactory } : {}),
    ...(deps.intelligenceKnowledge !== undefined ? { intelligenceKnowledge: deps.intelligenceKnowledge } : {}),
    ...(deps.intelligenceCapabilities !== undefined ? { intelligenceCapabilities: deps.intelligenceCapabilities } : {}),
    ...(deps.readiness !== undefined ? { readiness: deps.readiness } : {}),
    ...(deps.metrics !== undefined ? { metrics: deps.metrics } : {}),
    ...(deps.metricsToken !== undefined ? { metricsToken: deps.metricsToken } : {}),
    ...(deps.emailEndpoints !== undefined ? { emailEndpoints: deps.emailEndpoints } : {}),
    ...(deps.domainTxtResolver !== undefined ? { domainTxtResolver: deps.domainTxtResolver } : {}),
    ...(sessionsForAuth !== undefined
      ? {
          accountIsOn: accountsOn(
            sessionsForAuth.bindings,
            async (subject) => (await passwordStores?.accounts.get(subject))?.state === 'disabled',
          ),
        }
      : {}),
  });
  // S1-3: the API's version and which optional parts this instance offers (Studio checks both at start), and Studio's error reports.
  registerPlatformRoutes(router, {
    logger: deps.logger,
    env: deps.env ?? process.env,
    features: {
      connect: connect !== undefined,
      googleSignIn: sessionAuth !== undefined,
      oidc: oidc !== undefined,
      passwordSignIn: passwordBundle !== undefined,
    },
  });
  // O9 and M7: the public status page, support requests with escalation, and support access the owner consents to
  registerSupportRoutes(router, {
    workspaceStore,
    dataConfig: workspaceDataConfig,
    env: deps.env ?? process.env,
    mail: systemMail,
    startedAt: new Date(),
    ...(deps.oncallEgress !== undefined ? { oncallEgress: deps.oncallEgress } : {}),
  });
  // S5: where this instance runs and where each outside service processes
  registerResidencyRoutes(router, deps.env ?? process.env);
  registerGoalReleaseRoutes(router, deps.env ?? process.env);
  // S8: the instance's operators, changed without a restart (XO_INSTANCE_OPERATORS names the ones it starts with)
  registerInstanceOperatorRoutes(router, { dataRootDir, env: deps.env ?? process.env, audit });
  // O7: the mail provider's events (bounces, complaints) and the operator's view
  registerSystemMailRoutes(router, { config: systemMailCfg, dataRootDir, env: deps.env ?? process.env, log: (l) => deps.logger?.info(l) });
  // P-3: plans, usage, and the billing provider's webhook
  registerPlanRoutes(router, workspaceDataConfig, billing, workspaceStore, deps.env ?? process.env);
  // P-6: sample workspaces, the website's "try it with a sample" entry
  registerSampleRoutes(router, workspaceDataConfig, workspaceStore);
  registerSandboxRoutes(router, workspaceDataConfig, workspaceStore);
  // P-2: organizations whose deletion grace period has passed are removed, hourly (and at start-up), by the instance
  {
    const purge = () => {
      void purgeDueOrganizations(workspaceDataConfig, workspaceStore, audit, new Date(), deps.env ?? process.env).then(
        (done) => {
          if (done.length > 0)
            deps.logger?.info(
              `organizations_purged ${JSON.stringify({ count: done.length, incomplete: done.filter((d) => !d.complete).length })}`,
            );
        },
        (e: unknown) => deps.logger?.warn(`organizations_purge_failed ${String((e as Error)?.message ?? e).slice(0, 200)}`),
      );
    };
    purge();
    setInterval(purge, 3_600_000).unref();
  }
  if (sessionAuth !== undefined) registerAuthSessionRoutes(router, sessionAuth.service);
  if (signinBundle !== undefined && sessionsForAuth !== undefined) {
    registerSigninRoutes(router, signinBundle, { registerChallengeRoute: sessionAuth === undefined });
    if (sessionAuth === undefined && passwordBundle === undefined) {
      // No Google or password sign-in, so nothing else offers refresh and logout.
      registerSessionLifecycleRoutes(
        router,
        new SessionLifecycle({
          sessions: sessionsForAuth.sessions,
          bindings: sessionsForAuth.bindings,
          limiter: createRateLimiter({ windowMs: 60_000, max: 30 }),
          ...(gate !== undefined ? { gate } : {}),
        }),
      );
    }
  }
  if (passwordBundle !== undefined) {
    registerPasswordAuthRoutes(router, passwordBundle.service);
    if (emailSignup && passwordSessions !== undefined) {
      const max = (deps.env ?? process.env)['XO_API_SELF_SIGNUP_MAX_PER_DAY'];
      registerEmailSignupRoutes(router, {
        dataConfig: workspaceDataConfig,
        password: passwordBundle.service,
        bindings: passwordSessions.bindings,
        mail: systemMail,
        ...(max !== undefined && max.trim() !== '' ? { maxPerDay: Number(max) } : {}),
      });
    }
    if (sessionAuth === undefined && passwordSessions !== undefined) {
      // No Google sign-in, so no SessionAuthService: refresh and logout still need to exist for password sessions.
      registerSessionLifecycleRoutes(
        router,
        new SessionLifecycle({
          sessions: passwordSessions.sessions,
          bindings: passwordSessions.bindings,
          limiter: createRateLimiter({ windowMs: 60_000, max: 30 }),
          ...(gate !== undefined ? { gate } : {}),
        }),
      );
    }
  }
  return router;
}

/** Wraps a matched handler's execution so every failure — a `Result` error surfaced as a throw, or a genuinely unexpected exception — funnels through the same `errorToResponse()` mapping. Handlers themselves only ever return `ApiResponse` on success; they signal failure by throwing the `XoError`/`Error` they hit, exactly once, right here. */
async function runHandler(handler: (req: ApiRequest) => Promise<ApiResponse>, req: ApiRequest): Promise<ApiResponse> {
  try {
    return await handler(req);
  } catch (cause) {
    return errorToResponse(cause);
  }
}

/** Reachable at the root even when Studio is served there: liveness, readiness, metrics, the API description. */
const ROOT_API_PATHS: ReadonlySet<string> = new Set(['/health', '/ready', '/readyz', '/metrics', '/openapi.json']);
const QUIET_ROUTES: ReadonlySet<string> = new Set(['/health', '/readyz', '/metrics']);

/** `XO_READINESS_CERTIFICATE`: `required` (the production default) or `workspace` (each workspace decides; the development default). */
export function readinessCertificatePolicy(env: Readonly<Record<string, string | undefined>>): 'required' | 'workspace' {
  const v = env['XO_READINESS_CERTIFICATE'];
  if (v === 'required' || v === 'workspace') return v;
  if (v !== undefined && v.trim() !== '') throw new Error(`XO_READINESS_CERTIFICATE must be "required" or "workspace" (got "${v}")`);
  return env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production' ? 'required' : 'workspace';
}

/** A two-valued setting whose first value is the production default and second the development default (UW-8). */
export function productionDefault<A extends string, B extends string>(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  values: readonly [A, B],
): A | B {
  const v = env[name];
  if (v === values[0] || v === values[1]) return v as A | B;
  if (v !== undefined && v.trim() !== '') throw new Error(`${name} must be "${values[0]}" or "${values[1]}" (got "${v}")`);
  return env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production' ? values[0] : values[1];
}

export function createHttpServer(deps: ServerDeps = {}): Server {
  const router = buildRouter(deps);
  const trustedProxyHops = parseTrustedProxyHops((deps.env ?? process.env)['XO_API_TRUSTED_PROXY_HOPS']); // throws on an invalid value
  const hsts = parseHsts((deps.env ?? process.env)['XO_API_HSTS']); // P-4: only when the instance says TLS is in front

  return createServer((incoming, res) => {
    // UW-17: every request is counted by route template and status class, and logged (probes are counted, not logged).
    const started = process.hrtime.bigint();
    let route = 'unmatched';
    // P-5: one id per request, in the log line and the X-Request-Id response header; a proxy's own id is kept when it is safe
    const offered = incoming.headers['x-request-id'];
    const requestId =
      typeof offered === 'string' && /^[A-Za-z0-9._:-]{1,64}$/.test(offered) ? offered : `req_${randomBytes(8).toString('hex')}`;
    res.setHeader('x-request-id', requestId);
    res.on('finish', () => {
      const seconds = Number(process.hrtime.bigint() - started) / 1e9;
      deps.metrics?.observeRequest(incoming.method ?? 'GET', route, res.statusCode, seconds);
      if (!QUIET_ROUTES.has(route))
        deps.logger?.info('request', {
          method: incoming.method ?? 'GET',
          route,
          status: res.statusCode,
          ms: Math.round(seconds * 1000),
          requestId,
        });
    });
    void (async () => {
      try {
        const url = new URL(incoming.url ?? '/', 'http://localhost');
        if (deps.studio !== undefined) {
          // One port: Studio at /, the API under /api (the prefix Studio calls), and the probes also at the root for orchestrators.
          if (url.pathname === '/api' || url.pathname.startsWith('/api/')) url.pathname = url.pathname.slice(4) || '/';
          else if (!ROOT_API_PATHS.has(url.pathname) && !url.pathname.startsWith('/.well-known/oauth-')) {
            route = 'studio';
            await deps.studio.serve(incoming, res, url.pathname);
            return;
          }
        }
        // D1: `/v1/…` is the versioned address of every route (docs/API_VERSIONING.md); the unversioned path is the same route
        const versioned = /^\/v1(\/.*)$/.exec(url.pathname);
        if (versioned !== null) url.pathname = versioned[1]!;
        const resolved = router.resolve(incoming.method ?? 'GET', url.pathname);

        if (resolved === undefined) {
          const status = router.hasPathForOtherMethod(incoming.method ?? 'GET', url.pathname) ? 405 : 404;
          const code = status === 405 ? ErrorCode.UNIMPLEMENTED : ErrorCode.NOT_FOUND;
          const message =
            status === 405
              ? `method "${incoming.method}" not supported for "${url.pathname}"`
              : `no route for "${incoming.method} ${url.pathname}"`;
          writeResponse(res, withSecurityHeaders(errorToResponse(new XoError(code, message)), hsts));
          return;
        }

        route = resolved.route;
        const apiRequest = buildApiRequest(incoming, resolved.params, url, trustedProxyHops);
        const response = await runHandler(resolved.handler, apiRequest);
        writeResponse(res, withSecurityHeaders(response, hsts));
      } catch (cause) {
        // Anything reaching here happened outside a handler entirely
        // (e.g. malformed request line) — still funnel through the same
        // mapping rather than letting `node:http` write a bare 500.
        writeResponse(res, withSecurityHeaders(errorToResponse(cause), hsts));
      }
    })();
  });
}
