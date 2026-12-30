/**
 * G2g — a plan's documents filed into a person's own drive (Google Drive, OneDrive), after a person approves exactly which
 * documents go into which folder.
 *
 *   prepareFiling   with the drafts: each document the run would file (its name, checksum, size and folder), less those this plan
 *                   already filed into the same folder of the same drive; this list is what a person approves (its digest is part
 *                   of what they were shown, constructed/approval-binding.ts)
 *   fileApproved    after the approval: each prepared document filed and read back (`fileIntoDrive`), its outcome kept as it
 *                   happens, so a restart files only what is left, and a document whose answer was lost is found, not sent twice
 *
 * A document whose bytes are no longer the ones approved is not filed. Audit carries counts and ids, never a name or a folder.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DriveFilingError, fileIntoDrive, type DriveFilingHttp } from '@xo/connect';
import { CredentialError } from '@xo/connectors';
import type { BoundPlan, PlanFiling } from '@xo/understanding';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { engineDir } from '../constructed/engine.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { driveFilingHttp } from '../source-connections/drive-filing.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import type { PlanContext } from './operations.js';

export type FilingDriveRef = NonNullable<NonNullable<BoundPlan['filing']>['drive']>;

export interface FilingOut {
  readonly filingId: string;
  readonly sourceId: string;
  readonly name: string;
  readonly sha256: string;
  readonly size: number;
  readonly mediaType: string;
  /** The folder in the drive, as parts joined by `/`. */
  readonly folder: string;
  /** The same document into the same folder of the same drive: filed once. */
  readonly fingerprint: string;
}

export interface PreparedFiling {
  readonly drive: FilingDriveRef;
  readonly files: readonly FilingOut[];
  /** Documents this plan filed into the same folder of the same drive before: not prepared again. */
  readonly alreadyFiled: number;
  /** Documents that could not be prepared (gone from the workspace, or too large to file), with why. */
  readonly notPrepared: readonly { readonly name: string; readonly why: string }[];
}

export type FiledOutcome =
  /** Being filed right now (or the run stopped while it was): the next attempt looks in the drive before sending again. */
  | { readonly state: 'sending'; readonly at: string }
  | {
      readonly state: 'filed';
      readonly at: string;
      readonly id: string;
      readonly name: string;
      readonly link?: string;
      readonly how: 'sent' | 'found';
      readonly checked: string;
    }
  /** Nothing reached the drive. */
  | { readonly state: 'failed'; readonly at: string; readonly why: string }
  /** It may be in the drive, but XO cannot tell it is as sent: a person checks; XO does not try it again. */
  | { readonly state: 'unknown'; readonly at: string; readonly why: string };

/** Google's and Microsoft's upload limits are far above this; it is the most a workspace keeps of one document (25 MB). */
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const MAX_FILES_A_RUN = 2000;

const ledgerFile = (c: PlanContext, workflowId: string) =>
  join(engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`), 'drive-filed.jsonl');

async function filedBefore(c: PlanContext, workflowId: string): Promise<Set<string>> {
  const lines = (await readFile(ledgerFile(c, workflowId), 'utf8').catch(() => '')).split('\n').filter((l) => l.trim() !== '');
  const out = new Set<string>();
  for (const l of lines)
    try {
      out.add((JSON.parse(l) as { fingerprint: string }).fingerprint);
    } catch {
      // a line torn by a crash: the drive's own look-up still finds that document
    }
  return out;
}

const fingerprintOf = (drive: FilingDriveRef, folder: string, name: string, sha256: string) =>
  createHash('sha256')
    .update(JSON.stringify({ d: drive.id, f: folder.toLowerCase(), n: name, s: sha256 }))
    .digest('hex');

/** What a run would file into the drive: its documents, less what this plan filed there before. */
export async function prepareFiling(
  c: PlanContext,
  workflowId: string,
  drive: FilingDriveRef,
  filings: readonly PlanFiling[],
): Promise<PreparedFiling> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const before = await filedBefore(c, workflowId);
  const files: FilingOut[] = [];
  const notPrepared: { name: string; why: string }[] = [];
  const seen = new Set<string>();
  let alreadyFiled = 0;
  for (const f of filings.slice(0, MAX_FILES_A_RUN)) {
    const got = await store.get(f.sourceId);
    if (!got.ok) {
      notPrepared.push({ name: f.name, why: 'it is no longer in the workspace' });
      continue;
    }
    const s = got.value;
    if (s.byteSize > MAX_DOCUMENT_BYTES) {
      notPrepared.push({ name: f.name, why: `it is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB` });
      continue;
    }
    const fingerprint = fingerprintOf(drive, f.folder, f.name, s.digestSha256);
    if (before.has(fingerprint)) {
      alreadyFiled++;
      continue;
    }
    // the same document named twice for one folder (two rows sharing it) is filed once
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    files.push({
      filingId: `pf_${randomBytes(10).toString('hex')}`,
      sourceId: f.sourceId,
      name: f.name,
      sha256: s.digestSha256,
      size: s.byteSize,
      mediaType: s.mediaType,
      folder: f.folder,
      fingerprint,
    });
  }
  if (filings.length > MAX_FILES_A_RUN)
    notPrepared.push({ name: `${filings.length - MAX_FILES_A_RUN} more`, why: `a run files at most ${MAX_FILES_A_RUN} documents` });
  return { drive, files, alreadyFiled, notPrepared };
}

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** What a person approving is told: how many documents go into which drive, by folder. */
export function filingSummary(p: PreparedFiling): string {
  const byFolder = new Map<string, number>();
  for (const f of p.files) byFolder.set(f.folder, (byFolder.get(f.folder) ?? 0) + 1);
  const folders = [...byFolder.entries()].slice(0, 8).map(([f, k]) => `${f} (${k})`);
  return `${plural(p.files.length, 'document')} into ${p.drive.name}${
    folders.length > 0 ? `: ${folders.join(', ')}${byFolder.size > 8 ? ', …' : ''}` : ''
  }.${p.alreadyFiled > 0 ? ` ${plural(p.alreadyFiled, 'document')} filed there before ${p.alreadyFiled === 1 ? 'is' : 'are'} not filed again.` : ''}${
    p.notPrepared.length > 0
      ? ` Not filed: ${p.notPrepared
          .slice(0, 5)
          .map((x) => `${x.name} (${x.why})`)
          .join('; ')}.`
      : ''
  }`;
}

/**
 * Files each prepared document that has not been settled yet, one at a time, keeping each outcome as it happens (`record`).
 * `outcomes` are those already kept (a step run again after a restart).
 */
export async function fileApproved(
  c: PlanContext,
  workflowId: string,
  runId: string,
  prepared: PreparedFiling,
  outcomes: Readonly<Record<string, FiledOutcome>>,
  record: (filingId: string, o: FiledOutcome) => Promise<void>,
  over: { readonly http?: DriveFilingHttp } = {},
): Promise<{ readonly filed: number; readonly summary: string }> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const left = prepared.files.filter((f) => {
    const o = outcomes[f.filingId];
    return o === undefined || o.state === 'sending';
  });
  let http: DriveFilingHttp | undefined = over.http;
  let unusable: string | undefined;
  if (http === undefined && left.length > 0)
    try {
      http = await driveFilingHttp(
        { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env, ...(c.audit !== undefined ? { audit: c.audit } : {}) },
        prepared.drive.id,
        prepared.drive.provider,
      );
    } catch (e) {
      unusable = `the sign-in for ${prepared.drive.name} cannot be used: ${e instanceof Error ? e.message : String(e)}`;
    }
  const now = () => new Date().toISOString();
  const settled: Record<string, FiledOutcome> = { ...outcomes };
  const set = async (id: string, o: FiledOutcome) => {
    settled[id] = o;
    await record(id, o);
  };
  for (const f of left) {
    if (unusable !== undefined || http === undefined) {
      await set(f.filingId, { state: 'failed', at: now(), why: unusable ?? 'the drive cannot be reached' });
      continue;
    }
    const bytes = await store.getContent(f.sourceId);
    if (!bytes.ok) {
      await set(f.filingId, { state: 'failed', at: now(), why: 'the document is no longer in the workspace' });
      continue;
    }
    if (createHash('sha256').update(bytes.value).digest('hex') !== f.sha256) {
      await set(f.filingId, { state: 'failed', at: now(), why: 'the document is not the one that was approved' });
      continue;
    }
    await set(f.filingId, { state: 'sending', at: now() });
    try {
      const done = await fileIntoDrive(prepared.drive.provider, http, {
        folder: f.folder.split('/'),
        name: f.name,
        bytes: bytes.value,
        mediaType: f.mediaType,
      });
      await set(f.filingId, {
        state: 'filed',
        at: now(),
        id: done.id,
        name: done.name,
        ...(done.link !== undefined ? { link: done.link } : {}),
        how: done.how,
        checked: done.checked,
      });
      await mkdir(join(ledgerFile(c, workflowId), '..'), { recursive: true });
      await appendFile(
        ledgerFile(c, workflowId),
        `${JSON.stringify({ at: now(), fingerprint: f.fingerprint, runId, filingId: f.filingId, id: done.id })}\n`,
      );
    } catch (e) {
      if (e instanceof DriveFilingError)
        await set(
          f.filingId,
          e.maybeFiled || e.code === 'mismatch'
            ? { state: 'unknown', at: now(), why: e.message }
            : { state: 'failed', at: now(), why: e.message },
        );
      else if (e instanceof CredentialError) {
        unusable = `the sign-in for ${prepared.drive.name} cannot be used: ${e.message}`;
        await set(f.filingId, { state: 'failed', at: now(), why: unusable });
      } else await set(f.filingId, { state: 'unknown', at: now(), why: e instanceof Error ? e.message.slice(0, 200) : 'error' });
    }
  }
  const all = prepared.files.map((f) => settled[f.filingId]);
  const filed = all.filter((o) => o?.state === 'filed') as Extract<FiledOutcome, { state: 'filed' }>[];
  const failed = all.filter((o) => o?.state === 'failed') as Extract<FiledOutcome, { state: 'failed' }>[];
  const unknown = all.filter((o) => o?.state === 'unknown') as Extract<FiledOutcome, { state: 'unknown' }>[];
  const found = filed.filter((o) => o.how === 'found').length;
  const summary = `${plural(filed.length, 'document')} filed into ${prepared.drive.name}${
    filed.length > 0 ? `, each read back (${filed[0]!.checked})` : ''
  }${found > 0 ? `; ${found} ${found === 1 ? 'was' : 'were'} already there from an earlier attempt` : ''}.${
    failed.length > 0
      ? ` ${plural(failed.length, 'document')} not filed: ${[...new Set(failed.map((x) => x.why))].slice(0, 3).join('; ')}.`
      : ''
  }${unknown.length > 0 ? ` ${plural(unknown.length, 'document')} XO cannot tell: check ${unknown.length === 1 ? 'it' : 'them'} in the drive (${[...new Set(unknown.map((x) => x.why))].slice(0, 2).join('; ')}).` : ''}`;
  // ids and counts only: never a document's name or a folder
  await openWorkspaceAuditLog(c.workspace, c.dataConfig)
    .append({
      event: 'constructed_workflow.documents_filed',
      actor: { identityId: c.by, kind: 'system' },
      result: failed.length + unknown.length === 0 ? 'succeeded' : 'failed',
      target: { kind: 'constructed-workflow', id: workflowId },
      detail: {
        runId,
        provider: prepared.drive.provider,
        credentialId: prepared.drive.id,
        filed: filed.length,
        found,
        failed: failed.length,
        unknown: unknown.length,
      },
    })
    .catch((e: unknown) => {
      process.stderr.write(`[xo-api] audit write failed for a filing (${e instanceof Error ? e.message : String(e)})\n`);
    });
  return { filed: filed.length, summary };
}
