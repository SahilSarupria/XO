/**
 * S9 — complete erasure of a workspace or an organization, and a signed certificate of deletion.
 *
 * Erasure removes, for each workspace:
 *   - its directory (sources, runs, journals, credentials, its audit log, everything under `<data>/<workspaceId>/`);
 *   - its knowledge rows in the SQL store, SQLite or PostgreSQL (`eraseTenant`), then compacts the store so the deleted rows are
 *     not recoverable from the database files (SQLite `secure_delete` plus a WAL checkpoint; PostgreSQL `VACUUM`);
 *   - every instance-level reference to it: invitation pointers, pairing codes, pending consents, "last opened" times, schedule
 *     slots;
 *   - its record.
 *
 * Then a residue check runs: the record is gone, the directory is gone, the knowledge store holds no row for it, and no file under
 * the data directory names it, except the two places that keep identifiers on purpose (the instance's own audit log, ids and
 * counts only, and the deletion certificates). The certificate records what was removed (counts only), every check and its
 * result, and is signed with the instance's governed Ed25519 key (`XO_APPROVAL_SIGNING_KEY`), so anyone holding the instance's
 * public key can verify it. It holds no personal data: ids, counts and times.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { canonicalJson } from '@xo/workflow-ir';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { orgDir } from '../organizations/organization.js';
import { approvalKeyring, currentPublicKeys } from '../pre-execution/approval-keys.js';
import { forgetKnowledgeStore, workspaceKnowledgeStore } from '../routes/knowledge-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

/** Paths (relative to the data directory) that keep identifiers on purpose and are not scanned for residue. */
export const RETAINED_ON_PURPOSE: readonly { readonly path: string; readonly why: string }[] = [
  { path: '_instance', why: "the instance's own audit log: identifiers and counts only, kept for integrity" },
  { path: 'deletion-certificates', why: 'the certificates of deletion themselves (identifiers, counts and times only)' },
  { path: 'approval-keys', why: "the instance's signing keyring (no customer data)" },
  {
    path: '_orgs/*/audit',
    why: "the organization's own audit log (identifiers and counts only), erased with the organization",
  },
];

export interface ErasedWorkspace {
  readonly workspaceId: string;
  readonly files: number;
  readonly bytes: number;
  readonly knowledgeRows: number;
  readonly references: number;
}

export interface ResidueCheck {
  readonly check: string;
  readonly passed: boolean;
  /** Counts or relative paths only (never content). */
  readonly detail?: string;
}

export interface DeletionCertificateBody {
  readonly schema: 'xo.deletion-certificate.v1';
  readonly certificateId: string;
  readonly subject: { readonly kind: 'workspace' | 'organization'; readonly id: string };
  readonly requestedBy: string;
  readonly requestedAt: string;
  readonly erasedAt: string;
  readonly workspaces: readonly ErasedWorkspace[];
  readonly checks: readonly ResidueCheck[];
  readonly complete: boolean;
  readonly retained: readonly string[];
}

export interface DeletionCertificate extends DeletionCertificateBody {
  readonly signature: { readonly alg: 'Ed25519'; readonly keyId: string; readonly value: string };
}

const CERT_ID = /^del_[0-9a-f]{20}$/;
export const newCertificateId = (): string => `del_${randomBytes(10).toString('hex')}`;
const certDir = (root: string): string => join(root, 'deletion-certificates');

async function walk(root: string, skip: (rel: string) => boolean): Promise<{ rel: string; size: number }[]> {
  const out: { rel: string; size: number }[] = [];
  async function go(d: string): Promise<void> {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      const rel = relative(root, p).split(sep).join('/');
      if (skip(rel)) continue;
      if (e.isDirectory()) await go(p);
      else if (e.isFile()) out.push({ rel, size: (await stat(p).catch(() => undefined))?.size ?? 0 });
    }
  }
  await go(root);
  return out;
}

const retained = (rel: string): boolean =>
  RETAINED_ON_PURPOSE.some((r) => {
    const re = new RegExp(`^${r.path.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]+')}(?:/|$)`);
    return re.test(rel);
  });

/** Removes every instance-level file that points at the workspace (small JSON pointers) and strips it from per-person records. */
async function removeReferences(root: string, workspaceId: string): Promise<number> {
  let n = 0;
  const needle = JSON.stringify(workspaceId);
  for (const dir of ['agent-pairings', 'oauth-pending', join('_people', 'invited')]) {
    for (const f of await walk(join(root, dir), () => false)) {
      if (f.size > 1_048_576) continue;
      const p = join(root, dir, f.rel);
      const text = await readFile(p, 'utf8').catch(() => '');
      if (text.includes(`"workspaceId":${needle}`)) {
        await rm(p, { force: true });
        n++;
      }
    }
  }
  const people = join(root, '_people', 'by-identity');
  for (const f of await walk(people, () => false)) {
    const p = join(people, f.rel);
    try {
      const person = JSON.parse(await readFile(p, 'utf8')) as { opened?: Record<string, string> };
      if (person.opened?.[workspaceId] === undefined) continue;
      const { [workspaceId]: _gone, ...rest } = person.opened;
      void _gone;
      await writeFile(p, JSON.stringify({ ...person, opened: rest }), { mode: 0o600 });
      n++;
    } catch {
      /* unreadable: left for the residue check to report */
    }
  }
  // schedule slots and any other engine state that names the workspace: small JSON files under automation/
  for (const f of await walk(join(root, 'automation'), () => false)) {
    if (f.size > 4_194_304) continue;
    const p = join(root, 'automation', f.rel);
    const text = await readFile(p, 'utf8').catch(() => '');
    if (!text.includes(workspaceId)) continue;
    if (f.rel.endsWith('.jsonl')) {
      const kept = text.split('\n').filter((l) => !l.includes(workspaceId));
      await writeFile(p, kept.join('\n'));
    } else await rm(p, { force: true });
    n++;
  }
  return n;
}

/** Erases one workspace completely. The caller has already checked who may do this. */
export async function eraseWorkspace(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  w: WorkspaceRecord,
): Promise<ErasedWorkspace> {
  const root = dataConfig.dataRootDir;
  const dir = join(root, w.workspaceId);
  const files = await walk(dir, () => false);
  let knowledgeRows = 0;
  if ((dataConfig.knowledgeStore?.kind ?? 'sqlite') !== 'file') {
    const store = await workspaceKnowledgeStore(w, dataConfig);
    const rows = (await store.eraseTenant?.()) ?? {};
    knowledgeRows = Object.values(rows).reduce((a, b) => a + b, 0);
  }
  forgetKnowledgeStore(w.workspaceId);
  await rm(dir, { recursive: true, force: true });
  const references = await removeReferences(root, w.workspaceId);
  if (workspaceStore.remove !== undefined) {
    const r = await workspaceStore.remove(w.workspaceId);
    if (!r.ok) throw r.error;
  }
  return {
    workspaceId: w.workspaceId,
    files: files.length,
    bytes: files.reduce((a, f) => a + f.size, 0),
    knowledgeRows,
    references,
  };
}

/** Scans the data directory for any file whose path or content names one of `ids` (outside what is retained on purpose). */
export async function findResidue(root: string, ids: readonly string[]): Promise<string[]> {
  const hits: string[] = [];
  const needles = ids.map((id) => Buffer.from(id));
  for (const f of await walk(root, retained)) {
    if (ids.some((id) => f.rel.includes(id))) {
      hits.push(f.rel);
      continue;
    }
    if (f.size > 256 * 1024 * 1024) continue; // a file this large is not a pointer; reported by name above when it names one
    const bytes = await readFile(join(root, f.rel)).catch(() => undefined);
    if (bytes !== undefined && needles.some((n) => bytes.includes(n))) hits.push(f.rel);
  }
  return hits.sort();
}

/** The checks a certificate records, after erasure. `records` are the erased workspaces as they were. */
export async function residueChecks(
  dataConfig: WorkspaceDataConfig,
  workspaceStore: WorkspaceStore,
  records: readonly WorkspaceRecord[],
  orgId: string | undefined,
): Promise<ResidueCheck[]> {
  const root = dataConfig.dataRootDir;
  const checks: ResidueCheck[] = [];
  for (const w of records) {
    const rec = await workspaceStore.get(w.workspaceId);
    checks.push({ check: `record of ${w.workspaceId} removed`, passed: !rec.ok });
    const dir = await stat(join(root, w.workspaceId)).catch(() => undefined);
    checks.push({ check: `directory of ${w.workspaceId} removed`, passed: dir === undefined });
    if ((dataConfig.knowledgeStore?.kind ?? 'sqlite') !== 'file') {
      const sqliteFile =
        (dataConfig.knowledgeStore?.kind ?? 'sqlite') === 'sqlite' && w.orgId !== undefined
          ? join(orgDir(root, w.orgId), 'knowledge.sqlite')
          : undefined;
      const fileGone = sqliteFile !== undefined && (await stat(sqliteFile).catch(() => undefined)) === undefined;
      if (fileGone) checks.push({ check: `knowledge of ${w.workspaceId}: its database was removed`, passed: true });
      else {
        const store = await workspaceKnowledgeStore(w, dataConfig);
        const left = (await store.countTenantRows?.()) ?? {};
        const total = Object.values(left).reduce((a, b) => a + b, 0);
        forgetKnowledgeStore(w.workspaceId);
        checks.push({ check: `knowledge rows of ${w.workspaceId}: none left`, passed: total === 0, detail: `${total} rows` });
      }
    }
  }
  if (orgId !== undefined) {
    const od = await stat(orgDir(root, orgId)).catch(() => undefined);
    checks.push({ check: `organization ${orgId}: its directory (record, audit log, invites, database) removed`, passed: od === undefined });
  }
  const ids = [...records.map((w) => w.workspaceId), ...(orgId !== undefined ? [orgId] : [])];
  const hits = await findResidue(root, ids);
  checks.push({
    check: 'no file in the data directory names the erased workspaces or organization',
    passed: hits.length === 0,
    detail: hits.length === 0 ? 'none found' : `${hits.length} found: ${hits.slice(0, 10).join(', ')}`,
  });
  return checks;
}

/** Signs and stores a certificate with the instance's governed key. */
export async function issueDeletionCertificate(
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  body: Omit<DeletionCertificateBody, 'schema' | 'certificateId' | 'complete' | 'retained'> & { readonly certificateId?: string },
): Promise<DeletionCertificate> {
  const keys = await approvalKeyring(dataConfig.dataRootDir, env);
  const { certificateId, ...rest } = body;
  const unsigned: DeletionCertificateBody = {
    schema: 'xo.deletion-certificate.v1',
    certificateId: certificateId !== undefined && CERT_ID.test(certificateId) ? certificateId : newCertificateId(),
    ...rest,
    complete: body.checks.every((c) => c.passed),
    retained: RETAINED_ON_PURPOSE.map((r) => r.why),
  };
  const value = edSign(null, Buffer.from(canonicalJson(unsigned)), createPrivateKey(keys.active.privateKeyPem)).toString('base64');
  const cert: DeletionCertificate = { ...unsigned, signature: { alg: 'Ed25519', keyId: keys.active.keyId, value } };
  await mkdir(certDir(dataConfig.dataRootDir), { recursive: true, mode: 0o700 });
  await writeFile(join(certDir(dataConfig.dataRootDir), `${cert.certificateId}.json`), JSON.stringify(cert, null, 2), {
    flag: 'wx',
    mode: 0o600,
  });
  return cert;
}

export async function readDeletionCertificate(dataRootDir: string, certificateId: string): Promise<DeletionCertificate> {
  if (!CERT_ID.test(certificateId)) throw new NotFoundError(`deletion certificate "${certificateId}"`);
  try {
    return JSON.parse(await readFile(join(certDir(dataRootDir), `${certificateId}.json`), 'utf8')) as DeletionCertificate;
  } catch {
    throw new NotFoundError(`deletion certificate "${certificateId}"`);
  }
}

export async function listDeletionCertificates(dataRootDir: string): Promise<DeletionCertificate[]> {
  const names = (await readdir(certDir(dataRootDir)).catch(() => [] as string[])).filter((n) => n.endsWith('.json')).sort();
  const out: DeletionCertificate[] = [];
  for (const n of names) out.push(await readDeletionCertificate(dataRootDir, n.slice(0, -5)));
  return out;
}

/** Verifies a certificate against the instance keyring: which key signed it, or a reason it does not verify. */
export async function verifyDeletionCertificate(
  dataRootDir: string,
  cert: unknown,
): Promise<{ readonly valid: boolean; readonly keyId?: string; readonly reason?: string }> {
  if (typeof cert !== 'object' || cert === null) return { valid: false, reason: 'not a certificate' };
  const c = cert as Partial<DeletionCertificate>;
  if (c.schema !== 'xo.deletion-certificate.v1' || c.signature?.alg !== 'Ed25519') return { valid: false, reason: 'unknown schema' };
  const { signature, ...body } = c as DeletionCertificate;
  const keys = await currentPublicKeys(dataRootDir);
  const pem = keys.get(signature.keyId);
  if (pem === undefined) return { valid: false, reason: 'signed by a key this instance does not know' };
  const ok = edVerify(null, Buffer.from(canonicalJson(body)), createPublicKey(pem), Buffer.from(signature.value, 'base64'));
  return ok ? { valid: true, keyId: signature.keyId } : { valid: false, reason: 'the signature does not match the content' };
}

/** A short fingerprint of a certificate (for an audit entry, which may not carry long opaque values). */
export const certificateFingerprint = (cert: DeletionCertificate): string =>
  createHash('sha256').update(canonicalJson(cert)).digest('hex').slice(0, 16);

export function requireConfirmation(given: unknown, expected: string, what: string): void {
  if (given !== expected) throw new XoError(ErrorCode.INVALID_ARGUMENT, `to delete it, give the ${what} exactly as "confirm"`);
}
