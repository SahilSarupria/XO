/**
 * Phase 2.1 (ADR 0075) — workflow extensions: a pinned blueprint, installed in a workspace, and the runner that applies it to the
 * workspace's documents.
 *
 * - **Packs.** Proven blueprints ship in `config/blueprint-packs/*.json`. A workspace's own approved designs are saved beside its
 *   data as proven patterns, and are offered first next time.
 * - **Install.** An approved blueprint installs its schemas, a ledger with its policy, intake and follow-up, and a record pinned by
 *   the blueprint's digest. Changing the design means composing and approving again: an installed extension never drifts.
 * - **Run.** For each document not yet processed:
 *   1. route it by the blueprint;
 *   2. read it;
 *   3. record it in the ledger;
 *   4. match;
 *   5. open cases;
 *   6. bring in replies.
 *
 *   An email that no schema fits may be a reply to a chaser. A document nothing fits is listed, never guessed.
 */
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEmail } from '@xo/compiler';
import { checkBlueprint, digestOf, routeDocument, type Blueprint, type DocumentShape } from '@xo/blueprints';
import type { DocumentInput } from '@xo/document-fields';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { documentInputOf } from '../document-fields/input.js';
import type { Placed, Placement, Question, Unreadable } from '../understanding/understand.js';
import type { RelationshipDecision } from '../understanding/reconciliation.js';
import type { Lifecycle } from './lifecycle.js';

export const PACKS_DIR = fileURLToPath(new URL('../../config/blueprint-packs/', import.meta.url));

export interface PackFile {
  readonly pack: string;
  readonly label: string;
  readonly blueprints: readonly Blueprint[];
}

/** The instance's packs, and the workspace's own proven patterns (first). Each blueprint must pass the checks to be offered. */
export async function availablePatterns(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, packsDir = PACKS_DIR): Promise<Blueprint[]> {
  const out: Blueprint[] = [];
  const ownDir = join(dataConfig.dataRootDir, w.workspaceId, 'extensions', 'patterns');
  for (const f of (await readdir(ownDir).catch(() => [] as string[])).filter((x) => x.endsWith('.json')).sort())
    out.push(JSON.parse(await readFile(join(ownDir, f), 'utf8')) as Blueprint);
  for (const f of (await readdir(packsDir).catch(() => [] as string[])).filter((x) => x.endsWith('.json')).sort()) {
    const pack = JSON.parse(await readFile(join(packsDir, f), 'utf8')) as PackFile;
    out.push(...pack.blueprints);
  }
  return out.filter((b) => checkBlueprint(b).length === 0);
}

export async function saveProvenPattern(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, b: Blueprint): Promise<void> {
  const dir = join(dataConfig.dataRootDir, w.workspaceId, 'extensions', 'patterns');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${b.id}.json`), JSON.stringify(b));
}

export interface ExtensionRecord {
  readonly extensionId: string;
  readonly name: string;
  readonly digest: string;
  readonly blueprint: Blueprint;
  readonly ledgerId: string;
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly compositionId?: string;
  /** Sources already processed, so a run never reads one twice. */
  readonly processed: readonly string[];
  /** Sources no schema fitted, listed for a person. */
  readonly unrouted: readonly string[];
  /**
   * Documents routed and read whose contents did not reach the ledger: a check failed, a value was not read, or reading failed.
   * Nothing is lost silently: each waits here until a person accepts it, fixes it or says it does not belong.
   */
  readonly notRecorded?: readonly NotRecorded[];
  /** Sources a person said do not belong to this work (an unrouted newsletter, a document not about payments). */
  readonly dismissed?: readonly { readonly sourceId: string; readonly by: string; readonly at: string }[];
  readonly lastRunAt?: string;
  // --- understanding workstream (ADR 0079): what XO understood, and what it asks ---
  /** Documents a person said what they are (and how their columns map): operational bindings of this workflow (ADR 0038). */
  readonly placements?: readonly Placement[];
  /** Documents XO could not place by itself: the question, with ranked proposals and their evidence. Also listed in `unrouted`. */
  readonly questions?: readonly Question[];
  /** Documents XO could not open, with why. Not "could not place": nothing was read. */
  readonly unreadable?: readonly Unreadable[];
  /** Which schema each placed document was read as, and how it was placed. */
  readonly placedAs?: Readonly<
    Record<
      string,
      { readonly schemaId: string; readonly how: Placed['how']; readonly mappingId?: string; readonly layout?: Placed['layout'] }
    >
  >;
  /** Readings of reconciled schemas a person accepted as they are (they had no ledger rule to record them through). */
  readonly accepted?: readonly string[];
  /** The confirmed relationship between the reference and the reported dataset. */
  readonly relationship?: RelationshipDecision;
  /** A tolerance a person accepted (minor units), from XO's proposal. */
  readonly tolerance?: { readonly minor: number; readonly by: string; readonly at: string };
  /** G16: the decisions on each further relationship the blueprint reconciles (`alsoReconcile`), by its id. */
  readonly alsoDecisions?: Readonly<Record<string, RelationshipDecisions>>;
  /** Records a person marked as disputed, by their key, with why (ADR 0083). Cleared by a person, never by XO. */
  readonly disputes?: readonly RecordDispute[];
  /** Documents a person said were placed wrongly (ADR 0084): asked about again, ignoring layouts, names and earlier answers. */
  readonly reopened?: readonly { readonly sourceId: string; readonly by: string; readonly at: string }[];
  /** ADR 0088: owner, editors, versions, the draft and the state. Absent on an extension published before lifecycles: live, version 1. */
  readonly lifecycle?: Lifecycle;
}

/** What a person decided on one relationship: how its two sides relate, and the tolerance accepted. */
export interface RelationshipDecisions {
  readonly relationship?: RelationshipDecision;
  readonly tolerance?: { readonly minor: number; readonly by: string; readonly at: string };
}

export interface RecordDispute {
  /** The relationship whose result the record is in; absent for the first (`reconcile`). */
  readonly relationship?: string;
  readonly key: string;
  readonly why: string;
  readonly by: string;
  readonly at: string;
}

export interface NotRecorded {
  readonly sourceId: string;
  readonly schemaId?: string;
  readonly why: string;
  readonly at: string;
}

const locks = new Map<string, Promise<unknown>>();
/** One run or change at a time per extension in this process, so two runs never process a document twice or lose progress. */
export function withExtensionLock<T>(extensionId: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(extensionId) ?? Promise.resolve()).then(fn);
  locks.set(
    extensionId,
    run.catch(() => undefined),
  );
  return run;
}

export class FsExtensionStore {
  constructor(private readonly dir: string) {}
  async list(): Promise<ExtensionRecord[]> {
    const out: ExtensionRecord[] = [];
    for (const f of (await readdir(this.dir).catch(() => [] as string[])).filter((x) => /^ext_[0-9a-f]{20}\.json$/.test(x)).sort())
      out.push(JSON.parse(await readFile(join(this.dir, f), 'utf8')) as ExtensionRecord);
    return out;
  }
  async get(id: string): Promise<ExtensionRecord | undefined> {
    if (!/^ext_[0-9a-f]{20}$/.test(id)) return undefined;
    return readFile(join(this.dir, `${id}.json`), 'utf8')
      .then((t) => JSON.parse(t) as ExtensionRecord)
      .catch(() => undefined);
  }
  async put(r: ExtensionRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${r.extensionId}.json`), JSON.stringify(r));
  }
}
export const extensionStore = (w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): FsExtensionStore =>
  new FsExtensionStore(join(dataConfig.dataRootDir, w.workspaceId, 'extensions'));

/** A source's shape, for routing: its name, the start of its text, its tables' headers, and an email's sender and subject. */
export async function shapeOf(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  record: SourceRecord,
): Promise<{ shape: DocumentShape; input: DocumentInput; digest: string } | undefined> {
  const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
  const bytes = await sources.getContent(record.sourceId);
  if (!bytes.ok) return undefined;
  const input = documentInputOf(record.extension, bytes.value, record.originalFilename);
  if ('problem' in input) return undefined;
  let email: DocumentShape['email'];
  if (record.extension === '.eml') {
    const m = parseEmail(bytes.value);
    email = { ...(m.from !== undefined ? { from: m.from } : {}), ...(m.subject !== undefined ? { subject: m.subject } : {}) };
  }
  // an attachment carries its email's sender and subject, so "statements from this supplier" routes either way
  if (record.origin?.kind === 'email-attachment') {
    const parent = await sources.get(record.origin.emailSourceId);
    const pb = await sources.getContent(record.origin.emailSourceId);
    if (parent.ok && pb.ok) {
      const m = parseEmail(pb.value);
      email = { ...(m.from !== undefined ? { from: m.from } : {}), ...(m.subject !== undefined ? { subject: m.subject } : {}) };
    }
  }
  const headers = (input.tables ?? []).flatMap((t) => t.rows.slice(0, 5).flat()).filter((c) => c.trim() !== '');
  return {
    shape: { filename: record.originalFilename, text: input.text.slice(0, 5000), headers, ...(email !== undefined ? { email } : {}) },
    input,
    digest: record.digestSha256,
  };
}

export { checkBlueprint, digestOf, routeDocument };
