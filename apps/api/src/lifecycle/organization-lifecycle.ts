/**
 * P-2 — an organization's lifecycle: invites, a complete export (and its import), and deletion with a grace period.
 *
 *   POST   /organizations/:orgId/invites              { role, email? }  owner/admin; the code is shown once (and mailed when it can be)
 *   GET    /organizations/:orgId/invites              pending invites, never their codes
 *   DELETE /organizations/:orgId/invites/:inviteId    revoke
 *   POST   /invites/accept                            { code }  any signed-in person: joins with the invite's role
 *   POST   /organizations/:orgId/export               owner: everything the organization holds, as one archive (S15: ?format=archive
 *                                                      streams a tar of any size)
 *   POST   /organizations/import                      the archive as the body: an owner of it, or the instance operator, restores it
 *   POST   /organizations/:orgId/deletion             owner: { confirmName } starts the grace period (XO_ORG_DELETION_GRACE_DAYS)
 *   DELETE /organizations/:orgId/deletion             owner: cancel
 *
 * During the grace period nothing is removed, every workspace of the organization is closed (404), and owners may still export or
 * cancel. After it, `purgeDueOrganizations` removes the workspaces' records and files and the organization's directory (record,
 * audit log, invites, knowledge database). The instance audit keeps one `organization.deleted` event with ids and counts.
 */
import { checkMembers } from '../plans/enforce.js';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { actorFromPrincipal, SYSTEM_ACTOR } from '@xo/audit';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { copyKnowledge, FsKnowledgeStore, isKnowledgeStoreEmpty } from '@xo/knowledge-base';
import { newCorrelationId, type AuditService } from '../audit/audit-service.js';
import { DEFAULT_STEP_UP_MAX_AGE_MINUTES } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, StreamBody, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  isOrgRole,
  isValidOrgId,
  orgDir,
  organizationStoreFor,
  orgRoleOf,
  orgsRoot,
  type OrganizationRecord,
  type OrgRole,
} from '../organizations/organization.js';
import { workspaceKnowledgeStore } from '../routes/knowledge-routes.js';
import { organizationAuditLog } from '../routes/organization-routes.js';
import { peopleStoreFor } from '../people/people-store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import type { SystemMail } from './system-mail.js';
import { isSealed } from '@xo/storage';
import { SEALED_AREAS, sealedStore, type SealedArea } from '../protection/encryption.js';
import { importMaxBytes, importStagedArchive, newStaging, organizationArchiveStream, stageArchive } from './org-archive.js';
import { eraseWorkspace, issueDeletionCertificate, newCertificateId, residueChecks } from './erasure.js';
import { isInstanceOperator } from '../instance/operators.js';

const INVITE_TTL_MS = 7 * 86_400_000;
const digest = (s: string | Uint8Array): string => createHash('sha256').update(s).digest('hex');

export function deletionGraceDays(env: Readonly<Record<string, string | undefined>>): number {
  const raw = (env['XO_ORG_DELETION_GRACE_DAYS'] ?? '').trim();
  if (raw === '') return 14;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 365) throw new Error(`XO_ORG_DELETION_GRACE_DAYS must be 0 to 365 (got "${raw}")`);
  return n;
}

interface Invite {
  readonly inviteId: string;
  readonly codeHash: string;
  readonly role: OrgRole;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly mailed: boolean;
  /** S14: the SHA-256 of the invited address, when the invite named one: only a person who proved that address can accept it. */
  readonly emailSha256?: string;
}

const invitesDir = (root: string, orgId: string) => join(orgDir(root, orgId), 'invites');

// ---- export and import --------------------------------------------------------------------------------------------------------

export interface ArchiveFile {
  readonly path: string;
  readonly sha256: string;
  readonly size: number;
  readonly base64: string;
}

export interface OrganizationArchive {
  readonly schema: 'xo.organization-export.v1';
  readonly orgId: string;
  readonly exportedAt: string;
  readonly workspaces: readonly string[];
  /** Every file, by archive path: org/…, workspaces/<id>/record.json, workspaces/<id>/data/…, workspaces/<id>/knowledge/… */
  readonly files: readonly ArchiveFile[];
}

async function filesUnder(root: string, skip: (rel: string) => boolean = () => false): Promise<string[]> {
  const out: string[] = [];
  async function walk(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      const rel = relative(root, p).split(sep).join('/');
      if (skip(rel)) continue;
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) out.push(rel);
    }
  }
  await walk(root);
  return out.sort();
}

const entry = (path: string, bytes: Buffer): ArchiveFile => ({
  path,
  sha256: digest(bytes),
  size: bytes.length,
  base64: bytes.toString('base64'),
});

/** Everything the organization holds, read consistently enough to restore: files as they are, knowledge through its verified copy. */
export async function exportOrganization(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  org: OrganizationRecord,
  maxBytes = 512 * 1024 * 1024,
): Promise<OrganizationArchive> {
  const files: ArchiveFile[] = [];
  let total = 0;
  const add = (path: string, bytes: Buffer) => {
    total += bytes.length;
    if (total > maxBytes)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `the organization holds more than a JSON export carries (${maxBytes} bytes): export it with ?format=archive, which has no size limit`,
      );
    files.push(entry(path, bytes));
  };
  const od = orgDir(dataConfig.dataRootDir, org.orgId);
  // the organization: its record and audit log (not invites: their digests are secrets; not its database: copied below)
  for (const rel of await filesUnder(od, (r) => r.startsWith('invites') || r.startsWith('knowledge.sqlite')))
    add(`org/${rel}`, await readFile(join(od, rel)));
  const workspaces = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(org.orgId));
  for (const w of workspaces) {
    add(`workspaces/${w.workspaceId}/record.json`, Buffer.from(JSON.stringify(w)));
    const wd = join(dataConfig.dataRootDir, w.workspaceId);
    // S4: sealed areas are exported opened (an archive is restored on another instance, under its own keys); data keys are not exported
    for (const rel of await filesUnder(
      wd,
      (r) => r === 'keys' || r.startsWith('keys/') || r === 'compile-cache' || r.startsWith('compile-cache/'),
    )) {
      let bytes: Buffer = await readFile(join(wd, rel));
      const area = rel.split('/')[0] as SealedArea;
      if (isSealed(bytes) && (SEALED_AREAS as readonly string[]).includes(area)) {
        const opened = await sealedStore(w, dataConfig, area).get(rel.slice(area.length + 1));
        if (!opened.ok) throw opened.error;
        bytes = Buffer.from(opened.value);
      }
      add(`workspaces/${w.workspaceId}/data/${rel}`, bytes);
    }
    // knowledge: copied (and verified) into a file store, whose files go into the archive
    const source = await workspaceKnowledgeStore(w, dataConfig);
    if (!(await isKnowledgeStoreEmpty(source))) {
      const tmp = await mkdtemp(join(tmpdir(), 'xo-export-kb-'));
      try {
        await copyKnowledge(source, await FsKnowledgeStore.open(tmp, w.workspaceId));
        for (const rel of await filesUnder(tmp)) add(`workspaces/${w.workspaceId}/knowledge/${rel}`, await readFile(join(tmp, rel)));
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  }
  return {
    schema: 'xo.organization-export.v1',
    orgId: org.orgId,
    exportedAt: new Date().toISOString(),
    workspaces: workspaces.map((w) => w.workspaceId).sort(),
    files,
  };
}

/** Restores an archive into this instance (an operator act): refused when the organization or any of its workspaces already exists. */
export async function importOrganization(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  archive: OrganizationArchive,
): Promise<{ readonly orgId: string; readonly workspaces: number; readonly files: number }> {
  if (archive.schema !== 'xo.organization-export.v1' || !isValidOrgId(archive.orgId))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not an organization export');
  for (const f of archive.files) {
    if (f.path.includes('..') || f.path.startsWith('/')) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'an archive path leaves its root');
    if (digest(Buffer.from(f.base64, 'base64')) !== f.sha256)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `${f.path} does not match its digest`);
  }
  if ((await stat(orgDir(dataConfig.dataRootDir, archive.orgId)).catch(() => undefined)) !== undefined)
    throw new XoError(ErrorCode.ALREADY_EXISTS, 'this organization already exists here');
  const write = async (target: string, f: ArchiveFile) => {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(f.base64, 'base64'), { mode: 0o600 });
  };
  for (const f of archive.files.filter((x) => x.path.startsWith('org/')))
    await write(join(orgDir(dataConfig.dataRootDir, archive.orgId), f.path.slice(4)), f);
  for (const id of archive.workspaces) {
    const pre = `workspaces/${id}/`;
    const recordFile = archive.files.find((f) => f.path === `${pre}record.json`)!;
    const record = JSON.parse(Buffer.from(recordFile.base64, 'base64').toString('utf8')) as WorkspaceRecord;
    if (workspaceStore.restore === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this workspace store cannot restore');
    await unwrap(workspaceStore.restore(record));
    for (const f of archive.files.filter((x) => x.path.startsWith(`${pre}data/`)))
      await write(join(dataConfig.dataRootDir, id, f.path.slice(`${pre}data/`.length)), f);
    const kb = archive.files.filter((x) => x.path.startsWith(`${pre}knowledge/`));
    if (kb.length > 0) {
      const tmp = await mkdtemp(join(tmpdir(), 'xo-import-kb-'));
      try {
        for (const f of kb) await write(join(tmp, f.path.slice(`${pre}knowledge/`.length)), f);
        await copyKnowledge(await FsKnowledgeStore.open(tmp, id), await workspaceKnowledgeStore(record, dataConfig));
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
  }
  return { orgId: archive.orgId, workspaces: archive.workspaces.length, files: archive.files.length };
}

// ---- deletion -----------------------------------------------------------------------------------------------------------------

/** Removes every organization whose grace period has passed, erasing each completely (S9) and certifying it. */
export async function purgeDueOrganizations(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  audit: AuditService | undefined,
  now: Date = new Date(),
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<readonly { readonly orgId: string; readonly workspaces: number; readonly certificateId: string; readonly complete: boolean }[]> {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const done: { orgId: string; workspaces: number; certificateId: string; complete: boolean }[] = [];
  for (const o of await orgs.list()) {
    if (o.deletion === undefined || Date.parse(o.deletion.purgeAfter) > now.getTime()) continue;
    const workspaces = workspaceStore.listByOrg === undefined ? [] : await unwrap(workspaceStore.listByOrg(o.orgId));
    const erased = [];
    for (const w of workspaces) erased.push(await eraseWorkspace(dataConfig, workspaceStore, w));
    await orgs.destroy(o.orgId);
    const checks = await residueChecks(dataConfig, workspaceStore, workspaces, o.orgId);
    const cert = await issueDeletionCertificate(dataConfig, env, {
      subject: { kind: 'organization', id: o.orgId },
      requestedBy: o.deletion.requestedBy,
      requestedAt: o.deletion.requestedAt,
      erasedAt: new Date().toISOString(),
      workspaces: erased,
      checks,
      ...(o.deletion.certificateId !== undefined ? { certificateId: o.deletion.certificateId } : {}),
    });
    done.push({ orgId: o.orgId, workspaces: workspaces.length, certificateId: cert.certificateId, complete: cert.complete });
    await audit?.tryRecord({
      action: 'organization.purge',
      actor: SYSTEM_ACTOR,
      correlationId: newCorrelationId(),
      target: { kind: 'organization', id: o.orgId },
      type: 'organization.deleted',
      outcome: cert.complete ? 'completed' : 'failed',
      metadata: { workspaces: workspaces.length, members: o.members.length, certificate: cert.certificateId, complete: cert.complete },
    });
  }
  return done;
}

async function unwrap<T>(r: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>): Promise<T> {
  const v = await r;
  if (!v.ok) throw v.error;
  return v.value;
}

// ---- routes -------------------------------------------------------------------------------------------------------------------

export function registerOrganizationLifecycleRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly audit: AuditService;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly mail: SystemMail | undefined;
  },
): void {
  const { dataConfig } = deps;
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const me = (req: ApiRequest) => {
    if (req.identity === undefined || req.principal === undefined)
      throw new XoError(ErrorCode.UNKNOWN, 'internal error: protected route reached with no authenticated principal');
    return { id: req.identity.identityId, kind: req.principal.kind === 'service' ? ('service' as const) : ('user' as const) };
  };
  async function memberOf(req: ApiRequest, allowed: readonly OrgRole[], action: string) {
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, me(req).id);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    if (!allowed.includes(role))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot ${action}`);
    return { org, role };
  }
  function recent(req: ApiRequest, action: string): void {
    const auth = req.authentication;
    if (auth === undefined || auth.credential === 'api-key') return;
    const max = req.stepUpMaxAgeMinutes ?? DEFAULT_STEP_UP_MAX_AGE_MINUTES;
    if (max === 0) return;
    const at = auth.authenticatedAt !== undefined ? Date.parse(auth.authenticatedAt) : Number.NaN;
    if (Number.isFinite(at) && Date.now() - at <= max * 60_000) return;
    throw new AuthError(ErrorCode.AUTH_STEP_UP_REQUIRED, `sign in again to ${action}: this needs a sign-in from the last ${max} minutes`);
  }
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return b.value as Record<string, unknown>;
  }
  const log = (
    orgId: string,
    actor: { id: string; kind: 'user' | 'service' },
    role: OrgRole | undefined,
    e: Parameters<ReturnType<typeof organizationAuditLog>['append']>[0] extends infer T ? Omit<T & object, 'actor'> : never,
  ) =>
    organizationAuditLog(dataConfig, orgId).append({
      ...(e as object),
      actor: { identityId: actor.id, kind: actor.kind, ...(role !== undefined ? { role } : {}) },
    } as never);

  router.post(
    '/organizations/:orgId/invites',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner', 'admin'], 'invite people');
      recent(req, 'invite someone');
      const b = await body(req);
      const inviteRole = b['role'];
      if (!isOrgRole(inviteRole)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"role" must be owner, admin or member');
      if (inviteRole === 'owner' && role !== 'owner')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only an owner can invite an owner');
      const email = b['email'];
      if (email !== undefined && (typeof email !== 'string' || !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/.test(email.trim())))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"email" must be an email address');
      const code = randomBytes(24).toString('base64url');
      const inv: Invite = {
        inviteId: `inv_${randomBytes(12).toString('hex')}`,
        codeHash: digest(code),
        role: inviteRole,
        createdBy: me(req).id,
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
        mailed: typeof email === 'string' && deps.mail !== undefined,
        ...(typeof email === 'string' ? { emailSha256: digest(email.trim().toLowerCase()) } : {}),
      };
      await mkdir(invitesDir(dataConfig.dataRootDir, org.orgId), { recursive: true, mode: 0o700 });
      await writeFile(join(invitesDir(dataConfig.dataRootDir, org.orgId), `${inv.inviteId}.json`), JSON.stringify(inv), { mode: 0o600 });
      if (inv.mailed)
        await deps.mail!.send({
          to: (email as string).trim(),
          subject: `You are invited to ${org.name} on XO`,
          text: `Sign in to XO, then accept with this code: ${code}\nIt works for 7 days.`,
        });
      await log(org.orgId, me(req), role, {
        event: 'organization.invite_created',
        result: 'succeeded',
        target: { kind: 'invite', id: inv.inviteId },
        detail: { role: inviteRole, mailed: inv.mailed },
      });
      // the code is shown once, here; only its digest is kept
      return json(
        201,
        { inviteId: inv.inviteId, role: inv.role, expiresAt: inv.expiresAt, mailed: inv.mailed, code },
        { 'cache-control': 'no-store' },
      );
    }),
  );

  router.get(
    '/organizations/:orgId/invites',
    guarded(async (req) => {
      const { org } = await memberOf(req, ['owner', 'admin'], 'see invites');
      const dir = invitesDir(dataConfig.dataRootDir, org.orgId);
      const out = [];
      for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith('.json')).sort()) {
        const i = JSON.parse(await readFile(join(dir, f), 'utf8')) as Invite;
        if (Date.parse(i.expiresAt) < Date.now()) continue;
        out.push({
          inviteId: i.inviteId,
          role: i.role,
          createdBy: i.createdBy,
          createdAt: i.createdAt,
          expiresAt: i.expiresAt,
          mailed: i.mailed,
        });
      }
      return json(200, { invites: out });
    }),
  );

  router.delete(
    '/organizations/:orgId/invites/:inviteId',
    guarded(async (req) => {
      const { org } = await memberOf(req, ['owner', 'admin'], 'revoke invites');
      const id = req.params['inviteId'] ?? '';
      if (!/^inv_[0-9a-f]{24}$/.test(id)) throw new NotFoundError('invite');
      const f = join(invitesDir(dataConfig.dataRootDir, org.orgId), `${id}.json`);
      if ((await stat(f).catch(() => undefined)) === undefined) throw new NotFoundError('invite');
      await rm(f, { force: true });
      return { status: 204, headers: {} };
    }),
  );

  router.post(
    '/invites/accept',
    guarded(async (req) => {
      const who = me(req);
      const code = (await body(req))['code'];
      if (typeof code !== 'string' || code.length < 20 || code.length > 100)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"code" must be the invite code');
      const h = digest(code);
      for (const o of await orgs.list()) {
        if (o.deletion !== undefined) continue;
        const dir = invitesDir(dataConfig.dataRootDir, o.orgId);
        for (const f of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith('.json'))) {
          const i = JSON.parse(await readFile(join(dir, f), 'utf8')) as Invite;
          if (i.codeHash !== h) continue;
          // S14: bound to the invited address, when it named one: the caller must have proved that address (a verified sign-in)
          if (i.emailSha256 !== undefined) {
            const verified = (await peopleStoreFor(dataConfig.dataRootDir).get(who.id)).email;
            if (verified === undefined || digest(verified.toLowerCase()) !== i.emailSha256)
              throw new XoError(
                ErrorCode.RUNTIME_PERMISSION_DENIED,
                'this invitation was sent to another email address: sign in with that address to accept it',
              );
          }
          // single use across processes: whoever renames it first spends it; everyone else finds nothing
          const claimed = join(dir, `${f}.claimed-${randomBytes(6).toString('hex')}`);
          try {
            await rename(join(dir, f), claimed);
          } catch {
            break;
          }
          await rm(claimed, { force: true });
          if (Date.parse(i.expiresAt) < Date.now()) break;
          if (orgRoleOf(o, who.id) !== undefined)
            throw new XoError(ErrorCode.ALREADY_EXISTS, 'you are already a member of this organization');
          await checkMembers(dataConfig, o, deps.audit);
          await orgs.update(o.orgId, (x) => ({
            ...x,
            members: [...x.members, { identityId: who.id, role: i.role, addedBy: i.createdBy, addedAt: new Date().toISOString() }],
          }));
          await log(o.orgId, who, i.role, {
            event: 'organization.member_added',
            result: 'succeeded',
            target: { kind: 'member', id: who.id },
            detail: { role: i.role, through: 'invite', inviteId: i.inviteId },
          });
          return json(201, { orgId: o.orgId, name: o.name, role: i.role });
        }
      }
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this invite code is not valid or has expired');
    }),
  );

  router.post(
    '/organizations/:orgId/export',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'export everything');
      recent(req, 'export the organization');
      // S15: `?format=archive` streams every byte as a tar archive while it downloads, at any size (the JSON form stays for small
      // organisations and is refused over 512 MB)
      if (req.query.get('format') === 'archive') {
        const workspaces = deps.workspaceStore.listByOrg === undefined ? [] : await unwrap(deps.workspaceStore.listByOrg(org.orgId));
        const actor = me(req);
        await log(org.orgId, actor, role, {
          event: 'organization.export_started',
          result: 'succeeded',
          target: { kind: 'organization', id: org.orgId },
          detail: { workspaces: workspaces.length, format: 'archive' },
        });
        const stream = organizationArchiveStream(dataConfig, deps.workspaceStore, org, workspaces, (m) =>
          log(org.orgId, actor, role, {
            event: 'organization.exported',
            result: 'succeeded',
            target: { kind: 'organization', id: org.orgId },
            detail: { workspaces: m.workspaces.length, files: m.files.length, bytes: m.totalBytes, format: 'archive' },
          }).then(() => undefined),
        );
        return {
          status: 200,
          headers: {
            'content-type': 'application/x-tar',
            'cache-control': 'no-store',
            'content-disposition': `attachment; filename="${org.orgId}-export.tar"`,
          },
          body: new StreamBody(stream),
        };
      }
      const archive = await exportOrganization(dataConfig, deps.workspaceStore, org);
      await log(org.orgId, me(req), role, {
        event: 'organization.exported',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
        detail: { workspaces: archive.workspaces.length, files: archive.files.length },
      });
      return json(200, archive, {
        'cache-control': 'no-store',
        'content-disposition': `attachment; filename="${org.orgId}-export.json"`,
      });
    }),
  );

  // S15: an organisation's archive, uploaded as it is (any size up to XO_ORG_IMPORT_MAX_GB), restored here. Only an owner of the
  // exported organisation (by identity) or the instance operator may import it; it is refused, with nothing written, when the
  // organisation or one of its workspaces already exists.
  router.post(
    '/organizations/import',
    guarded(async (req) => {
      const who = me(req);
      recent(req, 'import an organization');
      if (req.bodyStream === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the archive must be the request body');
      const staging = await newStaging(dataConfig.dataRootDir);
      try {
        const { manifest, read } = await stageArchive(req.bodyStream(), staging, importMaxBytes(deps.env));
        const operator = await isInstanceOperator(deps.env, dataConfig.dataRootDir, who.id);
        const r = await importStagedArchive(
          dataConfig,
          deps.workspaceStore,
          staging,
          manifest,
          read,
          (org) => operator || (org !== undefined && orgRoleOf(org, who.id) === 'owner'),
        );
        await log(r.orgId, who, operator ? undefined : 'owner', {
          event: 'organization.imported',
          result: 'succeeded',
          target: { kind: 'organization', id: r.orgId },
          detail: { workspaces: r.workspaces, files: r.files, bytes: r.bytes },
        });
        return json(201, r);
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    }),
  );

  router.post(
    '/organizations/:orgId/deletion',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'delete the organization');
      recent(req, 'delete the organization');
      const b = await body(req);
      if (b['confirmName'] !== org.name)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'to delete it, give the organization\'s exact name as "confirmName"');
      if (org.deletion !== undefined) return json(200, { deletion: org.deletion });
      const days = deletionGraceDays(deps.env);
      const now = new Date();
      const deletion = {
        requestedAt: now.toISOString(),
        requestedBy: me(req).id,
        purgeAfter: new Date(now.getTime() + days * 86_400_000).toISOString(),
        // S9: the certificate's id is known now, so the owner can fetch it after the purge (GET /deletion-certificates/:id)
        certificateId: newCertificateId(),
      };
      await orgs.update(org.orgId, (o) => ({ ...o, deletion }));
      await log(org.orgId, me(req), role, {
        event: 'organization.deletion_requested',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
        detail: { graceDays: days },
      });
      return json(202, { deletion, graceDays: days });
    }),
  );

  router.delete(
    '/organizations/:orgId/deletion',
    guarded(async (req) => {
      const { org, role } = await memberOf(req, ['owner'], 'cancel the deletion');
      if (org.deletion === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'no deletion is pending');
      await orgs.update(org.orgId, (o) => {
        const { deletion: _d, ...rest } = o;
        void _d;
        return rest;
      });
      await log(org.orgId, me(req), role, {
        event: 'organization.deletion_cancelled',
        result: 'succeeded',
        target: { kind: 'organization', id: org.orgId },
      });
      return json(200, { cancelled: true });
    }),
  );
  void actorFromPrincipal;
  void orgsRoot;
}
