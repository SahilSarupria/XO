/**
 * ADR 0093 — the organisation as a private, versioned XO package.
 *
 * The organisation stays live: what people say and approve keeps changing what XO understands (ADR 0091). A snapshot is a
 * signed `.xo` package of that understanding at one moment, versioned (1.0.0, 1.0.1, …), kept in the workspace, and never
 * published anywhere by XO. It carries:
 *
 * - `knowledge_graph`: the organisation's approved statements (what its lists and documents are, its words, how things relate);
 * - `workflows`: the goals of its approved workflows, and the capabilities each uses (contract ids and kinds, never a row);
 * - the shapes of its integrations and applications (names, kinds of system, operations' contracts and requests) and which XO
 *   packages it had installed: never an address, a key, a row or a value.
 *
 * It is signed with the workspace's own Ed25519 key (kept sealed under the instance's credentials key); its public key is given
 * with every export, so another workspace can check it. Importing a snapshot PROPOSES its statements as one change set for a
 * person to review; nothing is approved by importing, integrations and applications are listed for a manager to attach again
 * (with their own keys), and packages for a manager to install from the Library.
 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Ed25519Signer } from '@xo/crypto';
import { tenantKey } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import {
  hashComponent,
  ManifestBuilder,
  PackageSigner,
  PackageVerifier,
  packBundle,
  unpackArchive,
  type PackageBundle,
} from '@xo/package-sdk';
import { listApplications } from '../capabilities/applications.js';
import { listIntegrations } from '../capabilities/integrations.js';
import { installedPackages } from '../capabilities/packages.js';
import { engineDir } from '../constructed/engine.js';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { currentSources } from '../goals/workspace-view.js';
import { organisationStatements, proposeImportedStatements, workspaceOrganisation } from './organisation.js';
import { listPolicies, proposeImportedPolicies } from './policies.js';

interface Ctx {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
type Actor = { readonly id: string; readonly kind: string };

export const SNAPSHOT_FORMAT = 'xo.organisation/1';
const MAX_ARCHIVE = 20 * 1024 * 1024;

export interface SnapshotSummary {
  readonly name: string;
  readonly version: string;
  readonly fingerprint: string;
  readonly signerDid: string;
  readonly publicKeyPem: string;
  readonly createdAt: string;
  readonly createdBy: string;
  readonly bytes: number;
  /** ADR 0094: the latest earlier version with exactly the same content (the same fingerprint), when there is one. */
  readonly sameAs?: string;
  readonly contents: {
    readonly statements: number;
    readonly policies: number;
    readonly sources: number;
    readonly workflows: number;
    readonly integrations: number;
    readonly applications: number;
    readonly packages: number;
  };
}

const dir = (c: Ctx) => engineDir(c, 'snapshots');
const indexFile = (c: Ctx) => join(dir(c), 'index.json');
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
export const snapshotName = (workspaceId: string) =>
  `org_${workspaceId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 40)}`;
const signerDid = (workspaceId: string) => `did:xo:workspace:${workspaceId}`;

async function readIndex(c: Ctx): Promise<SnapshotSummary[]> {
  try {
    return JSON.parse(await readFile(indexFile(c), 'utf8')) as SnapshotSummary[];
  } catch {
    return [];
  }
}
async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  const tmp = `${path}.${randomBytes(4).toString('hex')}`;
  await writeFile(tmp, data, { mode: 0o600 });
  await rename(tmp, path);
}

// ---------------------------------------------------------------------------------------------------------------------------
// The workspace's signing key, sealed

async function sealingKey(c: Ctx): Promise<Buffer> {
  const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
  if (config === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'snapshots need XO_CREDENTIALS_KEY on this instance (their signing key is kept sealed)',
    );
  return tenantKey(config.masterKey, `\u0000organisation-snapshots:${c.workspace.workspaceId}`);
}

async function signingKey(c: Ctx): Promise<{ readonly privateKeyPem: string; readonly publicKeyPem: string }> {
  const file = join(dir(c), 'signing-key.json');
  const key = await sealingKey(c);
  try {
    const s = JSON.parse(await readFile(file, 'utf8')) as { iv: string; tag: string; data: string; publicKeyPem: string };
    const de = createDecipheriv('aes-256-gcm', key, Buffer.from(s.iv, 'base64'));
    de.setAAD(Buffer.from(c.workspace.workspaceId));
    de.setAuthTag(Buffer.from(s.tag, 'base64'));
    const privateKeyPem = Buffer.concat([de.update(Buffer.from(s.data, 'base64')), de.final()]).toString('utf8');
    return { privateKeyPem, publicKeyPem: s.publicKeyPem };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const pair = new Ed25519Signer().generateKeyPair();
  const iv = randomBytes(12);
  const ci = createCipheriv('aes-256-gcm', key, iv);
  ci.setAAD(Buffer.from(c.workspace.workspaceId));
  const data = Buffer.concat([ci.update(pair.privateKey, 'utf8'), ci.final()]);
  await writeAtomic(
    file,
    JSON.stringify({
      iv: iv.toString('base64'),
      tag: ci.getAuthTag().toString('base64'),
      data: data.toString('base64'),
      publicKeyPem: pair.publicKey,
    }),
  );
  return { privateKeyPem: pair.privateKey, publicKeyPem: pair.publicKey };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Export

/** Text with every file name it holds replaced by “a file”. */
const withoutNames = (text: string, names: readonly string[]): string => names.reduce((t, n) => t.split(n).join('a file'), text);
const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
const nextVersion = (all: readonly SnapshotSummary[]): string => {
  const last = all
    .map((s) => s.version.split('.').map(Number) as [number, number, number])
    .sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])[0];
  return last === undefined ? '1.0.0' : `${last[0]}.${last[1]}.${last[2] + 1}`;
};

/** A new signed, versioned snapshot of the organisation, kept in the workspace. */
export async function exportOrganisation(c: Ctx, by: string): Promise<SnapshotSummary> {
  const all = await readIndex(c);
  if (all.length >= 200) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'a workspace keeps at most 200 snapshots');
  const name = snapshotName(c.workspace.workspaceId);
  const version = nextVersion(all);
  const statements = await organisationStatements(c.workspace, c.dataConfig);
  const workflows = (await constructedWorkflowsStore(c.workspace, c.dataConfig).list()).map((w) => ({
    name: w.name,
    goal: w.goal,
    approvedAt: w.approvedAt,
    capabilities: (w.trace.capabilities?.uses ?? []).map((u) => ({ capability: u.capability, kind: u.kind, via: u.means.via })),
  }));
  const integrations = (await listIntegrations(c)).map((i) => ({
    name: i.name,
    system: i.system,
    auth: i.auth.kind,
    operations: i.operations.map(({ operationId: _o, verified: _v, ...o }) => o),
  }));
  const applications = (await listApplications(c)).map((a) => ({ name: a.name, version: a.version, system: a.system, digest: a.digest }));
  const packages = (await installedPackages(c)).map((p) => ({ name: p.name, version: p.version }));
  // ADR 0094: the organisation's own rules, and references to the data it was understood from: each source by its id, kind,
  // size and content digest, and each list by its name and columns. Never a file name, a row or a value.
  const policies = (await listPolicies(c.workspace, c.dataConfig)).map(({ policyId: _p, statedAt: _s, basis: _b, ...p }) => p);
  const current = await currentSources(c.workspace, c.dataConfig);
  const names = current.map((r) => r.originalFilename).filter((n) => n.length >= 3);
  const sources = current
    .map((r) => ({ sourceId: r.sourceId, kind: r.extension, bytes: r.byteSize, sha256: r.digestSha256 }))
    .sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const lists =
    (await workspaceOrganisation(c.workspace, c.dataConfig).catch(() => undefined))?.model.entityTypes.map((e) => ({
      entityTypeId: e.id,
      name: e.name,
      columns: e.attributes.map((a) => ({ header: a.header, role: a.role })),
    })) ?? [];
  const at = new Date().toISOString();
  const base = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version, creatorDid: signerDid(c.workspace.workspaceId) })
    .setCompatibility({ modelFamilies: [], fallbackPolicy: 'degrade_gracefully' })
    .setMetadata({
      domain: 'organisation',
      description: `How this organisation works, as XO understood it on ${at.slice(0, 10)}`,
      scope: ['private organisational knowledge'],
      limitations: ['holds no address, key, row or value', 'importing proposes its knowledge for review; nothing is approved by it'],
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'organisation/statements.json',
      data: enc({
        format: SNAPSHOT_FORMAT,
        // a statement's words may name the file it was said about; a file name can carry a person's name, so it never leaves
        statements: statements.map((s) => ({
          subject: s.subject,
          predicate: s.predicate,
          value: s.value,
          text: withoutNames(s.text, names),
          basis: s.basis,
        })),
        policies,
        lists,
        sources,
      }),
      required: true,
    })
    .addComponent({
      kind: 'workflows',
      path: 'organisation/workflows.json',
      data: enc({ format: SNAPSHOT_FORMAT, workflows, integrations, applications, packages }),
      required: false,
    });
  const unsigned = base.build();
  if (!unsigned.ok) throw unsigned.error;
  const key = await signingKey(c);
  const signature = new PackageSigner().sign(
    unsigned.value.manifest,
    signerDid(c.workspace.workspaceId),
    'creator',
    key.privateKeyPem,
    key.publicKeyPem,
  );
  const signed = base.addSignature(signature).build();
  if (!signed.ok) throw signed.error;
  const bytes = await packBundle(signed.value);
  await writeAtomic(join(dir(c), `${version}.xo`), bytes);
  const summary: SnapshotSummary = {
    name,
    version,
    fingerprint: signed.value.manifest.merkleRoot ?? '',
    signerDid: signature.signerDid,
    publicKeyPem: key.publicKeyPem,
    createdAt: at,
    createdBy: by,
    bytes: bytes.byteLength,
    ...(() => {
      const same = [...all].reverse().find((x) => x.fingerprint === (signed.value.manifest.merkleRoot ?? ''));
      return same !== undefined ? { sameAs: same.version } : {};
    })(),
    contents: {
      statements: statements.length,
      policies: policies.length,
      sources: sources.length,
      workflows: workflows.length,
      integrations: integrations.length,
      applications: applications.length,
      packages: packages.length,
    },
  };
  await writeAtomic(indexFile(c), JSON.stringify([...all, summary]));
  return summary;
}

export async function listSnapshots(c: Ctx): Promise<SnapshotSummary[]> {
  return (await readIndex(c)).slice().reverse();
}

export async function readSnapshot(c: Ctx, version: string): Promise<{ summary: SnapshotSummary; bytes: Uint8Array }> {
  if (!/^\d+\.\d+\.\d+$/.test(version)) bad('a snapshot version is like 1.0.3');
  const summary = (await readIndex(c)).find((s) => s.version === version);
  if (summary === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'no such snapshot');
  return { summary, bytes: new Uint8Array(await readFile(join(dir(c), `${version}.xo`))) };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Import

export interface ImportOutcome {
  readonly name: string;
  readonly version: string;
  readonly signature: 'verified' | 'not checked: no public key given';
  readonly signerDid: string;
  readonly fromThisWorkspace: boolean;
  readonly changeSetId?: string;
  readonly proposed: number;
  readonly alreadyHeld: number;
  readonly refused: number;
  /** ADR 0094: the organisation's rules, proposed as a change set of their own (never approved by importing). */
  readonly policies: { readonly changeSetId?: string; readonly proposed: number; readonly alreadyHeld: number; readonly refused: number };
  /** For a manager to attach again, with their own keys. */
  readonly integrations: readonly { readonly name: string; readonly system: string; readonly operations: number }[];
  readonly applications: readonly { readonly name: string; readonly version: string }[];
  /** For a manager to install from the Library. */
  readonly packages: readonly { readonly name: string; readonly version: string }[];
}

function component(bundle: PackageBundle, kind: string): unknown {
  const entry = (bundle.manifest.components as Record<string, { hash: string } | undefined>)[kind];
  const comp = bundle.components.find((x) => x.kind === kind);
  if (entry === undefined || comp === undefined) return undefined;
  // every component is checked against the manifest's hash before a byte of it is read
  if (hashComponent(comp) !== entry.hash)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `the snapshot's ${kind} does not match its manifest`);
  try {
    return JSON.parse(new TextDecoder().decode(comp.data)) as unknown;
  } catch {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `the snapshot's ${kind} is not JSON`);
  }
}

/**
 * Reads a snapshot archive, checks its components against its manifest and its signature (with the key given, or this
 * workspace's own), and proposes its statements for review. A signature that does not verify refuses the whole import.
 */
export async function importOrganisation(c: Ctx, actor: Actor, archive: Uint8Array, publicKeyPem?: string): Promise<ImportOutcome> {
  if (archive.byteLength === 0 || archive.byteLength > MAX_ARCHIVE) bad('a snapshot is a .xo archive of up to 20 MB');
  const unpacked = await unpackArchive(archive, { maxDecompressedBytes: 64 * 1024 * 1024 });
  if (!unpacked.ok) bad(`that is not an XO package: ${unpacked.error.message}`);
  const bundle = (unpacked as { ok: true; value: PackageBundle }).value;
  const m = bundle.manifest;
  if (!/^org_[a-z0-9_]{1,40}$/.test(m.name)) bad('that package is not an organisation snapshot');
  const sig = (m.signatures ?? [])[0];
  if (sig === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the snapshot is not signed');
  const own = sig.signerDid === signerDid(c.workspace.workspaceId);
  const key = publicKeyPem ?? (own ? (await signingKey(c)).publicKeyPem : undefined);
  let signature: ImportOutcome['signature'] = 'not checked: no public key given';
  if (key !== undefined) {
    if (!new PackageVerifier().verifyOne(m, { ...sig, publicKeyPem: key }))
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `the snapshot's signature does not verify against ${publicKeyPem !== undefined ? 'the key given' : 'this workspace’s key'}`,
      );
    signature = 'verified';
  }
  const kg = component(bundle, 'knowledge_graph') as { format?: unknown; statements?: unknown; policies?: unknown } | undefined;
  if (kg?.format !== SNAPSHOT_FORMAT || !Array.isArray(kg.statements)) bad('the snapshot holds no organisation statements');
  const rest = (component(bundle, 'workflows') ?? {}) as {
    integrations?: { name?: unknown; system?: unknown; operations?: unknown[] }[];
    applications?: { name?: unknown; version?: unknown }[];
    packages?: { name?: unknown; version?: unknown }[];
  };
  const r = await proposeImportedStatements(
    c.workspace,
    c.dataConfig,
    actor,
    (kg!.statements as Record<string, unknown>[]).map((s) => ({
      subject: s['subject'] as string,
      predicate: s['predicate'] as string,
      value: s['value'] as Record<string, unknown>,
      text: s['text'] as string,
    })),
    `snapshot:${m.name}@${m.version}`,
    `from the snapshot ${m.name}@${m.version} (${sig.signerDid}${signature === 'verified' ? ', signature verified' : ', signature not checked'}), proposed by ${actor.id}`,
  );
  const rules = Array.isArray(kg!.policies)
    ? await proposeImportedPolicies(
        c.workspace,
        c.dataConfig,
        actor,
        kg!.policies as unknown[],
        `snapshot:${m.name}@${m.version}`,
        `from the snapshot ${m.name}@${m.version} (${sig.signerDid}), proposed by ${actor.id}`,
      )
    : { proposed: 0, alreadyHeld: 0, refused: 0 };
  const s = (v: unknown) => (typeof v === 'string' ? v.slice(0, 80) : '');
  return {
    name: m.name,
    version: m.version,
    signature,
    signerDid: sig.signerDid,
    fromThisWorkspace: own,
    ...r,
    policies: rules,
    integrations: (Array.isArray(rest.integrations) ? rest.integrations : []).slice(0, 50).map((i) => ({
      name: s(i.name),
      system: s(i.system),
      operations: Array.isArray(i.operations) ? i.operations.length : 0,
    })),
    applications: (Array.isArray(rest.applications) ? rest.applications : [])
      .slice(0, 50)
      .map((a) => ({ name: s(a.name), version: s(a.version) })),
    packages: (Array.isArray(rest.packages) ? rest.packages : []).slice(0, 100).map((p) => ({ name: s(p.name), version: s(p.version) })),
  };
}
