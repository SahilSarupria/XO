/**
 * ADR 0088 — the lifecycle of a workflow extension: who owns it, which version is live, how a change becomes a new version, and the
 * history of its runs.
 *
 * - **Versions are immutable.** Publishing makes version N+1 out of an approved draft; the versions before it are kept as they were.
 *   A run records the version it ran, so an edit never changes what an earlier run did, and a run in progress finishes on the
 *   version it started with (publishing waits for it: one run or change at a time per extension).
 * - **A change is a draft.** draft → validated (the fixed checks and the dependencies pass) → shadow (the draft reads the workspace's
 *   current documents beside the live version, writing nothing) → approved (by a reviewer; by the editor only when no one else
 *   may review) → published.
 * - **The live version runs** (by a person, or on the schedule); a paused or archived workflow does not.
 * - **Runs** are journaled with who or what started them, the version, the outcome and counts. A run the process stopped in the
 *   middle of is shown as interrupted, and can be resumed: a run only ever reads documents not yet processed, so running again picks
 *   up where it stopped. A run can be cancelled between documents; what it already recorded stays recorded.
 *
 * Records hold ids, counts and names a person gave; never document contents.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkBlueprint, digestOf, relationshipsOf, routeDocument, type Blueprint } from '@xo/blueprints';
import { ErrorCode, XoError } from '@xo/errors';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { roleAllows } from '../workspace/permissions.js';
import { extensionStore, shapeOf, type ExtensionRecord } from './extensions.js';

export type DraftStage = 'draft' | 'validated' | 'shadow' | 'approved';
/** What a person sees: the draft's stage while nothing is published, otherwise the published workflow's state. */
export type LifecycleState = DraftStage | 'live' | 'paused' | 'archived';

export interface PublishedVersion {
  readonly version: number;
  readonly digest: string;
  readonly name: string;
  readonly blueprint: Blueprint;
  readonly publishedAt: string;
  readonly publishedBy: string;
  readonly approvedBy: string;
  /** The editor approved their own change because no one else in the workspace may review. */
  readonly selfApproved: boolean;
  /** A version published again from an earlier one (a rollback). */
  readonly from?: number;
  readonly note?: string;
}

export interface ShadowReport {
  readonly at: string;
  /** Documents the draft read beside the live version (the workspace's current documents). */
  readonly documents: number;
  /** Placed as the same kind by both. */
  readonly same: number;
  /** Placed differently: by source id and file name, with what each version made of it (a schema id, or nothing). */
  readonly different: readonly { readonly sourceId: string; readonly name: string; readonly live?: string; readonly draft?: string }[];
  /** Documents the draft places that the live version did not, and the reverse. */
  readonly newlyPlaced: number;
  readonly noLongerPlaced: number;
}

export interface DraftRecord {
  /** The published version the draft started from (absent for a workflow never published). */
  readonly basedOn?: number;
  readonly blueprint: Blueprint;
  readonly digest: string;
  readonly stage: DraftStage;
  readonly editedBy: string;
  readonly editedAt: string;
  readonly checks?: { readonly at: string; readonly problems: readonly string[]; readonly missing: readonly string[] };
  readonly shadow?: ShadowReport;
  readonly approval?: { readonly by: string; readonly at: string; readonly self: boolean };
  readonly note?: string;
}

export interface Transition {
  readonly at: string;
  readonly by: string;
  readonly action: string;
  readonly from: LifecycleState;
  readonly to: LifecycleState;
  readonly version?: number;
}

export interface Lifecycle {
  /** Published state. `unpublished` until the first version is published. */
  readonly state: 'unpublished' | 'live' | 'paused' | 'archived';
  /** Before archiving, so restoring returns to it. */
  readonly archivedFrom?: 'unpublished' | 'live' | 'paused';
  readonly owner: string;
  readonly editors: readonly string[];
  readonly versions: readonly PublishedVersion[];
  readonly liveVersion?: number;
  readonly draft?: DraftRecord;
  readonly history: readonly Transition[];
  readonly origin?: { readonly kind: 'duplicate' | 'template'; readonly from: string; readonly version?: number };
}

const now = () => new Date().toISOString();

/**
 * The lifecycle of an extension. An extension installed before lifecycles existed (or approved through composition, which approves
 * and publishes its first version in one step) reads as live at version 1, owned by whoever approved it.
 */
export function lifecycleOf(e: ExtensionRecord): Lifecycle {
  if (e.lifecycle !== undefined) return e.lifecycle;
  return {
    state: 'live',
    owner: e.approvedBy,
    editors: [],
    versions: [
      {
        version: 1,
        digest: e.digest,
        name: e.name,
        blueprint: e.blueprint,
        publishedAt: e.approvedAt,
        publishedBy: e.approvedBy,
        approvedBy: e.approvedBy,
        selfApproved: false,
      },
    ],
    liveVersion: 1,
    history: [],
  };
}

export function stateOf(l: Lifecycle): LifecycleState {
  if (l.state === 'unpublished') return l.draft?.stage ?? 'draft';
  return l.state;
}

/** Only a live workflow runs. */
export function assertRunnable(e: ExtensionRecord): void {
  const l = lifecycleOf(e);
  if (l.state === 'live') return;
  const why =
    l.state === 'paused'
      ? 'this workflow is paused; resume it to run it'
      : l.state === 'archived'
        ? 'this workflow is archived; restore it to run it'
        : 'this workflow has no published version yet; publish it to run it';
  throw new XoError(ErrorCode.PRECONDITION_FAILED, why);
}

// ------------------------------------------------------------------------------------------------------------------- people

export interface Caller {
  readonly identityId: string;
  readonly workspace: WorkspaceRecord;
}
const roleIn = (w: WorkspaceRecord, id: string) =>
  w.identityId === id ? ('admin' as const) : w.members?.find((m) => m.identityId === id)?.role;

/** The owner, an editor, or someone who manages the workspace may change a workflow's design. */
export function mayEdit(l: Lifecycle, c: Caller): boolean {
  const role = roleIn(c.workspace, c.identityId);
  return role !== undefined && (l.owner === c.identityId || l.editors.includes(c.identityId) || roleAllows(role, 'manage'));
}

/** Everyone in the workspace who holds the review permission. */
export function reviewersOf(w: WorkspaceRecord): string[] {
  const all = [w.identityId, ...(w.members ?? []).map((m) => m.identityId)];
  return [...new Set(all)].filter((id) => {
    const r = roleIn(w, id);
    return r !== undefined && roleAllows(r, 'review');
  });
}

// ------------------------------------------------------------------------------------------------------------------- changes

function deny(message: string): never {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message);
}

const transition = (l: Lifecycle, by: string, action: string, next: Lifecycle, version?: number): Lifecycle => ({
  ...next,
  history: [
    ...l.history,
    { at: now(), by, action, from: stateOf(l), to: stateOf(next), ...(version !== undefined ? { version } : {}) },
  ].slice(-200),
});

/** Start or change the draft. Any change sends it back to the first stage: what was checked, shadowed or approved was another design. */
export function editDraft(
  l: Lifecycle,
  by: string,
  change: { name?: string; goal?: string; blueprint?: unknown; note?: string },
): Lifecycle {
  if (l.state === 'archived') deny('this workflow is archived; restore it to change it');
  const live = l.versions.find((v) => v.version === l.liveVersion);
  const base: Blueprint = l.draft?.blueprint ?? live?.blueprint ?? deny('there is nothing to edit');
  let bp: Blueprint;
  if (change.blueprint !== undefined) {
    const problems = checkBlueprint(change.blueprint);
    if (problems.length > 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, `the design does not pass the checks: ${problems.join('; ')}`);
    bp = change.blueprint as Blueprint;
  } else bp = base;
  if (change.name !== undefined) {
    const name = change.name.trim();
    if (name === '' || name.length > 120) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" is 1 to 120 characters');
    bp = { ...bp, name };
  }
  if (change.goal !== undefined) {
    const goal = change.goal.trim();
    if (goal === '' || goal.length > 500) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"goal" is 1 to 500 characters');
    bp = { ...bp, goal };
  }
  const { proven: _p, ...clean } = bp;
  const draft: DraftRecord = {
    ...(l.draft?.basedOn !== undefined ? { basedOn: l.draft.basedOn } : l.liveVersion !== undefined ? { basedOn: l.liveVersion } : {}),
    blueprint: clean,
    digest: digestOf(clean),
    stage: 'draft',
    editedBy: by,
    editedAt: now(),
    ...(change.note !== undefined && change.note.trim() !== '' ? { note: change.note.trim().slice(0, 500) } : {}),
  };
  return transition(l, by, l.draft === undefined ? 'draft.started' : 'draft.edited', { ...l, draft });
}

export function discardDraft(l: Lifecycle, by: string): Lifecycle {
  if (l.draft === undefined) deny('there is no draft');
  if (l.state === 'unpublished') deny('this workflow has never been published: archive it instead of discarding its only design');
  const { draft: _d, ...rest } = l;
  return transition(l, by, 'draft.discarded', rest as Lifecycle);
}

/** What the draft needs that the workspace does not have, beside the fixed checks. */
export interface DependencyNeeds {
  readonly missing: readonly string[];
}

export function validated(l: Lifecycle, by: string, needs: DependencyNeeds): { lifecycle: Lifecycle; passed: boolean } {
  const d = l.draft ?? deny('there is no draft to validate');
  const problems = checkBlueprint(d.blueprint);
  const passed = problems.length === 0 && needs.missing.length === 0;
  const checks = { at: now(), problems, missing: needs.missing };
  const next: Lifecycle = { ...l, draft: { ...d, stage: passed ? 'validated' : 'draft', checks } };
  return { lifecycle: transition(l, by, passed ? 'draft.validated' : 'draft.validation_failed', next), passed };
}

export function shadowed(l: Lifecycle, by: string, report: ShadowReport): Lifecycle {
  const d = l.draft ?? deny('there is no draft');
  if (d.stage !== 'validated') deny('validate the draft first');
  return transition(l, by, 'draft.shadowed', { ...l, draft: { ...d, stage: 'shadow', shadow: report } });
}

/** A reviewer approves the draft. The person who edited it may approve it only when no one else in the workspace may review. */
export function approved(l: Lifecycle, by: string, w: WorkspaceRecord): Lifecycle {
  const d = l.draft ?? deny('there is no draft');
  if (d.stage !== 'shadow') deny('run the draft in shadow before approving it');
  const self = d.editedBy === by;
  if (self && reviewersOf(w).some((id) => id !== by))
    deny('you edited this draft: someone else who may review in this workspace approves it');
  return transition(l, by, 'draft.approved', { ...l, draft: { ...d, stage: 'approved', approval: { by, at: now(), self } } });
}

/** Version N+1 from the approved draft (or, for a rollback, from an earlier version). Returns the version published. */
export function published(l: Lifecycle, by: string, from?: number): { lifecycle: Lifecycle; version: PublishedVersion } {
  if (l.state === 'archived') deny('this workflow is archived; restore it first');
  const n = (l.versions.at(-1)?.version ?? 0) + 1;
  let v: PublishedVersion;
  if (from !== undefined) {
    const earlier = l.versions.find((x) => x.version === from) ?? deny(`there is no version ${from}`);
    if (from === l.liveVersion) deny(`version ${from} is the live version`);
    v = { ...earlier, version: n, publishedAt: now(), publishedBy: by, from };
  } else {
    const d = l.draft ?? deny('there is no draft to publish');
    if (d.stage !== 'approved' || d.approval === undefined) deny('the draft must be approved before it is published');
    v = {
      version: n,
      digest: d.digest,
      name: d.blueprint.name,
      blueprint: d.blueprint,
      publishedAt: now(),
      publishedBy: by,
      approvedBy: d.approval.by,
      selfApproved: d.approval.self,
      ...(d.note !== undefined ? { note: d.note } : {}),
    };
  }
  const { draft: _d, ...rest } = l;
  const next: Lifecycle = {
    ...(from !== undefined ? l : (rest as Lifecycle)),
    state: l.state === 'paused' ? 'paused' : 'live',
    versions: [...l.versions, v],
    liveVersion: n,
  };
  return { lifecycle: transition(l, by, from !== undefined ? 'version.restored' : 'version.published', next, n), version: v };
}

export function paused(l: Lifecycle, by: string): Lifecycle {
  if (l.state !== 'live') deny('only a live workflow can be paused');
  return transition(l, by, 'paused', { ...l, state: 'paused' });
}
export function resumed(l: Lifecycle, by: string): Lifecycle {
  if (l.state !== 'paused') deny('only a paused workflow can be resumed');
  return transition(l, by, 'resumed', { ...l, state: 'live' });
}
export function archived(l: Lifecycle, by: string): Lifecycle {
  if (l.state === 'archived') deny('this workflow is already archived');
  return transition(l, by, 'archived', { ...l, state: 'archived', archivedFrom: l.state });
}
export function restored(l: Lifecycle, by: string): Lifecycle {
  if (l.state !== 'archived') deny('only an archived workflow can be restored');
  const back = l.archivedFrom === 'live' ? 'paused' : (l.archivedFrom ?? 'paused');
  const { archivedFrom: _a, ...rest } = l;
  // a restored workflow comes back paused: a person resumes it on purpose
  return transition(l, by, 'restored', { ...(rest as Lifecycle), state: back });
}

export function withPeople(l: Lifecycle, by: string, w: WorkspaceRecord, change: { owner?: unknown; editors?: unknown }): Lifecycle {
  const isMember = (id: string) => roleIn(w, id) !== undefined;
  let owner = l.owner;
  let editors = [...l.editors];
  if (change.owner !== undefined) {
    if (typeof change.owner !== 'string' || !isMember(change.owner))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"owner" is a member of this workspace');
    owner = change.owner;
  }
  if (change.editors !== undefined) {
    if (!Array.isArray(change.editors) || change.editors.length > 50 || !change.editors.every((x) => typeof x === 'string' && isMember(x)))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"editors" lists members of this workspace (at most 50)');
    editors = [...new Set(change.editors as string[])];
  }
  return transition(l, by, 'people.changed', { ...l, owner, editors: editors.filter((e) => e !== owner) });
}

// ------------------------------------------------------------------------------------------------------------------- shadow

/** The draft beside the live version on the workspace's current documents: which kind of document each would read it as. Writes nothing. */
export async function shadowCompare(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  draft: Blueprint,
  live: Blueprint | undefined,
  limit = 500,
): Promise<ShadowReport> {
  const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
  const listed = await sources.list();
  const current = (listed.ok ? listed.value : []).filter((r) => r.retired === undefined).slice(-limit);
  let same = 0;
  let newlyPlaced = 0;
  let noLongerPlaced = 0;
  const different: { sourceId: string; name: string; live?: string; draft?: string }[] = [];
  let documents = 0;
  for (const r of current) {
    const s = await shapeOf(w, dataConfig, r);
    if (s === undefined) continue;
    documents++;
    const a = live === undefined ? undefined : routeDocument(s.shape, live.routing);
    const b = routeDocument(s.shape, draft.routing);
    if (a === b) same++;
    else {
      if (a === undefined) newlyPlaced++;
      if (b === undefined) noLongerPlaced++;
      if (different.length < 100)
        different.push({
          sourceId: r.sourceId,
          name: r.originalFilename,
          ...(a !== undefined ? { live: a } : {}),
          ...(b !== undefined ? { draft: b } : {}),
        });
    }
  }
  return { at: now(), documents, same, different, newlyPlaced, noLongerPlaced };
}

// ------------------------------------------------------------------------------------------------------------------- dependencies

export interface Dependencies {
  readonly schemas: readonly {
    readonly id: string;
    readonly label?: string;
    readonly installed: boolean;
    /** Other workflows that read the same kind of document: a change to it is a change to them. */
    readonly sharedWith: readonly { readonly extensionId: string; readonly name: string }[];
  }[];
  readonly ledger: { readonly ledgerId: string; readonly name: string; readonly exists: boolean };
  readonly followUp?: { readonly parties: number; readonly needsSendingAccount: boolean };
  readonly reconcile?: { readonly reference: string; readonly reported: string };
  /** G16: the further relationships it reconciles, by id. */
  readonly alsoReconcile?: readonly { readonly id: string; readonly reference: string; readonly reported: string }[];
  /** Workflows and templates made from this one. */
  readonly derived: readonly { readonly kind: 'workflow' | 'template'; readonly id: string; readonly name: string }[];
  readonly basedOn?: { readonly kind: 'duplicate' | 'template'; readonly from: string; readonly name?: string };
}

export async function dependenciesOf(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  e: ExtensionRecord,
  installed: (schemaId: string) => Promise<boolean>,
  ledgerExists: (ledgerId: string) => Promise<boolean>,
  bp: Blueprint = e.blueprint,
): Promise<Dependencies> {
  const all = await extensionStore(w, dataConfig).list();
  const others = all.filter((x) => x.extensionId !== e.extensionId && lifecycleOf(x).state !== 'archived');
  const templates = await templateStore(w, dataConfig).list();
  const l = lifecycleOf(e);
  const origin =
    l.origin === undefined
      ? undefined
      : {
          kind: l.origin.kind,
          from: l.origin.from,
          ...((): { name?: string } => {
            const n =
              all.find((x) => x.extensionId === l.origin!.from)?.name ?? templates.find((t) => t.templateId === l.origin!.from)?.name;
            return n !== undefined ? { name: n } : {};
          })(),
        };
  const schemas = [];
  for (const s of bp.schemas)
    schemas.push({
      id: s.id,
      ...(typeof (s as { label?: unknown }).label === 'string' ? { label: (s as { label: string }).label } : {}),
      installed: await installed(s.id),
      sharedWith: others
        .filter((x) => x.blueprint.schemas.some((y) => y.id === s.id))
        .map((x) => ({ extensionId: x.extensionId, name: x.name })),
    });
  const contacts = bp.ledger.followUp?.contacts ?? {};
  return {
    schemas,
    ledger: { ledgerId: e.ledgerId, name: bp.ledger.name, exists: await ledgerExists(e.ledgerId) },
    ...(bp.ledger.followUp !== undefined
      ? {
          followUp: {
            parties: Object.keys(contacts).length,
            needsSendingAccount: Object.values(contacts).some((a) => a.length > 0),
          },
        }
      : {}),
    ...(bp.reconcile !== undefined
      ? { reconcile: { reference: bp.reconcile.reference.schema, reported: bp.reconcile.reported.schema } }
      : {}),
    ...(bp.alsoReconcile !== undefined && bp.alsoReconcile.length > 0
      ? { alsoReconcile: bp.alsoReconcile.map((r) => ({ id: r.id, reference: r.reference.schema, reported: r.reported.schema })) }
      : {}),
    derived: [
      ...all
        .filter((x) => x.lifecycle?.origin?.from === e.extensionId)
        .map((x) => ({ kind: 'workflow' as const, id: x.extensionId, name: x.name })),
      ...templates
        .filter((t) => t.from?.extensionId === e.extensionId)
        .map((t) => ({ kind: 'template' as const, id: t.templateId, name: t.name })),
    ],
    ...(origin !== undefined ? { basedOn: origin } : {}),
  };
}

/** The draft's own needs: a reconciliation must name schemas the design reads, and routing must name its schemas. */
export function needsOf(bp: Blueprint): DependencyNeeds {
  const ids = new Set(bp.schemas.map((s) => s.id));
  const missing: string[] = [];
  for (const r of Object.keys(bp.routing)) if (!ids.has(r)) missing.push(`routing names "${r}", which the design does not read`);
  for (const r of relationshipsOf(bp))
    for (const side of [r.spec.reference, r.spec.reported])
      if (!ids.has(side.schema))
        missing.push(
          `the reconciliation${r.name !== undefined ? ` "${r.name}"` : ''} reads "${side.schema}", which the design does not read`,
        );
  return { missing };
}

// ------------------------------------------------------------------------------------------------------------------- templates

export interface TemplateRecord {
  readonly templateId: string;
  readonly name: string;
  readonly description?: string;
  readonly blueprint: Blueprint;
  readonly from?: { readonly extensionId: string; readonly version?: number };
  readonly createdBy: string;
  readonly createdAt: string;
}

export class FsTemplateStore {
  constructor(private readonly dir: string) {}
  async list(): Promise<TemplateRecord[]> {
    const out: TemplateRecord[] = [];
    for (const f of (await readdir(this.dir).catch(() => [] as string[])).filter((x) => /^tpl_[0-9a-f]{20}\.json$/.test(x)).sort())
      out.push(JSON.parse(await readFile(join(this.dir, f), 'utf8')) as TemplateRecord);
    return out;
  }
  async get(id: string): Promise<TemplateRecord | undefined> {
    if (!/^tpl_[0-9a-f]{20}$/.test(id)) return undefined;
    return readFile(join(this.dir, `${id}.json`), 'utf8')
      .then((t) => JSON.parse(t) as TemplateRecord)
      .catch(() => undefined);
  }
  async put(t: TemplateRecord): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    await writeFile(join(this.dir, `${t.templateId}.json`), JSON.stringify(t));
  }
  async remove(id: string): Promise<void> {
    await rm(join(this.dir, `${id}.json`), { force: true });
  }
}
export const templateStore = (w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): FsTemplateStore =>
  new FsTemplateStore(join(dataConfig.dataRootDir, w.workspaceId, 'extensions', 'templates'));
export const newTemplateId = () => `tpl_${randomBytes(10).toString('hex')}`;

// ------------------------------------------------------------------------------------------------------------------- runs

export type RunStatus = 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type RunTrigger = 'person' | 'schedule' | 'retry';

export interface RunRecord {
  readonly runId: string;
  readonly version: number;
  readonly trigger: RunTrigger;
  readonly by: string;
  readonly asOf: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly status: RunStatus;
  readonly retryOf?: string;
  /** Counts only. */
  readonly counts?: Readonly<Record<string, number>>;
  /** Documents left for the next run when this one was cancelled. */
  readonly remaining?: number;
  readonly problem?: string;
  readonly engineRunId?: string;
}

const MAX_RUNS = 300;

/** The runs of each extension, newest last. One file per extension, rewritten atomically. */
export class FsRunJournal {
  constructor(private readonly dir: string) {}
  private file(id: string) {
    return join(this.dir, `${id}.json`);
  }
  async list(extensionId: string): Promise<RunRecord[]> {
    return readFile(this.file(extensionId), 'utf8')
      .then((t) => JSON.parse(t) as RunRecord[])
      .catch(() => []);
  }
  async put(extensionId: string, run: RunRecord): Promise<void> {
    await chain(extensionId, async () => {
      const all = await this.list(extensionId);
      const i = all.findIndex((r) => r.runId === run.runId);
      const next = i >= 0 ? all.map((r, k) => (k === i ? run : r)) : [...all, run];
      await mkdir(this.dir, { recursive: true });
      const tmp = `${this.file(extensionId)}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify(next.slice(-MAX_RUNS)));
      await rename(tmp, this.file(extensionId));
    });
  }
}
const chains = new Map<string, Promise<unknown>>();
function chain<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).then(fn);
  chains.set(
    key,
    run.catch(() => undefined),
  );
  return run;
}
export const runJournal = (w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): FsRunJournal =>
  new FsRunJournal(join(dataConfig.dataRootDir, w.workspaceId, 'extensions', 'runs'));

/** Runs in progress in this process, so a cancel can reach one and a run the process lost can be told from one still going. */
const active = new Map<string, { extensionId: string; cancel: boolean }>();
export const activeRunOf = (extensionId: string): string | undefined =>
  [...active.entries()].find(([, a]) => a.extensionId === extensionId)?.[0];

/** Runs this process is no longer running but that never finished are shown as interrupted. */
export async function recoveredRuns(journal: FsRunJournal, extensionId: string): Promise<RunRecord[]> {
  const runs = await journal.list(extensionId);
  const out: RunRecord[] = [];
  for (const r of runs) {
    if (r.status === 'running' && !active.has(r.runId)) {
      const fixed: RunRecord = { ...r, status: 'interrupted', problem: 'the run stopped before it finished (the server restarted)' };
      await journal.put(extensionId, fixed);
      out.push(fixed);
    } else out.push(r);
  }
  return out;
}

export function requestCancel(runId: string): boolean {
  const a = active.get(runId);
  if (a === undefined) return false;
  a.cancel = true;
  return true;
}

/**
 * Runs the extension's live version and journals it. `run` does the work; it is given a `shouldStop` it checks between documents.
 * A run that throws is journaled as failed, and the error is thrown on.
 */
export async function trackedRun<
  R extends { readonly stopped?: { readonly remaining: number }; readonly engine?: { readonly runId: string } },
>(
  journal: FsRunJournal,
  e: ExtensionRecord,
  start: { trigger: RunTrigger; by: string; asOf: string; retryOf?: string },
  run: (shouldStop: () => boolean) => Promise<R>,
  counts: (r: R) => Record<string, number>,
): Promise<{ run: RunRecord; result: R }> {
  assertRunnable(e);
  if (activeRunOf(e.extensionId) !== undefined) throw new XoError(ErrorCode.ALREADY_EXISTS, 'this workflow is already running');
  const l = lifecycleOf(e);
  const record: RunRecord = {
    runId: `xrn_${randomBytes(10).toString('hex')}`,
    version: l.liveVersion ?? 1,
    trigger: start.trigger,
    by: start.by,
    asOf: start.asOf,
    startedAt: now(),
    status: 'running',
    ...(start.retryOf !== undefined ? { retryOf: start.retryOf } : {}),
  };
  active.set(record.runId, { extensionId: e.extensionId, cancel: false });
  await journal.put(e.extensionId, record);
  try {
    const result = await run(() => active.get(record.runId)?.cancel === true);
    const done: RunRecord = {
      ...record,
      finishedAt: now(),
      status: result.stopped !== undefined ? 'cancelled' : 'succeeded',
      counts: counts(result),
      ...(result.stopped !== undefined ? { remaining: result.stopped.remaining } : {}),
      ...(result.engine !== undefined ? { engineRunId: result.engine.runId } : {}),
    };
    await journal.put(e.extensionId, done);
    return { run: done, result };
  } catch (cause) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    await journal.put(e.extensionId, { ...record, finishedAt: now(), status: 'failed', problem: msg.slice(0, 300) });
    throw cause;
  } finally {
    active.delete(record.runId);
  }
}

/** What a listing shows: the state, the people, the live version and the draft's progress. No designs. */
export function lifecycleView(l: Lifecycle) {
  const d = l.draft;
  return {
    state: stateOf(l),
    published: l.state,
    owner: l.owner,
    editors: l.editors,
    ...(l.liveVersion !== undefined ? { liveVersion: l.liveVersion } : {}),
    versionCount: l.versions.length,
    ...(d !== undefined
      ? {
          draft: {
            stage: d.stage,
            name: d.blueprint.name,
            goal: d.blueprint.goal,
            digest: d.digest,
            editedBy: d.editedBy,
            editedAt: d.editedAt,
            ...(d.basedOn !== undefined ? { basedOn: d.basedOn } : {}),
            ...(d.checks !== undefined ? { checks: d.checks } : {}),
            ...(d.shadow !== undefined ? { shadow: d.shadow } : {}),
            ...(d.approval !== undefined ? { approval: d.approval } : {}),
            ...(d.note !== undefined ? { note: d.note } : {}),
          },
        }
      : {}),
    ...(l.origin !== undefined ? { origin: l.origin } : {}),
  };
}
