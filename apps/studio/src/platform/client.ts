import { parsePortability, type PortabilityView } from './wire-portability';
import {
  parseDrafts,
  parseNextVersionDraft,
  parseNextVersions,
  parseOverride,
  parseRunDecisions,
  type CorrectionMade,
  type DraftedStep,
  type NextVersionView,
  type Verdict,
  type RunDecisionsView,
} from './wire-corrections';
import {
  parseCaseStudy,
  parsePilot,
  parsePilotReport,
  type CaseStudyView,
  type PilotReportView,
  type PilotView,
  type ReturnAssumptionsInput,
} from './wire-pilot';
import { parseStarterAdded, parseStarters, type StarterList } from './wire-starters';
import { parseDailyBrief, type DailyBriefView } from './wire-brief';
import {
  parseConstructedRun,
  parseConstructedWorkflows,
  parseDesigns,
  parseRegister,
  type ConstructedRunView,
  type ConstructedWorkflowView,
  type DecisionView,
  type WorkflowDesignView,
  parseDesign,
  parseDesignEditor,
  type DesignChange,
  type DesignEditorView,
  parsePlanRun,
  type PlanRunView,
  parsePlanTriggers,
  parsePlanRuns,
  parsePlanWaiting,
  parseTasks,
  type TaskView,
  parseRecentPlanRuns,
  parseSetAside,
  type SetAsideView,
  type RecentPlanRunView,
  parseXoProposals,
  parseXoProposalDetail,
  parseXoProposal,
  parseDestinations,
  type PlanTriggersView,
  type PlanRunListItem,
  type PlanWaitingView,
  type XoProposalView,
  type DestinationView,
} from './wire-constructed';
import { parseOrganisation, type OrganisationAnswer, type OrganisationView } from './wire-organisation';
import {
  parseCatalogueSigners,
  parseVouchedSigner,
  parseTrustAnchor,
  parseTrustAnchors,
  parseTrustRefresh,
  type CatalogueSigners,
  type RevocationReason,
  type TrustAnchorView,
  type TrustRefresh,
  type VouchedSignerView,
  parseCatalogueSales,
  parseAccepted,
  parsePartnerAgreement,
  parsePartnerAgreements,
  parsePartnerOverview,
  parseSignedAgreements,
  parseConformance,
  parseMirrorMade,
  parseMirrors,
  parseMirrorSync,
  parseChallenge,
  parseChallenges,
  parseFetched,
  parseOrgVerification,
  parseRemoteScores,
  parseScoreSummary,
  parseVerification,
  parseVerifications,
  parseHostedRegistries,
  parseHostedRegistry,
  parseMadeToken,
  parseOrderedLicense,
  parseOrgCatalogue,
  parseRegistryUpdates,
  parseRemoteXos,
  parseWorkspaceLicenses,
  parseXoLicense,
  type CatalogueSales,
  type PartnerAgreement,
  type PartnerOverview,
  type SignedAgreement,
  type CatalogueMirror,
  type ConformanceReport,
  type MirrorSync,
  type ChallengeView,
  type Fetched,
  type OrgVerification,
  type RemoteScores,
  type ScoreSummary,
  type VerificationJob,
  type HostedRegistry,
  type LicenseTerms,
  type LicenseType,
  type Money,
  type OrgCatalogue,
  type RegistryToken,
  type RegistryUpdate,
  type RemoteXo,
  type RoyaltyShare,
  type WorkspaceLicense,
  type XoLicense,
} from './wire-registries';
import { parseSuiteRunDetail, parseSuiteRunList, parseSuiteRunStarted, type SuiteRunDetail, type SuiteRunSummary } from './wire-suite';
import {
  parseCapabilities,
  parseCheck,
  parseIntegration,
  parseOpenApiProposals,
  type OpenApiProposalsView,
  parseIntegrations,
  parseRecipeConnected,
  parseRecipes,
  type CapabilitiesView,
  type CheckOutcome,
  type IntegrationView,
  type RecipeConnected,
  type RecipeList,
} from './wire-capabilities';
import {
  parseApplication,
  parseApplicationDetail,
  parseApplications,
  parseAttached,
  parseDecisionTry,
  parseImportOutcome,
  parseInstalledXos,
  parsePolicies,
  parseRules,
  type RulesView,
  parseWhatIf,
  type WhatIfView,
  parseSnapshot,
  parseSnapshots,
  type ApplicationDetail,
  type ApplicationView,
  type DecisionTryView,
  type ImportOutcomeView,
  type InstalledXoView,
  type PolicyView,
  type SnapshotView,
} from './wire-applications';
import {
  parseConnectionAnswer,
  parseConnectionList,
  parseConnectionOptions,
  parseConsent,
  parseDriveAccounts,
  parseDriveFolders,
  parseDirectory,
  parseMailAccounts,
  type CalendarAccount,
  type CalendarProtocol,
  parseCalendarAccounts,
  parseMailFolders,
  parseMailProvider,
  parseOrganizations,
  parseDomains,
  parseDomainResult,
  type OrganizationSummary,
  type CompanyDomain,
  parseMailboxProbe,
  type MailProviderSuggestion,
  type MailboxProbe,
  type DirectoryEntry,
  type MailAccount,
  type MailProtocol,
  type DriveAccount,
  type DriveFolder,
  type DriveProvider,
  type Pairing,
  type SourceConnectionDetail,
  type SourceConnectionOptions,
  type SourceConnectionSummary,
  parseLocalFolders,
  type LocalFolderListing,
} from './wire-sources';
import { parseWorkSignalAnswer, parseWorkSignals, type WorkSignal, type WorkSignalStatus, type WorkSignals } from './wire-work-signals';
import {
  parseXoDraftDetail,
  parseXoDraftList,
  parseXoDraftSigning,
  parseXoDraftPreview,
  parseSigningKeys,
  parseInterview,
  type InterviewFact,
  type InterviewView,
  type DraftContent as XoDraftContent,
  type DraftDetail as XoDraftDetail,
  type DraftSigning as XoDraftSigning,
  type DraftSummary as XoDraftSummary,
  type PreviewRow as XoPreviewRow,
  type SigningKeyView,
} from './wire-drafts';
import {
  parseWorkflowChanges,
  parseWorkflowDetail,
  parseWorkflowPage,
  parseWorkspaceRunPage,
  type WorkspaceRunPage,
  parseWorkflowReply,
  type WorkflowChangeView,
  type WorkflowDetailView,
  type WorkflowLifecycle,
  type WorkflowPage,
} from './wire-workflows';
import type { AuthResult } from '../auth/oidc';
import {
  bindingBody,
  parseBindings,
  parseEmailAccounts,
  type BindingsView,
  type ConnectorBindingView,
  type EmailAccount,
} from './wire-send';
import {
  parseInvitation,
  parseInvitationList,
  parseInvitationMade,
  parseInvitationSent,
  parseJoined,
  parseMe,
  parseMyInvitations,
  type InvitationView,
  type Me,
  type MyInvitation,
} from './wire-invites';
import { parseAskReply, type AskAnswer, type AskContext } from './wire-ask';
import {
  parseEvidence,
  type EvidenceItem,
  parseCaseBoard,
  parseCases,
  parseComposition,
  parseSendOutcomes,
  type CaseBoard,
  type SendOutcome,
  parseChaserDraft,
  parseDashboard,
  parseExceptions,
  parseExtensions,
  parseRunSummary,
  parseSuggestions,
  type CaseView,
  type ChaserDraft,
  type CompositionView,
  type DashboardView,
  type ExceptionView,
  type ExtensionView,
  type RunSummary,
  type SuggestionView,
  parseFollowUp,
  type FollowUpPolicy,
} from './wire-ledgers';
import {
  parseExtensionDetail,
  parseLayouts,
  parseResults,
  type ExtensionDetail,
  type RememberedLayoutView,
  type ResultView,
} from './wire-understanding';
import { parseReplay, parseValue, type ReplayView, type ValueView } from './wire-learning';
import {
  parseDependencies,
  parseLifecycleChange,
  parseLifecycleDetail,
  parseRun,
  parseRuns,
  parseTemplates,
  parseVersions,
  type DependenciesView,
  type LifecycleDetail,
  type LifecycleSummary,
  type RunView,
  type TemplateView,
  type VersionView,
} from './wire-lifecycle';
import {
  parseCertificateCheck,
  parseEmailTiers,
  parseGeneratedRun,
  parseGeneratedRunList,
  type GeneratedRunView,
  parseGeneratedWorkflowReply,
  parseReadinessCertificate,
  type CertificateCheck,
  type EmailTierLine,
  type ReadinessCertificateView,
} from './wire-readiness';
import {
  parseBatchPreview,
  parseControlInbox,
  parseItemSources,
  parseStanding,
  parseStandingList,
  parseStandingStart,
  type BatchPreviewView,
  type ControlInbox,
  type ItemSourcesView,
  type StandingStart,
  type StandingView,
} from './wire-control';
import {
  parseApiDescription,
  parseCapabilityList,
  parseAttestationView,
  parseCompilation,
  parseCompilationList,
  parseExecution,
  parseExecutionList,
  parseHealth,
  parseRegistryInspect,
  parseRegistrySearch,
  parseSource,
  parseSourceList,
  parseWorkflowList,
  parseWorkflowControl,
  parseWorkflowControls,
  parsePauseState,
  parseWorkflowRun,
  parseWorkflowRunList,
  parseWorkspace,
  parseWorkspaceList,
  tryParseErrorBody,
  WireParseError,
  type ApiDescription,
  type BenchmarkRun,
  type Capability,
  type AttestationView,
  type Compilation,
  type Execution,
  type RegistryPackage,
  type Source,
  type Workflow,
  type WorkflowControl,
  type WorkflowControls,
  type WorkflowMode,
  type WorkflowRun,
  type Workspace,
  type WorkspaceRole,
  str,
  obj,
  num,
} from './wire';
import {
  parseDecisionAck,
  parseDecisions,
  parseReview,
  parseSearch,
  type DecisionSummary,
  type KnowledgeEnvelope,
  type ReviewData,
  type SearchData,
} from './wire-knowledge';
import {
  parseChangeSet,
  parseChangeSetPreview,
  parseChangeSets,
  parseKnowledgeConflicts,
  parseKnowledgeHead,
  parseKnowledgeHits,
  parseKnowledgePacks,
  parseKnowledgeRecords,
  parseKnowledgeStates,
  parseVerify,
} from './wire-xo-knowledge';
import {
  parseEmergencyStops,
  parseInboxChanges,
  parseObservations,
  parseRunEvidence,
  parseRunOutputs,
  parseStopList,
} from './wire-control';
import {
  parseActionResult,
  parseCatalog,
  parseConnectCapabilities,
  parseConnectDashboard,
  parseConnectSource,
  parseConnectSourceList,
  parseFolderPreview,
  parseRemovalPreview,
  parseRemovalResult,
  parseItemRemovalResult,
  type ItemRemovalResult,
  parseSourceFolderView,
  type SourceFolderView,
  type ActionResult,
  type AddSourceEntry,
  type ConnectCapabilities,
  type ConnectDashboard,
  type ConnectSource,
  type FolderPreview,
  type RemovalPreview,
  type RemovalResult,
} from './wire-connect';
import {
  parseAnalysis,
  parseAuditPage,
  parseAuditVerification,
  parseCapabilityPreview,
  parseChatList,
  parseChatReply,
  parseChatSummaryBody,
  parseChatThread,
  parseDraft,
  parseDraftList,
  parseInboxDetail,
  parseInboxList,
  parseInfoRequest,
  parseInstalled,
  parseInstallPlan,
  parseInstalls,
  parseLibraryDetail,
  parseLibraryList,
  parseMemberEnvelope,
  parseMemberList,
  parseNotificationFeed,
  parseRegions,
  parseRuntimeStatus,
  parseSettingsView,
  parseNodeKinds,
  parseTestCase,
  parseTestCaseBatch,
  parseTestCaseHistory,
  parseTestCaseList,
  parseTestCaseRun,
  type NodeKindSupport,
  type TestCase,
  type TestCaseBatch,
  type TestCaseDraft,
  type TestCaseRun,
  type AuditPage,
  type AuditVerification,
  type CapabilityPreview,
  type ChatReply,
  type ChatSummary,
  type ChatThreadFull,
  type DraftAnalysis,
  type DraftEdge,
  type DraftNode,
  type InboxDetail,
  type InboxList,
  type InfoRequest,
  type Install,
  type InstallPlanView,
  type LibraryDetail,
  type LibraryList,
  type Member,
  type MemberList,
  type NotificationFeed,
  type Region,
  type RuntimeStatus,
  type SettingsView,
  type WorkflowDraft,
  type WorkflowDraftSummary,
} from './wire-studio';
import {
  parseCreatedInvite,
  parseDeletionCertificate,
  parseDeletionRequested,
  parseJoinedOrg,
  parseKeyRotation,
  parseOrgDetail,
  parseOrgEncryption,
  parseOrgInvites,
  parseOrgUsage,
  type InvoiceSummary,
  parseInvoices,
  parseOrgWorkspaces,
  parsePlanCatalog,
  parsePlanChange,
  parseSamples,
  parseSampleWorkspace,
  parseWorkspaceDeleted,
  type CreatedInvite,
  type DeletionCertificate,
  type JoinedOrg,
  type KeyRotation,
  type OrgDeletion,
  type OrgDetail,
  type OrgEncryption,
  type OrgInvite,
  type OrgRole,
  type OrgUsage,
  type OrgWorkspace,
  type PlanCatalog,
  type PlanChange,
  type SampleOffer,
} from './wire-org';
import {
  parseConnectedAccount,
  parseConnectedAccounts,
  parseDataProtection,
  parseDataProtectionSaved,
  parseOAuthProviders,
  parseProtectionScan,
  parseRecipientRules,
  parseRetention,
  parseRevokedAccount,
  parseSweep,
  type ConnectedAccount,
  type DataProtectionView,
  type KnownValueKind,
  type OAuthProviderScopes,
  type ProtectionScan,
  type RecipientRulesView,
  type RetentionView,
  type SweepReport,
} from './wire-privacy';
import {
  parseExceptions as parseWorkflowExceptions,
  parseExplanation,
  parseInsights,
  parseProposedInsight,
  parseRunManifest,
  parseRunReplay,
  type ExceptionsView,
  type InsightsView,
  type RunManifestView,
  type RunReplayView,
} from './wire-evidence';
import {
  parseDashboardVersions,
  parseLedgerLog,
  parseLedgerMeasures,
  parseScorecard,
  type DashboardVersionView,
  type LedgerLogEntry,
  type LedgerMeasuresView,
  type ScorecardView,
} from './wire-desk';
import {
  parseBusinessMap,
  parseComposedCandidate,
  parseDecisionRun,
  parseDocumentSchemas,
  parseFieldReadings,
  parseGoalNeeds,
  parseMatchingRun,
  parseMatchingRuns,
  parseRuleReading,
  parseRuleReadingDecided,
  parseRuleReadings,
  type BusinessMapView,
  type ClauseProposalView,
  type ComposedCandidate,
  type DecisionRunView,
  type DocumentSchemaSummary,
  type FieldReadingView,
  type GoalNeedsView,
  type MatchingRunSummary,
  type MatchingRunView,
  type RuleReadingSummary,
  type RuleReadingView,
} from './wire-business';
import {
  parseCompleteness,
  parseDataDrift,
  parseSourceQuality,
  type CompletenessView,
  type DataDriftView,
  type RulingDecision,
  type SourceQualityView,
} from './wire-gates';

/**
 * Every way a call to the platform can end that is not a success. These are kept
 * distinct so the UI can never present an authorization failure, an unavailable
 * feature, or a garbled response as if it were a result.
 *
 *  unauthenticated  401 – no/invalid credential. Nothing was attempted.
 *  forbidden        403 – authenticated but not allowed (P1.0 M2 will produce these).
 *  not_found        404 – also what the API returns for another identity's resources.
 *  rejected         400/409/412/422 – the platform understood and refused the request.
 *  unavailable      501 – the platform deliberately does not offer this (e.g. AI execution).
 *  server           5xx – the platform failed.
 *  network          no HTTP response at all.
 *  malformed        HTTP success, but the body is not what the contract promises.
 */
export type ProblemKind = 'unauthenticated' | 'forbidden' | 'not_found' | 'rejected' | 'unavailable' | 'server' | 'network' | 'malformed';

export interface ApiProblem {
  readonly kind: ProblemKind;
  readonly status?: number;
  /** Platform error code (e.g. XO_RUNTIME_PERMISSION_DENIED), when the body carried one. */
  readonly code?: string;
  /** Platform-supplied reason (e.g. `stale_revision`, `stale_step_execution`), when the error body carried one. */
  readonly reason?: string;
  /** One platform sentence per refused capability on a permission denial. */
  readonly denials?: readonly string[];
  readonly message: string;
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: ApiProblem };

const ok = <T>(value: T): Result<T> => ({ ok: true, value });
const fail = (problem: ApiProblem): Result<never> => ({ ok: false, problem });

export function classifyStatus(status: number): ProblemKind {
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 501) return 'unavailable';
  if (status >= 500) return 'server';
  return 'rejected';
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface XoClientOptions {
  /** Same-origin proxy prefix in dev/prod; see vite.config.ts. */
  readonly baseUrl?: string;
  /** Static bearer (development access key). Exactly one of apiKey / bearer is required. */
  readonly apiKey?: string;
  /** Per-request bearer source (OIDC access token, refreshed as needed). */
  readonly bearer?: () => Promise<AuthResult<string>>;
  readonly fetch?: FetchLike;
  /** Test seam: how the client waits between upload retries. */
  readonly sleep?: (ms: number) => Promise<void>;
}

/**
 * UW-3 — files larger than this are sent as a resumable upload: verified chunks that carry on from the server's offset after a dropped
 * connection, instead of starting the whole file again (the usual case on a phone network). Smaller files use one request.
 */
export const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;
const UPLOAD_CHUNK_BYTES = 2 * 1024 * 1024;
/** Consecutive failed attempts at one chunk before the upload gives up (the session stays resumable on the server for a day). */
const UPLOAD_MAX_ATTEMPTS = 6;

/** Extensions the API accepts at upload (apps/api/src/sources/source.ts SUPPORTED_EXTENSIONS). */
export const SUPPORTED_UPLOAD_EXTENSIONS: readonly string[] = [
  '.pdf',
  '.docx',
  '.xlsx',
  '.xlsb',
  '.eml',
  '.msg',
  '.ics',
  '.html',
  '.htm',
  '.json',
  '.csv',
  '.txt',
  '.md',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
];

export class XoClient {
  private readonly baseUrl: string;
  private readonly bearer: () => Promise<AuthResult<string>>;
  private readonly doFetch: FetchLike;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: XoClientOptions) {
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.baseUrl = (opts.baseUrl ?? '/api').replace(/\/$/, '');
    const key = opts.apiKey;
    if (opts.bearer !== undefined) this.bearer = opts.bearer;
    else if (key !== undefined) this.bearer = () => Promise.resolve({ ok: true as const, value: key });
    else throw new Error('XoClient needs apiKey or bearer');
    this.doFetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
  }

  private async call<T>(
    method: string,
    path: string,
    parse: (body: unknown) => T,
    init?: { body?: BodyInit; contentType?: string; headers?: Readonly<Record<string, string>>; raw?: boolean; anonymous?: boolean },
  ): Promise<Result<T>> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (init?.anonymous !== true) {
      const token = await this.bearer();
      if (!token.ok) {
        return fail({
          kind: token.failure.kind === 'network' ? 'network' : 'unauthenticated',
          message:
            token.failure.kind === 'network' ? 'Could not reach the sign-in service to refresh your session.' : token.failure.message,
        });
      }
      headers['Authorization'] = `Bearer ${token.value}`;
    }
    if (init?.contentType !== undefined) headers['Content-Type'] = init.contentType;
    if (init?.headers !== undefined) Object.assign(headers, init.headers);

    let response: Response;
    const send = () =>
      this.doFetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(init?.body !== undefined ? { body: init.body } : {}),
      });
    try {
      try {
        response = await send();
      } catch (first) {
        // A read sent on a kept-alive connection the server had just closed fails before any answer. Browsers retry such a
        // request themselves; other fetches (the desktop app's, Node's) do not, so a read is sent once more. Never a write.
        if (method !== 'GET' || (first instanceof Error && first.name === 'AbortError')) throw first;
        response = await send();
      }
    } catch (error) {
      // The request never produced an HTTP response. Keep the cause: in the desktop app this is where a Tauri HTTP plugin
      // failure (a refused scope, a JS/Rust plugin mismatch) lands, and without it every such failure looks like "XO is down".
      const cause = error instanceof Error ? error.message : String(error);
      if (typeof console !== 'undefined') console.warn(`XO request ${method} ${path} got no response:`, error);
      return fail({ kind: 'network', message: 'Could not reach the XO service.', ...(cause ? { reason: cause } : {}) });
    }

    let body: unknown;
    const text = await response.text().catch(() => '');
    try {
      body = text.length > 0 ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }

    if (!response.ok) {
      const err = tryParseErrorBody(body);
      return fail({
        kind: classifyStatus(response.status),
        status: response.status,
        ...(err !== undefined ? { code: err.code } : {}),
        ...(err?.reason !== undefined ? { reason: err.reason } : {}),
        ...(err?.denials !== undefined ? { denials: err.denials } : {}),
        message: err?.message ?? `The XO service responded with status ${response.status}.`,
      });
    }

    try {
      return ok(parse(init?.raw === true ? text : body));
    } catch (cause) {
      const detail = cause instanceof WireParseError ? cause.message : 'unreadable response';
      return fail({
        kind: 'malformed',
        status: response.status,
        message: `The XO service returned a response Studio could not trust (${detail}).`,
      });
    }
  }

  /** A file as the platform stores it (bytes untouched), with the name it was given. For downloads of documents. */
  private async callFile(path: string): Promise<Result<{ blob: Blob; filename?: string }>> {
    const token = await this.bearer();
    if (!token.ok)
      return fail({
        kind: token.failure.kind === 'network' ? 'network' : 'unauthenticated',
        message: token.failure.kind === 'network' ? 'Could not reach the sign-in service to refresh your session.' : token.failure.message,
      });
    let response: Response;
    try {
      response = await this.doFetch(`${this.baseUrl}${path}`, { method: 'GET', headers: { Authorization: `Bearer ${token.value}` } });
    } catch (error) {
      return fail({
        kind: 'network',
        message: 'Could not reach the XO service.',
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let body: unknown;
      try {
        body = text.length > 0 ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      const err = tryParseErrorBody(body);
      return fail({
        kind: classifyStatus(response.status),
        status: response.status,
        ...(err !== undefined ? { code: err.code } : {}),
        message: err?.message ?? `The XO service responded with status ${response.status}.`,
      });
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1];
    return ok({ blob: await response.blob(), ...(name !== undefined ? { filename: name } : {}) });
  }

  private json(body: unknown): { body: string; contentType: string } {
    return { body: JSON.stringify(body), contentType: 'application/json' };
  }

  // ---- platform description (read-only; public routes on the platform)
  getHealth(): Promise<Result<{ readonly status: string }>> {
    return this.call('GET', '/health', parseHealth);
  }
  getApiDescription(): Promise<Result<ApiDescription>> {
    return this.call('GET', '/openapi.json', parseApiDescription);
  }
  /** S1-3: the API's version and which optional parts it offers. No credential is sent (the route needs none). */
  getVersion(): Promise<Result<PlatformVersion>> {
    return this.call('GET', '/version', parsePlatformVersion, { anonymous: true });
  }
  /** S1-3: an error report with no content in it (see platform/errorReport.ts; the server strips it again). */
  reportClientError(report: ClientErrorReport): Promise<Result<void>> {
    return this.call('POST', '/client-errors', () => undefined, this.json(report));
  }

  // ---- Connect (C7). Contract: packages/connect/docs/HTTP_CONTRACT.md. Every action is decided again by the server; these only call it.
  /** Keyword search (C6 does not interpret questions). Results are the caller's visible scope only. */
  knowledgeSearch(q: string, limit?: number): Promise<Result<KnowledgeEnvelope<SearchData>>> {
    const qs = new URLSearchParams({ q, ...(limit !== undefined ? { limit: String(limit) } : {}) });
    return this.call('GET', `/connect/knowledge?${qs.toString()}`, parseSearch);
  }
  knowledgeSelect(
    select: 'entities' | 'relationships' | 'claims' | 'conflicts' | 'documents',
    limit?: number,
  ): Promise<Result<KnowledgeEnvelope<SearchData>>> {
    const qs = new URLSearchParams({ select, ...(limit !== undefined ? { limit: String(limit) } : {}) });
    return this.call('GET', `/connect/knowledge?${qs.toString()}`, parseSearch);
  }
  /** A human review decision. The server (C6) decides whether this caller may; Studio only offers it to callers with the review capability. */
  knowledgeResolveConflict(
    conflictId: string,
    winner: string | number | boolean,
  ): Promise<Result<{ decisionId: string; operationId: string }>> {
    return this.call(
      'POST',
      '/connect/knowledge/review/decisions',
      parseDecisionAck,
      this.json({ action: 'resolve_conflict', conflictId, winner }),
    );
  }
  knowledgeRevokeDecision(decisionId: string): Promise<Result<{ decisionId: string; operationId: string }>> {
    return this.call('POST', '/connect/knowledge/review/decisions', parseDecisionAck, this.json({ action: 'revoke_decision', decisionId }));
  }
  knowledgeDecisions(): Promise<Result<DecisionSummary[]>> {
    return this.call('GET', '/connect/knowledge/review/decisions', parseDecisions);
  }
  knowledgeReview(): Promise<Result<KnowledgeEnvelope<ReviewData>>> {
    return this.call('GET', '/connect/knowledge/review', parseReview);
  }
  connectCatalog(): Promise<Result<AddSourceEntry[]>> {
    return this.call('GET', '/connect/catalog', parseCatalog);
  }
  connectDashboard(): Promise<Result<ConnectDashboard>> {
    return this.call('GET', '/connect/dashboard', parseConnectDashboard);
  }
  connectCapabilities(): Promise<Result<ConnectCapabilities>> {
    return this.call('GET', '/connect/capabilities', parseConnectCapabilities);
  }
  connectSources(): Promise<Result<ConnectSource[]>> {
    return this.call('GET', '/connect/sources', parseConnectSourceList);
  }
  connectSource(id: string): Promise<Result<ConnectSource>> {
    return this.call('GET', `/connect/sources/${encodeURIComponent(id)}`, (b) => parseConnectSource(b));
  }
  connectSourceFolder(id: string): Promise<Result<SourceFolderView>> {
    return this.call('GET', `/connect/sources/${encodeURIComponent(id)}/folder`, parseSourceFolderView);
  }
  connectPreviewFolder(root: string, excludedNames?: readonly string[]): Promise<Result<FolderPreview>> {
    return this.call(
      'POST',
      '/connect/local-folders/preview',
      parseFolderPreview,
      this.json({ root, ...(excludedNames !== undefined ? { excludedNames } : {}) }),
    );
  }
  connectFolder(root: string, includeKeys: readonly string[], excludedNames?: readonly string[]): Promise<Result<ActionResult>> {
    return this.call(
      'POST',
      '/connect/local-folders',
      parseActionResult,
      this.json({ root, includeKeys, ...(excludedNames !== undefined ? { excludedNames } : {}) }),
    );
  }
  connectSelection(id: string, includeKeys: readonly string[], excludedNames?: readonly string[]): Promise<Result<ActionResult>> {
    return this.call(
      'POST',
      `/connect/sources/${encodeURIComponent(id)}/selection`,
      parseActionResult,
      this.json({ includeKeys, ...(excludedNames !== undefined ? { excludedNames } : {}) }),
    );
  }
  connectRead(id: string): Promise<Result<ActionResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/read`, parseActionResult, this.json({}));
  }
  connectCheck(id: string): Promise<Result<ActionResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/check`, parseActionResult, this.json({}));
  }
  connectDisconnect(id: string): Promise<Result<ActionResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/disconnect`, parseActionResult, this.json({}));
  }
  connectReconnect(id: string): Promise<Result<ActionResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/reconnect`, parseActionResult, this.json({}));
  }
  connectRemovalPreview(id: string): Promise<Result<RemovalPreview>> {
    return this.call('GET', `/connect/sources/${encodeURIComponent(id)}/removal`, parseRemovalPreview);
  }
  connectRemoveLearned(id: string, keys: readonly string[]): Promise<Result<ItemRemovalResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/items/remove`, parseItemRemovalResult, this.json({ keys }));
  }
  connectRemove(id: string): Promise<Result<RemovalResult>> {
    return this.call('POST', `/connect/sources/${encodeURIComponent(id)}/remove`, parseRemovalResult, this.json({}));
  }

  // ---- workspaces
  listWorkspaces(): Promise<Result<Workspace[]>> {
    return this.call('GET', '/workspaces', parseWorkspaceList);
  }
  createWorkspace(name: string, options: { kind?: 'team' | 'personal'; region?: string } = {}): Promise<Result<Workspace>> {
    return this.call('POST', '/workspaces', (b) => parseWorkspace(b), this.json({ name, ...options }));
  }
  listRegions(): Promise<Result<Region[]>> {
    return this.call('GET', '/regions', parseRegions);
  }

  // ---- the workspace screen
  me(): Promise<Result<Me>> {
    return this.call('GET', '/me', parseMe);
  }
  listMyInvitations(): Promise<Result<MyInvitation[]>> {
    return this.call('GET', '/me/invitations', parseMyInvitations);
  }
  acceptMyInvitation(invitationId: string): Promise<Result<{ workspaceId: string; role: string }>> {
    return this.call('POST', `/me/invitations/${enc(invitationId)}/accept`, parseJoined, this.json({}));
  }
  declineMyInvitation(invitationId: string): Promise<Result<void>> {
    return this.call('POST', `/me/invitations/${enc(invitationId)}/decline`, () => undefined, this.json({}));
  }
  markOpened(ws: string): Promise<Result<void>> {
    return this.call('POST', `/workspaces/${enc(ws)}/opened`, () => undefined, this.json({}));
  }
  leaveWorkspace(ws: string): Promise<Result<void>> {
    return this.call('POST', `/workspaces/${enc(ws)}/leave`, () => undefined, this.json({}));
  }
  inviteByEmail(
    ws: string,
    email: string,
    role: 'publisher' | 'reviewer' | 'viewer',
  ): Promise<Result<{ invitation: InvitationView; emailed: boolean }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/invitations`, parseInvitationSent, this.json({ email, role }));
  }

  // ---- members and roles
  /** S1-9: invitation links. The token comes back once, from `createInvitation`, and is never listed. */
  listInvitations(ws: string): Promise<Result<InvitationView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/invitations`, parseInvitationList);
  }
  createInvitation(ws: string, role: 'publisher' | 'reviewer' | 'viewer'): Promise<Result<{ invitation: InvitationView; token: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/invitations`, parseInvitationMade, this.json({ role }));
  }
  revokeInvitation(ws: string, invitationId: string): Promise<Result<InvitationView>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/invitations/${enc(invitationId)}`, parseInvitation);
  }
  acceptInvitation(token: string): Promise<Result<{ workspaceId: string; role: string }>> {
    return this.call('POST', '/invitations/accept', parseJoined, this.json({ token }));
  }
  listMembers(ws: string): Promise<Result<MemberList>> {
    return this.call('GET', `/workspaces/${enc(ws)}/members`, parseMemberList);
  }
  addMember(ws: string, input: { identityId: string; role: WorkspaceRole; displayName?: string; email?: string }): Promise<Result<Member>> {
    return this.call('POST', `/workspaces/${enc(ws)}/members`, parseMemberEnvelope, this.json(input));
  }
  changeMemberRole(ws: string, identityId: string, role: WorkspaceRole): Promise<Result<Member>> {
    return this.call('PATCH', `/workspaces/${enc(ws)}/members/${enc(identityId)}`, parseMemberEnvelope, this.json({ role }));
  }
  removeMember(ws: string, identityId: string): Promise<Result<{ removed: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/members/${enc(identityId)}`, (b) => ({
      removed: String((b as { removed?: unknown })?.removed ?? identityId),
    }));
  }

  // ---- audit log
  listAudit(
    ws: string,
    q: { event?: string; result?: string; since?: string; limit?: number; before?: number } = {},
  ): Promise<Result<AuditPage>> {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
    const qs = params.toString();
    return this.call('GET', `/workspaces/${enc(ws)}/audit/events${qs === '' ? '' : `?${qs}`}`, parseAuditPage);
  }
  verifyAudit(ws: string): Promise<Result<AuditVerification>> {
    return this.call('GET', `/workspaces/${enc(ws)}/audit/verify`, parseAuditVerification);
  }
  /** The exported bytes exactly as the server produced them (JSON evidence pack or CSV): never re-serialized here. */
  exportAudit(ws: string, format: 'json' | 'csv'): Promise<Result<string>> {
    return this.call('GET', `/workspaces/${enc(ws)}/audit/export?format=${format}`, (b) => String(b), { raw: true });
  }

  // ---- settings and runtime status
  getSettings(ws: string): Promise<Result<SettingsView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/settings`, parseSettingsView);
  }
  updateSettings(ws: string, patch: Record<string, unknown>): Promise<Result<SettingsView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/settings`, parseSettingsView, this.json(patch));
  }
  getRuntimeStatus(ws: string): Promise<Result<RuntimeStatus>> {
    return this.call('GET', `/workspaces/${enc(ws)}/runtime/status`, parseRuntimeStatus);
  }

  // ---- notifications
  listNotifications(ws: string): Promise<Result<NotificationFeed>> {
    return this.call('GET', `/workspaces/${enc(ws)}/notifications`, parseNotificationFeed);
  }
  markNotificationsRead(ws: string, throughSeq: number): Promise<Result<{ readThroughSeq: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/notifications/read`,
      (b) => ({ readThroughSeq: Number((b as { readThroughSeq?: unknown })?.readThroughSeq) }),
      this.json({ throughSeq }),
    );
  }

  // ---- inbox
  listInbox(ws: string, state?: 'needs_review' | 'done'): Promise<Result<InboxList>> {
    return this.call('GET', `/workspaces/${enc(ws)}/inbox${state !== undefined ? `?state=${state}` : ''}`, parseInboxList);
  }
  getInboxItem(ws: string, executionId: string): Promise<Result<InboxDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/inbox/${enc(executionId)}`, parseInboxDetail);
  }
  requestMoreInfo(ws: string, executionId: string, question: string): Promise<Result<InfoRequest>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/inbox/${enc(executionId)}/info-requests`,
      (b) => parseInfoRequest(b),
      this.json({ question }),
    );
  }
  answerInfoRequest(ws: string, executionId: string, requestId: string, answer: string): Promise<Result<InfoRequest>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/inbox/${enc(executionId)}/info-requests/${enc(requestId)}/answer`,
      (b) => parseInfoRequest(b),
      this.json({ answer }),
    );
  }

  // ---- library
  listLibrary(ws: string, q: { q?: string; scope?: 'all' | 'installed' | 'mine' } = {}): Promise<Result<LibraryList>> {
    const params = new URLSearchParams();
    if (q.q !== undefined && q.q.trim() !== '') params.set('q', q.q.trim());
    if (q.scope !== undefined) params.set('scope', q.scope);
    const qs = params.toString();
    return this.call('GET', `/workspaces/${enc(ws)}/library${qs === '' ? '' : `?${qs}`}`, parseLibraryList);
  }
  getLibraryPackage(ws: string, packageId: string): Promise<Result<LibraryDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/packages/${enc(packageId)}`, parseLibraryDetail);
  }
  /**
   * X3: run the XO's own tests on the workspace's model, with it and without it (it goes on in the background). L7: `model` names
   * which of the workspace's selected models; its main one when not given.
   */
  startSuiteRun(
    ws: string,
    packageId: string,
    model?: { readonly provider: string; readonly model: string },
  ): Promise<Result<{ run: SuiteRunSummary; note: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/library/packages/${enc(packageId)}/suite-runs`,
      parseSuiteRunStarted,
      this.json(model !== undefined ? { model } : {}),
    );
  }
  /** L7: whether the XO works the same on each of the workspace's models (nothing is asked of a model). */
  packagePortability(ws: string, packageId: string): Promise<Result<PortabilityView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/packages/${enc(packageId)}/portability`, parsePortability);
  }
  listSuiteRuns(ws: string, packageId: string): Promise<Result<SuiteRunSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/packages/${enc(packageId)}/suite-runs`, parseSuiteRunList);
  }
  getSuiteRun(ws: string, packageId: string, runId: string): Promise<Result<SuiteRunDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/packages/${enc(packageId)}/suite-runs/${enc(runId)}`, parseSuiteRunDetail);
  }
  listInstalls(ws: string): Promise<Result<Install[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/installs`, parseInstalls);
  }
  /** X1: XOs being written in Studio. */
  listXoDrafts(ws: string): Promise<Result<XoDraftSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-drafts`, parseXoDraftList);
  }
  /** X1: start writing an XO, blank or from a starter. */
  createXoDraft(
    ws: string,
    body: { readonly title: string } | { readonly from: { readonly starter: string } },
  ): Promise<Result<XoDraftDetail>> {
    return this.call('POST', `/workspaces/${enc(ws)}/xo-drafts`, parseXoDraftDetail, this.json(body));
  }
  getXoDraft(ws: string, id: string): Promise<Result<XoDraftDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}`, parseXoDraftDetail);
  }
  /** X1: save; a stale `expectedRevision` is refused (412) and the newer draft kept. */
  saveXoDraft(ws: string, id: string, expectedRevision: number, content: XoDraftContent): Promise<Result<XoDraftDetail>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}`, parseXoDraftDetail, this.json({ expectedRevision, ...content }));
  }
  deleteXoDraft(ws: string, id: string): Promise<Result<{ readonly deleted: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}`, (v) => ({
      deleted: String((v as { deleted?: unknown }).deleted ?? id),
    }));
  }
  /** X1: run the draft (as on screen, unsaved) on rows pasted as CSV. Nothing is stored. */
  previewXoDraft(ws: string, id: string, csv: string, content?: XoDraftContent): Promise<Result<XoPreviewRow[]>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/preview`,
      parseXoDraftPreview,
      this.json({ csv, ...(content !== undefined ? { content } : {}) }),
    );
  }
  /** X13: add (or replace) a LoRA weight adapter for one local base model; the file goes as it is. */
  addXoDraftAdapter(
    ws: string,
    id: string,
    adapter: {
      readonly adapterId: string;
      readonly baseModel: string;
      readonly architecture: string;
      readonly rank?: number;
      readonly alpha?: number;
      readonly description?: string;
    },
    file: Uint8Array,
    expectedRevision: number,
  ): Promise<Result<XoDraftDetail>> {
    const q = new URLSearchParams({
      expectedRevision: String(expectedRevision),
      baseModel: adapter.baseModel,
      architecture: adapter.architecture,
      ...(adapter.rank !== undefined ? { rank: String(adapter.rank) } : {}),
      ...(adapter.alpha !== undefined ? { alpha: String(adapter.alpha) } : {}),
      ...(adapter.description !== undefined && adapter.description !== '' ? { description: adapter.description } : {}),
    });
    return this.call('PUT', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/adapters/${enc(adapter.adapterId)}?${q}`, parseXoDraftDetail, {
      body: new Uint8Array(file),
      contentType: 'application/octet-stream',
    });
  }
  /** X13: remove a weight adapter from a draft. */
  removeXoDraftAdapter(ws: string, id: string, adapterId: string, expectedRevision: number): Promise<Result<XoDraftDetail>> {
    return this.call(
      'DELETE',
      `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/adapters/${enc(adapterId)}?expectedRevision=${expectedRevision}`,
      parseXoDraftDetail,
    );
  }
  xoDraftSigning(ws: string, id: string): Promise<Result<XoDraftSigning>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/signing`, parseXoDraftSigning);
  }
  signXoDraft(
    ws: string,
    id: string,
    body: { readonly role: 'creator' | 'reviewer'; readonly packageId: string; readonly signature: string },
  ): Promise<Result<XoDraftDetail>> {
    return this.call('POST', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/signatures`, parseXoDraftDetail, this.json(body));
  }
  publishXoDraft(
    ws: string,
    id: string,
  ): Promise<Result<XoDraftDetail & { readonly packageId: string; readonly alreadyInRegistry: boolean }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/publish`, (v) => {
      const d = parseXoDraftDetail(v);
      const o = v as { package?: { id?: unknown }; alreadyInRegistry?: unknown };
      return { ...d, packageId: String(o.package?.id ?? d.check.packageId ?? ''), alreadyInRegistry: o.alreadyInRegistry === true };
    });
  }
  /** K11: the expert interview that builds a draft's decision. */
  xoInterview(ws: string, id: string): Promise<Result<InterviewView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/interview`, parseInterview);
  }
  setupXoInterview(
    ws: string,
    id: string,
    body: {
      readonly question: string;
      readonly outcomes: readonly string[];
      readonly facts: readonly InterviewFact[];
      readonly restart?: boolean;
    },
  ): Promise<Result<InterviewView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/interview`, parseInterview, this.json(body));
  }
  answerXoInterview(ws: string, id: string, caseId: string, answer: string): Promise<Result<InterviewView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/interview/answers`,
      parseInterview,
      this.json({ caseId, answer }),
    );
  }
  checkXoInterview(ws: string, id: string, count = 50): Promise<Result<InterviewView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/interview/check`, parseInterview, this.json({ count }));
  }
  applyXoInterview(ws: string, id: string, expectedRevision: number): Promise<Result<XoDraftDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/xo-drafts/${enc(id)}/interview/apply`,
      parseXoDraftDetail,
      this.json({ expectedRevision }),
    );
  }
  /** X12: the signing keys registered in this workspace. */
  signingKeys(ws: string): Promise<Result<SigningKeyView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/signing-keys`, parseSigningKeys);
  }
  /** X12: register the caller's own public key (an author's or a reviewer's). */
  registerSigningKey(ws: string, publicKeyPem: string, comment?: string): Promise<Result<{ readonly keyId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/signing-keys`,
      (v) => ({ keyId: String((v as { key?: { keyId?: unknown } }).key?.keyId ?? '') }),
      this.json({ publicKeyPem, ...(comment !== undefined ? { comment } : {}) }),
    );
  }
  /** X12: revoke a key registered here: nothing it signed verifies here any more. */
  revokeSigningKey(ws: string, keyId: string): Promise<Result<SigningKeyView>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/signing-keys/${enc(keyId)}`, (b) => {
      const list = parseSigningKeys({ keys: [(b as { key?: unknown })?.key] });
      return list[0]!;
    });
  }
  /** L6: the catalogues' trust lists this workspace relies on. */
  trustAnchors(ws: string): Promise<Result<TrustAnchorView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/trust-anchors`, parseTrustAnchors);
  }
  /** L6: rely on a connected catalogue's trust list (manage, recent sign-in). */
  addTrustAnchor(ws: string, registryId: string): Promise<Result<TrustAnchorView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/trust-anchors`, parseTrustAnchor, this.json({ registryId }));
  }
  /** L6: read a trust list again now. */
  refreshTrustAnchor(ws: string, anchorId: string): Promise<Result<TrustRefresh>> {
    return this.call('POST', `/workspaces/${enc(ws)}/trust-anchors/${enc(anchorId)}/refresh`, parseTrustRefresh, this.json({}));
  }
  /** L6: stop relying on a trust list (manage, recent sign-in). */
  removeTrustAnchor(ws: string, anchorId: string): Promise<Result<TrustAnchorView>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/trust-anchors/${enc(anchorId)}`, parseTrustAnchor);
  }
  /** X23: `relock` chooses the XOs it needs afresh, instead of the versions recorded when it was first installed. */
  installPackage(ws: string, packageId: string, options: { readonly relock?: boolean } = {}): Promise<Result<Install>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/library/installs`,
      parseInstalled,
      this.json({ packageId, ...(options.relock === true ? { relock: true } : {}) }),
    );
  }
  /** X23: what installing it would bring with it, without installing anything. */
  planInstall(ws: string, packageId: string, options: { readonly relock?: boolean } = {}): Promise<Result<InstallPlanView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/library/installs/preview`,
      parseInstallPlan,
      this.json({ packageId, ...(options.relock === true ? { relock: true } : {}) }),
    );
  }
  /** X14: the starter XOs this workspace can add, with their review status. */
  listStarters(ws: string): Promise<Result<StarterList>> {
    return this.call('GET', `/workspaces/${enc(ws)}/library/starters`, parseStarters);
  }
  /** X14: put a starter into this workspace's registry (install it with `installPackage`). `id` is `<collection>/<name>`. */
  addStarter(ws: string, id: string): Promise<Result<{ packageId: string; alreadyInRegistry: boolean }>> {
    const [collection = '', name = ''] = id.split('/');
    return this.call('POST', `/workspaces/${enc(ws)}/library/starters/${enc(collection)}/${enc(name)}`, parseStarterAdded, this.json({}));
  }
  uninstallPackage(ws: string, name: string, version: string): Promise<Result<{ uninstalled: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/library/installs/${enc(name)}/${enc(version)}`, (b) => ({
      uninstalled: String((b as { uninstalled?: unknown })?.uninstalled ?? `${name}@${version}`),
    }));
  }

  // ---- sources: link import
  importSourceFromUrl(ws: string, url: string, filename?: string): Promise<Result<Source>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/sources/import`,
      (b) => parseSource(b),
      this.json({ url, ...(filename !== undefined ? { filename } : {}) }),
    );
  }

  // ---- chat: the intelligence conversation (persisted, private to the caller). XO works out whether a message is an
  // ASK, DECIDE, DO or LEARN; the person never picks a mode.
  listChats(ws: string): Promise<Result<ChatSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/intelligence/conversations`, parseChatList);
  }
  createChat(ws: string, title?: string): Promise<Result<ChatSummary>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/intelligence/conversations`,
      parseChatSummaryBody,
      this.json(title !== undefined ? { title } : {}),
    );
  }
  getChat(ws: string, threadId: string): Promise<Result<ChatThreadFull>> {
    return this.call('GET', `/workspaces/${enc(ws)}/intelligence/conversations/${enc(threadId)}`, parseChatThread);
  }
  deleteChat(ws: string, threadId: string): Promise<Result<{ deleted: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/intelligence/conversations/${enc(threadId)}`, (b) => ({
      deleted: String((b as { deleted?: unknown })?.deleted ?? threadId),
    }));
  }
  sendChatMessage(ws: string, threadId: string, content: string, attach: readonly string[] = []): Promise<Result<ChatReply>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/intelligence/conversations/${enc(threadId)}/turns`,
      parseChatReply,
      this.json({ message: content, ...(attach.length > 0 ? { attach } : {}) }),
    );
  }
  /**
   * S1-3b — the Ask box: free text plus where the person is, one typed answer back. It starts, approves and changes nothing; a
   * "start" answer is a prepared start that Studio confirms through the normal gated routes. With `conversationId` (the caller's own),
   * an answer is saved in that conversation exactly like a chat turn.
   */
  ask(
    ws: string,
    text: string,
    context: AskContext,
    options: { readonly conversationId?: string; readonly attach?: readonly string[]; readonly documents?: readonly string[] } = {},
  ): Promise<Result<AskAnswer>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ask`,
      parseAskReply,
      this.json({
        text,
        context,
        ...(options.conversationId !== undefined ? { conversationId: options.conversationId } : {}),
        ...(options.attach !== undefined && options.attach.length > 0 ? { attach: options.attach } : {}),
        ...(options.documents !== undefined && options.documents.length > 0 ? { documents: options.documents } : {}),
      }),
    );
  }
  /** Rate an answer. Filed for review; it does not change any answer. */
  rateChatMessage(
    ws: string,
    threadId: string,
    messageId: string,
    rating: 'helpful' | 'unhelpful',
    comment?: string,
  ): Promise<Result<{ eventId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/intelligence/conversations/${enc(threadId)}/messages/${enc(messageId)}/feedback`,
      (b) => ({ eventId: str((b as { eventId?: unknown })?.eventId, 'eventId') }),
      this.json({ rating, ...(comment !== undefined && comment.trim() !== '' ? { comment } : {}) }),
    );
  }

  // ---- workflow drafts (saved graphs). Saving, validating and running a supported draft are real; the platform decides what is runnable.
  listDrafts(ws: string): Promise<Result<WorkflowDraftSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-definitions`, parseDraftList);
  }
  getDraft(ws: string, definitionId: string): Promise<Result<WorkflowDraft>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-definitions/${enc(definitionId)}`, parseDraft);
  }
  createDraft(
    ws: string,
    draft: { name: string; nodes: readonly DraftNode[]; edges: readonly DraftEdge[] },
  ): Promise<Result<WorkflowDraft>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-definitions`, parseDraft, this.json(draft));
  }
  /** `expectedRevision` is the revision the editor loaded; a newer saved draft is refused with a `stale_revision` problem and kept. */
  saveDraft(
    ws: string,
    definitionId: string,
    draft: { name: string; nodes: readonly DraftNode[]; edges: readonly DraftEdge[]; expectedRevision: number },
  ): Promise<Result<WorkflowDraft>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/workflow-definitions/${enc(definitionId)}`, parseDraft, this.json(draft));
  }
  deleteDraft(ws: string, definitionId: string): Promise<Result<{ deleted: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/workflow-definitions/${enc(definitionId)}`, (b) => ({
      deleted: String((b as { deleted?: unknown })?.deleted ?? definitionId),
    }));
  }
  validateDraft(
    ws: string,
    draft: { name: string; nodes: readonly DraftNode[]; edges: readonly DraftEdge[] },
  ): Promise<Result<DraftAnalysis>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-definitions/validate`, (b) => parseAnalysis(b), this.json(draft));
  }

  /** Which node kinds (and variants) the platform can run, with the reason for each it cannot. The editor offers only what is supported. */
  getNodeKinds(ws: string): Promise<Result<NodeKindSupport[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-definitions/node-kinds`, parseNodeKinds);
  }
  // ---- saved test cases (per capability). Pass/fail is the platform's verdict on a real, approval-gated execution.
  private casesPath(ws: string, compilationId: string, capabilityId: string): string {
    return `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/capabilities/${enc(capabilityId)}`;
  }
  listTestCases(ws: string, compilationId: string, capabilityId: string): Promise<Result<TestCase[]>> {
    return this.call('GET', `${this.casesPath(ws, compilationId, capabilityId)}/test-cases`, parseTestCaseList);
  }
  createTestCase(ws: string, compilationId: string, capabilityId: string, draft: TestCaseDraft): Promise<Result<TestCase>> {
    return this.call('POST', `${this.casesPath(ws, compilationId, capabilityId)}/test-cases`, (b) => parseTestCase(b), this.json(draft));
  }
  /** `expectedRevision` is the revision the form loaded; a newer saved case is refused (stale_revision) and kept. */
  updateTestCase(
    ws: string,
    compilationId: string,
    capabilityId: string,
    caseId: string,
    draft: TestCaseDraft & { expectedRevision: number },
  ): Promise<Result<TestCase>> {
    return this.call(
      'PUT',
      `${this.casesPath(ws, compilationId, capabilityId)}/test-cases/${enc(caseId)}`,
      (b) => parseTestCase(b),
      this.json(draft),
    );
  }
  deleteTestCase(ws: string, compilationId: string, capabilityId: string, caseId: string): Promise<Result<{ deleted: boolean }>> {
    return this.call('DELETE', `${this.casesPath(ws, compilationId, capabilityId)}/test-cases/${enc(caseId)}`, (b) => ({
      deleted: (b as { deleted?: unknown })?.deleted === true,
    }));
  }
  runTestCase(ws: string, compilationId: string, capabilityId: string, caseId: string): Promise<Result<TestCaseRun>> {
    return this.call('POST', `${this.casesPath(ws, compilationId, capabilityId)}/test-cases/${enc(caseId)}/runs`, (b) =>
      parseTestCaseRun(b),
    );
  }
  /** Runs every saved case of the capability, or just `caseIds`. Sequential real executions. */
  runTestCases(ws: string, compilationId: string, capabilityId: string, caseIds?: readonly string[]): Promise<Result<TestCaseBatch>> {
    return this.call(
      'POST',
      `${this.casesPath(ws, compilationId, capabilityId)}/test-case-runs`,
      parseTestCaseBatch,
      caseIds !== undefined ? this.json({ caseIds }) : undefined,
    );
  }
  testCaseHistory(ws: string, compilationId: string, capabilityId: string, caseId: string): Promise<Result<TestCaseRun[]>> {
    return this.call('GET', `${this.casesPath(ws, compilationId, capabilityId)}/test-cases/${enc(caseId)}/runs`, parseTestCaseHistory);
  }

  // ---- capability preview (no execution, no record, no approval). A Test Run is the ordinary createExecution above.
  previewCapability(ws: string, compilationId: string, capabilityId: string, input: unknown): Promise<Result<CapabilityPreview>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/capabilities/${enc(capabilityId)}/preview`,
      parseCapabilityPreview,
      this.json({ input }),
    );
  }

  // ---- sources (context)
  listSources(ws: string): Promise<Result<Source[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/sources`, parseSourceList);
  }
  async uploadSource(ws: string, file: File, onProgress?: (sentBytes: number, totalBytes: number) => void): Promise<Result<Source>> {
    const buf = await readBytes(file);
    if (buf.byteLength > RESUMABLE_UPLOAD_THRESHOLD_BYTES) return this.uploadResumable(ws, file, buf, onProgress);
    const folder = folderOfFile(file);
    const where = `filename=${encodeURIComponent(file.name)}${folder !== undefined ? `&folder=${encodeURIComponent(folder)}` : ''}`;
    return this.call('POST', `/workspaces/${enc(ws)}/sources?${where}`, (b) => parseSource(b), {
      body: buf,
      ...(file.type.length > 0 ? { contentType: file.type } : {}),
    });
  }

  /**
   * UW-3 — chunked upload that resumes from the server's offset. A network failure or a server error waits and retries (asking the
   * server where it got to first, since a chunk may have arrived even though its response did not); a refusal (bad type, bad file,
   * checksum mismatch) stops at once. The file's SHA-256 is declared up front, so the server verifies what it assembled.
   */
  private async uploadResumable(
    ws: string,
    file: File,
    buffer: ArrayBuffer,
    onProgress?: (sentBytes: number, totalBytes: number) => void,
  ): Promise<Result<Source>> {
    const base = `/workspaces/${enc(ws)}/uploads`;
    const bytes = new Uint8Array(buffer);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
    const sha256 = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    const opened = await this.call('POST', base, parseUploadSession, {
      ...this.json({
        filename: file.name,
        size: bytes.byteLength,
        sha256,
        ...(file.type.length > 0 ? { mediaType: file.type } : {}),
        ...(folderOfFile(file) !== undefined ? { folder: folderOfFile(file) } : {}),
      }),
    });
    if (!opened.ok) return opened;
    const session = opened.value;
    let offset = session.offset;
    let attempts = 0;
    const transient = (kind: ProblemKind) => kind === 'network' || kind === 'server' || kind === 'unavailable';
    while (offset < bytes.byteLength) {
      const end = Math.min(offset + Math.min(UPLOAD_CHUNK_BYTES, session.maxChunkBytes), bytes.byteLength);
      const sent = await this.call('PUT', `${base}/${enc(session.uploadId)}?offset=${offset}`, parseUploadSession, {
        body: bytes.slice(offset, end),
        contentType: 'application/octet-stream',
      });
      if (sent.ok) {
        offset = sent.value.offset;
        attempts = 0;
        onProgress?.(offset, bytes.byteLength);
        continue;
      }
      const offsetMoved = sent.problem.status === 412;
      if (!offsetMoved && !transient(sent.problem.kind)) return sent;
      if (!offsetMoved && ++attempts >= UPLOAD_MAX_ATTEMPTS) return sent;
      if (!offsetMoved) await this.sleep(Math.min(30_000, 500 * 2 ** (attempts - 1)));
      const where = await this.call('GET', `${base}/${enc(session.uploadId)}`, parseUploadSession);
      if (where.ok) offset = where.value.offset;
      else if (!transient(where.problem.kind)) return where;
    }
    return this.call('POST', `${base}/${enc(session.uploadId)}/complete`, (b) => parseSource(b));
  }

  // ---- registry (read-only). The registry has no "list everything" route: it answers a search, or one package.
  searchRegistry(ws: string, query: string): Promise<Result<RegistryPackage[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/registry/search?q=${encodeURIComponent(query)}`, parseRegistrySearch);
  }
  inspectPackage(ws: string, packageId: string): Promise<Result<{ record: RegistryPackage; runs: BenchmarkRun[] }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/registry/packages/${enc(packageId)}/inspect`, parseRegistryInspect);
  }

  // ---- compilation (analysis)
  compileSource(ws: string, sourceId: string): Promise<Result<Compilation>> {
    return this.call('POST', `/workspaces/${enc(ws)}/sources/${enc(sourceId)}/compile`, (b) => parseCompilation(b));
  }
  /** X21: a compilation's signed record, checked by the server against its keyring and what is stored now. */
  getAttestation(ws: string, compilationId: string): Promise<Result<AttestationView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/attestation`, parseAttestationView);
  }
  listCompilations(ws: string): Promise<Result<Compilation[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/compilations`, parseCompilationList);
  }
  getCapabilities(ws: string, compilationId: string): Promise<Result<Capability[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/capabilities`, parseCapabilityList);
  }

  // ---- approval + execution
  async approveCapability(ws: string, compilationId: string, capabilityId: string): Promise<Result<{ approvedAt: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/capabilities/${enc(capabilityId)}/approve`, (b) => {
      const o = b as { approvedAt?: unknown; status?: unknown };
      if (o?.status !== 'approved' || typeof o.approvedAt !== 'string') throw new WireParseError('approval', 'approved record');
      return { approvedAt: o.approvedAt };
    });
  }
  createExecution(ws: string, compilationId: string, capabilityId: string, input: Record<string, unknown>): Promise<Result<Execution>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/executions`,
      (b) => parseExecution(b),
      this.json({ compilationId, capabilityId, input }),
    );
  }
  listExecutions(ws: string): Promise<Result<Execution[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/executions`, parseExecutionList);
  }
  resolveHumanTask(ws: string, executionId: string, decision: 'approve' | 'reject', note?: string): Promise<Result<Execution>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/executions/${enc(executionId)}/resolve`,
      (b) => parseExecution(b),
      this.json({ decision, ...(note !== undefined ? { data: { note } } : {}) }),
    );
  }

  // ---- workflows
  listWorkflows(ws: string): Promise<Result<Workflow[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflows`, parseWorkflowList);
  }
  // ---- workflow controls (mode, triggers, limit, sign-off, pause). The platform decides; these just ask.
  getWorkflowControls(ws: string): Promise<Result<WorkflowControls>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-controls`, parseWorkflowControls);
  }
  /**
   * PX-8: the pre-start proof for one workflow. Generates the workflow's definition (named explicitly, so no goal guessing)
   * and asks the platform for a readiness certificate; the platform recomputes everything and decides the status.
   */
  async certifyWorkflow(ws: string, compilationId: string, workflowId: string, goal: string): Promise<Result<ReadinessCertificateView>> {
    const gen = await this.call(
      'POST',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/generated-workflows`,
      parseGeneratedWorkflowReply,
      this.json({ goal: { text: goal }, workflowId }),
    );
    if (!gen.ok) return gen;
    if (gen.value.definitionId === undefined)
      return fail({ kind: 'rejected', message: gen.value.question ?? 'The goal did not select a workflow.' });
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(gen.value.definitionId)}/readiness`,
      (b) => parseReadinessCertificate(b),
      this.json({}),
    );
  }
  /**
   * ADR 0031 — starts a certified generated workflow on the Workflow IR runtime (the only path for definitions with
   * connector actions, waits, branches, undo steps, loops or extraction). The certificate is always required there.
   */
  startGeneratedRun(
    ws: string,
    definitionId: string,
    certificateId: string,
    input: Readonly<Record<string, unknown>> = {},
    idempotencyKey?: string,
  ): Promise<Result<GeneratedRunView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs`, (b) => parseGeneratedRun(b), {
      ...this.json({ input, certificateId }),
      ...(idempotencyKey !== undefined ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    });
  }
  listGeneratedRuns(ws: string, definitionId: string): Promise<Result<GeneratedRunView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs`, parseGeneratedRunList);
  }
  /** A reviewer's decision on a waiting step of a generated run; the platform signs it as theirs. */
  decideGeneratedApproval(
    ws: string,
    definitionId: string,
    runId: string,
    approvalId: string,
    action: 'approve' | 'reject',
    comment?: string,
  ): Promise<Result<GeneratedRunView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/approvals/${enc(approvalId)}`,
      (b) => parseGeneratedRun(b),
      this.json({ action, ...(comment !== undefined ? { comment } : {}) }),
    );
  }
  // ---- UW-12b (ADR 0047): the control surface. The platform decides every action again; Studio only shows and asks.
  /** Everything on the workflow runtime waiting for a person: batches to approve or start, steps to decide, calls to reconcile. */
  controlInbox(ws: string): Promise<Result<ControlInbox>> {
    return this.call('GET', `/workspaces/${enc(ws)}/control/inbox`, parseControlInbox);
  }
  /** UW-8: prepares a batch preview (author role). Nothing is sent; the same gates as a start apply. */
  prepareBatchPreview(
    ws: string,
    definitionId: string,
    certificateId: string,
    input: Readonly<Record<string, unknown>> = {},
    /** V1-1 (ADR 0049): build the items from this confirmed list or pairing. */
    items?: { readonly connectionId: string; readonly proposalId: string },
  ): Promise<Result<BatchPreviewView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/previews`,
      (b) => parseBatchPreview(b),
      this.json({ input, certificateId, ...(items !== undefined ? { items } : {}) }),
    );
  }
  /** V1-1: the confirmed lists and pairings a once-per-item workflow can take its items from. */
  itemSources(ws: string, definitionId: string): Promise<Result<ItemSourcesView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/item-sources`, (b) => parseItemSources(b));
  }
  /** One page of a preview, exceptions first (or only the exceptions). */
  getBatchPreview(
    ws: string,
    definitionId: string,
    previewId: string,
    q: { readonly page?: number; readonly exceptionsOnly?: boolean } = {},
  ): Promise<Result<BatchPreviewView>> {
    const params = new URLSearchParams();
    if (q.page !== undefined) params.set('page', String(q.page));
    if (q.exceptionsOnly === true) params.set('show', 'exceptions');
    const qs = params.toString();
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/previews/${enc(previewId)}${qs.length > 0 ? `?${qs}` : ''}`,
      (b) => parseBatchPreview(b),
    );
  }
  /** A reviewer approves the preview they were shown, named by its root; the platform refuses any other root. */
  approveBatchPreview(
    ws: string,
    definitionId: string,
    previewId: string,
    root: string,
    presignSteps: readonly string[] = [],
  ): Promise<Result<BatchPreviewView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/previews/${enc(previewId)}/approve`,
      (b) => parseBatchPreview(b),
      this.json(presignSteps.length > 0 ? { root, presignSteps } : { root }),
    );
  }
  // ---- UW-16c (ADR 0051): standing approvals. The platform decides every action again (role, recent sign-in, who proposed, the digest shown).
  /** Proposes a standing approval (author role). It prepares a sample of today's items; someone else approves it. */
  proposeStandingApproval(
    ws: string,
    body: {
      readonly definitionId: string;
      readonly certificateId: string;
      readonly items?: { readonly connectionId: string; readonly proposalId: string };
      readonly limits: {
        readonly maxItemsPerRun: number;
        readonly maxItemsPerPeriod: number;
        readonly maxRunsPerPeriod: number;
        readonly period: 'day' | 'week' | 'month';
        readonly maxExcludedRows?: number;
      };
      readonly mayVary?: readonly { readonly step: string; readonly argument: string }[];
      readonly presignSteps?: readonly string[];
      readonly triggers: readonly ('manual' | 'schedule')[];
      readonly expiresInDays?: number;
      readonly note?: string;
    },
  ): Promise<Result<StandingView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/standing-approvals`, (b) => parseStanding(b), this.json(body));
  }
  listStandingApprovals(ws: string): Promise<Result<StandingView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/standing-approvals`, parseStandingList);
  }
  getStandingApproval(ws: string, id: string): Promise<Result<StandingView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}`, (b) => parseStanding(b));
  }
  /** A reviewer approves the policy they were shown, named by its digest. */
  approveStandingApproval(ws: string, id: string, policyDigest: string): Promise<Result<StandingView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}/approve`,
      (b) => parseStanding(b),
      this.json({ policyDigest }),
    );
  }
  requestStandingChanges(ws: string, id: string, comment: string): Promise<Result<StandingView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}/request-changes`,
      (b) => parseStanding(b),
      this.json({ comment }),
    );
  }
  /** V12: the person who asked for changes (or an admin) takes the request back; the approval is open to decide again. */
  withdrawStandingChanges(ws: string, id: string): Promise<Result<{ status: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}/withdraw-changes`,
      (b) => ({ status: typeof (b as { status?: unknown })?.status === 'string' ? String((b as { status: string }).status) : 'proposed' }),
      this.json({}),
    );
  }
  revokeStandingApproval(ws: string, id: string, reason: string): Promise<Result<StandingView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}/revoke`, (b) => parseStanding(b), this.json({ reason }));
  }
  /** Starts a run under a standing approval; outside its bounds the platform prepares a batch preview instead (nothing is sent). */
  startUnderStanding(ws: string, id: string, idempotencyKey: string): Promise<Result<StandingStart>> {
    return this.call('POST', `/workspaces/${enc(ws)}/standing-approvals/${enc(id)}/runs`, parseStandingStart, {
      ...this.json({}),
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  // ---- UW-12b (ADR 0052): evidence, outputs, live inbox, delegation, request changes, run learning, workspace knowledge, stops
  runEvidence(ws: string, definitionId: string, runId: string, item?: number) {
    const q = item !== undefined ? `?item=${item}` : '';
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/evidence${q}`,
      parseRunEvidence,
    );
  }
  runOutputs(ws: string, definitionId: string, runId: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/outputs`, parseRunOutputs);
  }
  /** Waits (at most `waitSeconds`) until the inbox differs from `etag`. */
  inboxChanges(ws: string, etag: string | undefined, waitSeconds: number) {
    const q = new URLSearchParams({ wait: String(Math.max(0, Math.min(25, Math.floor(waitSeconds)))) });
    if (etag !== undefined) q.set('etag', etag);
    return this.call('GET', `/workspaces/${enc(ws)}/control/inbox/changes?${q.toString()}`, parseInboxChanges);
  }
  delegateStep(ws: string, definitionId: string, runId: string, approvalId: string, to: string, reason: string) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/approvals/${enc(approvalId)}/delegate`,
      (b) => b,
      this.json({ to, reason }),
    );
  }
  requestBatchChanges(ws: string, definitionId: string, previewId: string, comment: string) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/previews/${enc(previewId)}/request-changes`,
      (b) => b,
      this.json({ comment }),
    );
  }
  runObservations(ws: string, definitionId: string, runId: string) {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/observations`,
      parseObservations,
    );
  }
  recordRunCorrection(
    ws: string,
    definitionId: string,
    runId: string,
    body: { readonly item?: number; readonly field: string; readonly value: string | number | boolean; readonly reason: string },
  ) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/corrections`,
      (b) => b,
      this.json(body),
    );
  }
  proposeRunLearning(ws: string, definitionId: string, runId: string, observationIds: readonly string[]) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/learning-proposals`,
      (b) => parseChangeSet((b as { changeSet?: unknown }).changeSet),
      this.json({ observationIds }),
    );
  }
  xoKnowledgeState(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/state`, parseKnowledgeHead);
  }
  xoKnowledgeRecords(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/records`, parseKnowledgeRecords);
  }
  /** PX-4: installs a Domain Knowledge Pack (manage role); its manifest and digest are checked by the platform. */
  installKnowledgePack(ws: string, artifact: unknown): Promise<Result<void>> {
    return this.call('POST', `/workspaces/${enc(ws)}/knowledge/packs`, () => undefined, this.json(artifact));
  }
  xoKnowledgePacks(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/packs`, parseKnowledgePacks);
  }
  xoKnowledgeSearch(ws: string, q: string) {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/knowledge/search?${new URLSearchParams({ q, limit: '20' }).toString()}`,
      parseKnowledgeHits,
    );
  }
  xoKnowledgeConflicts(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/conflicts`, parseKnowledgeConflicts);
  }
  xoKnowledgeChangeSets(ws: string, status?: string) {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/knowledge/change-sets${status !== undefined ? `?status=${enc(status)}` : ''}`,
      parseChangeSets,
    );
  }
  xoKnowledgeChangeSetPreview(ws: string, changeSetId: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/change-sets/${enc(changeSetId)}/preview`, parseChangeSetPreview);
  }
  decideKnowledgeChangeSet(ws: string, changeSetId: string, action: 'approve' | 'reject', reason: string) {
    return this.call('POST', `/workspaces/${enc(ws)}/knowledge/change-sets/${enc(changeSetId)}/${action}`, (b) => b, this.json({ reason }));
  }
  xoKnowledgeStates(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/states`, parseKnowledgeStates);
  }
  proposeKnowledgeRollback(ws: string, toStateId: string, reason: string) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/knowledge/rollbacks`,
      (b) => parseChangeSet((b as { changeSet?: unknown }).changeSet),
      this.json({ toStateId, reason }),
    );
  }
  verifyKnowledgeState(ws: string, stateId: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/knowledge/states/${enc(stateId)}/verify`, parseVerify);
  }
  listEmergencyStops(ws: string) {
    return this.call('GET', `/workspaces/${enc(ws)}/emergency-stops`, parseEmergencyStops);
  }
  engageEmergencyStop(ws: string, scope: string, target: string, reason: string) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/emergency-stops`,
      (b) => parseStopList((b as { stops?: unknown }).stops),
      this.json({ scope, target, ...(reason.trim() !== '' ? { reason: reason.trim() } : {}) }),
    );
  }
  releaseEmergencyStop(ws: string, scope: string, target: string) {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/emergency-stops/release`,
      (b) => parseStopList((b as { stops?: unknown }).stops),
      this.json({ scope, target }),
    );
  }
  /** Revokes a batch approval that has not been used. */
  revokeBatchApproval(
    ws: string,
    definitionId: string,
    previewId: string,
    reason: string,
  ): Promise<Result<{ readonly previewId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/previews/${enc(previewId)}/approval/revoke`,
      (b) => ({ previewId: String((b as { previewId?: unknown }).previewId ?? previewId) }),
      this.json({ reason }),
    );
  }
  /** Starts an approved batch with the approved input. A repeat with the same approval returns the same run. */
  startApprovedBatch(ws: string, definitionId: string, certificateId: string, batchApprovalId: string): Promise<Result<GeneratedRunView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs`, (b) => parseGeneratedRun(b), {
      ...this.json({ certificateId, batchApprovalId }),
    });
  }
  /** Cancels a run, a whole batch or one item; the platform records it first and starts no call after it. */
  cancelGeneratedRun(ws: string, definitionId: string, runId: string, reason?: string): Promise<Result<GeneratedRunView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/cancel`,
      (b) => parseGeneratedRun(b),
      this.json(reason !== undefined ? { reason } : {}),
    );
  }
  /** A person records what happened to a call whose outcome is unknown. Nothing is sent again. */
  reconcileGeneratedEffect(
    ws: string,
    definitionId: string,
    runId: string,
    step: string,
    input: {
      readonly decision: 'confirmed_success' | 'confirmed_failure_no_effect' | 'unresolved';
      readonly reason: string;
      readonly evidenceExamined?: string;
    },
  ): Promise<Result<{ readonly runId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/effects/${enc(step)}/reconciliation`,
      (b) => ({ runId: String((b as { runId?: unknown }).runId ?? runId) }),
      this.json(input),
    );
  }
  /** S1-0: every run in the workspace, across workflows, newest first (Activity, and a workflow's latest run). */
  listWorkspaceRuns(ws: string, q: { readonly cursor?: string; readonly limit?: number } = {}): Promise<Result<WorkspaceRunPage>> {
    const params = new URLSearchParams();
    if (q.cursor !== undefined) params.set('cursor', q.cursor);
    if (q.limit !== undefined) params.set('limit', String(q.limit));
    const qs = params.toString();
    return this.call('GET', `/workspaces/${enc(ws)}/runs${qs.length > 0 ? `?${qs}` : ''}`, parseWorkspaceRunPage);
  }
  // ---- UW-2: Workflow entities (durable work items, linked to the conversation they were asked in) ----
  listWorkflowEntities(
    ws: string,
    q: { readonly cursor?: string; readonly limit?: number; readonly lifecycle?: WorkflowLifecycle; readonly archived?: boolean } = {},
  ): Promise<Result<WorkflowPage>> {
    const params = new URLSearchParams();
    if (q.cursor !== undefined) params.set('cursor', q.cursor);
    if (q.limit !== undefined) params.set('limit', String(q.limit));
    if (q.lifecycle !== undefined) params.set('lifecycle', q.lifecycle);
    if (q.archived === true) params.set('archived', 'true');
    const qs = params.toString();
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-entities${qs.length > 0 ? `?${qs}` : ''}`, parseWorkflowPage);
  }
  /** UW-12a: start a conversation with what XO found in the workspace's connected folders (the conversation is the caller's). */
  startDiscoveryConversation(ws: string): Promise<Result<ChatThreadFull>> {
    return this.call('POST', `/workspaces/${enc(ws)}/discovery/conversation`, parseChatThread, {
      body: JSON.stringify({}),
      contentType: 'application/json',
    });
  }
  /** UW-12a: confirm or reject what XO thinks a file or folder is. Goes through the source-connection API, never the conversation. */
  decideSourceRole(ws: string, connectionId: string, proposalId: string, decision: 'confirmed' | 'rejected'): Promise<Result<true>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/source-connections/${enc(connectionId)}/proposals/${enc(proposalId)}/decision`,
      () => true as const,
      { body: JSON.stringify({ decision }), contentType: 'application/json' },
    );
  }
  // ---- UW-12a: the workspace's source connections (docs/SOURCE_CONNECTIONS.md). The server decides every action again.
  browseLocalFolders(ws: string, path?: string): Promise<Result<LocalFolderListing>> {
    const q = path !== undefined ? `?path=${encodeURIComponent(path)}` : '';
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/local-folders${q}`, parseLocalFolders);
  }
  sourceConnectionOptions(ws: string): Promise<Result<SourceConnectionOptions>> {
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/options`, parseConnectionOptions);
  }
  listSourceConnections(ws: string): Promise<Result<SourceConnectionSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections`, parseConnectionList);
  }
  getSourceConnection(ws: string, id: string): Promise<Result<SourceConnectionDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/${enc(id)}`, (b) => parseConnectionAnswer(b).connection);
  }
  /** Connects a folder, a drive folder, or (agent_folder) a folder on another computer, which answers a one-time pairing code. */
  createSourceConnection(
    ws: string,
    body:
      | { readonly kind: 'local_folder'; readonly root: string }
      | { readonly kind: 'microsoft_drive' | 'google_drive'; readonly credentialId: string; readonly folder: string }
      | { readonly kind: 'agent_folder' }
      | {
          readonly kind: 'mailbox';
          readonly mailbox: {
            readonly protocol: MailProtocol;
            readonly credentialId: string;
            readonly address: string;
            readonly port?: number;
            readonly folders: readonly string[];
            readonly since: string;
          };
        }
      | {
          readonly kind: 'calendar';
          readonly calendar: {
            readonly protocol: CalendarProtocol;
            readonly credentialId: string;
            readonly address: string;
            readonly calendars: readonly string[];
            readonly since: string;
          };
        },
  ): Promise<Result<{ readonly connection: SourceConnectionDetail; readonly pairing?: Pairing }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/source-connections`, parseConnectionAnswer, this.json(body));
  }
  /** Sync now. For a folder on another computer this asks its agent, which syncs within about a minute. */
  syncSourceConnection(ws: string, id: string): Promise<Result<SourceConnectionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/source-connections/${enc(id)}/sync`,
      (b) => parseConnectionAnswer(b).connection,
      this.json({}),
    );
  }
  changeSourceConnection(ws: string, id: string, action: 'pause' | 'resume' | 'retire'): Promise<Result<SourceConnectionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/source-connections/${enc(id)}/${action}`,
      (b) => parseConnectionAnswer(b).connection,
      this.json({}),
    );
  }
  scheduleSourceConnection(
    ws: string,
    id: string,
    sync: { readonly mode: 'manual' } | { readonly mode: 'interval'; readonly everyMinutes: number },
  ): Promise<Result<SourceConnectionDetail>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/source-connections/${enc(id)}/schedule`,
      (b) => parseConnectionAnswer(b).connection,
      this.json({ sync }),
    );
  }
  /** A new pairing code for a folder on another computer; the agent paired before stops working at once. */
  pairSourceAgent(ws: string, id: string): Promise<Result<{ readonly connection: SourceConnectionDetail; readonly pairing?: Pairing }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/source-connections/${enc(id)}/agent/pair`, parseConnectionAnswer, this.json({}));
  }
  driveFolders(ws: string, provider: DriveProvider, credentialId: string, parent?: string): Promise<Result<DriveFolder[]>> {
    const q = new URLSearchParams({ provider, credentialId, ...(parent !== undefined ? { parent } : {}) });
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/drive-folders?${q.toString()}`, parseDriveFolders);
  }
  // ---- Phases 1.3–2.3: workflow extensions, their ledgers, cases, dashboards and suggestions ----

  /** Phase 2.1: candidates for a goal, from the installed packs (and a model, when the workspace allows one). */
  compose(ws: string, goal: string): Promise<Result<CompositionView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/compositions`, parseComposition, this.json({ goal }));
  }
  /** Phase 2.1: installs one candidate, pinned by its digest. */
  approveComposition(
    ws: string,
    compositionId: string,
    digest: string,
    acceptUnscored: boolean,
    acknowledgeWarnings = false,
  ): Promise<Result<string>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/compositions/${enc(compositionId)}/approve`,
      (b) => str(obj(obj(b, 'body')['extension'], 'extension')['extensionId'], 'extension.extensionId'),
      this.json({
        digest,
        ...(acceptUnscored ? { acceptUnscored: true } : {}),
        ...(acknowledgeWarnings ? { acknowledgeWarnings: true } : {}),
      }),
    );
  }
  // ---- ADR 0082: approvals and procedures XO constructs on the engine ----
  designWorkflow(ws: string, goal: string): Promise<Result<WorkflowDesignView[]>> {
    // the person's time zone, for schedules they state ("every Monday at 9")
    let timezone = 'UTC';
    try {
      timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      timezone = 'UTC';
    }
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-designs`, parseDesigns, this.json({ goal, timezone }));
  }
  approveDesign(ws: string, designId: string, digest: string, acknowledgeWarnings: boolean): Promise<Result<string>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-designs/${enc(designId)}/approve`,
      (b) => str(obj(obj(b, 'body')['workflow'], 'workflow')['workflowId'], 'workflow.workflowId'),
      this.json({ digest, ...(acknowledgeWarnings ? { acknowledgeWarnings: true } : {}) }),
    );
  }
  constructedWorkflows(ws: string): Promise<Result<ConstructedWorkflowView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows`, parseConstructedWorkflows);
  }
  runConstructed(ws: string, workflowId: string): Promise<Result<{ run?: ConstructedRunView; why?: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs`, parseConstructedRun, this.json({}));
  }
  constructedRun(ws: string, workflowId: string, runId: string): Promise<Result<{ run?: ConstructedRunView; why?: string }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}`, parseConstructedRun);
  }
  decideConstructed(
    ws: string,
    workflowId: string,
    runId: string,
    approvalId: string,
    action: 'approve' | 'reject',
    /** ADR 0097: the digest of what the person was shown; a decision on anything else is refused. */
    digest: string,
  ): Promise<Result<{ run?: ConstructedRunView; why?: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/approvals/${enc(approvalId)}`,
      parseConstructedRun,
      this.json({ action, digest }),
    );
  }
  /** ADR 0097: cancels a run of a workflow XO built, through the engine. */
  cancelConstructedRun(
    ws: string,
    workflowId: string,
    runId: string,
    reason?: string,
  ): Promise<Result<{ run?: ConstructedRunView; why?: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/cancel`,
      parseConstructedRun,
      this.json(reason !== undefined && reason.trim() !== '' ? { reason: reason.trim() } : {}),
    );
  }
  /** ADR 0097: runs again only what failed in a finished run, as a new run that waits for its own approval. */
  retryConstructedRun(ws: string, workflowId: string, runId: string): Promise<Result<{ run?: ConstructedRunView; why?: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/retry`,
      parseConstructedRun,
      this.json({}),
    );
  }
  // ---- ADR 0089: plans XO builds from a goal ----
  /** The same plan with other wording for its emails: a new design to review and approve. */
  reviseDesignWording(ws: string, designId: string, subject: string, body: string): Promise<Result<WorkflowDesignView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-designs/${enc(designId)}/wording`,
      (b) => parseDesign(obj(b, 'body')['design']),
      this.json({ subject, body }),
    );
  }
  /** G6: one design (with what it changed, when it is a changed version). */
  design(ws: string, designId: string): Promise<Result<WorkflowDesignView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-designs/${enc(designId)}`, (b) => parseDesign(obj(b, 'body')['design']));
  }
  /** G6: what can be changed in a plan design, field by field. */
  designEditor(ws: string, designId: string): Promise<Result<DesignEditorView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-designs/${enc(designId)}/editor`, parseDesignEditor);
  }
  /** G6: a change in words or from the editor: a new design to review and approve, with what it changed. */
  editDesign(
    ws: string,
    designId: string,
    change: { readonly instruction: string } | { readonly changes: readonly DesignChange[] },
  ): Promise<Result<WorkflowDesignView>> {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-designs/${enc(designId)}/edits`,
      (b) => parseDesign(obj(b, 'body')['design']),
      this.json({ ...change, timezone }),
    );
  }
  planRun(ws: string, workflowId: string, runId: string): Promise<Result<PlanRunView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/messages`, parsePlanRun);
  }
  /** The run's table as CSV text. */
  planReport(ws: string, workflowId: string, runId: string): Promise<Result<string>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/report`, (t) => String(t), {
      raw: true,
    });
  }
  planTriggers(ws: string, workflowId: string): Promise<Result<PlanTriggersView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/triggers`, parsePlanTriggers);
  }
  setPlanPaused(ws: string, workflowId: string, paused: boolean): Promise<Result<void>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/triggers`,
      () => undefined,
      this.json({ paused }),
    );
  }
  /** ADR 0095: proposals for XOs no installed one covers. */
  xoProposals(ws: string): Promise<Result<XoProposalView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-proposals`, parseXoProposals);
  }
  xoProposal(ws: string, id: string): Promise<Result<{ proposal: XoProposalView; knowledge: { claimId: string; text: string }[] }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-proposals/${enc(id)}`, parseXoProposalDetail);
  }
  /** One step on a proposal, by a person: the platform refuses any step that is not the next. */
  advanceXoProposal(ws: string, id: string, step: Readonly<Record<string, unknown>> & { to: string }): Promise<Result<XoProposalView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/xo-proposals/${enc(id)}/advance`,
      (b) => parseXoProposal(obj(b, 'body')['proposal']),
      this.json(step),
    );
  }
  /** ADR 0095: every run of a workflow built from a goal that waits for a person. */
  planWaiting(ws: string): Promise<Result<PlanWaitingView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-runs/waiting`, parsePlanWaiting);
  }
  /** V9: every approval the caller may decide now, with who has it and when it is due; theirs and the soonest first. */
  tasks(ws: string): Promise<Result<TaskView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/tasks`, parseTasks);
  }
  /** V7: every item a run set aside, grouped by why. */
  setAside(ws: string): Promise<Result<SetAsideView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/exceptions`, parseSetAside);
  }
  /** G10: the latest runs of every workflow built from a goal, newest first. */
  recentPlanRuns(ws: string): Promise<Result<RecentPlanRunView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-runs/recent`, parseRecentPlanRuns);
  }
  planRuns(ws: string, workflowId: string): Promise<Result<PlanRunListItem[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs`, parsePlanRuns);
  }
  destinations(ws: string): Promise<Result<DestinationView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/destinations`, parseDestinations);
  }
  addDestination(ws: string, name: string, kind: 'webhook' | 'chat', url: string): Promise<Result<void>> {
    return this.call('POST', `/workspaces/${enc(ws)}/destinations`, () => undefined, this.json({ name, kind, url }));
  }
  removeDestination(ws: string, destinationId: string): Promise<Result<void>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/destinations/${enc(destinationId)}`, () => undefined);
  }
  /** ADR 0092: what XO can do here, and the systems a manager declared. */
  capabilities(ws: string): Promise<Result<CapabilitiesView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/capabilities`, parseCapabilities);
  }
  /** C4: the named systems XO knows the API of. */
  recipes(ws: string): Promise<Result<RecipeList>> {
    return this.call('GET', `/workspaces/${enc(ws)}/integrations/recipes`, parseRecipes);
  }
  /** C4: a named system connected from its recipe: an ordinary integration, each operation still to be checked. */
  connectRecipe(
    ws: string,
    recipeId: string,
    body: {
      readonly credentials: Readonly<Record<string, string>>;
      readonly options: Readonly<Record<string, string>>;
      readonly take: readonly string[];
      readonly limits: Readonly<Record<string, { readonly maxAmount: number; readonly maxRunTotal: number }>>;
      readonly name?: string;
    },
  ): Promise<Result<RecipeConnected>> {
    return this.call('POST', `/workspaces/${enc(ws)}/integrations/recipes/${enc(recipeId)}`, parseRecipeConnected, this.json(body));
  }
  integrations(ws: string): Promise<Result<IntegrationView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/integrations`, parseIntegrations);
  }
  addIntegration(
    ws: string,
    i:
      | { name: string; system: string; url: string; auth: { kind: 'bearer' | 'header' | 'none'; header?: string }; key?: string }
      | { name: string; system: string; database: { engine: 'postgres' | 'sqlite'; connection: string } },
  ): Promise<Result<IntegrationView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/integrations`, (b) => parseIntegration(obj(b, 'body')['integration']), this.json(i));
  }
  /** C10: an OpenAPI document read into proposals (nothing is kept). */
  openApiProposals(ws: string, document: string): Promise<Result<OpenApiProposalsView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/integrations/openapi/proposals`, parseOpenApiProposals, this.json({ document }));
  }
  /** C10: the operations a manager takes become an integration (a recent sign-in); each is still checked before XO uses it. */
  importOpenApi(
    ws: string,
    i: { document: string; take: readonly string[]; name?: string; clientId?: string; key?: string },
  ): Promise<Result<IntegrationView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/integrations/openapi`,
      (b) => parseIntegration(obj(b, 'body')['integration']),
      this.json(i),
    );
  }
  removeIntegration(ws: string, integrationId: string): Promise<Result<void>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/integrations/${enc(integrationId)}`, () => undefined);
  }
  putIntegrationOperation(ws: string, integrationId: string, op: Readonly<Record<string, unknown>>): Promise<Result<void>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/integrations/${enc(integrationId)}/operations`, () => undefined, this.json(op));
  }
  removeIntegrationOperation(ws: string, integrationId: string, operationId: string): Promise<Result<void>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/integrations/${enc(integrationId)}/operations/${enc(operationId)}`, () => undefined);
  }
  checkIntegrationOperation(
    ws: string,
    integrationId: string,
    operationId: string,
    sample: Readonly<Record<string, string>>,
    confirm?: string,
  ): Promise<Result<CheckOutcome>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/integrations/${enc(integrationId)}/operations/${enc(operationId)}/verify`,
      parseCheck,
      this.json({ sample, ...(confirm !== undefined ? { confirm } : {}) }),
    );
  }
  /** ADR 0093: applications attached to this workspace. */
  applications(ws: string): Promise<Result<ApplicationView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/applications`, parseApplications);
  }
  attachApplication(
    ws: string,
    i: { url: string; auth: { kind: 'bearer' | 'header' | 'none'; header?: string }; key?: string },
  ): Promise<Result<{ application: ApplicationView; appKey: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/applications`, parseAttached, this.json(i));
  }
  syncApplication(ws: string, applicationId: string): Promise<Result<ApplicationView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/sync`, (b) =>
      parseApplication(obj(b, 'body')['application']),
    );
  }
  upgradeApplication(ws: string, applicationId: string, digest: string): Promise<Result<ApplicationView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/upgrade`,
      (b) => parseApplication(obj(b, 'body')['application']),
      this.json({ digest }),
    );
  }
  detachApplication(ws: string, applicationId: string): Promise<Result<void>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/applications/${enc(applicationId)}`, () => undefined);
  }
  /** ADR 0094: one application with the workflows each change touches and how its data maps onto the business's lists. */
  /** C9: accept or reject a contract the application defined itself, by the digest of the contract the manager saw. */
  reviewApplicationContract(
    ws: string,
    applicationId: string,
    name: string,
    decision: 'accept' | 'reject',
    digest: string,
  ): Promise<Result<ApplicationView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/contracts/${enc(name)}/review`,
      (b) => parseApplication(obj(b, 'body')['application']),
      this.json({ decision, digest }),
    );
  }
  /** C9: how often XO looks for changes in the application, 15 minutes to a day. */
  setApplicationSync(ws: string, applicationId: string, syncEveryMinutes: number): Promise<Result<ApplicationView>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/sync`,
      (b) => parseApplication(obj(b, 'body')['application']),
      this.json({ syncEveryMinutes }),
    );
  }
  applicationDetail(ws: string, applicationId: string): Promise<Result<{ application: ApplicationView; detail: ApplicationDetail }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/applications/${enc(applicationId)}`, (b) => {
      const a = obj(b, 'body')['application'];
      return { application: parseApplication(a), detail: parseApplicationDetail(a) };
    });
  }
  rotateApplicationKey(ws: string, applicationId: string): Promise<Result<string>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/key`,
      (b) => str(obj(b, 'body')['appKey'], 'appKey'),
      this.json({}),
    );
  }
  subscribeApplication(ws: string, applicationId: string, event: string, workflowId: string): Promise<Result<void>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/subscriptions`,
      () => undefined,
      this.json({ event, workflowId }),
    );
  }
  unsubscribeApplication(ws: string, applicationId: string, event: string, workflowId: string): Promise<Result<void>> {
    return this.call(
      'DELETE',
      `/workspaces/${enc(ws)}/applications/${enc(applicationId)}/subscriptions/${enc(event)}/${enc(workflowId)}`,
      () => undefined,
    );
  }
  /** ADR 0094: the installed XOs that decide or judge something here. */
  installedXos(ws: string): Promise<Result<InstalledXoView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xos`, parseInstalledXos);
  }
  tryDecisions(ws: string, decisions: readonly string[], facts: Readonly<Record<string, string>>): Promise<Result<DecisionTryView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/xos/decide`, parseDecisionTry, this.json({ decisions, facts }));
  }
  /** ADR 0094: the organisation's own rules. */
  policies(ws: string): Promise<Result<PolicyView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/organisation/policies`, parsePolicies);
  }
  /** RT8: decide past runs' rows again with today's rules (and a Library package, when given); every change. */
  whatIf(ws: string, opts: { packageId?: string; days?: number } = {}): Promise<Result<WhatIfView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/what-if`, parseWhatIf, this.json(opts));
  }
  /** V10: the rules in the order they apply in, with where two of them overlap. */
  rules(ws: string): Promise<Result<RulesView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/organisation/policies`, parseRules);
  }
  statePolicy(ws: string, p: Readonly<Record<string, unknown>>): Promise<Result<PolicyView[]>> {
    return this.call('POST', `/workspaces/${enc(ws)}/organisation/policies`, parsePolicies, this.json(p));
  }
  retirePolicy(ws: string, policyId: string): Promise<Result<PolicyView[]>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/organisation/policies/${enc(policyId)}`, parsePolicies);
  }
  /** ADR 0094: one kept version as its .xo bytes (base64), to download. */
  organisationSnapshotArchive(ws: string, version: string): Promise<Result<string>> {
    return this.call('GET', `/workspaces/${enc(ws)}/organisation/snapshots/${enc(version)}`, (b) =>
      str(obj(b, 'body')['archive'], 'archive'),
    );
  }
  importOrganisationSnapshot(ws: string, archive: string, publicKeyPem?: string): Promise<Result<ImportOutcomeView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/organisation/snapshots/import`,
      parseImportOutcome,
      this.json({ archive, ...(publicKeyPem !== undefined && publicKeyPem.trim() !== '' ? { publicKeyPem } : {}) }),
    );
  }
  /** ADR 0093: the organisation's kept versions. */
  organisationSnapshots(ws: string): Promise<Result<SnapshotView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/organisation/snapshots`, parseSnapshots);
  }
  takeOrganisationSnapshot(ws: string): Promise<Result<SnapshotView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/organisation/snapshots`,
      (b) => parseSnapshot(obj(b, 'body')['snapshot']),
      this.json({}),
    );
  }
  /** ADR 0091: how XO understands the organisation. */
  organisation(ws: string): Promise<Result<OrganisationView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/organisation`, parseOrganisation);
  }
  answerOrganisation(ws: string, answer: OrganisationAnswer): Promise<Result<OrganisationView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/organisation/answers`, parseOrganisation, this.json(answer));
  }
  forgetOrganisationStatement(ws: string, claimId: string): Promise<Result<OrganisationView>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/organisation/statements/${enc(claimId)}`, parseOrganisation);
  }
  guessOrganisationNames(ws: string): Promise<Result<OrganisationView & { readonly named: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/organisation/guesses`,
      (b) => ({
        ...parseOrganisation(b),
        named: typeof obj(b, 'body')['named'] === 'number' ? (obj(b, 'body')['named'] as number) : 0,
      }),
      this.json({}),
    );
  }
  planSending(ws: string, workflowId: string): Promise<Result<'on' | 'off'>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/sending`, (b) =>
      obj(obj(b, 'body')['sending'], 'sending')['state'] === 'on' ? 'on' : 'off',
    );
  }
  setPlanSending(ws: string, workflowId: string, state: 'on' | 'off', credentialId?: string): Promise<Result<void>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/sending`,
      () => undefined,
      this.json({ state, ...(credentialId !== undefined ? { credentialId } : {}) }),
    );
  }
  /** X8: what each XO decided on each row of a run, and the answers a correction may give instead. */
  runDecisions(
    ws: string,
    workflowId: string,
    runId: string,
    page: { from?: number; limit?: number } = {},
  ): Promise<Result<RunDecisionsView>> {
    const q = new URLSearchParams({ from: String(page.from ?? 0), limit: String(page.limit ?? 50) });
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/explain?${q.toString()}`,
      parseRunDecisions,
    );
  }
  /** X11/X8: override what an XO decided on a row; with an outcome, the correction its next version is proposed from. */
  overrideDecision(
    ws: string,
    workflowId: string,
    runId: string,
    row: number,
    correction: { outcome?: string; note?: string; use?: string } = {},
  ): Promise<Result<{ overridden: number; correction?: CorrectionMade }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/rows/${row}/override`,
      parseOverride,
      this.json(correction),
    );
  }
  /** X9: the answers a model drafted for a person to confirm, on each step of a run that needs one. */
  runDrafts(ws: string, workflowId: string, runId: string): Promise<Result<DraftedStep[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/drafts`, parseDrafts);
  }
  /** X9: change one drafted answer before confirming (the draft's own verdict, with no note, puts the draft back). */
  changeDraft(
    ws: string,
    workflowId: string,
    runId: string,
    use: string,
    row: number,
    change: { verdict: Verdict; note?: string },
  ): Promise<Result<void>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/runs/${enc(runId)}/drafts/${enc(use)}/rows/${row}`,
      () => undefined,
      this.json(change),
    );
  }
  /** X8: the next version of an installed XO, proposed from the corrections of the last `days`. */
  nextXoVersion(ws: string, name: string, days = 30): Promise<Result<{ version: string; days: number; proposals: NextVersionView[] }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/xo-quality/${enc(name)}/next-version?days=${days}`, parseNextVersions);
  }
  /** X8: the proposal as a draft of the next version (nothing installed changes). */
  draftNextXoVersion(ws: string, name: string, days = 30): Promise<Result<{ draftId: string; name: string; version: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/xo-quality/${enc(name)}/next-version/draft`,
      parseNextVersionDraft,
      this.json({ days }),
    );
  }
  constructedDecisions(ws: string, workflowId: string): Promise<Result<DecisionView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/constructed-workflows/${enc(workflowId)}/decisions`, parseRegister);
  }
  extensions(ws: string): Promise<Result<ExtensionView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions`, parseExtensions);
  }
  /** One extension: what it understood, its questions and its reconciliation (ADR 0079). */
  extensionDetail(ws: string, extensionId: string): Promise<Result<ExtensionDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}`, parseExtensionDetail);
  }
  /**
   * A document a workflow could not record or place: use its reading as it is (it is recorded and matched), or set it aside as not
   * part of this work. Answers with the workflow's detail as it now stands.
   */
  async decideWaitingDocument(
    ws: string,
    extensionId: string,
    sourceId: string,
    decision: 'accept_reading' | 'not_relevant',
  ): Promise<Result<ExtensionDetail>> {
    const r = await this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/waiting/${enc(sourceId)}`,
      () => undefined,
      this.json({ decision }),
    );
    return r.ok ? this.extensionDetail(ws, extensionId) : r;
  }
  /** One relationship's records: the workflow's first, or a further one's by its id (G16). */
  extensionResults(ws: string, extensionId: string, relationshipId?: string): Promise<Result<ResultView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/results`, (v) => parseResults(v, relationshipId));
  }
  rememberedLayouts(ws: string): Promise<Result<RememberedLayoutView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/understanding/layouts`, parseLayouts);
  }
  forgetLayout(ws: string, claimId: string, reason: string): Promise<Result<string>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/understanding/layouts/${enc(claimId)}/forget`,
      (b) => str(obj(b, 'body')['forgotten'], 'forgotten'),
      this.json({ reason }),
    );
  }
  answerQuestion(
    ws: string,
    extensionId: string,
    sourceId: string,
    answer:
      | {
          readonly decision: 'confirm';
          readonly schemaId: string;
          /** The person's own choice of columns: { table: { column: header } }. */
          readonly columnMaps?: Readonly<Record<string, Readonly<Record<string, string>>>>;
        }
      | { readonly decision: 'set_aside' },
  ): Promise<Result<ExtensionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/questions/${enc(sourceId)}`,
      parseExtensionDetail,
      this.json(answer),
    );
  }
  /** Confirms how two datasets relate: the workflow's first relationship, or a further one by its id (G16). */
  confirmRelationship(
    ws: string,
    extensionId: string,
    referenceColumn: string,
    reportedColumn: string,
    relationship?: string,
  ): Promise<Result<ExtensionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/relationship`,
      parseExtensionDetail,
      this.json({ decision: 'confirm', referenceColumn, reportedColumn, ...(relationship !== undefined ? { relationship } : {}) }),
    );
  }
  /** Marks a record that differs as disputed, with why; or clears a person's dispute (ADR 0083). */
  disputeRecord(
    ws: string,
    extensionId: string,
    decision: 'dispute' | 'clear',
    key: string,
    why: string,
    relationship?: string,
  ): Promise<Result<ExtensionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/disputes`,
      parseExtensionDetail,
      this.json({ decision, key, why, ...(relationship !== undefined ? { relationship } : {}) }),
    );
  }
  acceptTolerance(ws: string, extensionId: string, tolerance: number, relationship?: string): Promise<Result<ExtensionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/tolerance`,
      parseExtensionDetail,
      this.json({ decision: 'accept', tolerance, ...(relationship !== undefined ? { relationship } : {}) }),
    );
  }
  /** What a workflow's decisions cost and saved (ADR 0084); without an id, the whole workspace's. */
  workflowValue(ws: string, extensionId?: string): Promise<Result<ValueView>> {
    const path = extensionId === undefined ? `/workspaces/${enc(ws)}/value` : `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/value`;
    return this.call('GET', path, parseValue);
  }
  /** Before confirming: what the layout would decide for documents already placed, and which waiting ones it places (ADR 0084). */
  questionReplay(ws: string, extensionId: string, sourceId: string, schemaId: string): Promise<Result<ReplayView | undefined>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/questions/${enc(sourceId)}/replay?schemaId=${enc(schemaId)}`,
      parseReplay,
    );
  }
  /** Say a document was placed wrongly: XO asks about it again (ADR 0084). */
  reopenDocument(ws: string, extensionId: string, sourceId: string): Promise<Result<ExtensionDetail>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/documents/${enc(sourceId)}/reopen`,
      parseExtensionDetail,
      this.json({}),
    );
  }
  // ---- ADR 0088: the lifecycle of a workflow
  extensionLifecycle(ws: string, id: string): Promise<Result<LifecycleDetail>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(id)}/lifecycle`, parseLifecycleDetail);
  }
  extensionVersions(ws: string, id: string): Promise<Result<{ liveVersion: number | null; versions: VersionView[] }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(id)}/versions`, parseVersions);
  }
  extensionRuns(ws: string, id: string): Promise<Result<{ runs: RunView[]; running: string | null }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(id)}/runs`, parseRuns);
  }
  extensionDependencies(ws: string, id: string): Promise<Result<DependenciesView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extensions/${enc(id)}/dependencies`, parseDependencies);
  }
  editDraft(
    ws: string,
    id: string,
    change: { name?: string; goal?: string; note?: string },
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/extensions/${enc(id)}/draft`, parseLifecycleChange, this.json(change));
  }
  discardDraft(ws: string, id: string): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/extensions/${enc(id)}/draft`, parseLifecycleChange);
  }
  draftStep(
    ws: string,
    id: string,
    step: 'validate' | 'shadow' | 'approve' | 'publish',
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary; version?: number }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/extensions/${enc(id)}/draft/${step}`, parseLifecycleChange, this.json({}));
  }
  restoreVersion(
    ws: string,
    id: string,
    version: number,
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(id)}/versions/${version}/restore`,
      parseLifecycleChange,
      this.json({}),
    );
  }
  setWorkflowState(
    ws: string,
    id: string,
    action: 'pause' | 'resume' | 'archive' | 'restore',
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/extensions/${enc(id)}/${action}`, parseLifecycleChange, this.json({}));
  }
  setWorkflowPeople(
    ws: string,
    id: string,
    people: { owner?: string; editors?: readonly string[] },
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/extensions/${enc(id)}/people`, parseLifecycleChange, this.json(people));
  }
  cancelRun(ws: string, id: string, runId: string): Promise<Result<{ runId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(id)}/runs/${enc(runId)}/cancel`,
      (b) => ({ runId: str(obj(b, 'body')['runId'], 'runId') }),
      this.json({}),
    );
  }
  retryRun(ws: string, id: string, runId: string): Promise<Result<RunView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(id)}/runs/${enc(runId)}/retry`,
      (b) => parseRun(obj(b, 'body')['run']),
      this.json({}),
    );
  }
  duplicateWorkflow(
    ws: string,
    id: string,
    name: string,
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/extensions/${enc(id)}/duplicate`, parseLifecycleChange, this.json({ name }));
  }
  saveAsTemplate(ws: string, id: string, name: string, description?: string): Promise<Result<{ templateId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extensions/${enc(id)}/template`,
      (b) => ({ templateId: str(obj(obj(b, 'body')['template'], 'template')['templateId'], 'templateId') }),
      this.json({ name, ...(description !== undefined && description.trim() !== '' ? { description } : {}) }),
    );
  }
  workflowTemplates(ws: string): Promise<Result<TemplateView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/extension-templates`, parseTemplates);
  }
  useTemplate(
    ws: string,
    templateId: string,
    name?: string,
  ): Promise<Result<{ extensionId: string; name: string; lifecycle: LifecycleSummary }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/extension-templates/${enc(templateId)}/use`,
      parseLifecycleChange,
      this.json(name !== undefined && name.trim() !== '' ? { name } : {}),
    );
  }
  deleteTemplate(ws: string, templateId: string): Promise<Result<{ deleted: string }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/extension-templates/${enc(templateId)}`, (b) => ({
      deleted: str(obj(b, 'body')['deleted'], 'deleted'),
    }));
  }
  runExtension(ws: string, extensionId: string): Promise<Result<RunSummary>> {
    return this.call('POST', `/workspaces/${enc(ws)}/extensions/${enc(extensionId)}/run`, parseRunSummary, this.json({}));
  }
  ledgerDashboard(ws: string, ledgerId: string, role?: string): Promise<Result<DashboardView>> {
    const q = role !== undefined ? `?role=${enc(role)}` : '';
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/dashboard${q}`, parseDashboard);
  }
  askDashboard(ws: string, ledgerId: string, request: string): Promise<Result<number>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/dashboard/ask`,
      (b) => num(obj(b, 'body')['version'], 'version'),
      this.json({ request }),
    );
  }
  ledgerExceptions(ws: string, ledgerId: string): Promise<Result<ExceptionView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}`, parseExceptions);
  }
  acceptLedgerMatch(
    ws: string,
    ledgerId: string,
    receivedId: string,
    allocations: readonly { expectedId: string; amount: number }[],
  ): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/decisions`,
      () => undefined,
      this.json({ kind: 'match', receivedId, allocations, note: 'accepted XO’s suggestion' }),
    );
  }
  ledgerCases(ws: string, ledgerId: string): Promise<Result<CaseView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases`, parseCases);
  }
  /** The items behind a dashboard number, with their documents and words. */
  ledgerEvidence(ws: string, ledgerId: string, ids: readonly string[]): Promise<Result<EvidenceItem[]>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/evidence`,
      parseEvidence,
      this.json({ ids: ids.slice(0, 200) }),
    );
  }
  /** The follow-ups and whether chasers are sent. */
  /** Sets how a ledger follows up: who chasers go to for each party, what they say, and when. */
  setFollowUp(ws: string, ledgerId: string, followUp: FollowUpPolicy): Promise<Result<FollowUpPolicy>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/follow-up`,
      (b) => parseFollowUp(obj(b, 'body')['followUp']),
      this.json({ followUp }),
    );
  }
  caseBoard(ws: string, ledgerId: string): Promise<Result<CaseBoard>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases`, parseCaseBoard);
  }
  /** Sends the drafts a person approved; each is checked against the ledger first. */
  sendChasers(ws: string, ledgerId: string, drafts: readonly { caseId: string; draftId: string }[]): Promise<Result<SendOutcome[]>> {
    return this.call('POST', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/chasers/send`, parseSendOutcomes, this.json({ drafts }));
  }
  /** Switches chaser sending on (a manager, through a connection) or off (at once). */
  setChaserSending(ws: string, ledgerId: string, state: 'on' | 'off', credentialId?: string): Promise<Result<void>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/sending`,
      () => undefined,
      this.json({ state, ...(credentialId !== undefined ? { credentialId } : {}) }),
    );
  }
  draftChaser(ws: string, ledgerId: string, caseId: string): Promise<Result<ChaserDraft>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases/${enc(caseId)}/chasers`,
      parseChaserDraft,
      this.json({}),
    );
  }
  /** PX-4: proposes what a compiled document says as a knowledge change set, for a person to review; null: nothing new. */
  proposeKnowledgeFromCompilation(ws: string, compilationId: string): Promise<Result<{ changeSetId: string | null; operations: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/knowledge-change-sets`,
      (b) => {
        const cs = obj(b, 'body')['changeSet'];
        if (cs === null || cs === undefined) return { changeSetId: null, operations: 0 };
        const c = obj(cs, 'changeSet');
        return {
          changeSetId: str(c['changeSetId'], 'changeSetId'),
          operations: Array.isArray(c['operations']) ? c['operations'].length : 0,
        };
      },
      this.json({}),
    );
  }
  /** UW-4c: the workspace's model reads a document for facts, each quoting its page; kept ones are proposed for review. */
  deriveKnowledge(ws: string, sourceId: string): Promise<Result<{ changeSetId: string | null; proposed: number; refused: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/sources/${enc(sourceId)}/knowledge-derivations`,
      (b) => {
        const o = obj(b, 'body');
        const cs = o['changeSet'];
        return {
          changeSetId: cs === null || cs === undefined ? null : str(obj(cs, 'changeSet')['changeSetId'], 'changeSetId'),
          proposed: num(o['proposed'] ?? 0, 'proposed'),
          refused: Array.isArray(o['refused']) ? o['refused'].length : 0,
        };
      },
      this.json({}),
    );
  }
  /** What a goal needs, and the means this workspace has for each (ADR 0092); nothing is built. */
  goalNeeds(ws: string, goal: string): Promise<Result<GoalNeedsView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/capabilities/discover`, parseGoalNeeds, this.json({ goal }));
  }
  /** UW-9: what can be connected here, and exactly which permissions each capability asks the provider for. */
  oauthProviders(ws: string): Promise<Result<OAuthProviderScopes[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials/providers`, parseOAuthProviders);
  }
  /** Phase 1.2: the workspace's document schemas, the latest version of each. */
  documentSchemas(ws: string): Promise<Result<DocumentSchemaSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/document-schemas`, parseDocumentSchemas);
  }
  /** The fields XO read out of a document, the latest reading per schema. */
  fieldReadings(ws: string, sourceId: string): Promise<Result<FieldReadingView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/sources/${enc(sourceId)}/field-readings`, parseFieldReadings);
  }
  /** Reads a document against a schema (author role); what was not read says why. */
  readFields(ws: string, sourceId: string, schemaId: string): Promise<Result<void>> {
    return this.call('POST', `/workspaces/${enc(ws)}/sources/${enc(sourceId)}/field-readings`, () => undefined, this.json({ schemaId }));
  }
  /** PX-3: what is still open in a compilation (unread pages, sentences not read as rules, conflicts, items to look at). */
  completeness(ws: string, compilationId: string): Promise<Result<CompletenessView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/completeness`, parseCompleteness);
  }
  /** PX-2: the quality of each source a compilation read, for a start; findings a waiver does not cover are listed. */
  sourceQuality(ws: string, compilationId: string): Promise<Result<SourceQualityView>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/source-quality?purpose=readiness`,
      parseSourceQuality,
    );
  }
  /** PX-2: a reviewer relies on a source version anyway, naming the findings and why (reviewer role). */
  waiveSourceFindings(
    ws: string,
    compilationId: string,
    digestSha256: string,
    findings: readonly string[],
    reason: string,
  ): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/waivers`,
      () => undefined,
      this.json({ digestSha256, findings, reason, scope: ['readiness'] }),
    );
  }
  /** PX-3: a reviewer's ruling on one review item (reviewer role); a conflict needs which side prevails and why. */
  recordRuling(ws: string, compilationId: string, reviewItemId: string, decision: RulingDecision): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/rulings`,
      () => undefined,
      this.json({ reviewItemId, decision }),
    );
  }
  /** UW-15: whether the data a compilation read has changed shape since (a column gone, renamed or of another kind). */
  dataDrift(ws: string, compilationId: string): Promise<Result<DataDriftView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/compilations/${enc(compilationId)}/data-drift`, parseDataDrift);
  }
  /** G-5: the processes XO read from this workspace's documents, and the automation candidates ranked from them. */
  businessMap(ws: string): Promise<Result<BusinessMapView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/business-map`, parseBusinessMap);
  }
  /**
   * Composes a candidate through the one compose path: a workflow definition (or the one question the platform asks), or, for a
   * `decisions` candidate, a shadow decision run over its table (columns may override which column gives each fact; null: none).
   */
  composeCandidate(ws: string, candidateId: string, columns?: Readonly<Record<string, string | null>>): Promise<Result<ComposedCandidate>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/business-map/candidates/${enc(candidateId)}/compose`,
      parseComposedCandidate,
      this.json(columns !== undefined ? { columns } : {}),
    );
  }
  decisionRun(ws: string, decisionRunId: string): Promise<Result<DecisionRunView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/decision-runs/${enc(decisionRunId)}`, parseDecisionRun);
  }
  /** Makes a generated definition one of the workspace's workflows (a draft a person goes on to set up). */
  workflowFromDefinition(ws: string, definitionId: string, name: string): Promise<Result<WorkflowDetailView | null>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-entities`, parseWorkflowReply, this.json({ definitionId, name }));
  }
  /** G-3b: the rule readings kept for this workspace (or one source), newest first. */
  ruleReadings(ws: string, sourceId?: string): Promise<Result<RuleReadingSummary[]>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/rule-readings${sourceId !== undefined ? `?sourceId=${enc(sourceId)}` : ''}`,
      parseRuleReadings,
    );
  }
  /** Reads a manual's rules with the workspace's governed model, as proposals for a person (needs model steps on). */
  readRules(ws: string, sourceId: string): Promise<Result<RuleReadingView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/rule-readings`, parseRuleReading, this.json({ sourceId }));
  }
  ruleReading(ws: string, readingId: string): Promise<Result<RuleReadingView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/rule-readings/${enc(readingId)}`, parseRuleReading);
  }
  /** Accepts, edits or rejects a reading's open sentences; an edit is checked like a model's proposal and may be refused. */
  decideRuleReading(
    ws: string,
    readingId: string,
    decisions: readonly (
      | { sentence: string; action: 'accept' }
      | { sentence: string; action: 'reject'; note?: string }
      | { sentence: string; action: 'edit'; proposal: ClauseProposalView }
    )[],
  ): Promise<Result<ReturnType<typeof parseRuleReadingDecided>>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/rule-readings/${enc(readingId)}/decisions`,
      parseRuleReadingDecided,
      this.json({ decisions }),
    );
  }
  /** G-8b: the workspace's shadow matching runs, newest first, each with what is still open. */
  matchingRuns(ws: string): Promise<Result<MatchingRunSummary[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/matching-runs`, parseMatchingRuns);
  }
  matchingRun(ws: string, runId: string): Promise<Result<MatchingRunView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/matching-runs/${enc(runId)}`, parseMatchingRun);
  }
  /** G-8: decides each received row of a CSV against the expected rows of another by a reviewed reading's tree, in shadow. */
  startMatchingRun(
    ws: string,
    run: {
      readingId: string;
      expected: { sourceId: string; columns: Record<'id' | 'reference' | 'party' | 'amount' | 'dueDate', string> };
      received: { sourceId: string; columns: Record<'id' | 'date' | 'amount' | 'text', string> };
      labels?: { sourceId: string; columns: Record<'receivedId' | 'expectedId' | 'outcome', string> };
      inputs: Record<string, string>;
      aliases?: Record<string, readonly string[]>;
    },
  ): Promise<Result<MatchingRunView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/matching-runs`, parseMatchingRun, this.json(run));
  }
  /** A person resolves one exception: settle it against an expected row, return it to the sender, or leave it open with a note. */
  resolveMatchingException(
    ws: string,
    runId: string,
    receivedId: string,
    resolution: { action: 'settle'; expectedId: string; note?: string } | { action: 'return' | 'leave'; note?: string },
  ): Promise<Result<{ openExceptions: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/matching-runs/${enc(runId)}/exceptions/${enc(receivedId)}/resolution`,
      (b) => ({ openExceptions: num(obj(b, 'body')['openExceptions'], 'openExceptions') }),
      this.json(resolution),
    );
  }
  /** A draft returning a row to its sender, for a person to read, edit and send themselves: nothing is sent. */
  matchingReturnDraft(
    ws: string,
    runId: string,
    receivedId: string,
  ): Promise<Result<{ to: string | null; subject: string; body: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/matching-runs/${enc(runId)}/exceptions/${enc(receivedId)}/return-draft`,
      (b) => {
        const d = obj(obj(b, 'body')['draft'], 'draft');
        return { to: typeof d['to'] === 'string' ? d['to'] : null, subject: str(d['subject'], 'subject'), body: str(d['body'], 'body') };
      },
      this.json({}),
    );
  }
  /** Opens a case for every party with overdue items not already in one, and adds new overdue items to a party's open case. */
  openCases(ws: string, ledgerId: string): Promise<Result<{ changes: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases/open`,
      (b) => ({ changes: num(obj(b, 'body')['changes'], 'changes') }),
      this.json({}),
    );
  }
  /** Reads the emails named and links each that answers a follow-up to its case (by the case's token or the thread). */
  linkReplies(
    ws: string,
    ledgerId: string,
    sourceIds: readonly string[],
  ): Promise<Result<{ linked: number; unlinked: number; notEmail: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/replies`,
      (b) => {
        const o = obj(b, 'body');
        return {
          linked: num(o['linked'], 'linked'),
          unlinked: Array.isArray(o['unlinked']) ? o['unlinked'].length : 0,
          notEmail: Array.isArray(o['notEmail']) ? o['notEmail'].length : 0,
        };
      },
      this.json({ sourceIds }),
    );
  }
  /** Runs the ledger's matching rules again (each rests on a reference a document quotes; none on an amount alone). */
  matchLedger(ws: string, ledgerId: string): Promise<Result<{ matched: number; exceptions: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/match`,
      (b) => {
        const o = obj(b, 'body');
        return { matched: num(o['matched'], 'matched'), exceptions: num(o['exceptions'], 'exceptions') };
      },
      this.json({}),
    );
  }
  /** A person's decision on a follow-up case (ADR 0071): resolve or reopen (with why), escalate, link a reply, report a wrong email. */
  decideCase(
    ws: string,
    ledgerId: string,
    caseId: string,
    decision:
      | { kind: 'resolve' | 'reopen'; why: string }
      | { kind: 'escalate'; why?: string; to?: string }
      | { kind: 'link_reply'; sourceId: string; intent: string; promisedDate?: string }
      | { kind: 'report_wrong_email'; draftId: string; why: string },
  ): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases/${enc(caseId)}/decisions`,
      () => undefined,
      this.json(decision),
    );
  }
  /** A chaser whose send was in doubt: a person checked the Sent folder and it was not sent (it can be approved again). */
  chaserNotSent(ws: string, ledgerId: string, caseId: string, draftId: string): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases/${enc(caseId)}/chasers/${enc(draftId)}/not-sent`,
      () => undefined,
      this.json({}),
    );
  }
  /** A chaser whose send was in doubt: a person found it in the Sent folder; its Message-ID links the replies to it. */
  chaserSent(ws: string, ledgerId: string, caseId: string, draftId: string, messageId: string): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/cases/${enc(caseId)}/chasers/${enc(draftId)}/sent`,
      () => undefined,
      this.json({ messageId }),
    );
  }
  ledgerMeasures(ws: string, ledgerId: string, from: string, asOf: string): Promise<Result<LedgerMeasuresView>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/measures?from=${enc(from)}&asOf=${enc(asOf)}`,
      parseLedgerMeasures,
    );
  }
  ledgerScorecard(ws: string, ledgerId: string, from: string, asOf: string): Promise<Result<ScorecardView>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/scorecard?from=${enc(from)}&asOf=${enc(asOf)}`,
      parseScorecard,
    );
  }
  /** E4: a desk's pilot record: the team's baseline, what people recorded, the survey. */
  pilot(ws: string, ledgerId: string): Promise<Result<PilotView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot`, parsePilot);
  }
  setPilotBaseline(ws: string, ledgerId: string, baseline: Record<string, unknown>): Promise<Result<PilotView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/baseline`, parsePilot, this.json(baseline));
  }
  recordPilotEntry(ws: string, ledgerId: string, entry: Record<string, unknown>): Promise<Result<PilotView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/entries`,
      (b) => parsePilot((b as { pilot?: unknown })?.pilot),
      this.json(entry),
    );
  }
  answerPilotSurvey(ws: string, ledgerId: string, score: number, comment?: string): Promise<Result<PilotView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/satisfaction`,
      parsePilot,
      this.json({ score, ...(comment !== undefined && comment.trim() !== '' ? { comment: comment.trim() } : {}) }),
    );
  }
  /** E4: the pilot report for a period; `record` keeps it, so a gate failing in two reports is counted. */
  pilotReport(
    ws: string,
    ledgerId: string,
    q: { from: string; asOf: string; dsoLedgerId?: string; heldLedgerId?: string },
    record = false,
  ): Promise<Result<PilotReportView>> {
    const p = new URLSearchParams({ from: q.from, asOf: q.asOf });
    if (q.dsoLedgerId !== undefined) p.set('dsoLedgerId', q.dsoLedgerId);
    if (q.heldLedgerId !== undefined) p.set('heldLedgerId', q.heldLedgerId);
    return this.call(
      record ? 'POST' : 'GET',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/report?${p.toString()}`,
      parsePilotReport,
      ...(record ? [this.json({})] : []),
    );
  }
  /** M8: the case study of a pilot for a period, with the return worked out on the assumptions given. */
  pilotCaseStudy(
    ws: string,
    ledgerId: string,
    q: { from: string; asOf: string; dsoLedgerId?: string; heldLedgerId?: string },
    a: ReturnAssumptionsInput,
  ): Promise<Result<CaseStudyView>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/case-study?${caseStudyQuery(q, a).toString()}`,
      parseCaseStudy,
    );
  }
  /** M8: the same case study as a Markdown file, to send or publish. */
  pilotCaseStudyMarkdown(
    ws: string,
    ledgerId: string,
    q: { from: string; asOf: string; dsoLedgerId?: string; heldLedgerId?: string },
    a: ReturnAssumptionsInput,
  ): Promise<Result<{ blob: Blob; filename?: string }>> {
    const p = caseStudyQuery(q, a);
    p.set('format', 'markdown');
    return this.callFile(`/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/case-study?${p.toString()}`);
  }
  /** M8: record the customer's consent to publish (a manager, signed in recently). */
  recordCaseStudyConsent(ws: string, ledgerId: string, consent: Record<string, unknown>): Promise<Result<PilotView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/case-study/consent`, parsePilot, this.json(consent));
  }
  withdrawCaseStudyConsent(ws: string, ledgerId: string): Promise<Result<PilotView>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/pilot/case-study/consent`, parsePilot);
  }
  dashboardVersions(ws: string, ledgerId: string): Promise<Result<DashboardVersionView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/dashboard/versions`, parseDashboardVersions);
  }
  restoreDashboard(ws: string, ledgerId: string, version: number): Promise<Result<{ version: number }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/dashboard/restore`,
      (b) => ({ version: num(obj(b, 'body')['version'], 'version') }),
      this.json({ version }),
    );
  }
  ledgerLog(ws: string, ledgerId: string): Promise<Result<LedgerLogEntry[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/events`, parseLedgerLog);
  }
  ledgerSuggestions(ws: string, ledgerId: string): Promise<Result<SuggestionView[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/suggestions`, parseSuggestions);
  }
  decideSuggestion(ws: string, ledgerId: string, suggestionId: string, decision: 'adopt' | 'dismiss' | 'reopen'): Promise<Result<void>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/ledgers/${enc(ledgerId)}/suggestions/${enc(suggestionId)}/decision`,
      () => undefined,
      this.json({ decision }),
    );
  }

  /** Phase 1.1: the workspace's accounts that can read a mailbox. */
  mailAccounts(ws: string): Promise<Result<MailAccount[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials`, parseMailAccounts);
  }
  /** Phase 1.1: saves a mailbox password (IMAP or POP3), sealed on the server, for reading mail only. */
  addMailPassword(
    ws: string,
    body: { readonly provider: 'imap' | 'pop3'; readonly username: string; readonly host: string; readonly password: string },
  ): Promise<Result<string>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/basic`,
      (b) => str(obj(obj(b, 'body')['credential'], 'credential')['credentialId'], 'credential.credentialId'),
      this.json({ ...body, capabilities: ['message.read'] }),
    );
  }
  /** Phase 1.1: an IMAP mailbox's folders, to choose which XO reads. */
  /** The organizations the person belongs to, with their role. */
  organizations(): Promise<Result<OrganizationSummary[]>> {
    return this.call('GET', '/organizations', parseOrganizations);
  }

  // ---- what a generated run proves, and what a workflow's runs teach (ADR 0048, ADR 0058, ADR 0044)
  explainRun(ws: string, definitionId: string, runId: string): Promise<Result<{ text: string }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/explain`, parseExplanation);
  }
  runManifest(ws: string, definitionId: string, runId: string): Promise<Result<RunManifestView>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/manifest`,
      parseRunManifest,
    );
  }
  replayRunCheck(ws: string, definitionId: string, runId: string): Promise<Result<RunReplayView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/replay`, parseRunReplay);
  }
  /** The run's signed audit bundle, as the platform produced it (audit role). */
  runAuditBundle(ws: string, definitionId: string, runId: string): Promise<Result<string>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/runs/${enc(runId)}/audit-bundle`,
      (b) => String(b),
      {
        raw: true,
      },
    );
  }
  workflowInsights(ws: string, definitionId: string): Promise<Result<InsightsView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/insights`, parseInsights);
  }
  proposeInsight(ws: string, definitionId: string, insightId: string): Promise<Result<{ changeSetId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/insights/${enc(insightId)}/propose`,
      parseProposedInsight,
      this.json({}),
    );
  }
  workflowExceptions(ws: string, definitionId: string): Promise<Result<ExceptionsView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/generated-workflows/${enc(definitionId)}/exceptions`, parseWorkflowExceptions);
  }

  // ---- documents: the bytes as given, and removing one
  downloadSource(ws: string, sourceId: string): Promise<Result<{ blob: Blob; filename?: string }>> {
    return this.callFile(`/workspaces/${enc(ws)}/sources/${enc(sourceId)}/content`);
  }
  /** Removes the document from the workspace (author role). What was learned from it stays until it is reviewed again. */
  removeSource(ws: string, sourceId: string): Promise<Result<void>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/sources/${enc(sourceId)}`, () => undefined);
  }

  // ---- a workspace's privacy and lifecycle (ADR 0037, ADR 0042, ADR 0036, S12)
  dataProtection(ws: string): Promise<Result<DataProtectionView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/data-protection`, parseDataProtection);
  }
  saveDataProtection(
    ws: string,
    next: {
      values: readonly { value: string; kind: KnownValueKind }[];
      protectColumns: readonly string[];
      ignoreColumns: readonly string[];
    },
    expectedRevision: number,
  ): Promise<Result<{ revision: number }>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/data-protection`, parseDataProtectionSaved, this.json({ ...next, expectedRevision }));
  }
  /** What the leak guard finds in a text, and the text as a hosted model would be allowed to see it. */
  scanForProtected(ws: string, text: string): Promise<Result<ProtectionScan>> {
    return this.call('POST', `/workspaces/${enc(ws)}/data-protection/scan`, parseProtectionScan, this.json({ text }));
  }
  retention(ws: string): Promise<Result<RetentionView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/retention`, parseRetention);
  }
  /** A dry run says what is past its limit now; otherwise it is removed now (recent sign-in). */
  sweepRetention(ws: string, dryRun: boolean): Promise<Result<SweepReport>> {
    return this.call('POST', `/workspaces/${enc(ws)}/retention/sweep`, parseSweep, this.json({ dryRun }));
  }
  recipientRules(ws: string): Promise<Result<RecipientRulesView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/email/recipient-rules`, parseRecipientRules);
  }
  saveRecipientRules(
    ws: string,
    rules: { addresses: readonly string[]; domains: readonly string[] },
    expectedRevision: number,
  ): Promise<Result<RecipientRulesView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/email/recipient-rules`, parseRecipientRules, this.json({ ...rules, expectedRevision }));
  }
  connectedAccounts(ws: string): Promise<Result<ConnectedAccount[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials`, parseConnectedAccounts);
  }
  /** Revokes at the provider when it allows, and destroys XO's copy always (manage role, recent sign-in). */
  revokeConnectedAccount(ws: string, credentialId: string): Promise<Result<{ account: ConnectedAccount; providerRevocation: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/credentials/${enc(credentialId)}/revoke`, parseRevokedAccount, this.json({}));
  }
  /** A new app password for an account connected with a user name and password. */
  rotateConnectedAccount(ws: string, credentialId: string, password: string): Promise<Result<ConnectedAccount>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/${enc(credentialId)}/rotate`,
      (b) => parseConnectedAccount(obj(b, 'body')['credential']),
      this.json({ password }),
    );
  }

  // ---- X4: hosted XO registries
  /** The organisation's own catalogue on this server: its address, who can read it, its tokens (owners and admins). */
  orgCatalogue(orgId: string): Promise<Result<OrgCatalogue>> {
    return this.call('GET', `/organizations/${enc(orgId)}/registry`, parseOrgCatalogue);
  }
  setOrgCatalogueVisibility(orgId: string, visibility: 'private' | 'public'): Promise<Result<OrgCatalogue>> {
    return this.call('PUT', `/organizations/${enc(orgId)}/registry`, parseOrgCatalogue, this.json({ visibility }));
  }
  makeRegistryToken(
    orgId: string,
    scope: 'read' | 'publish' | 'runner',
    label: string,
    publicKeyPem?: string,
  ): Promise<Result<{ token: RegistryToken; secret: string }>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/tokens`,
      parseMadeToken,
      this.json({ scope, label, ...(publicKeyPem !== undefined ? { publicKeyPem } : {}) }),
    );
  }
  revokeRegistryToken(orgId: string, tokenId: string): Promise<Result<unknown>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/registry/tokens/${enc(tokenId)}`, (b) => b);
  }
  hostedRegistries(ws: string): Promise<Result<HostedRegistry[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries`, parseHostedRegistries);
  }
  connectHostedRegistry(ws: string, url: string, token?: string): Promise<Result<HostedRegistry>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries`,
      parseHostedRegistry,
      this.json({ url, ...(token !== undefined && token !== '' ? { token } : {}) }),
    );
  }
  disconnectHostedRegistry(ws: string, registryId: string): Promise<Result<unknown>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}`, (b) => b);
  }
  hostedRegistryXos(ws: string, registryId: string, q?: string): Promise<Result<RemoteXo[]>> {
    const query = q !== undefined && q.trim() !== '' ? `?q=${encodeURIComponent(q.trim())}` : '';
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/packages${query}`, parseRemoteXos);
  }
  /** Brings an XO (and what it needs) into this workspace's registry; install it with `installPackage`. */
  fetchFromRegistry(ws: string, registryId: string, name: string, version: string): Promise<Result<Fetched>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/fetch`,
      parseFetched,
      this.json({ name, version }),
    );
  }
  publishToRegistry(ws: string, registryId: string, packageId: string): Promise<Result<{ alreadyPublished: boolean }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/publish`,
      (b) => ({ alreadyPublished: (b as { alreadyPublished?: unknown })?.alreadyPublished === true }),
      this.json({ packageId }),
    );
  }
  registryUpdates(ws: string, registryId: string): Promise<Result<RegistryUpdate[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/updates`, parseRegistryUpdates);
  }

  // ---- L6: the signers an organisation's catalogue vouches for
  catalogueSigners(orgId: string): Promise<Result<CatalogueSigners>> {
    return this.call('GET', `/organizations/${enc(orgId)}/registry/signers`, parseCatalogueSigners);
  }
  vouchForSigner(
    orgId: string,
    input: { readonly signerDid: string; readonly publicKeyPem: string; readonly comment?: string },
  ): Promise<Result<VouchedSignerView>> {
    return this.call('POST', `/organizations/${enc(orgId)}/registry/signers`, parseVouchedSigner, this.json(input));
  }
  revokeVouchedSigner(orgId: string, keyId: string, reason: RevocationReason, comment?: string): Promise<Result<VouchedSignerView>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/signers/${enc(keyId)}/revoke`,
      parseVouchedSigner,
      this.json({ reason, ...(comment !== undefined && comment !== '' ? { comment } : {}) }),
    );
  }
  setTrustListMaxAge(orgId: string, maxAgeHours: number): Promise<Result<{ readonly sequence: number; readonly maxAgeHours: number }>> {
    return this.call(
      'PUT',
      `/organizations/${enc(orgId)}/registry/signers/settings`,
      (b) => ({
        sequence: Number((b as { sequence?: unknown })?.sequence),
        maxAgeHours: Number((b as { maxAgeHours?: unknown })?.maxAgeHours),
      }),
      this.json({ maxAgeHours }),
    );
  }

  // ---- M10: partner agreements
  cataloguePartners(orgId: string): Promise<Result<PartnerAgreement[]>> {
    return this.call('GET', `/organizations/${enc(orgId)}/registry/partners`, parsePartnerAgreements);
  }
  offerPartnerAgreement(
    orgId: string,
    offer: { readonly partner: string; readonly commissionBps: number; readonly namespace: string; readonly months: number },
  ): Promise<Result<{ readonly agreement: PartnerAgreement; readonly code: string }>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/partners`,
      (b) => ({
        agreement: parsePartnerAgreement((b as { agreement?: unknown })?.agreement),
        code: String((b as { code?: unknown })?.code ?? ''),
      }),
      this.json(offer),
    );
  }
  endPartnerAgreement(orgId: string, agreementId: string, reason: string): Promise<Result<PartnerAgreement>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/partners/${enc(agreementId)}/end`,
      (b) => parsePartnerAgreement((b as { agreement?: unknown })?.agreement),
      this.json({ reason }),
    );
  }
  signedAgreements(ws: string): Promise<Result<SignedAgreement[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/partner-agreements`, parseSignedAgreements);
  }
  acceptPartnerAgreement(
    ws: string,
    input: { readonly url: string; readonly agreementId: string; readonly code: string; readonly signedBy: string },
  ): Promise<Result<SignedAgreement>> {
    return this.call('POST', `/workspaces/${enc(ws)}/hosted-registries/partner-agreements`, parseAccepted, this.json(input));
  }
  partnerOverview(ws: string, registryId: string): Promise<Result<PartnerOverview>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/partner`, parsePartnerOverview);
  }
  setPartnerLicense(
    ws: string,
    registryId: string,
    name: string,
    license: Parameters<XoClient['setXoLicense']>[2],
  ): Promise<Result<XoLicense>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/partner/licenses/${enc(name)}`,
      (b) => parseXoLicense((b as { license?: unknown })?.license),
      this.json(license),
    );
  }

  // ---- X20: mirrors, federation peers and conformance
  catalogueMirrors(orgId: string): Promise<Result<{ readonly mirrors: readonly CatalogueMirror[]; readonly peers: readonly string[] }>> {
    return this.call('GET', `/organizations/${enc(orgId)}/registry/mirrors`, parseMirrors);
  }
  addCatalogueMirror(orgId: string, url: string, token?: string): Promise<Result<CatalogueMirror>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/mirrors`,
      parseMirrorMade,
      this.json({ url, ...(token !== undefined && token !== '' ? { token } : {}) }),
    );
  }
  removeCatalogueMirror(orgId: string, mirrorId: string): Promise<Result<unknown>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/registry/mirrors/${enc(mirrorId)}`, (b) => b);
  }
  syncCatalogueMirror(orgId: string, mirrorId: string): Promise<Result<MirrorSync>> {
    return this.call('POST', `/organizations/${enc(orgId)}/registry/mirrors/${enc(mirrorId)}/sync`, (b) =>
      parseMirrorSync((b as { report?: unknown })?.report),
    );
  }
  setCataloguePeers(orgId: string, peers: readonly string[]): Promise<Result<readonly string[]>> {
    return this.call(
      'PUT',
      `/organizations/${enc(orgId)}/registry/peers`,
      (b) => ((b as { peers?: unknown })?.peers as string[] | undefined) ?? [],
      this.json({ peers }),
    );
  }
  /** Runs the Registry conformance suite (XO_PROTOCOL §8) against a connected catalogue. */
  checkRegistryConformance(ws: string, registryId: string): Promise<Result<ConformanceReport>> {
    return this.call('POST', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/conformance`, parseConformance);
  }

  // ---- X6: scores, challenges and independent re-runs
  /** The catalogue's score checks: tolerance, verified runners, challenges, challengers (owners and admins). */
  orgVerification(orgId: string): Promise<Result<OrgVerification>> {
    return this.call('GET', `/organizations/${enc(orgId)}/registry/verification`, parseOrgVerification);
  }
  setScoreTolerance(orgId: string, tolerancePoints: number): Promise<Result<unknown>> {
    return this.call('PUT', `/organizations/${enc(orgId)}/registry/verification`, (b) => b, this.json({ tolerancePoints }));
  }
  invalidateChallenge(orgId: string, challengeId: string, reason: string): Promise<Result<ChallengeView>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/challenges/${enc(challengeId)}/invalid`,
      (b) => parseChallenge((b as { challenge?: unknown })?.challenge),
      this.json({ reason }),
    );
  }
  /** This server's signing key: a catalogue's owners register it to make this server a verified runner. */
  signingKey(ws: string): Promise<Result<{ keyId: string; publicKeyPem: string }>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/signing-key`, (b) => {
      const o = b as { keyId?: unknown; publicKeyPem?: unknown };
      return { keyId: String(o?.keyId ?? ''), publicKeyPem: String(o?.publicKeyPem ?? '') };
    });
  }
  publishScore(ws: string, registryId: string, packageId: string): Promise<Result<ScoreSummary>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/scores`,
      (b) => parseScoreSummary((b as { score?: unknown })?.score, 'score'),
      this.json({ packageId }),
    );
  }
  remoteScores(ws: string, registryId: string, packageId: string): Promise<Result<RemoteScores>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/packages/${enc(packageId)}/scores`,
      parseRemoteScores,
    );
  }
  challengeScore(
    ws: string,
    registryId: string,
    challenge: {
      readonly packageId: string;
      readonly entryId: string;
      readonly taskSet: unknown;
      readonly methodology: string;
      readonly challenger?: string;
    },
  ): Promise<Result<ChallengeView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/challenges`,
      (b) => parseChallenge((b as { challenge?: unknown })?.challenge),
      this.json(challenge),
    );
  }
  registryChallenges(ws: string, registryId: string, state?: 'open'): Promise<Result<ChallengeView[]>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/challenges${state !== undefined ? `?state=${state}` : ''}`,
      parseChallenges,
    );
  }
  verifyChallenge(ws: string, registryId: string, challengeId: string): Promise<Result<VerificationJob>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/challenges/${enc(challengeId)}/verify`,
      parseVerification,
    );
  }
  verifications(ws: string): Promise<Result<VerificationJob[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/verifications`, parseVerifications);
  }

  // ---- X5: licenses and royalties
  /** What the organisation's catalogue sells, its orders, and what each contributor is owed (owners and admins). */
  catalogueSales(orgId: string, ledger?: 'test' | 'live'): Promise<Result<CatalogueSales>> {
    return this.call(
      'GET',
      `/organizations/${enc(orgId)}/registry/sales${ledger !== undefined ? `?ledger=${ledger}` : ''}`,
      parseCatalogueSales,
    );
  }
  setXoLicense(
    orgId: string,
    name: string,
    license: {
      readonly licenseType: LicenseType;
      readonly price?: Money;
      readonly maxSeats?: number;
      readonly terms: LicenseTerms;
      readonly royaltySplit: readonly RoyaltyShare[];
      readonly expectedRevision: number;
    },
  ): Promise<Result<XoLicense>> {
    return this.call(
      'PUT',
      `/organizations/${enc(orgId)}/registry/licenses/${enc(name)}`,
      (b) => parseXoLicense((b as { license?: unknown })?.license),
      this.json(license),
    );
  }
  endLicenseOrder(orgId: string, orderId: string, how: 'revoked' | 'refunded', reason: string): Promise<Result<{ note?: string }>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/registry/orders/${enc(orderId)}/end`,
      (b) => {
        const note = (b as { note?: unknown })?.note;
        return typeof note === 'string' ? { note } : {};
      },
      this.json({ how, reason }),
    );
  }
  recordPayout(
    orgId: string,
    payout: {
      readonly recipient: string;
      readonly amount: number;
      readonly currency: string;
      readonly reference: string;
      readonly ledger: 'test' | 'live';
    },
  ): Promise<Result<unknown>> {
    return this.call('POST', `/organizations/${enc(orgId)}/registry/payouts`, (b) => b, this.json(payout));
  }
  /** The licenses this workspace ordered from other registries. */
  workspaceLicenses(ws: string): Promise<Result<WorkspaceLicense[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/hosted-registries/licenses`, parseWorkspaceLicenses);
  }
  orderLicense(
    ws: string,
    registryId: string,
    order: { readonly name: string; readonly seats?: number; readonly licensee: string },
  ): Promise<Result<WorkspaceLicense>> {
    return this.call('POST', `/workspaces/${enc(ws)}/hosted-registries/${enc(registryId)}/licenses`, parseOrderedLicense, this.json(order));
  }
  checkLicense(ws: string, orderId: string): Promise<Result<WorkspaceLicense>> {
    return this.call('POST', `/workspaces/${enc(ws)}/hosted-registries/licenses/${enc(orderId)}/check`, parseOrderedLicense);
  }

  // ---- organisation admin (P-1, P-2, P-3, P-6, S4, S9)
  /** One organization: who is in it and with which role, and a deletion in its grace period. */
  organization(orgId: string): Promise<Result<OrgDetail>> {
    return this.call('GET', `/organizations/${enc(orgId)}`, parseOrgDetail);
  }
  /** A new organization, with the caller as its owner. */
  createOrganization(name: string): Promise<Result<OrganizationSummary>> {
    return this.call('POST', '/organizations', (b) => parseOrganizations({ organizations: [b] })[0]!, this.json({ name }));
  }
  addOrgMember(orgId: string, identityId: string, role: OrgRole): Promise<Result<unknown>> {
    return this.call('POST', `/organizations/${enc(orgId)}/members`, (b) => b, this.json({ identityId, role }));
  }
  setOrgMemberRole(orgId: string, identityId: string, role: OrgRole): Promise<Result<unknown>> {
    return this.call('PATCH', `/organizations/${enc(orgId)}/members/${enc(identityId)}`, (b) => b, this.json({ role }));
  }
  removeOrgMember(orgId: string, identityId: string): Promise<Result<{ fromWorkspaces: number }>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/members/${enc(identityId)}`, (b) => {
      const f = (b as { fromWorkspaces?: unknown } | undefined)?.fromWorkspaces;
      return { fromWorkspaces: Array.isArray(f) ? f.length : typeof f === 'number' ? f : 0 };
    });
  }
  orgWorkspaces(orgId: string): Promise<Result<OrgWorkspace[]>> {
    return this.call('GET', `/organizations/${enc(orgId)}/workspaces`, parseOrgWorkspaces);
  }
  orgAuditEvents(orgId: string): Promise<Result<AuditPage>> {
    return this.call('GET', `/organizations/${enc(orgId)}/audit/events`, parseAuditPage);
  }
  orgInvites(orgId: string): Promise<Result<OrgInvite[]>> {
    return this.call('GET', `/organizations/${enc(orgId)}/invites`, parseOrgInvites);
  }
  /** The code is in this answer only; XO keeps its digest. */
  createOrgInvite(orgId: string, role: OrgRole, email?: string): Promise<Result<CreatedInvite>> {
    return this.call(
      'POST',
      `/organizations/${enc(orgId)}/invites`,
      parseCreatedInvite,
      this.json({ role, ...(email !== undefined && email.trim() !== '' ? { email: email.trim() } : {}) }),
    );
  }
  revokeOrgInvite(orgId: string, inviteId: string): Promise<Result<void>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/invites/${enc(inviteId)}`, () => undefined);
  }
  acceptOrgInvite(code: string): Promise<Result<JoinedOrg>> {
    return this.call('POST', '/invites/accept', parseJoinedOrg, this.json({ code: code.trim() }));
  }
  plans(): Promise<Result<PlanCatalog>> {
    return this.call('GET', '/plans', parsePlanCatalog);
  }
  orgUsage(orgId: string): Promise<Result<OrgUsage>> {
    return this.call('GET', `/organizations/${enc(orgId)}/usage`, parseOrgUsage);
  }
  /** A9: the caller's daily brief here: their choice, and today's brief as it would be sent. */
  dailyBrief(ws: string): Promise<Result<DailyBriefView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/daily-brief`, parseDailyBrief);
  }
  setDailyBrief(ws: string, choice: { on: boolean; hour: number; timeZone: string }): Promise<Result<DailyBriefView>> {
    return this.call('PUT', `/workspaces/${enc(ws)}/daily-brief`, parseDailyBrief, this.json(choice));
  }
  /** A9: mail the caller their brief now, even an empty one. */
  sendDailyBrief(ws: string): Promise<Result<{ sent: boolean }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/daily-brief/send`,
      (v) => ({ sent: (v as { sent?: unknown }).sent === true }),
      this.json({}),
    );
  }
  /** U7: the organisation's bills (owners and admins). */
  orgInvoices(orgId: string): Promise<Result<InvoiceSummary[]>> {
    return this.call('GET', `/organizations/${enc(orgId)}/invoices`, parseInvoices);
  }
  /** U7: one bill as the platform renders it to read and print (HTML). */
  invoiceHtml(orgId: string, invoiceId: string): Promise<Result<string>> {
    return this.call('GET', `/organizations/${enc(orgId)}/invoices/${enc(invoiceId)}?format=html`, (t) => String(t), { raw: true });
  }
  changeOrgPlan(orgId: string, plan: string): Promise<Result<PlanChange>> {
    return this.call('POST', `/organizations/${enc(orgId)}/plan`, parsePlanChange, this.json({ plan }));
  }
  /** Everything the organization holds, as one JSON archive (owner, recent sign-in). Returned as text, to save as a file. */
  exportOrganization(orgId: string): Promise<Result<string>> {
    return this.call('POST', `/organizations/${enc(orgId)}/export`, (b) => String(b), { ...this.json({}), raw: true });
  }
  requestOrgDeletion(orgId: string, confirmName: string): Promise<Result<{ deletion: OrgDeletion; graceDays?: number }>> {
    return this.call('POST', `/organizations/${enc(orgId)}/deletion`, parseDeletionRequested, this.json({ confirmName }));
  }
  cancelOrgDeletion(orgId: string): Promise<Result<void>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/deletion`, () => undefined);
  }
  orgEncryption(orgId: string): Promise<Result<OrgEncryption>> {
    return this.call('GET', `/organizations/${enc(orgId)}/encryption`, parseOrgEncryption);
  }
  /** Installs (or restores) the organization's own 256-bit key; every workspace's data keys are wrapped under it. */
  installOrgKey(orgId: string, key: string): Promise<Result<{ keyId: string }>> {
    return this.call(
      'PUT',
      `/organizations/${enc(orgId)}/encryption/key`,
      (b) => ({ keyId: String((b as { keyId?: unknown }).keyId ?? '') }),
      this.json({ key }),
    );
  }
  revokeOrgKey(orgId: string, confirmName: string): Promise<Result<{ revokedAt: string }>> {
    return this.call(
      'DELETE',
      `/organizations/${enc(orgId)}/encryption/key`,
      (b) => ({ revokedAt: String((b as { revokedAt?: unknown }).revokedAt ?? '') }),
      this.json({ confirmName }),
    );
  }
  rotateOrgDataKeys(orgId: string): Promise<Result<KeyRotation>> {
    return this.call('POST', `/organizations/${enc(orgId)}/encryption/rotate`, parseKeyRotation, this.json({}));
  }
  samples(): Promise<Result<SampleOffer[]>> {
    return this.call('GET', '/samples', parseSamples);
  }
  /** Opens a sample as a new workspace of the organization (its made-up documents become ordinary sources). */
  startSampleWorkspace(orgId: string, sample: string): Promise<Result<{ workspaceId: string; name?: string; sources: number }>> {
    return this.call('POST', `/organizations/${enc(orgId)}/sample-workspaces`, parseSampleWorkspace, this.json({ sample }));
  }
  /** S9: erases the workspace now and answers with the signed certificate of deletion. */
  deleteWorkspace(ws: string, confirm: string): Promise<Result<{ deleted: string; certificate: DeletionCertificate }>> {
    return this.call('DELETE', `/workspaces/${enc(ws)}`, parseWorkspaceDeleted, this.json({ confirm }));
  }
  deletionCertificate(certificateId: string): Promise<Result<DeletionCertificate>> {
    return this.call('GET', `/deletion-certificates/${enc(certificateId)}`, (b) =>
      parseDeletionCertificate((b as { certificate?: unknown }).certificate),
    );
  }
  /** An organization's company domains (owners and admins). */
  companyDomains(orgId: string): Promise<Result<CompanyDomain[]>> {
    return this.call('GET', `/organizations/${enc(orgId)}/domains`, parseDomains);
  }
  claimCompanyDomain(orgId: string, domain: string): Promise<Result<CompanyDomain>> {
    return this.call('POST', `/organizations/${enc(orgId)}/domains`, parseDomainResult, this.json({ domain }));
  }
  verifyCompanyDomain(orgId: string, domain: string): Promise<Result<CompanyDomain>> {
    return this.call('POST', `/organizations/${enc(orgId)}/domains/${enc(domain)}/verify`, parseDomainResult, this.json({}));
  }
  releaseCompanyDomain(orgId: string, domain: string): Promise<Result<void>> {
    return this.call('DELETE', `/organizations/${enc(orgId)}/domains/${enc(domain)}`, () => undefined);
  }
  /** How to connect an address: the instance looks at the domain (and where its mail is delivered). */
  mailProvider(ws: string, address: string): Promise<Result<MailProviderSuggestion>> {
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/mail-provider?address=${enc(address)}`, parseMailProvider);
  }
  /** Tests a mailbox connection against its server: signs in and counts the last week's mail. */
  probeMailbox(ws: string, id: string): Promise<Result<MailboxProbe>> {
    return this.call('POST', `/workspaces/${enc(ws)}/source-connections/${enc(id)}/probe`, parseMailboxProbe, this.json({}));
  }
  mailFolders(ws: string, credentialId: string, port?: number): Promise<Result<string[]>> {
    const q = new URLSearchParams({ credentialId, ...(port !== undefined ? { port: String(port) } : {}) });
    return this.call('GET', `/workspaces/${enc(ws)}/source-connections/mail-folders?${q.toString()}`, parseMailFolders);
  }
  /** Phase 1.1: starts consent for reading a mailbox (read-only); the person finishes it at the provider. */
  startMailConsent(
    ws: string,
    provider: DriveProvider,
  ): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/oauth`,
      parseConsent,
      this.json({ provider, capabilities: ['mail.read'] }),
    );
  }
  /** K2: the workspace's sign-ins that can read a calendar. */
  calendarAccounts(ws: string): Promise<Result<CalendarAccount[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials`, parseCalendarAccounts);
  }
  /** K2: starts consent for reading a calendar (read-only); the person finishes it at the provider. */
  startCalendarConsent(
    ws: string,
    provider: DriveProvider,
  ): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/oauth`,
      parseConsent,
      this.json({ provider, capabilities: ['calendar.read'] }),
    );
  }
  /** K2: what XO noticed in the team's mail and calendars; proposals until a person decides. */
  workSignals(ws: string, status?: WorkSignalStatus): Promise<Result<WorkSignals>> {
    return this.call('GET', `/workspaces/${enc(ws)}/work-signals${status !== undefined ? `?status=${status}` : ''}`, parseWorkSignals);
  }
  /** K2: read the mail and calendar events held for a window and propose; changes nothing anywhere. */
  scanWorkSignals(
    ws: string,
    body: { readonly from?: string; readonly to?: string; readonly ownAddresses?: readonly string[] } = {},
  ): Promise<Result<WorkSignals>> {
    return this.call('POST', `/workspaces/${enc(ws)}/work-signals/scan`, parseWorkSignals, this.json(body));
  }
  /** K2: accept, dismiss or reopen one proposal. */
  decideWorkSignal(ws: string, signalId: string, decision: 'accept' | 'dismiss' | 'reopen', note?: string): Promise<Result<WorkSignal>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/work-signals/${enc(signalId)}/decision`,
      parseWorkSignalAnswer,
      this.json({ decision, ...(note !== undefined && note.trim() !== '' ? { note: note.trim() } : {}) }),
    );
  }
  /** Phase 1.1: the XO Connect directory: every outside system XO talks to. */
  connectDirectory(ws: string): Promise<Result<DirectoryEntry[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/connect/directory`, parseDirectory);
  }
  /**
   * G2g: starts consent for filing a workflow's documents into the person's own drive (folders XO makes there); the person finishes it
   * at the provider, in their browser.
   */
  startFilingConsent(
    ws: string,
    provider: DriveProvider,
  ): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/oauth`,
      parseConsent,
      this.json({ provider, capabilities: ['files.write'] }),
    );
  }
  /** The workspace's accounts that can read files. */
  driveAccounts(ws: string): Promise<Result<DriveAccount[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials`, parseDriveAccounts);
  }
  /** Starts consent for read-only file access; the person finishes it at the provider, in their browser. */
  startDriveConsent(
    ws: string,
    provider: DriveProvider,
  ): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/oauth`,
      parseConsent,
      // K14: on Google, also the read-only permission for form responses, so a Google Form in the folder is read as its answers
      this.json({ provider, capabilities: provider === 'google' ? ['files.read', 'forms.read'] : ['files.read'] }),
    );
  }
  /** The workflows created from one of the caller's own conversations. */
  listConversationWorkflows(ws: string, conversationId: string): Promise<Result<WorkflowPage>> {
    return this.call('GET', `/workspaces/${enc(ws)}/intelligence/conversations/${enc(conversationId)}/workflows`, parseWorkflowPage);
  }
  getWorkflowEntity(ws: string, workflowId: string): Promise<Result<WorkflowDetailView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}`, (b) => parseWorkflowDetail(b));
  }
  /** S1-3b: creates a workflow from a goal and a source XO has read (a proposal from the Ask box). Creating is not starting; `null` when the platform asks a question instead. */
  createWorkflowFromGoal(
    ws: string,
    input: { readonly compilationId: string; readonly goal: string },
  ): Promise<Result<WorkflowDetailView | null>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities`,
      parseWorkflowReply,
      this.json({ compilationId: input.compilationId, goal: { text: input.goal } }),
    );
  }
  /**
   * ADR 0067: a workflow XO suggested from a document becomes one of the person's workflows (a Workflow entity with its own page),
   * from exactly that suggestion: the compilation and the compiled workflow it was suggested as.
   */
  useSuggestedWorkflow(
    ws: string,
    input: { readonly compilationId: string; readonly workflowId: string; readonly name: string },
  ): Promise<Result<WorkflowDetailView | null>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-entities`, parseWorkflowReply, this.json(input));
  }
  /** Creates a workflow from a message the person wrote in a conversation; `null` when the platform asks a question instead. */
  createWorkflowFromConversation(
    ws: string,
    input: {
      readonly conversationId: string;
      readonly messageId: string;
      readonly compilationId: string;
      readonly goal?: { readonly text: string; readonly needs?: readonly string[] };
      readonly name?: string;
    },
  ): Promise<Result<WorkflowDetailView | null>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-entities`, parseWorkflowReply, this.json(input));
  }
  certifyWorkflowEntity(ws: string, workflowId: string): Promise<Result<ReadinessCertificateView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/readiness`,
      (b) => parseReadinessCertificate((b as { certificate?: unknown }).certificate),
      this.json({}),
    );
  }
  /** Starts the current version; the platform presents the latest certificate for it and verifies it from scratch. */
  startWorkflowEntityRun(
    ws: string,
    workflowId: string,
    input: Readonly<Record<string, unknown>> = {},
    idempotencyKey?: string,
  ): Promise<Result<GeneratedRunView>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/runs`, (b) => parseGeneratedRun(b), {
      ...this.json({ input }),
      ...(idempotencyKey !== undefined ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    });
  }
  decideWorkflowEntityApproval(
    ws: string,
    workflowId: string,
    runId: string,
    approvalId: string,
    action: 'approve' | 'reject',
    comment?: string,
  ): Promise<Result<GeneratedRunView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/runs/${enc(runId)}/approvals/${enc(approvalId)}`,
      (b) => parseGeneratedRun(b),
      this.json({ action, ...(comment !== undefined ? { comment } : {}) }),
    );
  }
  /** UW-7: cancels a run (or a whole batch); the platform records it first and stops every later call. */
  cancelWorkflowEntityRun(ws: string, workflowId: string, runId: string, reason?: string): Promise<Result<GeneratedRunView>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/runs/${enc(runId)}/cancel`,
      (b) => parseGeneratedRun(b),
      this.json(reason !== undefined ? { reason } : {}),
    );
  }
  /** UW-7: a reviewer records what happened to a call whose outcome is unknown. Nothing is sent again. */
  reconcileWorkflowEntityEffect(
    ws: string,
    workflowId: string,
    runId: string,
    step: string,
    input: {
      readonly decision: 'confirmed_success' | 'confirmed_failure_no_effect' | 'unresolved';
      readonly reason: string;
      readonly evidenceExamined?: string;
    },
  ): Promise<Result<{ readonly runId: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/runs/${enc(runId)}/effects/${enc(step)}/reconciliation`,
      (b) => ({ runId: String((b as { runId?: unknown }).runId ?? runId) }),
      this.json(input),
    );
  }
  /** S1-5: rename a workflow. `expectedRevision` makes a change made elsewhere in the meantime a refusal, not an overwrite. */
  renameWorkflowEntity(ws: string, workflowId: string, name: string, expectedRevision: number): Promise<Result<WorkflowDetailView | null>> {
    return this.call(
      'PATCH',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}`,
      parseWorkflowReply,
      this.json({ name, expectedRevision }),
    );
  }
  setWorkflowEntityFlag(
    ws: string,
    workflowId: string,
    action: 'pause' | 'resume' | 'archive' | 'restore',
  ): Promise<Result<WorkflowDetailView | null>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/${action}`, parseWorkflowReply, this.json({}));
  }
  /** Changes after `cursor`; with `waitSeconds` the platform holds the call until something changes (at most 25 s). */
  workflowChanges(
    ws: string,
    cursor: string,
    waitSeconds = 0,
  ): Promise<Result<{ readonly changes: readonly WorkflowChangeView[]; readonly cursor: string }>> {
    return this.call(
      'GET',
      `/workspaces/${enc(ws)}/workflow-entities/changes?cursor=${enc(cursor)}&wait=${Math.max(0, Math.min(25, Math.floor(waitSeconds)))}`,
      parseWorkflowChanges,
    );
  }
  /** Whether a certificate still allows a start: the same check the start gate makes. */
  /** S1-5: the workspace's accounts that can send email. */
  emailAccounts(ws: string): Promise<Result<EmailAccount[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/credentials`, parseEmailAccounts);
  }
  /** S1-5: starts consent to send email as the person's own account; they finish it at the provider. */
  startEmailConsent(
    ws: string,
    provider: 'google' | 'microsoft',
  ): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/oauth`,
      parseConsent,
      this.json({ provider, capabilities: ['message.send'] }),
    );
  }
  /** S1-5: stores an email account that signs in with an app password (the platform seals it; it is never shown again). */
  addEmailPassword(
    ws: string,
    input: {
      readonly provider: 'smtp';
      readonly host: string;
      readonly username: string;
      readonly password: string;
      readonly label?: string;
    },
  ): Promise<Result<EmailAccount | undefined>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/credentials/basic`,
      (b) =>
        parseEmailAccounts({ credentials: [{ ...obj(obj(b, 'body')['credential'], 'credential'), capabilities: ['message.send'] }] })[0],
      this.json({ ...input, capabilities: ['message.send'] }),
    );
  }
  /** S1-5: a new version of a workflow from the same goal and compilation, so a saved send set-up is used (the old version is kept). */
  addWorkflowVersion(ws: string, workflowId: string, expectedRevision: number): Promise<Result<WorkflowDetailView | undefined>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-entities/${enc(workflowId)}/versions`,
      (b) => {
        const w = obj(b, 'body')['workflow'];
        return w === null || w === undefined ? undefined : parseWorkflowDetail(w);
      },
      this.json({ expectedRevision }),
    );
  }
  /** S1-5: every connector binding of the workspace and its revision. */
  getBindings(ws: string): Promise<Result<BindingsView>> {
    return this.call('GET', `/workspaces/${enc(ws)}/connector-bindings`, parseBindings);
  }
  /** S1-5: replaces the bindings (manage role and a recent sign-in; the revision guards against a change in between). */
  putBindings(ws: string, bindings: readonly ConnectorBindingView[], expectedRevision: number): Promise<Result<BindingsView>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/connector-bindings`,
      parseBindings,
      this.json({ bindings: bindings.map(bindingBody), expectedRevision }),
    );
  }
  /** UW-10: how each email binding of the workspace sends (tier, lookup, plain words). */
  emailTiers(ws: string): Promise<Result<EmailTierLine[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/connector-bindings`, parseEmailTiers);
  }
  checkReadinessCertificate(ws: string, certificateId: string): Promise<Result<CertificateCheck>> {
    return this.call('GET', `/workspaces/${enc(ws)}/readiness-certificates/${enc(certificateId)}/verify`, parseCertificateCheck);
  }
  setWorkflowMode(ws: string, workflowId: string, compilationId: string, mode: WorkflowMode): Promise<Result<WorkflowControl>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-controls/workflows/${enc(workflowId)}/mode`,
      (b) => parseWorkflowControl(b),
      this.json({ compilationId, mode }),
    );
  }
  /** `null` removes the limit. */
  setWorkflowLimit(ws: string, workflowId: string, compilationId: string, dailyRunCap: number | null): Promise<Result<WorkflowControl>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/workflow-controls/workflows/${enc(workflowId)}/limits`,
      (b) => parseWorkflowControl(b),
      this.json({ compilationId, dailyRunCap }),
    );
  }
  setWorkflowTriggers(
    ws: string,
    workflowId: string,
    compilationId: string,
    change: {
      webhook?: boolean;
      schedule?: {
        everyMinutes: number;
        input?: Record<string, unknown>;
        certificateId?: string;
        items?: { connectionId: string; proposalId: string };
        standingApprovalId?: string;
      } | null;
    },
  ): Promise<Result<WorkflowControl>> {
    return this.call(
      'PUT',
      `/workspaces/${enc(ws)}/workflow-controls/workflows/${enc(workflowId)}/triggers`,
      (b) => parseWorkflowControl(b),
      this.json({ compilationId, ...change }),
    );
  }
  signOffWorkflow(ws: string, workflowId: string, compilationId: string): Promise<Result<WorkflowControl>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-controls/workflows/${enc(workflowId)}/sign-off`,
      (b) => parseWorkflowControl(b),
      this.json({ compilationId }),
    );
  }
  pauseEverything(ws: string, reason?: string): Promise<Result<{ paused: boolean; reason?: string }>> {
    return this.call(
      'POST',
      `/workspaces/${enc(ws)}/workflow-controls/pause`,
      parsePauseState,
      this.json(reason !== undefined && reason.trim() !== '' ? { reason: reason.trim() } : {}),
    );
  }
  resumeEverything(ws: string): Promise<Result<{ paused: boolean; reason?: string }>> {
    return this.call('POST', `/workspaces/${enc(ws)}/workflow-controls/resume`, parsePauseState, this.json({}));
  }
  listWorkflowRuns(ws: string): Promise<Result<WorkflowRun[]>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-executions`, parseWorkflowRunList);
  }
  getWorkflowRun(ws: string, workflowExecutionId: string): Promise<Result<WorkflowRun>> {
    return this.call('GET', `/workspaces/${enc(ws)}/workflow-executions/${enc(workflowExecutionId)}`, (b) => parseWorkflowRun(b));
  }
}

const enc = encodeURIComponent;

/** ADR 0089: the folder a file was in when a person chose a whole folder (the browser gives its path relative to that folder). */
export function folderOfFile(file: File): string | undefined {
  const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
  const at = rel.lastIndexOf('/');
  return at > 0 ? rel.slice(0, at) : undefined;
}

/** Blob.arrayBuffer() where available, FileReader otherwise (older browsers, jsdom). */
function readBytes(file: Blob): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('unreadable file')));
    reader.onerror = () => reject(reader.error ?? new Error('unreadable file'));
    reader.readAsArrayBuffer(file);
  });
}

interface UploadSessionWire {
  readonly uploadId: string;
  readonly offset: number;
  readonly size: number;
  readonly maxChunkBytes: number;
}

function parseUploadSession(v: unknown): UploadSessionWire {
  const o = obj(v, 'body');
  return {
    uploadId: str(o['uploadId'], 'uploadId'),
    offset: num(o['offset'], 'offset'),
    size: num(o['size'], 'size'),
    maxChunkBytes: num(o['maxChunkBytes'], 'maxChunkBytes'),
  };
}

/** S1-3: what `GET /version` reports. */
export interface PlatformVersion {
  readonly version: string;
  readonly features: {
    readonly connect: boolean;
    readonly googleSignIn: boolean;
    readonly oidc: boolean;
    readonly passwordSignIn: boolean;
  };
}
export function parsePlatformVersion(v: unknown): PlatformVersion {
  if (typeof v !== 'object' || v === null) throw new WireParseError('body', 'an object');
  const o = v as Record<string, unknown>;
  const f = o['features'];
  if (typeof o['version'] !== 'string' || !/^\d+\.\d+\.\d+/.test(o['version'])) throw new WireParseError('version', 'a version string');
  if (typeof f !== 'object' || f === null) throw new WireParseError('features', 'an object');
  const b = (k: string) => (f as Record<string, unknown>)[k] === true;
  return {
    version: o['version'],
    features: { connect: b('connect'), googleSignIn: b('googleSignIn'), oidc: b('oidc'), passwordSignIn: b('passwordSignIn') },
  };
}
export interface ClientErrorReport {
  readonly kind: 'uncaught' | 'render' | 'unhandled-rejection';
  readonly message: string;
  readonly component?: string;
  readonly route?: string;
  readonly build?: string;
  readonly count: number;
}

/** M8: the report's period and the return's assumptions, as the case study's query. */
function caseStudyQuery(
  q: { from: string; asOf: string; dsoLedgerId?: string; heldLedgerId?: string },
  a: ReturnAssumptionsInput,
): URLSearchParams {
  const p = new URLSearchParams({ from: q.from, asOf: q.asOf });
  if (q.dsoLedgerId !== undefined) p.set('dsoLedgerId', q.dsoLedgerId);
  if (q.heldLedgerId !== undefined) p.set('heldLedgerId', q.heldLedgerId);
  for (const k of ['hourlyCost', 'costPerError', 'priceMonthly', 'setupCost'] as const) {
    const v = a[k];
    if (v !== undefined) p.set(k, String(v));
  }
  return p;
}
