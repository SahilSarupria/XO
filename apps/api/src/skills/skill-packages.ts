/**
 * ADR 0085 — skill packages in a workspace: export what one workflow learned, install what another organisation's XO learned.
 *
 * Export takes the workflow's design and the layouts people confirmed for its documents, with how each held up (from the decision
 * ledger); a layout a person has corrected is left out. Nothing from a document, no file name, no person. The person exporting sees
 * every header word it carries (`discloses`). It is signed with this instance's publisher key.
 *
 * Install is two acts in the receiving workspace. Proposing verifies the package and replays its layouts against the workspace's
 * own documents (what they would have placed, and whether any contradicts a person here). Approving it (manage role) makes its
 * layouts usable, behind the workspace's own: a layout a person confirmed here always wins. If no workflow here uses its design, the
 * approval sets that workflow up. Retiring it stops its layouts at once; decisions they made stay in the ledger.
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Blueprint } from '@xo/blueprints';
import { knowledgeHealth } from '@xo/decision-ledger';
import { headersOf, signSkill, SKILL_FORMAT, verifySkill, type SkillContent, type SkillLayout, type SkillPackage } from '@xo/skill-package';
import type { ConfirmedLayout } from '@xo/understanding';
import type { ExtensionRecord } from '../extensions/extensions.js';
import { decisionLedger } from '../learning/decisions.js';
import { confirmedLayouts, type StoredLayout } from '../understanding/layouts.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

// ----------------------------------------------------------------------------------------------------------- publisher key

/**
 * The key this instance signs packages with: `XO_PACKAGE_SIGNING_KEY` (an Ed25519 PKCS#8 key, base64 DER or PEM) in production;
 * in development one is generated once and kept owner-only at `<data>/package-keys/generated.key`.
 */
export async function publisherKey(
  dataRootDir: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<{ privateKeyPem: string; publicKeyPem: string }> {
  const fromText = (text: string) => {
    const t = text.trim();
    const key = t.startsWith('-----')
      ? createPrivateKey(t)
      : createPrivateKey({ key: Buffer.from(t, 'base64'), format: 'der', type: 'pkcs8' });
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('XO_PACKAGE_SIGNING_KEY must be an Ed25519 key');
    return {
      privateKeyPem: key.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: createPublicKey(key).export({ type: 'spki', format: 'pem' }).toString(),
    };
  };
  const configured = env['XO_PACKAGE_SIGNING_KEY'];
  if (configured !== undefined && configured.trim() !== '') {
    try {
      return fromText(configured);
    } catch {
      throw new Error('XO_PACKAGE_SIGNING_KEY is not an Ed25519 private key');
    }
  }
  const dir = join(dataRootDir, 'package-keys');
  const file = join(dir, 'generated.key');
  try {
    return fromText(await readFile(file, 'utf8'));
  } catch {
    await mkdir(dir, { recursive: true });
    const { privateKey } = generateKeyPairSync('ed25519');
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    await writeFile(file, pem, { mode: 0o600, flag: 'wx' }).catch(() => undefined);
    await chmod(file, 0o600).catch(() => undefined);
    return fromText(await readFile(file, 'utf8'));
  }
}

// ----------------------------------------------------------------------------------------------------------- export

/** The design without the record of its own runs, which is the exporting organisation's. */
const designOf = (b: Blueprint): Blueprint => {
  const { proven: _p, ...rest } = b;
  return rest;
};

export interface ExportResult {
  readonly package: SkillPackage;
  /** Layouts left out because a person corrected a decision they made (they are under review where they were learned). */
  readonly leftOut: number;
}

export async function exportSkill(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  ext: ExtensionRecord,
  name: string | undefined,
  at: string,
): Promise<ExportResult> {
  const schemas = new Set(ext.blueprint.schemas.map((s) => s.id));
  const own = (await confirmedLayouts(w, dataConfig)).filter((l) => schemas.has(l.layout.schemaId));
  const { records } = await decisionLedger(w, dataConfig).read();
  const health = new Map(knowledgeHealth(records).map((h) => [h.knowledge, h]));
  const layouts: SkillLayout[] = [];
  let leftOut = 0;
  for (const l of own) {
    const h = health.get(l.claimId);
    if ((h?.corrected ?? 0) > 0) {
      leftOut++;
      continue;
    }
    layouts.push({
      id: l.layout.fingerprint.id,
      schemaId: l.layout.schemaId,
      schemaVersion: l.layout.schemaVersion,
      keys: l.layout.fingerprint.keys,
      columnMaps: l.layout.columnMaps,
      ...(l.layout.fieldLabels !== undefined ? { fieldLabels: l.layout.fieldLabels } : {}),
      // a person confirmed it once; then each decision it made, and how people judged them
      record: { decisions: h?.uses ?? 0, confirmed: 1 + (h?.confirmed ?? 0), corrected: 0 },
    });
  }
  const content: SkillContent = {
    format: SKILL_FORMAT,
    id: `skl_${createHash('sha256').update(`${w.workspaceId}\u0000${ext.extensionId}`).digest('hex').slice(0, 20)}`,
    name: (name ?? ext.name).replace(/[\n\r\t]+/g, ' ').slice(0, 120) || ext.blueprint.name,
    version: 1,
    createdAt: at,
    workflow: { blueprintId: ext.blueprint.id, goal: ext.blueprint.goal, blueprint: designOf(ext.blueprint) },
    knowledge: {
      layouts,
      ...(ext.relationship !== undefined
        ? { relationship: { referenceColumn: ext.relationship.referenceColumn, reportedColumn: ext.relationship.reportedColumn } }
        : {}),
      ...(ext.tolerance !== undefined ? { tolerance: { minor: ext.tolerance.minor } } : {}),
    },
    discloses: { headers: headersOf(layouts) },
  };
  return { package: signSkill(content, await publisherKey(dataConfig.dataRootDir, env)), leftOut };
}

// ----------------------------------------------------------------------------------------------------------- installed packages

export interface InstalledSkill {
  readonly id: string;
  readonly status: 'proposed' | 'installed' | 'retired';
  readonly package: SkillPackage;
  readonly proposedBy: string;
  readonly proposedAt: string;
  readonly approvedBy?: string;
  readonly approvedAt?: string;
  readonly retiredBy?: string;
  readonly retiredAt?: string;
  /** The workflow its layouts serve here (set when approved). */
  readonly extensionId?: string;
}

const skillsDir = (w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): string => join(dataConfig.dataRootDir, w.workspaceId, 'skills');
const SKILL_ID = /^ins_[0-9a-f]{20}$/;

export async function listSkills(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<InstalledSkill[]> {
  const dir = skillsDir(w, dataConfig);
  const names = await readdir(dir).catch(() => [] as string[]);
  const out: InstalledSkill[] = [];
  for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
    try {
      const s = JSON.parse(await readFile(join(dir, n), 'utf8')) as InstalledSkill;
      // what is on disk is verified again when read: a changed file is not used
      verifySkill(s.package);
      out.push(s);
    } catch {
      /* unreadable or tampered: not listed, never applied */
    }
  }
  return out;
}

export async function getSkill(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, id: string): Promise<InstalledSkill | undefined> {
  if (!SKILL_ID.test(id)) return undefined;
  return (await listSkills(w, dataConfig)).find((s) => s.id === id);
}

export async function putSkill(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, s: InstalledSkill): Promise<void> {
  const dir = skillsDir(w, dataConfig);
  await mkdir(dir, { recursive: true });
  const tmp = join(dir, `.${s.id}.${randomBytes(4).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(s), 'utf8');
  await rename(tmp, join(dir, `${s.id}.json`));
}

export function proposeSkill(raw: unknown, by: string, at: string): InstalledSkill {
  const pkg = verifySkill(raw);
  return { id: `ins_${randomBytes(10).toString('hex')}`, status: 'proposed', package: pkg, proposedBy: by, proposedAt: at };
}

/** The id a decision ledger names a package layout by. */
export const skillLayoutId = (s: InstalledSkill, l: SkillLayout): string => `skill:${s.id}:${l.id}`;

export function layoutOf(l: SkillLayout): ConfirmedLayout {
  return {
    fingerprint: { id: l.id, keys: l.keys },
    schemaId: l.schemaId,
    schemaVersion: l.schemaVersion,
    columnMaps: l.columnMaps,
    ...(l.fieldLabels !== undefined ? { fieldLabels: l.fieldLabels } : {}),
  };
}

/**
 * The layouts a run may use: the workspace's own confirmed layouts first, then the layouts of installed packages for schemas the
 * workflow reads, except where the workspace already has its own layout of the same header.
 */
export async function usableLayouts(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<StoredLayout[]> {
  const own = await confirmedLayouts(w, dataConfig);
  const ownKeys = new Set(own.map((l) => `${l.layout.schemaId}\u0000${l.layout.fingerprint.id}`));
  const out: StoredLayout[] = [...own];
  for (const s of await listSkills(w, dataConfig)) {
    if (s.status !== 'installed') continue;
    for (const l of s.package.content.knowledge.layouts) {
      if (ownKeys.has(`${l.schemaId}\u0000${l.id}`)) continue;
      out.push({
        claimId: skillLayoutId(s, l),
        layout: layoutOf(l),
        scope: 'workspace',
        text: `a layout from the skill package “${s.package.content.name}”`,
        recordedAt: s.approvedAt ?? s.proposedAt,
        basis: `installed skill package ${s.package.content.id} (${s.package.digest})`,
        sourceName: s.package.content.name,
      });
    }
  }
  return out;
}
