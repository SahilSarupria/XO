/**
 * P-1 (ADR 0061) — organizations: the tenant above workspaces. An organization owns workspaces, members and (P-3) quotas and
 * billing. Its records live under `<dataRootDir>/_orgs/<orgId>/`: the organization record, its audit log, and its own knowledge
 * database (one database per organization, D-C2), so a tenant can be exported, deleted or moved to another store on its own.
 *
 * Roles: `owner` (everything, including other owners and, in P-2, deletion), `admin` (members and workspaces, never an owner),
 * `member` (may create workspaces and be added to them). Workspace content still needs a workspace role: an organization role
 * alone never opens a workspace. Instance operators are not organization roles (`instanceOperators`): they see ids and counts only.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type OrgRole = 'owner' | 'admin' | 'member';
export const ORG_ROLES: readonly OrgRole[] = ['owner', 'admin', 'member'];
export const isOrgRole = (v: unknown): v is OrgRole => typeof v === 'string' && (ORG_ROLES as readonly string[]).includes(v);

export interface OrgMember {
  readonly identityId: string;
  readonly role: OrgRole;
  readonly addedBy: string;
  readonly addedAt: string;
}

export interface OrganizationRecord {
  readonly orgId: string;
  readonly name: string;
  readonly createdAt: string;
  readonly createdBy: string;
  /** The organization XO made for a person's first workspace when they named none. */
  readonly personal?: boolean;
  /** P-2: an owner asked for deletion. Until `purgeAfter` nothing is removed, every workspace is closed, and an owner may cancel or export. */
  /** P-3: the plan id (plans configuration); absent = the default (free) plan. */
  readonly plan?: string;
  /** O5: who the organisation's tax invoices are made out to. */
  readonly billing?: {
    readonly legalName: string;
    readonly gstin?: string;
    readonly stateCode: string;
    readonly address: string;
    readonly email?: string;
  };
  readonly deletion?: {
    readonly requestedAt: string;
    readonly requestedBy: string;
    readonly purgeAfter: string;
    /** S9: the id the certificate of deletion will carry, given to the owner when they ask. */
    readonly certificateId?: string;
  };
  readonly members: readonly OrgMember[];
}

const ORG_ID = /^org_[0-9a-f]{24}$/;
export const isValidOrgId = (v: string): boolean => ORG_ID.test(v);

export const orgsRoot = (dataRootDir: string): string => join(dataRootDir, '_orgs');
export const orgDir = (dataRootDir: string, orgId: string): string => join(orgsRoot(dataRootDir), orgId);

export function orgRoleOf(org: OrganizationRecord, identityId: string): OrgRole | undefined {
  return org.members.find((m) => m.identityId === identityId)?.role;
}

/** Files under `<dataRootDir>/_orgs/<orgId>/organization.json`; writes are atomic (temp + rename) and serialized per organization. */
export class FsOrganizationStore {
  private readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly dataRootDir: string) {}

  private file(orgId: string): string {
    return join(orgDir(this.dataRootDir, orgId), 'organization.json');
  }

  private async write(org: OrganizationRecord): Promise<void> {
    await mkdir(orgDir(this.dataRootDir, org.orgId), { recursive: true });
    const tmp = `${this.file(org.orgId)}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(org, null, 2), { mode: 0o600 });
    await rename(tmp, this.file(org.orgId));
  }

  async create(input: { readonly name: string; readonly createdBy: string; readonly personal?: boolean }): Promise<OrganizationRecord> {
    const at = new Date().toISOString();
    const org: OrganizationRecord = {
      orgId: `org_${randomBytes(12).toString('hex')}`,
      name: input.name,
      createdAt: at,
      createdBy: input.createdBy,
      ...(input.personal === true ? { personal: true } : {}),
      members: [{ identityId: input.createdBy, role: 'owner', addedBy: input.createdBy, addedAt: at }],
    };
    await this.write(org);
    return org;
  }

  async get(orgId: string): Promise<OrganizationRecord | undefined> {
    if (!isValidOrgId(orgId)) return undefined;
    try {
      return JSON.parse(await readFile(this.file(orgId), 'utf8')) as OrganizationRecord;
    } catch {
      return undefined;
    }
  }

  /** P-2: removes everything under the organization's directory (its record, audit log, invites and database). */
  async destroy(orgId: string): Promise<void> {
    if (!isValidOrgId(orgId)) return;
    const { rm } = await import('node:fs/promises');
    await this.serial(orgId, () => rm(orgDir(this.dataRootDir, orgId), { recursive: true, force: true }));
  }

  async list(): Promise<OrganizationRecord[]> {
    const ids = (await readdir(orgsRoot(this.dataRootDir)).catch(() => [] as string[])).filter(isValidOrgId).sort();
    const out: OrganizationRecord[] = [];
    for (const id of ids) {
      const o = await this.get(id);
      if (o !== undefined) out.push(o);
    }
    return out;
  }

  async listByIdentity(identityId: string): Promise<OrganizationRecord[]> {
    return (await this.list()).filter((o) => orgRoleOf(o, identityId) !== undefined);
  }

  /** The person's personal organization, made on first need. */
  async personalOf(identityId: string): Promise<OrganizationRecord> {
    return this.serial(`personal:${identityId}`, async () => {
      const found = (await this.list()).find((o) => o.personal === true && o.createdBy === identityId && o.deletion === undefined);
      return found ?? this.create({ name: 'Personal', createdBy: identityId, personal: true });
    });
  }

  /** Read-modify-write, serialized per organization; `change` returns the new record (or throws to refuse). */
  async update(
    orgId: string,
    change: (o: OrganizationRecord) => OrganizationRecord | Promise<OrganizationRecord>,
  ): Promise<OrganizationRecord> {
    return this.serial(orgId, async () => {
      const cur = await this.get(orgId);
      if (cur === undefined) throw new Error(`organization ${orgId} not found`);
      const next = await change(cur);
      await this.write(next);
      return next;
    });
  }

  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    this.queues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }
}

const stores = new Map<string, FsOrganizationStore>();
/** One store per data root, so writes to one organization are serialized across routes in this process. */
export function organizationStoreFor(dataRootDir: string): FsOrganizationStore {
  let s = stores.get(dataRootDir);
  if (s === undefined) stores.set(dataRootDir, (s = new FsOrganizationStore(dataRootDir)));
  return s;
}

/**
 * Instance operators: run the instance (health, backups, organization counts); separate from every organization role. Named by
 * identity id in `XO_INSTANCE_OPERATORS` (comma-separated). An operator who is not a member of an organization sees nothing in it.
 */
export function instanceOperators(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> {
  return new Set(
    (env['XO_INSTANCE_OPERATORS'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
  );
}

/**
 * P-1: may this identity reach a workspace, as far as its organization is concerned? A workspace without an organization (created
 * before P-1) has no organization check. One with an organization needs a member of it; without a data root to check, refused.
 */
export async function organizationAdmits(
  record: { readonly orgId?: string },
  identityId: string,
  dataRootDir: string | undefined,
): Promise<boolean> {
  if (record.orgId === undefined) return true;
  if (dataRootDir === undefined) return false;
  const org = await organizationStoreFor(dataRootDir).get(record.orgId);
  // P-2: during a deletion's grace period every workspace of the organization is closed
  return org !== undefined && org.deletion === undefined && orgRoleOf(org, identityId) !== undefined;
}
