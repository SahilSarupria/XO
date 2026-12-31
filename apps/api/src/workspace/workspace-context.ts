import { sealedStore, type EncryptionMode } from '../protection/encryption.js';
import type { ModelProvider } from '@xo/ai-core';
import type { CredentialsConfig } from '../credentials/credentials.js';
import { PackageValidator, type PackageTrustPolicy } from '@xo/package-sdk';
import type { AuditAnchorSink } from '../audit/anchor.js';
import type { CompileExtraction } from '../compilations/extraction-tiers.js';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { LocalFsBlobStore } from '@xo/storage';
import { organizationAdmits } from '../organizations/organization.js';
import { isAuthenticatedPrincipal, type AuthenticatedPrincipal } from '@xo/permissions';
import type { ApiRequest } from '../http/types.js';
import { roleOf, type WorkspaceRecord, type WorkspaceRole, type WorkspaceStore } from './workspace.js';
import { roleAllows, WorkspacePermissionDeniedError, type WorkspacePermission } from './permissions.js';
import { fallbackWorkspaceManager, isWorkspaceAllowed } from './authorizer.js';

/**
 * The one thing every workspace-*bound* route (package/registry/runtime)
 * needs beyond `WorkspaceStore` itself: a single, server-controlled root
 * directory that per-workspace data lives under. Deliberately a
 * different root than the one `WorkspaceStore` itself uses for
 * *metadata* records (`workspacesDir`, P0.1) — this one holds actual
 * package/registry bytes, which is a meaningfully different retention/
 * size/access pattern than a handful of small JSON ownership records,
 * even though both are, today, plain `LocalFsBlobStore` directories.
 */
import type { ExternalToolAdapter } from '@xo/adapters';

export interface WorkspaceDataConfig {
  /** P-3: the plans configuration file (`XO_PLANS_FILE`); absent = the shipped `config/plans.json`. */
  readonly plansFile?: string;
  /** P-3: an organization's workspaces (the workspace store's `listByOrg`), for its gauges; absent = gauges see none. */
  readonly listOrgWorkspaces?: (orgId: string) => Promise<readonly WorkspaceRecord[]>;
  readonly dataRootDir: string;
  /**
   * UW-9 — connection credentials (master key, OAuth clients, callback address), resolved once on first use. Absent: loaded from
   * the environment by whoever needs it (`loadCredentialsConfig`).
   */
  readonly credentials?: () => Promise<CredentialsConfig | undefined>;
  /**
   * P1.0 M5 — the effective package trust policy, resolved once at startup from operator configuration (`XO_PACKAGE_TRUST_POLICY`, or the explicit `XO_TRUST_MODE=development`). REQUIRED: there is no default, so a route can never run with trust silently off. Never derived from request data.
   */
  readonly packageTrustPolicy: PackageTrustPolicy;
  /** UW-1 — where workspace audit chain heads are anchored (`XO_AUDIT_ANCHOR_DIR`). Absent = unanchored, reported by audit verify. */
  readonly auditAnchor?: AuditAnchorSink;
  /** UW-3 — how compiles read pages and photos with no text layer (`compilations/extraction-tiers.ts`). Absent = no recovery. */
  readonly extraction?: CompileExtraction;
  /**
   * X21: what compilations keep between them (`compilations/compile-cache.ts`; `XO_COMPILE_CACHE_MB`, 0 = off) and the instance's
   * signing keys, which attest every compilation (`compilations/attestation.ts`). Absent: no cache, and compilations are not attested.
   */
  readonly compile?: {
    readonly cacheBytes: number;
    readonly signingKeys?: () => Promise<{ readonly active: ApprovalSigningKey; readonly publicKeys: ReadonlyMap<string, string> }>;
  };
  /**
   * ADR 0030 — the pre-execution host: adapters that carry out connector bindings (act steps of generated workflows), and
   * whether every workflow start needs a readiness certificate (`XO_READINESS_CERTIFICATE`; `required` in production).
   */
  readonly preExecution?: {
    readonly connectorAdapters: ReadonlyMap<string, ExternalToolAdapter>;
    /**
     * UW-10c: adapters that need a workspace's own data (its recipient rules, its attachments) are built per workspace. Consulted
     * after `connectorAdapters`; an id in either map counts as installed.
     */
    readonly adapterFactories?: ReadonlyMap<string, (workspace: WorkspaceRecord) => ExternalToolAdapter>;
    readonly certificatePolicy: 'required' | 'workspace';
    /**
     * UW-8 (ADR 0046, ADR 0045 decision 5) — `XO_RUN_APPROVAL`: `required` (production default) means a run that can write or do
     * something irreversible starts only with a person's batch approval over its preview; `optional` leaves it to the workflow.
     */
    readonly runApproval?: 'required' | 'optional';
    /** UW-8 — `XO_APPROVAL_SEPARATION`: `required` (production default) means whoever prepared a preview cannot approve it. */
    readonly approvalSeparation?: 'required' | 'off';
  };
  /**
   * ADR 0030 — where the Business Knowledge Base lives (`XO_KNOWLEDGE_STORE`): `sqlite` (default, `<dataRootDir>/knowledge.sqlite`),
   * `postgres` (`XO_KNOWLEDGE_DATABASE_URL`, several API instances) or `file` (development).
   */
  readonly knowledgeStore?: {
    readonly kind: 'sqlite' | 'postgres' | 'file';
    readonly url?: string;
    /** O3 — `XO_KNOWLEDGE_DATABASE_POOL`: connections this process keeps to PostgreSQL (default 10). */
    readonly poolSize?: number;
  };
  /**
   * ADR 0055 — the residency-guarded provider factory governed model steps use (the same one chat and intent proposals use).
   * Absent: a model step escalates (MODEL_STEPS_UNAVAILABLE), whatever the workspace setting says.
   */
  readonly models?: { readonly providerFor: (providerId: string) => ModelProvider | undefined };
  /** S4 — `XO_ENCRYPT_AT_REST`: `on` seals the workspace's documents, conversations, settings, compilations and run records. */
  readonly encryption?: EncryptionMode;
}

/** Validator carrying the effective trust policy — the only way API routes verify packages. A config without a policy (possible only from untyped callers) yields an unconfigured validator, which fails closed. */
export function workspacePackageValidator(config: WorkspaceDataConfig): PackageValidator {
  return new PackageValidator({ trustPolicy: config.packageTrustPolicy });
}

/**
 * P1.0 M1 — the authenticated initiating principal of this request, or a
 * fail-closed error. Protected execution paths call this (after
 * `requireOwnedWorkspace`) instead of reading identity ad hoc; there is
 * deliberately no fallback principal, so a request that somehow reached a
 * protected path unauthenticated is refused rather than attributed to a
 * default. The principal must also agree with `req.identity` (the
 * workspace-ownership identity).
 */
/** O9: this identity is on the workspace through a support grant that has not ended. */
export function isLiveSupport(record: WorkspaceRecord, identityId: string, now: number = Date.now()): boolean {
  const m = record.members?.find((x) => x.identityId === identityId);
  return m?.support !== undefined && Date.parse(m.support.expiresAt) > now;
}

export function requirePrincipal(req: ApiRequest): AuthenticatedPrincipal {
  const principal = req.principal;
  if (!isAuthenticatedPrincipal(principal) || req.identity === undefined || principal.id !== req.identity.identityId) {
    throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no authenticated principal');
  }
  return principal;
}

/**
 * Resolves the `:workspaceId` route param to a `WorkspaceRecord` this
 * request's authenticated identity actually owns — or throws
 * `NotFoundError`, identically whether the id doesn't resolve to any
 * workspace at all or resolves to one owned by someone else. Every
 * workspace-bound route (package/registry/runtime) calls this exactly
 * once, at the top of its handler, before touching any storage — this
 * is the single enforcement point for "identity A cannot reach identity
 * B's workspace" across all three route files, mirroring
 * `workspace-routes.ts#getWorkspace`'s own reasoning.
 */
export async function requireOwnedWorkspace(req: ApiRequest, workspaceStore: WorkspaceStore): Promise<WorkspaceRecord> {
  if (req.identity === undefined) {
    // Unreachable in practice — every path this function is called from
    // is registered behind the global auth middleware (see `auth.ts`'s
    // `EXEMPT_PATHS`, which does not include any workspace-bound path) —
    // kept as a defensive assertion, same posture `workspace-routes.ts`'s
    // `requireIdentity` takes.
    throw new XoError(ErrorCode.UNKNOWN, 'internal error: workspace-bound route reached with no resolved identity');
  }
  const workspaceId = req.params['workspaceId'];
  if (workspaceId === undefined) {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'missing workspace id in route');
  }

  const found = await workspaceStore.get(workspaceId);
  if (!found.ok) throw found.error; // NotFoundError — unknown or malformed id, fails closed as 404

  if (
    roleOf(found.value, req.identity.identityId) === undefined ||
    // P-1: and a member of the workspace's organization (a person removed from it loses all its workspaces). O9: a support engineer
    // the owner let in (a live support grant on this workspace) is not a member of the organization and needs not be.
    (!isLiveSupport(found.value, req.identity.identityId) &&
      !(await organizationAdmits(found.value, req.identity.identityId, req.workspaceDataConfig?.dataRootDir)))
  ) {
    // Same workspace exists, but this caller neither owns it nor is a member of it — reported
    // identically to "doesn't exist" (see `requireOwnedWorkspace`'s own
    // doc comment above): never leak that a given workspace id belongs
    // to someone.
    throw new NotFoundError(`workspace "${workspaceId}"`);
  }

  // UW-1 (ADR 0010): membership (above) answers "may this caller know the workspace exists"; the single authorization point answers
  // "may this caller read it". Every role grants read, so the default answer is unchanged; an operator DENY (for example suspending one
  // principal) now takes effect on every workspace route, reads included. The denial is a 403, audited like any other.
  if (!(await hasPermission(req, found.value, 'read'))) {
    const role = roleOf(found.value, req.identity.identityId) as WorkspaceRole;
    if (req.workspaceDataConfig !== undefined) {
      const { recordAudit } = await import('../audit/record.js');
      await recordAudit(req, found.value, req.workspaceDataConfig, {
        event: 'access.denied',
        result: 'denied',
        detail: { permission: 'read', role, deniedBy: 'policy', attempted: `${req.method} workspace resource` },
      });
    }
    throw new WorkspacePermissionDeniedError('read', role, found.value.workspaceId, roleAllows(role, 'read') ? 'policy' : 'role');
  }

  return found.value;
}

/**
 * The `BlobStore` `PackageInstaller` (package-routes.ts, and
 * runtime-routes.ts's `bootstrapRuntime`) reads/writes for a given
 * workspace — a real subdirectory `<dataRootDir>/<workspaceId>/packages`,
 * never a client-supplied path. `runtime-routes.ts` and
 * `package-routes.ts` deliberately share this one function (not two
 * separate ones) because they share the same concern: "packages
 * installed into this workspace" is exactly the state both `xo install`
 * (package-routes) and `xo run`/`xo workflow` (runtime-routes) read —
 * the same relationship the original `?store=` query parameter
 * expressed when both were pointed at the same CLI-supplied directory.
 */
export function workspacePackagesStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'packages'));
}

/**
 * The `BlobStore` `RegistryClient` (registry-routes.ts) reads/writes
 * for a given workspace — deliberately a *separate* subdirectory from
 * `workspacePackagesStore` above (`.../registry`, not `.../packages`):
 * "packages installed for execution" and "packages published to this
 * workspace's registry" are different concerns that happen to share a
 * workspace, not the same data, and keeping them in separate
 * directories avoids any chance of a key collision between
 * `PackageInstaller`'s and `RegistryClient`'s own internal index files.
 */
export function workspaceRegistryStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'registry'));
}

/**
 * The `BlobStore` `FsSourceStore` (P0.3, `sources/fs-source-store.ts`)
 * reads/writes for a given workspace — a real subdirectory
 * `<dataRootDir>/<workspaceId>/sources`, never a client-supplied path.
 * A third sibling of `workspacePackagesStore`/`workspaceRegistryStore`
 * above, for the same reason those two are separate from each other:
 * "raw uploaded source documents awaiting compilation" is a distinct
 * concern from both "packages installed for execution" and "packages
 * published to this workspace's registry", even though all three
 * happen to live under the same workspace.
 */
export function workspaceSourcesStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'sources');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'sources'));
}

/**
 * The `BlobStore` `FsCompilationStore` (P0.4, `compilations/fs-compilation-store.ts`)
 * reads/writes for a given workspace — `<dataRootDir>/<workspaceId>/compilations`,
 * a fourth sibling of `workspacePackagesStore`/`workspaceRegistryStore`/
 * `workspaceSourcesStore` for the same reason each of those is separate
 * from the others: "compilation records and results" is a distinct
 * concern from "raw uploaded sources awaiting compilation".
 */
/** UW-3 — unfinished resumable uploads (chunks and session records); removed on completion, cancellation or expiry. */
export function workspaceUploadsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'uploads');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'uploads'));
}

/** X21 — what compilations keep between them, `<dataRootDir>/<workspaceId>/compile-cache` (sealed like the sources). */
export function workspaceCompileCacheStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'compile-cache');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'compile-cache'));
}

export function workspaceCompilationsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'compilations');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'compilations'));
}

/** PX-2 — source-quality waivers, `<dataRootDir>/<workspaceId>/waivers`. Append-only: a waiver is never edited or deleted. */
export function workspaceWaiversStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'waivers');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'waivers'));
}

/** PX-3 — human rulings on review items, `<dataRootDir>/<workspaceId>/rulings`. Append-only. */
export function workspaceRulingsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'rulings');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'rulings'));
}

/** Fifth sibling — capability approval records (P0.5), `<dataRootDir>/<workspaceId>/approvals`. */
export function workspaceApprovalsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'approvals');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'approvals'));
}

/** P1.0 M6 — idempotency records, `<dataRootDir>/<workspaceId>/idempotency` (tenant-scoped by directory, like every sibling). */
export function workspaceIdempotencyStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'idempotency'));
}

/** Sixth sibling — execution records (P0.5), `<dataRootDir>/<workspaceId>/executions`. */
export function workspaceExecutionsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'executions');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'executions'));
}

/** Seventh sibling — persistent workflow execution records (P0.8), `<dataRootDir>/<workspaceId>/workflow-executions`. */
export function workspaceWorkflowExecutionsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'workflow-executions');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'workflow-executions'));
}

/** P1.1 M2 — procedure definitions (immutable versions) and their approval records, per workspace. */
export function workspaceProceduresStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'procedures');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'procedures'));
}

/** P1.1 M3 — procedure execution records (one atomically replaced file per execution), per workspace. */
export function workspaceProcedureExecutionsStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'procedure-executions');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'procedure-executions'));
}

/** Eighth sibling — the workspace's tamper-evident audit log, `<dataRootDir>/<workspaceId>/audit`. */
export function workspaceAuditStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'audit'));
}

/** Ninth sibling — small per-workspace configuration documents (settings, installs, info requests, ...), `<dataRootDir>/<workspaceId>/state`. */
export function workspaceStateStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  if (config.encryption === 'on') return sealedStore(record, config, 'state');
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'state'));
}

/** The authenticated caller's identity id (never read from a request body). */
export function callerIdentityId(req: ApiRequest): string {
  if (req.identity === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: no resolved identity');
  return req.identity.identityId;
}

/** The caller's role in an already-resolved workspace (the owner is `admin`). */
export function callerRole(req: ApiRequest, workspace: WorkspaceRecord): WorkspaceRole {
  const role = req.identity === undefined ? undefined : roleOf(workspace, req.identity.identityId);
  if (role === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: caller has no role in a workspace it reached');
  return role;
}

/**
 * Whether the caller holds `permission` in `workspace`, asked of the instance's single authorization point (ADR 0010). No audit, no
 * throw: for routes that accept either of two permissions. A caller with no role in the workspace is `false`.
 */
export async function hasPermission(req: ApiRequest, workspace: WorkspaceRecord, permission: WorkspacePermission): Promise<boolean> {
  const identityId = req.identity?.identityId;
  if (identityId === undefined) return false;
  const role = roleOf(workspace, identityId);
  if (role === undefined) return false;
  return isWorkspaceAllowed(req.permissionManager ?? fallbackWorkspaceManager(), {
    principal: req.principal ?? { kind: 'human', id: identityId },
    role,
    workspaceId: workspace.workspaceId,
    permission,
  });
}

/**
 * Require `permission` for the caller in `workspace` (call after `requireOwnedWorkspace`). The decision is made by the instance's single
 * authorization point (UW-1, ADR 0010): `PermissionManager` with the workspace role table as a ceiling that operator policy can only
 * narrow. The role comes from the workspace's own membership records, never from the request. A refusal is a 403 and is written to the
 * workspace audit log as `access.denied` before it is thrown — the one place denials are recorded.
 */
export async function requirePermission(
  req: ApiRequest,
  workspace: WorkspaceRecord,
  permission: WorkspacePermission,
  dataConfig: WorkspaceDataConfig,
  attempted?: { readonly action: string; readonly target?: { readonly kind: string; readonly id: string } },
): Promise<WorkspaceRole> {
  const identityId = req.identity?.identityId;
  if (identityId === undefined) throw new XoError(ErrorCode.UNKNOWN, 'internal error: permission check with no resolved identity');
  const role = roleOf(workspace, identityId);
  if (role === undefined) {
    // Unreachable through the routes (membership is checked first and yields 404), kept fail-closed.
    throw new XoError(ErrorCode.UNKNOWN, 'internal error: permission check for an identity with no workspace role');
  }
  if (await hasPermission(req, workspace, permission)) return role;
  const denied = new WorkspacePermissionDeniedError(
    permission,
    role,
    workspace.workspaceId,
    roleAllows(role, permission) ? 'policy' : 'role',
  );
  const { recordAudit } = await import('../audit/record.js');
  await recordAudit(req, workspace, dataConfig, {
    event: 'access.denied',
    result: 'denied',
    ...(attempted?.target !== undefined ? { target: attempted.target } : {}),
    detail: { permission, role, deniedBy: denied.deniedBy, ...(attempted !== undefined ? { attempted: attempted.action } : {}) },
  });
  throw denied;
}

/** Tenth sibling — the raw `.xo` archives a workspace published, kept so a published package can later be installed: `<dataRootDir>/<workspaceId>/archives`. The registry itself only keeps manifests. */
export function workspaceArchivesStore(record: WorkspaceRecord, config: WorkspaceDataConfig): LocalFsBlobStore {
  return new LocalFsBlobStore(join(config.dataRootDir, record.workspaceId, 'archives'));
}

/** Every adapter id a workspace's bindings may name: the instance-wide adapters and the per-workspace factories. */
export function installedAdapterIds(config: WorkspaceDataConfig): Set<string> {
  return new Set([...(config.preExecution?.connectorAdapters.keys() ?? []), ...(config.preExecution?.adapterFactories?.keys() ?? [])]);
}

/** The adapter a binding names, for this workspace, or undefined. */
export function adapterFor(config: WorkspaceDataConfig, workspace: WorkspaceRecord, id: string): ExternalToolAdapter | undefined {
  return config.preExecution?.connectorAdapters.get(id) ?? config.preExecution?.adapterFactories?.get(id)?.(workspace);
}
