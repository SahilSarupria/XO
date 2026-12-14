import type { Result } from '@xo/types';
import type { NotFoundError, XoError } from '@xo/errors';

/**
 * A single workspace: the ownership boundary between an authenticated
 * identity and a server-controlled storage namespace. Nothing about
 * this record is a filesystem path — `storageKeyPrefix` is a logical
 * `BlobStore` key prefix, meaningful only in combination with whatever
 * root `BlobStore` the server itself is configured with (see
 * `fs-workspace-store.ts`). A client never supplies, sees, or can
 * influence the *actual* directory this maps to; it only ever sees this
 * record.
 */
export type WorkspaceKind = 'team' | 'personal';

/** Declared data-residency region labels the server accepts (machine-declarable per XO-PROTOCOL §15.6; see `workspace/regions.ts`). */
export type WorkspaceRole = 'admin' | 'publisher' | 'reviewer' | 'viewer';

export const WORKSPACE_ROLES: readonly WorkspaceRole[] = ['admin', 'publisher', 'reviewer', 'viewer'];

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return typeof value === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(value);
}

/**
 * A non-owner identity with access to a workspace. The owner (`WorkspaceRecord.identityId`) is never stored
 * here — the owner is always an implicit `admin` and cannot be demoted or removed through the members API.
 */
export interface WorkspaceMember {
  readonly identityId: string;
  readonly role: WorkspaceRole;
  readonly displayName?: string;
  readonly email?: string;
  /** Identity that granted this membership (always an admin at the time). */
  readonly addedBy: string;
  readonly addedAt: string;
  /**
   * O9: a support engineer the organization's owner let in, for a stated reason and ticket, until `expiresAt`. After that the
   * membership gives no access (and the scheduler removes it); the owner can end it sooner.
   */
  readonly support?: { readonly grantId: string; readonly expiresAt: string; readonly ticket: string };
}

export interface WorkspaceRecord {
  readonly workspaceId: string;
  readonly identityId: string;
  /**
   * P-1 (ADR 0061): the organization this workspace belongs to. Every workspace created since P-1 has one; access then needs both
   * a role in the workspace and membership of the organization. Absent on older records (no organization check).
   */
  readonly orgId?: string;
  readonly name?: string;
  /** P-6: set when the workspace was opened from a sample (`config/samples`); everything in it is made up. Studio labels it. */
  readonly sample?: string;
  /** D7: set by the server for a sandbox workspace (fake connectors, nothing leaves it); erased after `expiresAt`. */
  readonly sandbox?: { readonly expiresAt: string };
  /** `team` workspaces can have members; `personal` ones are single-identity. Absent on records created before this field existed — treated as `team`. */
  readonly kind?: WorkspaceKind;
  /** Declared data-residency region (a label from `workspace/regions.ts`). Declarative: it is what the workspace is *configured* to require, not proof of where bytes physically are. */
  readonly region?: string;
  /** Members other than the owner. Absent = none. */
  readonly members?: readonly WorkspaceMember[];
  readonly createdAt: string;
  /**
   * The server-owned key prefix future slices (source upload, compiled
   * package storage, execution history) will write under, e.g.
   * `workspace-data/ws_.../`. Exposed to the client as an opaque label
   * only — it is not a path on any filesystem the client can reach or
   * reason about, and nothing in this milestone writes anything under
   * it yet (no upload/compile/execution exists here — see the milestone
   * brief's strict scope section).
   */
  readonly storageKeyPrefix: string;
}

export interface CreateWorkspaceInput {
  /** P-1: set by the server from the organization the caller may create in; never taken from the body unchecked. */
  readonly orgId?: string;
  readonly name?: string;
  readonly kind?: WorkspaceKind;
  readonly region?: string;
  /** P-6: set by the server for a sample workspace; never taken from a request body. */
  readonly sample?: string;
  /** D7: set by the server for a sandbox workspace; never taken from a request body. */
  readonly sandbox?: { readonly expiresAt: string };
}

/** The only fields a workspace record may be changed through after creation. Ownership (`identityId`) is never patchable. */
export interface WorkspacePatch {
  readonly name?: string;
  readonly region?: string;
  readonly members?: readonly WorkspaceMember[];
}

/**
 * The single authority for `workspaceId -> owning identity -> storage
 * namespace`. Every route that needs to know whether a given identity
 * may touch a given workspace goes through this interface — never
 * through a client-supplied path, and never by trusting an `identityId`
 * the request body claims (see `workspace-routes.ts`, which always
 * derives ownership from `req.identity`, never from a request body).
 */
export interface WorkspaceStore {
  /** Always mints a new, server-generated `workspaceId` — never accepts one from a caller. */
  create(identityId: string, input?: CreateWorkspaceInput): Promise<Result<WorkspaceRecord, XoError>>;

  /**
   * Looks up a workspace by id with no ownership check — callers
   * (route handlers) are responsible for comparing `record.identityId`
   * against the authenticated identity themselves. Returns
   * `NotFoundError` for any id that doesn't resolve to a record,
   * including a syntactically invalid one (see `isValidWorkspaceId`) —
   * this is deliberately "fails closed", not "throws a different error
   * for a malformed id", so a route can map every failure here straight
   * to 404 without needing to distinguish "malformed" from "unknown".
   */
  get(workspaceId: string): Promise<Result<WorkspaceRecord, NotFoundError>>;

  /** Returns the workspaces `identityId` owns or is a member of — an identity with none yet gets `ok([])`, never an error. */
  listByIdentity(identityId: string): Promise<Result<readonly WorkspaceRecord[], XoError>>;

  /** P-1: the workspaces of one organization. */
  listByOrg?(orgId: string): Promise<Result<readonly WorkspaceRecord[], XoError>>;

  /** O13: the workspaces created before organizations (no `orgId`). */
  listUnorganized?(): Promise<Result<readonly WorkspaceRecord[], XoError>>;

  /** O13: puts a workspace that has no organization into one; refused for one that already has one (never moves it out). */
  adoptIntoOrganization?(workspaceId: string, orgId: string): Promise<Result<WorkspaceRecord, NotFoundError | XoError>>;

  /** P-2: puts back an exported record under its own id (import); refused when the id is taken. */
  restore?(record: WorkspaceRecord): Promise<Result<WorkspaceRecord, XoError>>;

  /** P-2: removes a record (an organization's deletion, after its grace period). */
  remove?(workspaceId: string): Promise<Result<void, XoError>>;

  /**
   * Applies a patch to a stored record (read-modify-write, serialized per workspace within this process).
   * `identityId`, `workspaceId`, `createdAt` and `storageKeyPrefix` can never change.
   */
  update(workspaceId: string, patch: WorkspacePatch): Promise<Result<WorkspaceRecord, NotFoundError | XoError>>;
}

/** The role `identityId` holds in `record`: `admin` for the owner, the member's role for a member, `undefined` for anyone else. */
export function roleOf(record: WorkspaceRecord, identityId: string, now: number = Date.now()): WorkspaceRole | undefined {
  if (record.identityId === identityId) return 'admin';
  const m = record.members?.find((x) => x.identityId === identityId);
  // O9: a support grant past its time gives nothing, whether or not the sweep has removed it yet
  if (m?.support !== undefined && !(Date.parse(m.support.expiresAt) > now)) return undefined;
  return m?.role;
}

/**
 * Strict allowlist for the ids this store itself mints
 * (`ws_<32 lowercase hex chars>`). Enforced both when minting (so every
 * id this store ever returns satisfies it) and, more importantly, when
 * a caller hands one back in from a URL (`GET /workspaces/:workspaceId`)
 * — this is a defense-in-depth belt on top of `LocalFsBlobStore`'s own
 * traversal guard (`resolveKey`'s `..`-segment check), not a
 * replacement for it: even if this check were somehow bypassed, the
 * underlying store still refuses to resolve a key outside its root.
 */
const WORKSPACE_ID_PATTERN = /^ws_[0-9a-f]{32}$/;

export function isValidWorkspaceId(value: string): boolean {
  return WORKSPACE_ID_PATTERN.test(value);
}
