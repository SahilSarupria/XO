import { registerHostedDatabaseRoutes } from '../databases/hosted-databases.js';
import { setNoticeMailer } from '../notifications/personal-notices.js';
import { registerDataRequestRoutes } from './data-request-routes.js';
import { registerInboundHookRoutes } from './inbound-hook-routes.js';
import { registerEventSubscriptionRoutes } from './event-subscription-routes.js';
import { registerEncryptionRoutes } from './encryption-routes.js';
import { registerRetentionRoutes } from './retention-routes.js';
import { registerErasureRoutes } from './erasure-routes.js';
import { registerMatchingRoutes } from './matching-routes.js';
import { registerBusinessMapRoutes } from './business-map-routes.js';
import { registerOrganizationRoutes } from './organization-routes.js';
import { registerOrganizationLifecycleRoutes } from '../lifecycle/organization-lifecycle.js';
import type { SystemMail } from '../lifecycle/system-mail.js';
import { registerRuleReadingRoutes } from './rule-reading-routes.js';
import type { Router } from '../http/router.js';
import { registerAgentRoutes } from './agent-routes.js';
import { registerSourceConnectionRoutes } from './source-connection-routes.js';
import { registerDocumentFieldRoutes } from './document-field-routes.js';
import { registerLedgerRoutes } from './ledger-routes.js';
import { registerCaseRoutes } from './case-routes.js';
import { registerScorecardRoutes } from './scorecard-routes.js';
import { registerPilotRoutes } from './pilot-routes.js';
import { registerWorkSignalRoutes } from './work-signal-routes.js';
import { registerXoDraftRoutes } from './xo-draft-routes.js';
import { registerXoNextVersionRoutes } from './xo-next-version-routes.js';
import type { SendContext } from '../ledgers/sending.js';
import type { TxtResolver } from '../organizations/domains.js';
import { registerSuggestionRoutes } from './suggestion-routes.js';
import { registerDashboardRoutes } from './dashboard-routes.js';
import { registerConstructedWorkflowRoutes } from './constructed-workflow-routes.js';
import { registerOrganisationRoutes } from './organisation-routes.js';
import { registerBothSidesRoutes } from './both-sides-routes.js';
import { registerKeptGoalRoutes } from './kept-goal-routes.js';
import { registerProofRoutes } from './proof-routes.js';
import { registerFairTestRoutes } from './fair-test-routes.js';
import { registerAgreementRoutes } from './agreement-routes.js';
import { registerDutyRoutes } from './duty-routes.js';
import { registerPracticeRoutes } from './practice-routes.js';
import { registerPrecedentRoutes } from './precedent-routes.js';
import { registerCompanyRoutes } from './company-routes.js';
import { registerDeskRoutes } from './desk-routes.js';
import { registerQuietRoutes } from './quiet-routes.js';
import { registerKnowHowRoutes } from './know-how-routes.js';
import { registerResultRoutes } from './result-routes.js';
import { registerEarnedTrustRoutes } from './earned-trust-routes.js';
import { registerJudgmentRoutes } from './judgment-routes.js';
import { registerCapabilityRoutes } from './capability-routes.js';
import { registerApplicationRoutes } from './application-routes.js';
import { registerXoRoutes } from './xo-routes.js';
import { registerCompositionRoutes } from './composition-routes.js';
import { registerUnderstandingRoutes } from './understanding-routes.js';
import { registerLifecycleRoutes } from './lifecycle-routes.js';
import { registerDataProtectionRoutes } from './data-protection-routes.js';
import { DataProtection } from '../protection/data-protection.js';
import { ErrorCode, XoError } from '@xo/errors';
import { metricsTokenMatches, type InstanceMetrics } from '../instance/metrics.js';
import type { ReadinessProbe } from '../instance/readiness.js';
import { json } from '../http/types.js';
import { registerRegistryRoutes } from './registry-routes.js';
import { registerPackageRoutes } from './package-routes.js';
import { registerRuntimeRoutes } from './runtime/runtime-routes.js';
import { registerCompilerRoutes } from './compiler/compiler-routes.js';
import { registerWorkspaceRoutes } from './workspace-routes.js';
import { registerSourceRoutes, type SourceRouteOptions } from './source-routes.js';
import { registerCompilationRoutes } from './source-compilation-routes.js';
import { registerCredentialRoutes } from './credential-routes.js';
import { loadCredentialsConfig, type CredentialsConfig } from '../credentials/credentials.js';
import { registerKnowledgeRoutes } from './knowledge-routes.js';
import { registerResolutionRoutes } from './resolution-routes.js';
import { registerEmailRoutes } from './email-routes.js';
import { registerPreExecutionRoutes } from './pre-execution-routes.js';
import { registerReadinessRoutes } from './readiness-routes.js';
import { registerGeneratedRunRoutes } from './generated-run-routes.js';
import { registerStandingApprovalRoutes } from './standing-approval-routes.js';
import { registerWorkflowEntityRoutes } from './workflow-entity-routes.js';
import { registerEmergencyStopRoutes } from './emergency-stop-routes.js';
import { registerRunEvidenceRoutes } from './run-evidence-routes.js';
import { registerExecutionRoutes } from './execution-routes.js';
import { registerHumanTaskRoutes } from './human-task-routes.js';
import { registerWorkflowRoutes } from './workflow-routes.js';
import { registerProcedureRoutes } from './procedure-routes.js';
import { registerWorkflowControlsRoutes } from './workflow-controls-routes.js';
import { registerWorkspaceAdminRoutes } from './workspace-admin-routes.js';
import { registerSettingsRoutes } from './settings-routes.js';
import { registerNotificationRoutes } from './notification-routes.js';
import { registerDailyBriefRoutes } from './daily-brief-routes.js';
import { registerInboxRoutes } from './inbox-routes.js';
import { registerLibraryRoutes } from './library-routes.js';
import { registerStarterRoutes } from './starter-routes.js';
import { registerSuiteRunRoutes } from './suite-run-routes.js';
import { registerChatRoutes, type ChatRouteOptions } from './chat-routes.js';
import { defaultKnowledgePort, registerIntelligenceRoutes, type IntelligenceRouteOptions } from './intelligence-routes.js';
import { registerAskRoutes } from './ask-routes.js';
import { registerInvitationRoutes } from './invitation-routes.js';
import { registerMeRoutes } from './me-routes.js';
import { registerWorkflowDefinitionRoutes } from './workflow-definition-routes.js';
import { registerTestCaseRoutes } from './test-case-routes.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { openApiDocument } from '../openapi.js';
import type { PermissionManager } from '@xo/permissions';
import type { AuditAccessController, AuditSink } from '@xo/audit';
import type { AuditService } from '../audit/audit-service.js';
import { registerAuditRoutes } from './audit-routes.js';
import type { ExternalToolWiring } from '@xo/runtime';
import { describeInferenceReadiness, resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import { envProviderFactory, guardedFactory } from '../chat/model-provider.js';
import { registerInsideRoutes } from './inside-routes.js';
import { registerTeamMemoryRoutes } from './team-memory-routes.js';
import { registerSideBySideRoutes } from './side-by-side-routes.js';
import { registerFinishedRoutes } from './finished-routes.js';
import { registerPictureRoutes } from './picture-routes.js';
import { registerWaysRoutes } from './ways-routes.js';
import { registerDraftRoutes } from './draft-routes.js';
import { registerListJobRoutes } from './list-job-routes.js';
import { registerPaperRoutes } from './paper-routes.js';
import { registerGatherRoutes } from './gather-routes.js';
import { registerPlacingRoutes } from './placing-routes.js';
import { registerRoadRoutes } from './road-routes.js';
import { registerChoiceRoutes } from './choice-routes.js';
import { registerSumRoutes } from './sum-routes.js';
import { registerMeetingRoutes } from './meeting-routes.js';
import { registerRoutineRoutes } from './routine-routes.js';
import { registerPrintRoutes } from './print-routes.js';
import { registerVoiceRoutes } from './voice-routes.js';
import { registerTrackRoutes } from './track-routes.js';
import { registerWholeJobRoutes } from './whole-job-routes.js';
import { registerPlugRoutes } from './plug-routes.js';
import { registerMovingRoutes } from './moving-routes.js';
import { registerByMailRoutes } from './by-mail-routes.js';
import { registerConnectRoutes } from './connect-routes.js';
import type { ConnectService } from '@xo/connect';
import { registerScimRoutes } from './scim-routes.js';
import { registerDirectoryRoutes } from './directory-routes.js';

export interface RegisterRoutesDeps {
  readonly workspaceStore: WorkspaceStore;
  /** Where workspace-scoped package/registry storage lives — see `workspace/workspace-context.ts`. Not used by `registerWorkspaceRoutes` itself (workspace *metadata* uses its own, separate store — see `config.ts`'s `workspacesDir` vs `workspaceDataDir`). */
  readonly workspaceDataConfig: WorkspaceDataConfig;
  /** P1.0 M2 — required: routes cannot be registered without an authorization policy decision point. */
  readonly permissionManager: PermissionManager;
  /** P1.0 M4 — required: protected reads and lifecycle transitions cannot be registered without an audit service. */
  readonly audit: AuditService;
  /** UW-14 (ADR 0037): the workspace data protection the server's protection middleware uses (built here when absent). */
  readonly dataProtection?: DataProtection;
  /** Tests: where chasers are sent. */
  readonly emailEndpoints?: SendContext['endpoints'];
  /** Tests: DNS TXT lookups for company domains. */
  readonly domainTxtResolver?: TxtResolver;
  /** The concrete sink; `GET /audit/events` and `POST /audit/purge` need its read/purge capability. */
  readonly auditSink: AuditSink;
  readonly auditAccess: AuditAccessController;
  /** P1.1 M3 closeout (D2): optional per-step procedure timeout (ms). Absent means no timeout. */
  readonly procedureStepTimeoutMs?: number;
  readonly testBeforeStepExecute?: () => Promise<void>;
  readonly externalTools?: ExternalToolWiring;
  /** Test seam / explicit injection for `GET /ready`. Defaults to `process.env`. */
  readonly inferenceEnv?: Readonly<Record<string, string | undefined>>;
  /** The instance environment (approval signing key). Defaults to `process.env`. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** P-2: mail XO itself sends (invites). */
  readonly systemMail?: SystemMail;
  /** C7 — optional. When absent the `/connect/*` routes are not registered (404), never half-working. */
  readonly connect?: ConnectService;
  /** Injection seam for the URL importer (tests only) — see `SourceRouteOptions`. */
  readonly importFetch?: SourceRouteOptions['fetchDeps'];
  /** Injection seam for chat's model provider (tests / alternative deployments). */
  readonly chatProviderFactory?: ChatRouteOptions['providerFactory'];
  /** Customer intelligence chat: the C6 knowledge boundary and DO capability boundary, per workspace. */
  readonly intelligenceKnowledge?: IntelligenceRouteOptions['knowledge'];
  readonly intelligenceCapabilities?: IntelligenceRouteOptions['capabilities'];
  readonly readiness?: ReadinessProbe;
  /** UW-14 — the instance residency policy. */
  readonly residency?: ResidencyPolicy;
  /** ADR 0123: false once an operator switched the person's account off, for what they let in while it was on. */
  readonly accountIsOn?: (identityId: string) => Promise<boolean>;
  readonly metrics?: InstanceMetrics;
  readonly metricsToken?: string;
}

export function registerRoutes(router: Router, deps: RegisterRoutesDeps): void {
  router.get('/health', async () => json(200, { status: 'ok' }));
  // Authenticated (NOT in auth's EXEMPT_PATHS). Liveness is `/health`; this reports inference *configuration* status only.
  // It never calls the provider (no billable inference from a probe) and never includes a credential.
  router.get('/ready', async () => {
    const checks = deps.readiness !== undefined ? await deps.readiness() : [];
    const ok = checks.every((c) => c.ok);
    return json(ok ? 200 : 503, {
      status: ok ? 'ok' : 'not-ready',
      checks,
      inference: describeInferenceReadiness(deps.inferenceEnv ?? process.env),
      ...(deps.residency !== undefined
        ? { residency: { mode: deps.residency.mode, contractedProviders: deps.residency.contractedProviders } }
        : {}),
    });
  });
  // UW-17: for load balancers and orchestrators, without a credential: which checks pass, never why (that is /ready, authenticated).
  router.get('/readyz', async () => {
    const checks = deps.readiness !== undefined ? await deps.readiness() : [];
    const ok = checks.every((c) => c.ok);
    return json(ok ? 200 : 503, { status: ok ? 'ready' : 'not-ready', checks: checks.map((c) => ({ name: c.name, ok: c.ok })) });
  });
  // UW-17: Prometheus metrics for a scraper holding XO_METRICS_TOKEN. Without a token configured the route does not exist.
  router.get('/metrics', async (req) => {
    if (deps.metrics === undefined || deps.metricsToken === undefined)
      throw new XoError(ErrorCode.NOT_FOUND, 'no route for "GET /metrics"');
    const header = req.headers['authorization'];
    if (!metricsTokenMatches(Array.isArray(header) ? header[0] : header, deps.metricsToken))
      return json(
        401,
        { error: { code: ErrorCode.AUTH_KEY_INVALID, message: 'a valid metrics token is required' } },
        { 'www-authenticate': 'Bearer' },
      );
    return {
      status: 200,
      body: Buffer.from(deps.metrics.render()),
      headers: { 'content-type': 'text/plain; version=0.0.4; charset=utf-8', 'cache-control': 'no-store' },
    };
  });
  router.get('/openapi.json', async () => json(200, openApiDocument));

  registerRegistryRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerPackageRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerRuntimeRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerCompilerRoutes(router);
  registerWorkspaceRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // the owner's database creator: XO-hosted databases built from the workspace's lists
  registerHostedDatabaseRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerWorkspaceAdminRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, {
    ...(deps.env !== undefined ? { env: deps.env } : {}),
    ...(deps.dataProtection !== undefined ? { protection: deps.dataProtection } : {}),
  });
  registerSettingsRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.residency, deps.env ?? process.env);
  registerNotificationRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerDailyBriefRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerInboxRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerLibraryRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerStarterRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerSuiteRunRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerWorkflowDefinitionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerTestCaseRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.permissionManager, deps.audit);
  registerChatRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerIntelligenceRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, {
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.intelligenceKnowledge !== undefined ? { knowledge: deps.intelligenceKnowledge } : {}),
    ...(deps.connect !== undefined ? { connect: deps.connect } : {}),
    ...(deps.intelligenceCapabilities !== undefined ? { capabilities: deps.intelligenceCapabilities } : {}),
  });
  const publicBaseUrl = deps.env?.['XO_PUBLIC_BASE_URL']?.trim().replace(/\/+$/, '');
  const invitationMail = {
    ...(deps.systemMail !== undefined ? { mail: deps.systemMail } : {}),
    ...(publicBaseUrl !== undefined && publicBaseUrl !== '' ? { publicBaseUrl } : {}),
  };
  // V12: notices to the one person an event concerns (a step handed to them) go by mail too, where the instance sends mail
  setNoticeMailer(
    deps.workspaceDataConfig.dataRootDir,
    deps.systemMail !== undefined
      ? { mail: deps.systemMail, ...(publicBaseUrl !== undefined && publicBaseUrl !== '' ? { publicBaseUrl } : {}) }
      : undefined,
  );
  registerInvitationRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, invitationMail);
  registerMeRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, invitationMail);
  registerAskRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.permissionManager,
    {
      ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
      ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
      ...(deps.intelligenceKnowledge !== undefined ? { knowledge: deps.intelligenceKnowledge } : {}),
      ...(deps.connect !== undefined ? { connect: deps.connect } : {}),
    },
    deps.env ?? process.env,
  );
  registerSourceRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.importFetch !== undefined ? { fetchDeps: deps.importFetch } : {},
  );
  registerCompilationRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  {
    // UW-9: connection credentials. Loaded once (the key file in development, the instance key in production).
    let loaded: Promise<CredentialsConfig | undefined> | undefined;
    const credentials =
      deps.workspaceDataConfig.credentials ??
      (() => (loaded ??= loadCredentialsConfig(deps.workspaceDataConfig.dataRootDir, deps.env ?? process.env)));
    registerCredentialRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit, credentials);
  }
  registerSourceConnectionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerPictureRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerWaysRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  const residency = resolveResidency(process.env);
  // ADR 0139, 0140: work on a file, and the same for the next one
  registerListJobRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerPaperRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerGatherRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerPlacingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0152 to 0155: steps that lead to a day, and everybody's own page to say how far they are
  registerRoadRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0156 to 0159: choosing between options, and everybody's own page to say what counts for them
  registerChoiceRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0160 to 0163: sums, the team's calculators, and the page where customers see a price
  registerSumRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0164 to 0167: what was agreed in a meeting, and whether it happens
  registerMeetingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0168 to 0171: the way something is done here, and whether it was done
  registerRoutineRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0176 to 0178: letters and contracts others wrote, what counts in them and what was changed
  registerPrintRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0180, 0181: what people said in their own words, sorted into groups that stay
  registerVoiceRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0172 to 0175: things that are kept track of, and the pages on which people outside add one and see where it stands
  registerTrackRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0142, 0143: several steps said in one go, and seen through to the end
  registerWholeJobRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerDraftRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.env ?? process.env,
    guardedFactory(deps.chatProviderFactory ?? envProviderFactory(process.env, residency), residency),
  );
  registerPlugRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerDocumentFieldRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerLedgerRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerCaseRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit, deps.emailEndpoints);
  // ADR 0101: asking another company to confirm lines, and answering when asked
  registerBothSidesRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit, deps.emailEndpoints);
  // ADR 0102: goals XO keeps until they are reached
  registerKeptGoalRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0103 to 0105: promises to pay, fair tests of how a ledger follows up, and trust XO earns
  registerProofRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerFairTestRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerAgreementRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerDutyRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerPracticeRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerPrecedentRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerCompanyRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerDeskRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerQuietRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // ADR 0121, 0123 and 0124: what the team knows, XO inside the assistant a person already uses, and the two results side by side
  registerTeamMemoryRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  {
    const residency = deps.residency ?? resolveResidency(deps.env ?? process.env);
    const engine = {
      dataConfig: deps.workspaceDataConfig,
      env: deps.env ?? process.env,
      audit: deps.audit,
      workspaceStore: deps.workspaceStore,
      ...(deps.emailEndpoints !== undefined ? { endpoints: deps.emailEndpoints } : {}),
      providerFor: guardedFactory(deps.chatProviderFactory ?? envProviderFactory(process.env, residency), residency),
    };
    registerSideBySideRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, engine);
    registerFinishedRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
    registerMovingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, engine);
    const asPerson = {
      engine,
      residency,
      permissionManager: deps.permissionManager,
      knowledge: (w: WorkspaceRecord) => deps.intelligenceKnowledge?.(w) ?? defaultKnowledgePort(w, deps.workspaceDataConfig, deps.connect),
      ...(deps.accountIsOn !== undefined ? { accountIsOn: deps.accountIsOn } : {}),
    };
    registerInsideRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, asPerson);
    registerByMailRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, {
      ...asPerson,
      ...(deps.emailEndpoints !== undefined ? { endpoints: deps.emailEndpoints } : {}),
    });
  }
  registerKnowHowRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerResultRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  registerEarnedTrustRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerSuggestionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerScorecardRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerPilotRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerWorkSignalRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerXoDraftRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerXoNextVersionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerDashboardRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerCompositionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerUnderstandingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerLifecycleRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, deps.audit);
  registerConstructedWorkflowRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.env ?? process.env,
    deps.audit,
    deps.emailEndpoints,
    {
      ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
      ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
    },
  );
  // ADR 0100: judgments that become the business's own, and the exam any model sits
  registerJudgmentRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerCapabilityRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.emailEndpoints?.egress !== undefined ? { egress: deps.emailEndpoints.egress } : {}),
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerApplicationRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.emailEndpoints?.egress !== undefined ? { egress: deps.emailEndpoints.egress } : {}),
    ...(deps.emailEndpoints !== undefined ? { endpoints: deps.emailEndpoints } : {}),
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerXoRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerOrganisationRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerAgentRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  registerDataProtectionRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.dataProtection ?? new DataProtection(deps.workspaceStore, deps.workspaceDataConfig, deps.audit),
  );
  registerResolutionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  registerEmailRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  registerKnowledgeRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerPreExecutionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit, {
    ...(deps.chatProviderFactory !== undefined ? { providerFactory: deps.chatProviderFactory } : {}),
    ...(deps.residency !== undefined ? { residency: deps.residency } : {}),
  });
  registerReadinessRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  // G-3b: reading a manual's rules with the workspace's governed model; proposals for a person
  registerRuleReadingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit, deps.env ?? process.env);
  // G-8: shadow matching runs decided by a reviewed rule reading's tree
  registerMatchingRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  // G-5: the process map of the workspace, and composing a ranked candidate through the one compose path
  registerBusinessMapRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  // P-1: organizations, the tenant above workspaces
  registerOrganizationRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.env ?? process.env,
    ...(deps.domainTxtResolver !== undefined ? [deps.domainTxtResolver] : []),
  );
  // K9: the workspace's people directory, so an approval reaches the person its rule means
  registerDirectoryRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  // S8: SCIM 2.0 provisioning (an owner's tokens; the directory's /scim/v2 Users)
  registerScimRoutes(router, { workspaceStore: deps.workspaceStore, dataConfig: deps.workspaceDataConfig, env: deps.env ?? process.env });
  // S3: data principals' requests (access, correction, erasure)
  registerDataRequestRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // S4: the organization's keys (its own key installed, revoked, rotated)
  registerEncryptionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig);
  // S12: retention limits in effect, and a sweep on request
  registerRetentionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.env ?? process.env);
  // S9: erasing a workspace at once, and certificates of deletion
  registerErasureRoutes(router, {
    workspaceStore: deps.workspaceStore,
    dataConfig: deps.workspaceDataConfig,
    audit: deps.audit,
    env: deps.env ?? process.env,
  });
  // P-2: invites, export, deletion with a grace period
  registerOrganizationLifecycleRoutes(router, {
    workspaceStore: deps.workspaceStore,
    dataConfig: deps.workspaceDataConfig,
    audit: deps.audit,
    env: deps.env ?? process.env,
    mail: deps.systemMail,
  });
  registerGeneratedRunRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.permissionManager,
    deps.env ?? process.env,
  );
  registerStandingApprovalRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.permissionManager,
    deps.env ?? process.env,
  );
  registerEmergencyStopRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.audit);
  registerRunEvidenceRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.permissionManager,
    deps.env ?? process.env,
  );
  registerWorkflowEntityRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.audit,
    deps.permissionManager,
    deps.env ?? process.env,
  );
  registerExecutionRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.permissionManager, deps.audit);
  registerHumanTaskRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.permissionManager, deps.audit);
  registerWorkflowRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.permissionManager, deps.audit);
  registerWorkflowControlsRoutes(
    router,
    deps.workspaceStore,
    deps.workspaceDataConfig,
    deps.permissionManager,
    deps.audit,
    deps.env ?? process.env,
  );
  registerProcedureRoutes(router, deps.workspaceStore, deps.workspaceDataConfig, deps.permissionManager, deps.audit, {
    ...(deps.procedureStepTimeoutMs !== undefined ? { stepTimeoutMs: deps.procedureStepTimeoutMs } : {}),
    ...(deps.testBeforeStepExecute !== undefined ? { testBeforeStepExecute: deps.testBeforeStepExecute } : {}),
    ...(deps.externalTools !== undefined ? { externalTools: deps.externalTools } : {}),
  });
  const platformAnchors = deps.workspaceDataConfig.auditAnchor;
  registerAuditRoutes(
    router,
    deps.audit,
    deps.auditSink,
    deps.auditAccess,
    { workspaceStore: deps.workspaceStore, dataConfig: deps.workspaceDataConfig },
    // S7: the platform log's external anchors, when the instance has an anchor sink
    platformAnchors !== undefined ? { list: () => platformAnchors.list('platform:instance') } : undefined,
  );
  registerInboundHookRoutes(router, {
    workspaceStore: deps.workspaceStore,
    dataConfig: deps.workspaceDataConfig,
    env: deps.env ?? process.env,
  });
  registerEventSubscriptionRoutes(router, {
    workspaceStore: deps.workspaceStore,
    dataConfig: deps.workspaceDataConfig,
    env: deps.env ?? process.env,
  });
  if (deps.connect !== undefined) registerConnectRoutes(router, deps.connect);
}
