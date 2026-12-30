import { decisionLedger } from '../learning/decisions.js';
import { xoDecisionRecords } from '../learning/xo-quality.js';
/**
 * ADR 0092 — what a plan's capability steps do on each run, on the one engine:
 *
 *   read (int_…)      a read capability, row by row, through the integration it names: adds its outputs as columns
 *   prepare_effects   each change for the rows its condition picks: inputs filled from the row, preconditions checked, money
 *                     held to the operation's limits, anything done before (or in doubt) left out; the summary is what a person
 *                     approves
 *   do (int_… or xo)  exactly what was prepared, after the approval said approved: through the integration, the workspace's
 *                     mail (while sending is on), or a destination; checked afterwards (a receipt, or reading the record back)
 *   undo              when a person cancels the run: what this run did, undone where the contract says it can be
 *
 * The ledger keeps every change once: started, done, failed with no effect, or unknown. An unknown outcome is never tried again;
 * the run's last step hands it to a person. Nothing here holds a value in the audit log: ids and counts only.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  capabilityOperation,
  contractById,
  deriveValue,
  headerOf,
  type CapabilityContract,
  type CapabilityUse,
  type UseInput,
} from '@xo/capability-registry';
import { ConnectorError, type Connector, type EgressPolicy, type Json } from '@xo/connectors';
import { RunStore } from '@xo/workflow-runtime';
import type { PlanItem } from '@xo/understanding';
import { engineDir, XO_CONNECTOR, type LoweredCapabilities, type XoImplementation } from '../constructed/engine.js';
import { callDestination } from '../goals/destinations.js';
import { fingerprintOf, readBatch, sendOne, type PlanContext } from '../goals/operations.js';
import {
  callOperation,
  contractOf,
  contractWaiting,
  getIntegration,
  listIntegrations,
  previewOperation,
  type CallResult,
  type Integration,
  type IntegrationOperation,
} from './integrations.js';
import { factsOfRow, FOR_A_PERSON, listPolicies, policyStops } from '../organisation/policies.js';
import { judgeRow } from './judgments.js';
import { decide as decideRow, pinnedPackage } from './packages.js';

const RUN_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const dirOf = (c: PlanContext, workflowId: string) =>
  engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);
const runFile = (c: PlanContext, workflowId: string, runId: string) => {
  if (!RUN_ID.test(runId)) throw new Error('not a run id');
  return join(dirOf(c, workflowId), 'capabilities', `${runId.replace(/[:]/g, '_')}.json`);
};
const ledgerFile = (c: PlanContext, workflowId: string) => join(dirOf(c, workflowId), 'capability-ledger.jsonl');

/** One change prepared for one row. */
export interface PreparedEffect {
  readonly effectId: string;
  readonly use: string;
  /** The row it is for (its index in the run's batch); a retry of what failed works on these rows (ADR 0097). */
  readonly row?: number;
  readonly label: string;
  readonly inputs: Readonly<Record<string, string>>;
  readonly files?: readonly PlanItem['files'][number][];
  readonly fingerprint: string;
  /** C11: what it did when tried in the business's own database and rolled back ("would change 1 row"). */
  readonly preview?: string;
}

/** G2f: reads are made, and decisions given, in batches of these many rows; each batch is kept before the next. */
const READ_BATCH = 500;
const DECIDE_BATCH = 5000;
/** G2f: the most rows one run works on (`XO_RUN_MAX_ROWS`, default 20,000); every row past it is accounted for, as left out. */
export const runMaxRows = (env: Readonly<Record<string, string | undefined>>): number => {
  const n = Number(env['XO_RUN_MAX_ROWS'] ?? 20_000);
  return Number.isInteger(n) && n >= 1 && n <= 200_000 ? n : 20_000;
};

export interface CapabilityRun {
  /** Columns the reads added, per row (by its index in the run's batch). */
  readonly added: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly reads: Readonly<Record<string, { readonly read: number; readonly failed: number; readonly over?: number }>>;
  /** G2f: how far a step that works in batches got (the next row, and its counts so far), so a restart goes on from there. */
  readonly progress?: Readonly<Record<string, { readonly next: number; readonly ok: number; readonly failed: number }>>;
  readonly prepared?: readonly PreparedEffect[];
  readonly left?: readonly { readonly use: string; readonly label: string; readonly why: string; readonly person?: boolean }[];
  readonly results?: Readonly<
    Record<string, { readonly done: number; readonly failed: number; readonly unknown: number; readonly summary: string }>
  >;
  /** RT12: a person cancelled the run while its changes were being made: the rest were not started. */
  readonly cancelled?: { readonly notStarted: Readonly<Record<string, number>> };
  /** RT12: per change, what the cancel undid and how each undo was checked. */
  readonly undone?: Readonly<Record<string, { readonly undone: number; readonly readBack: number; readonly summary: string }>>;
  /** X9: per judgment a person confirms, what the model drafted for each row (by row index), with the facts it read. */
  readonly drafted?: Readonly<Record<string, Readonly<Record<string, JudgmentDraft>>>>;
  /** X9: what a person changed in those drafts before confirming them (by row index). */
  readonly changes?: Readonly<Record<string, Readonly<Record<string, DraftChange>>>>;
  /** X9: how each judgment's drafts were settled: confirmed (by whom, when), not confirmed, or nothing drafted. */
  readonly settled?: Readonly<
    Record<string, { readonly outcome: 'confirmed' | 'not_confirmed'; readonly by?: string; readonly at: string }>
  >;
}

/** X9: one row's answer as the model drafted it, before a person confirms it. */
export interface JudgmentDraft {
  readonly verdict: 'yes' | 'no' | 'unsure';
  readonly answer: string;
  readonly basis: string;
  /** The package, its version and the model. */
  readonly by: string;
  /** The facts the model was given, by column header. */
  readonly facts: Readonly<Record<string, string>>;
}

/** X9: a person's change to one drafted answer, before the drafts are confirmed. */
export interface DraftChange {
  readonly verdict: 'yes' | 'no' | 'unsure';
  readonly note?: string;
  readonly by: string;
  readonly at: string;
}

/** X9: what a drafted row's columns say while the drafts wait for a person, and once a person did not confirm them. */
export const WAITING_FOR_A_PERSON = 'waiting for a person: ';
export const NOT_CONFIRMED = 'not confirmed: ';

/** X9: a judgment the model drafts and a person confirms (the package declares it human_in_the_loop). */
export const confirmed = (u: Pick<CapabilityUse, 'kind' | 'capability' | 'approval'>): boolean =>
  u.kind === 'read' && u.capability.startsWith('judgments.') && u.approval === 'per_run';

export type LedgerEvent =
  | { readonly type: 'started'; readonly at: string; readonly runId: string; readonly effectId: string; readonly fingerprint: string }
  | {
      readonly type: 'done';
      readonly at: string;
      readonly runId: string;
      readonly effectId: string;
      readonly fingerprint: string;
      /** The system's identifiers and outcome fields (no row values). */
      readonly receipt: Readonly<Record<string, string>>;
      readonly checked: 'receipt' | 'read_back' | 'status_only';
    }
  | {
      readonly type: 'failed';
      readonly at: string;
      readonly runId: string;
      readonly effectId: string;
      readonly fingerprint: string;
      readonly why: string;
    }
  | {
      readonly type: 'unknown';
      readonly at: string;
      readonly runId: string;
      readonly effectId: string;
      readonly fingerprint: string;
      readonly why: string;
    }
  | {
      readonly type: 'undone';
      readonly at: string;
      readonly runId: string;
      readonly effectId: string;
      readonly fingerprint: string;
      /** RT12: read back afterwards and no longer there as made, or only the system's acceptance (absent on older entries). */
      readonly checked?: 'read_back' | 'status_only';
    };

/** What a plan's capability steps kept for one run: the columns its reads added, and the changes it prepared. */
export async function readCapabilityRun(c: PlanContext, workflowId: string, runId: string): Promise<CapabilityRun> {
  return readRun(c, workflowId, runId);
}

async function readRun(c: PlanContext, workflowId: string, runId: string): Promise<CapabilityRun> {
  try {
    return JSON.parse(await readFile(runFile(c, workflowId, runId), 'utf8')) as CapabilityRun;
  } catch {
    return { added: {}, reads: {} };
  }
}
/** V3: one line per row a decision step worked on: what it said and why, in plain words, and what it went by. */
export interface RowExplanation {
  readonly row: number;
  readonly use: string;
  readonly step: string;
  readonly xo: string;
  readonly decided: boolean;
  readonly withheld?: string;
  readonly answer: Readonly<Record<string, string>>;
  readonly because: readonly string[];
  readonly facts: Readonly<Record<string, string>>;
  readonly rules: readonly string[];
  readonly policy?: string;
  /** X9: what the model drafted, and the person's confirmation, for a judgment a person confirms. */
  readonly drafted?: { readonly verdict: string; readonly answer: string; readonly basis: string; readonly by: string };
  readonly confirmed?: { readonly by: string; readonly at: string; readonly changed: boolean; readonly note?: string };
}
const explainFile = (c: PlanContext, workflowId: string, runId: string) =>
  runFile(c, workflowId, runId).replace(/\.json$/, '.explain.jsonl');

async function appendExplanations(c: PlanContext, workflowId: string, runId: string, lines: readonly RowExplanation[]): Promise<void> {
  if (lines.length === 0) return;
  const f = explainFile(c, workflowId, runId);
  await mkdir(join(f, '..'), { recursive: true });
  await appendFile(f, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

/** V3: a run's explanations, for rows `from` to `from + limit` (or one row). */
export async function readExplanations(
  c: PlanContext,
  workflowId: string,
  runId: string,
  rows: { readonly from: number; readonly limit: number },
): Promise<RowExplanation[]> {
  const text = await readFile(explainFile(c, workflowId, runId), 'utf8').catch(() => '');
  // a batch done again after a restart wrote its lines again: the last line for a row and step stands
  const by = new Map<string, RowExplanation>();
  for (const l of text.split('\n')) {
    if (l === '') continue;
    const e = JSON.parse(l) as RowExplanation;
    if (e.row >= rows.from && e.row < rows.from + rows.limit) by.set(`${e.row} ${e.use}`, e);
  }
  return [...by.values()].sort((a, b) => a.row - b.row || a.use.localeCompare(b.use));
}

/** X9: a person's change to one drafted answer (or, with none, the draft put back), kept with the run until it is confirmed. */
export async function writeDraftChange(
  c: PlanContext,
  workflowId: string,
  runId: string,
  use: string,
  row: number,
  change: DraftChange | undefined,
): Promise<void> {
  await updateRun(c, workflowId, runId, (run) => {
    const { [String(row)]: _was, ...rest } = run.changes?.[use] ?? {};
    return { ...run, changes: { ...run.changes, [use]: change === undefined ? rest : { ...rest, [String(row)]: change } } };
  });
}

const runLocks = new Map<string, Promise<unknown>>();

/**
 * G2d: steps of one run may run at the same time, and each keeps what it did in the run's one record. One change at a time: each
 * is applied to the record as it is now (never to a copy a step read when it started), and the record is written whole, to a new
 * file put in place of the old, so a reader never sees half of one.
 */
async function updateRun(
  c: PlanContext,
  workflowId: string,
  runId: string,
  change: (latest: CapabilityRun) => CapabilityRun,
): Promise<CapabilityRun> {
  const f = runFile(c, workflowId, runId);
  let result: CapabilityRun | undefined;
  const turn = (runLocks.get(f) ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      result = change(await readRun(c, workflowId, runId));
      await mkdir(join(f, '..'), { recursive: true });
      const tmp = `${f}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify(result));
      await rename(tmp, f);
    });
  runLocks.set(f, turn);
  try {
    await turn;
  } finally {
    if (runLocks.get(f) === turn) runLocks.delete(f);
  }
  return result!;
}

/**
 * A step's own columns (its use's outputs), row by row, put on the rows as they are now: a step never writes another step's
 * columns back as it saw them, so steps running at once do not undo each other.
 */
function withOwnColumns(
  latest: CapabilityRun['added'],
  mine: Readonly<Record<string, Readonly<Record<string, string>>>>,
  u: Pick<CapabilityUse, 'outputs'>,
): CapabilityRun['added'] {
  const own = new Set(Object.values(u.outputs));
  const out: Record<string, Record<string, string>> = { ...latest };
  for (const [k, cols] of Object.entries(mine)) {
    const picked = Object.entries(cols).filter(([col]) => own.has(col));
    if (picked.length > 0) out[k] = { ...(latest[k] ?? {}), ...Object.fromEntries(picked) };
  }
  return out;
}
export async function capabilityLedger(c: PlanContext, workflowId: string): Promise<LedgerEvent[]> {
  return (await readFile(ledgerFile(c, workflowId), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as LedgerEvent);
}
async function record(c: PlanContext, workflowId: string, e: LedgerEvent): Promise<void> {
  await mkdir(dirOf(c, workflowId), { recursive: true });
  await appendFile(ledgerFile(c, workflowId), `${JSON.stringify(e)}\n`);
}

const fill = (t: string, values: Readonly<Record<string, string>>): string =>
  t.replace(
    /\{([^{}]{1,60})\}/g,
    (_m, h: string) => values[h] ?? Object.entries(values).find(([k]) => k.toLowerCase() === h.toLowerCase())?.[1] ?? '',
  );

const YES = new Set(['yes', 'y', 'true', '1', 'paid', 'found', 'done']);
const truthy = (v: string | undefined) => v !== undefined && YES.has(v.trim().toLowerCase());

/** A row left out of a change, and why; `person` when an installed XO said a person must look at it (ADR 0095). */
interface LeftOut {
  readonly use: string;
  readonly label: string;
  readonly why: string;
  readonly person?: boolean;
}

/**
 * ADR 0095: whether an installed XO's decision said this row needs a person. A package says so with the reserved output
 * `needs_person` (the column "Needs person", or "Needs person (<XO>)" beside another), and says why in its `reason`.
 */
function needsPerson(added: Readonly<Record<string, string>>): string | undefined {
  for (const [col, v] of Object.entries(added)) {
    const m = /^Needs person(?: \((.+)\))?$/i.exec(col);
    if (m === null || !truthy(v)) continue;
    const reason = added[m[1] !== undefined ? `Reason (${m[1]})` : 'Reason'];
    const by = added[m[1] !== undefined ? `Decided by (${m[1]})` : 'Decided by']?.split(';')[0];
    return `needs a person${by !== undefined && by !== '' ? `, says ${by}` : ''}${reason !== undefined && reason !== '' ? `: ${reason}` : ''}`;
  }
  return undefined;
}
const numberOf = (v: string | undefined): number | undefined => {
  if (v === undefined) return undefined;
  const n = Number(v.replace(/[^0-9.-]/g, ''));
  return v.trim() !== '' && Number.isFinite(n) ? n : undefined;
};

/** A row's inputs for a use, from its columns (and the columns reads added). */
export function inputsOf(use: CapabilityUse, values: Readonly<Record<string, string>>, today: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(use.inputs) as [string, UseInput][]) {
    if ('column' in v) out[k] = values[v.column] ?? '';
    // X16: a fact computed from the row's columns, against the run's date (never the clock, so a run can be repeated exactly)
    else if ('derived' in v) out[k] = deriveValue(v.derived, values, today);
    else if ('text' in v) out[k] = fill(v.text, values);
    else if ('row' in v) out[k] = JSON.stringify(values).slice(0, 8000);
  }
  return out;
}

function preconditionFails(contract: CapabilityContract, inputs: Readonly<Record<string, string>>, files: number): string | undefined {
  for (const p of contract.preconditions) {
    const v = (inputs[p.input] ?? '').trim();
    const ok =
      p.rule === 'present'
        ? v !== ''
        : p.rule === 'email'
          ? /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(v)
          : p.rule === 'phone'
            ? v.replace(/\D/g, '').length >= 7
            : p.rule === 'positive'
              ? (numberOf(v) ?? 0) > 0
              : p.rule === 'url'
                ? /^https:\/\//.test(v)
                : !Number.isNaN(Date.parse(v));
    if (!ok) return p.says;
  }
  if (contract.inputs.some((i) => i.required && i.role === 'document') && files === 0)
    return 'it needs the row’s document, and it has none';
  return undefined;
}

const fingerprint = (use: CapabilityUse, inputs: Readonly<Record<string, string>>, files: readonly string[]) =>
  createHash('sha256')
    .update(
      JSON.stringify({
        c: use.capability,
        m: [use.means.integrationId, use.means.operationId, use.means.destinationId],
        i: inputs,
        f: [...files].sort(),
      }),
    )
    .digest('hex');

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

/** The connectors and operations a plan's capability steps need, for the engine runner. */
export function capabilityRuntime(
  c: PlanContext,
  workflowId: string,
  uses: readonly CapabilityUse[],
  opts: {
    readonly egress?: Partial<EgressPolicy>;
    /**
     * RT12: whether a person has asked to cancel the run. Asked before each change starts, so a cancel stops the changes not yet
     * started (the engine checks only between steps, and one step makes every change of a kind).
     */
    readonly cancelRequested?: (runId: string) => Promise<boolean>;
  } = {},
): { readonly xo: XoImplementation; readonly connectors: Record<string, Connector> } {
  const byId = new Map(uses.map((u) => [u.id, u]));
  const maxRows = runMaxRows(c.env);
  const useOf = (args: Readonly<Record<string, unknown>>) => {
    const u = byId.get(String(args['use']));
    if (u === undefined) throw new Error('this step names no capability of the workflow');
    return u;
  };
  const integration = async (u: CapabilityUse): Promise<{ i: Integration; o: IntegrationOperation }> => {
    const i = u.means.integrationId !== undefined ? await getIntegration(c, u.means.integrationId) : undefined;
    const o = i?.operations.find((x) => x.operationId === u.means.operationId);
    if (i === undefined || o === undefined) throw new ConnectorError('DENIED', `“${u.means.name}” no longer has this operation`, 'none');
    // a changed or unchecked operation is never used: the approval was for the operation as it was checked
    if (o.verified === undefined)
      throw new ConnectorError('DENIED', `“${o.label}” in “${i.name}” is not checked; a manager checks it before XO uses it`, 'none');
    // C9: nor one doing an application's own contract a manager has not accepted (or no longer accepts)
    const waiting = contractWaiting(o, i.name);
    if (waiting !== undefined) throw new ConnectorError('DENIED', waiting, 'none');
    return { i, o };
  };
  /**
   * C9: the contract a use does: one of XO's, or the application's own contract as a manager accepted it on the operation that
   * does it (never a copy kept with the design, so a contract no longer accepted stops the run before anything is done).
   */
  const contractOfUse = async (
    u: Pick<CapabilityUse, 'capability' | 'means'>,
    operationId = u.means.operationId,
  ): Promise<CapabilityContract> => {
    const known = contractById(u.capability);
    if (known !== undefined) return known;
    const i = u.means.integrationId !== undefined ? await getIntegration(c, u.means.integrationId) : undefined;
    const o = i?.operations.find((x) => x.operationId === operationId);
    const own = o !== undefined ? contractOf(o) : undefined;
    if (own === undefined || own.id !== u.capability)
      throw new ConnectorError(
        'DENIED',
        (o !== undefined && i !== undefined ? contractWaiting(o, i.name) : undefined) ??
          `“${u.capability}” is no longer something “${u.means.name}” does`,
        'none',
      );
    return own;
  };
  /** The contract of an operation of the same integration (a read-back's reader, an undo). */
  const contractOfOp = (o: IntegrationOperation): CapabilityContract | undefined => contractOf(o);
  const load = async (runId: string) => {
    const b = await readBatch(c, workflowId, runId);
    if (b === undefined) throw new Error('this run has no records gathered yet');
    return b;
  };
  const rowValues = (run: CapabilityRun, items: readonly PlanItem[], k: number) => ({
    ...items[k]!.values,
    ...(run.added[String(k)] ?? {}),
  });

  // ---- reads: each row, through the integration; outputs become columns
  const read = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const u = useOf(args);
    const run = await readRun(c, workflowId, ctx.runId);
    if (run.reads[u.id] !== undefined) return { read: run.reads[u.id]!.read, summary: `${u.title}: done before in this run` };
    const { i, o } = await integration(u);
    const b = await load(ctx.runId);
    const added: Record<string, Record<string, string>> = Object.fromEntries(Object.entries(run.added).map(([k, v]) => [k, { ...v }]));
    // G2f: every row up to the run's limit, in batches of 500; after each batch what was read is kept, so a restart goes on
    const limit = Math.min(b.batch.items.length, maxRows);
    const from = run.progress?.[u.id];
    let ok = from?.ok ?? 0;
    let failed = from?.failed ?? 0;
    for (let start = from?.next ?? 0; start < limit; start += READ_BATCH) {
      const end = Math.min(start + READ_BATCH, limit);
      for (let k = start; k < end; k++) {
        const values = rowValues(run, b.batch.items, k);
        const inputs = inputsOf(u, values, b.asOf);
        let r: CallResult | undefined;
        try {
          r = await callOperation(c, i.integrationId, o.operationId, inputs, opts.egress !== undefined ? { egress: opts.egress } : {});
        } catch {
          r = undefined;
        }
        const cols = added[String(k)] ?? {};
        if (r?.ok === true) {
          ok++;
          for (const [out, col] of Object.entries(u.outputs)) cols[col] = r.outputs[out] ?? '';
        } else {
          failed++;
          // a row XO could not read is left blank, never guessed; a condition on it does not pick it
          for (const col of Object.values(u.outputs)) cols[col] = '';
        }
        added[String(k)] = cols;
      }
      if (end < limit)
        await updateRun(c, workflowId, ctx.runId, (l) => ({
          ...l,
          added: withOwnColumns(l.added, added, u),
          progress: { ...l.progress, [u.id]: { next: end, ok, failed } },
        }));
    }
    // rows past the run's limit are not read, and said: blank, so no condition picks them
    const over = Math.max(0, b.batch.items.length - limit);
    for (let k = limit; k < b.batch.items.length; k++) {
      const cols = added[String(k)] ?? {};
      for (const col of Object.values(u.outputs)) cols[col] = '';
      added[String(k)] = cols;
    }
    await updateRun(c, workflowId, ctx.runId, (l) => {
      const { [u.id]: _done, ...progress } = l.progress ?? {};
      return {
        ...l,
        added: withOwnColumns(l.added, added, u),
        progress,
        reads: { ...l.reads, [u.id]: { read: ok, failed, ...(over > 0 ? { over } : {}) } },
      };
    });
    return {
      read: ok,
      summary: `${u.title} through ${i.name}: ${plural(ok, 'row')} read${failed > 0 ? `, ${plural(failed, 'row')} could not be read (left blank)` : ''}${over > 0 ? `, ${plural(over, 'row')} past the ${maxRows.toLocaleString('en')} rows one run works on (not read)` : ''}.`,
    };
  };

  // ---- decide (ADR 0093): an installed XO's decision over each row, at the version the workflow was approved with
  const decide = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const u = useOf(args);
    const run = await readRun(c, workflowId, ctx.runId);
    if (run.reads[u.id] !== undefined) return { read: run.reads[u.id]!.read, summary: `${u.title}: done before in this run` };
    if (u.means.package === undefined) throw new ConnectorError('DENIED', 'this step names no installed XO', 'none');
    const pkg = await pinnedPackage(c, u.means.package);
    const b = await load(ctx.runId);
    const policies = await listPolicies(c.workspace, c.dataConfig);
    const added: Record<string, Record<string, string>> = Object.fromEntries(Object.entries(run.added).map(([k, v]) => [k, { ...v }]));
    // G2f: every row up to the run's limit, in batches of 5,000, each batch kept (and its decisions recorded) before the next
    const limit = Math.min(b.batch.items.length, maxRows);
    const from = run.progress?.[u.id];
    let decided = from?.ok ?? 0;
    let withheld = from?.failed ?? 0;
    for (let start = from?.next ?? 0; start < limit; start += DECIDE_BATCH) {
      const end = Math.min(start + DECIDE_BATCH, limit);
      const ledgerRows: { outputs: Readonly<Record<string, string>>; decided: boolean }[] = [];
      const explained: RowExplanation[] = [];
      for (let k = start; k < end; k++) {
        const values = rowValues(run, b.batch.items, k);
        const r = decideRow(pkg, u.means.package.tree, inputsOf(u, values, b.asOf), { policies, row: values, today: b.asOf });
        ledgerRows.push({ outputs: r.outputs, decided: r.decided && r.withheld === undefined });
        explained.push({
          row: k,
          use: u.id,
          step: u.title,
          xo: `${pkg.name}@${pkg.version}`,
          decided: r.decided && r.withheld === undefined,
          ...(r.withheld !== undefined ? { withheld: r.withheld } : {}),
          answer: Object.fromEntries(Object.entries(r.outputs).filter(([h]) => h !== 'Decided by')),
          because: r.because ?? [],
          facts: r.facts ?? {},
          rules: r.rules ?? [],
          ...(r.policy !== undefined ? { policy: r.policy } : {}),
        });
        const cols = added[String(k)] ?? {};
        // a decision not given leaves its columns blank, so a condition on it picks nothing; why is kept with the row
        for (const [out, col] of Object.entries(u.outputs)) cols[col] = r.outputs[out] ?? '';
        added[String(k)] = cols;
        if (r.decided && r.withheld === undefined) decided++;
        else withheld++;
      }
      await appendExplanations(c, workflowId, ctx.runId, explained);
      if (end < limit)
        await updateRun(c, workflowId, ctx.runId, (l) => ({
          ...l,
          added: withOwnColumns(l.added, added, u),
          progress: { ...l.progress, [u.id]: { next: end, ok: decided, failed: withheld } },
        }));
      // X11: each row's decision, for the XO's quality in production (a digest of what it said, never the values); rows keep
      // their place in the run (the batch's first row), so a decision is about the same row whichever batch it came in
      await decisionLedger(c.workspace, c.dataConfig)
        .append(xoDecisionRecords(pkg.name, ctx.runId, u.id, ledgerRows, 'rule', new Date().toISOString(), start))
        .catch(() => undefined);
    }
    const over = Math.max(0, b.batch.items.length - limit);
    for (let k = limit; k < b.batch.items.length; k++) {
      const cols = added[String(k)] ?? {};
      for (const [out, col] of Object.entries(u.outputs))
        cols[col] = out === 'Decided by' ? `not decided: past the ${maxRows} rows one run works on` : '';
      added[String(k)] = cols;
    }
    await updateRun(c, workflowId, ctx.runId, (l) => {
      const { [u.id]: _done, ...progress } = l.progress ?? {};
      return {
        ...l,
        added: withOwnColumns(l.added, added, u),
        progress,
        reads: { ...l.reads, [u.id]: { read: decided, failed: withheld, ...(over > 0 ? { over } : {}) } },
      };
    });
    return {
      read: decided,
      summary: `${u.title} (${pkg.name} ${pkg.version}): ${plural(decided, 'row')} decided${withheld > 0 ? `, ${plural(withheld, 'row')} not decided (a fact missing, or withheld by the organisation’s rules or the XO’s safety rules)` : ''}${over > 0 ? `, ${plural(over, 'row')} past the ${maxRows.toLocaleString('en')} rows one run works on (not decided)` : ''}.`,
    };
  };

  // ---- judge (ADR 0094): an installed XO's model-run capability over each row, at the approved version
  const judge = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const u = useOf(args);
    const run = await readRun(c, workflowId, ctx.runId);
    if (run.reads[u.id] !== undefined) return { read: run.reads[u.id]!.read, summary: `${u.title}: done before in this run` };
    if (u.means.package === undefined) throw new ConnectorError('DENIED', 'this step names no installed XO', 'none');
    const pkg = await pinnedPackage(c, u.means.package);
    const b = await load(ctx.runId);
    const policies = await listPolicies(c.workspace, c.dataConfig);
    const added: Record<string, Record<string, string>> = Object.fromEntries(Object.entries(run.added).map(([k, v]) => [k, { ...v }]));
    let judged = 0;
    let not = 0;
    const ledgerRows: { outputs: Readonly<Record<string, string>>; decided: boolean }[] = [];
    const rows = Math.min(b.batch.items.length, 200);
    // X9: a judgment a person confirms keeps what the model said as a draft; no column says an answer until a person confirms it
    const drafting = confirmed(u);
    const drafts: Record<string, JudgmentDraft> = {};
    for (let k = 0; k < rows; k++) {
      const values = rowValues(run, b.batch.items, k);
      const r =
        c.providerFor === undefined
          ? { outputs: { 'Judged by': 'not judged: no model is reachable for this run' }, judged: false }
          : await judgeRow(
              { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env, providerFor: c.providerFor },
              pkg,
              u.means.package.tree,
              u.capability,
              inputsOf(u, values, b.asOf),
              { policies, row: values, today: b.asOf },
            );
      const cols = added[String(k)] ?? {};
      if (drafting && r.draft !== undefined) {
        const facts = inputsOf(u, values, b.asOf);
        drafts[String(k)] = { ...r.draft, facts: Object.fromEntries(Object.entries(facts).map(([n, v]) => [headerOf(n), v])) };
        for (const [out, col] of Object.entries(u.outputs))
          cols[col] = out === 'Judged by' ? `${WAITING_FOR_A_PERSON}drafted by ${r.draft.by}` : '';
        added[String(k)] = cols;
        ledgerRows.push({ outputs: r.outputs, decided: r.judged });
        judged++;
        continue;
      }
      for (const [out, col] of Object.entries(u.outputs)) cols[col] = r.outputs[out] ?? '';
      added[String(k)] = cols;
      ledgerRows.push({ outputs: r.outputs, decided: r.judged });
      if (r.judged) judged++;
      else not++;
    }
    for (let k = rows; k < b.batch.items.length; k++) {
      const cols = added[String(k)] ?? {};
      for (const col of Object.values(u.outputs))
        cols[col] = col === u.outputs['Judged by'] ? 'not judged: over the 200 rows judged in one run' : '';
      added[String(k)] = cols;
      not++;
    }
    await updateRun(c, workflowId, ctx.runId, (l) => ({
      ...l,
      added: withOwnColumns(l.added, added, u),
      reads: { ...l.reads, [u.id]: { read: judged, failed: not } },
      ...(drafting ? { drafted: { ...l.drafted, [u.id]: drafts } } : {}),
    }));
    await decisionLedger(c.workspace, c.dataConfig)
      .append(xoDecisionRecords(pkg.name, ctx.runId, u.id, ledgerRows, 'model', new Date().toISOString()))
      .catch(() => undefined);
    if (drafting)
      return {
        read: judged,
        drafted: judged,
        summary: `${u.title} (${pkg.name} ${pkg.version}): ${plural(judged, 'answer')} drafted by the model for a person to confirm${not > 0 ? `, ${plural(not, 'row')} not judged (a fact missing, no model, or withheld by a rule)` : ''}.`,
      };
    return {
      read: judged,
      summary: `${u.title} (${pkg.name} ${pkg.version}): ${plural(judged, 'row')} judged${not > 0 ? `, ${plural(not, 'row')} not judged (not sure, a fact missing, no model, or withheld by a rule)` : ''}.`,
    };
  };

  // ---- settle (X9): a person confirmed the model's drafts (with any answers they changed), or did not; the run's columns say which
  const settleJudgment = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const u = useOf(args);
    const run = await readRun(c, workflowId, ctx.runId);
    const done = run.settled?.[u.id];
    if (done !== undefined)
      return {
        read: done.outcome === 'confirmed' ? Object.keys(run.drafted?.[u.id] ?? {}).length : 0,
        summary: `${u.title}: settled before in this run`,
      };
    const drafts = run.drafted?.[u.id] ?? {};
    const changes = run.changes?.[u.id] ?? {};
    const at = new Date().toISOString();
    if (Object.keys(drafts).length === 0) {
      await updateRun(c, workflowId, ctx.runId, (l) => ({ ...l, settled: { ...l.settled, [u.id]: { outcome: 'not_confirmed', at } } }));
      return { read: 0, summary: `${u.title}: nothing was drafted, so there was nothing to confirm.` };
    }
    // who decided, from the run's own signed record of the confirmation
    const store = new RunStore(
      join(engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`), 'runs'),
    );
    const decidedEntry = [...(await store.read(ctx.runId))]
      .reverse()
      .find((e) => e.type === 'approval_decided' && e.data['step'] === `confirm_${u.id}`);
    const by = typeof decidedEntry?.data['reviewerId'] === 'string' ? decidedEntry.data['reviewerId'] : undefined;
    const ok = args['decision'] === 'approved';
    const head = (out: string) => u.outputs[out];
    const verdictOut = Object.keys(u.outputs).find((o) => o !== 'Judged by' && o !== 'Confirmed by' && !/ (?:answer|basis)$/.test(o));
    const added: Record<string, Record<string, string>> = Object.fromEntries(Object.entries(run.added).map(([k, v]) => [k, { ...v }]));
    let confirmedRows = 0;
    let unsure = 0;
    let changed = 0;
    const day = at.slice(0, 10);
    const explained: RowExplanation[] = [];
    for (const [k, d] of Object.entries(drafts)) {
      const cols = added[k] ?? {};
      const set = (out: string | undefined, v: string) => {
        const col = out === undefined ? undefined : head(out);
        if (col !== undefined) cols[col] = v;
      };
      const answerOut = Object.keys(u.outputs).find((o) => / answer$/.test(o));
      const basisOut = Object.keys(u.outputs).find((o) => / basis$/.test(o));
      const ch = changes[k];
      if (!ok) {
        set(verdictOut, '');
        set(answerOut, '');
        set(basisOut, '');
        set('Judged by', `${NOT_CONFIRMED}${by ?? 'a person'} did not confirm the drafted answers (drafted by ${d.by})`);
        set('Confirmed by', `not confirmed${by !== undefined ? ` by ${by}` : ''} on ${day}`);
        added[k] = cols;
        continue;
      }
      const final = ch?.verdict ?? d.verdict;
      const wasChanged = ch !== undefined && ch.verdict !== d.verdict;
      if (wasChanged) changed++;
      const confirmedBy = `${by ?? 'a person'} on ${day}${wasChanged ? `, changed the draft from “${d.verdict}” to “${final}”` : ''}${ch?.note !== undefined ? `: ${ch.note}` : ''}`;
      if (final === 'unsure') {
        unsure++;
        set(verdictOut, '');
        set(answerOut, d.answer);
        set(basisOut, d.basis);
        set('Judged by', `not sure: ${d.by}; the person left it unsure`);
      } else {
        confirmedRows++;
        set(verdictOut, final);
        set(answerOut, wasChanged ? (ch?.note ?? `A person changed the drafted answer (the model said “${d.verdict}”).`) : d.answer);
        set(basisOut, d.basis);
        set('Judged by', `drafted by ${d.by}`);
      }
      set('Confirmed by', confirmedBy);
      added[k] = cols;
      explained.push({
        row: Number(k),
        use: u.id,
        step: u.title,
        xo: `${u.means.package?.name ?? ''}@${u.means.package?.version ?? ''}`,
        decided: final !== 'unsure',
        ...(final === 'unsure' ? { withheld: 'not sure, and the person left it unsure' } : {}),
        answer: Object.fromEntries(
          Object.entries(u.outputs)
            .filter(([o]) => o !== 'Judged by')
            .map(([o, col]) => [o, cols[col] ?? '']),
        ),
        because: [`the model drafted “${d.verdict}”: ${d.answer}`, `confirmed by ${confirmedBy}`],
        facts: d.facts,
        rules: [],
        drafted: { verdict: d.verdict, answer: d.answer, basis: d.basis, by: d.by },
        confirmed: { by: by ?? '', at, changed: wasChanged, ...(ch?.note !== undefined ? { note: ch.note } : {}) },
      });
    }
    await updateRun(c, workflowId, ctx.runId, (l) => ({
      ...l,
      added: withOwnColumns(l.added, added, u),
      settled: { ...l.settled, [u.id]: { outcome: ok ? 'confirmed' : 'not_confirmed', ...(by !== undefined ? { by } : {}), at } },
    }));
    await appendExplanations(c, workflowId, ctx.runId, explained);
    const n = Object.keys(drafts).length;
    return {
      read: ok ? confirmedRows : 0,
      summary: ok
        ? `${u.title}: ${plural(confirmedRows, 'answer')} confirmed by a person${changed > 0 ? ` (${changed} changed from the draft)` : ''}${unsure > 0 ? `, ${plural(unsure, 'row')} left unsure` : ''}.`
        : `${u.title}: the ${plural(n, 'drafted answer')} ${n === 1 ? 'was' : 'were'} not confirmed, so nothing after this step uses them.`,
    };
  };

  // ---- prepare: what each change would do, for a person to approve
  const prepare = async (_args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const run = await readRun(c, workflowId, ctx.runId);
    const effects = uses.filter((u) => u.kind === 'effect');
    const money = (u: CapabilityUse, list: readonly PreparedEffect[]) =>
      list.filter((p) => p.use === u.id).reduce((n, p) => n + (numberOf(p.inputs[u.moneyInput!]) ?? 0), 0);
    if (run.prepared === undefined) {
      const b = await load(ctx.runId);
      const ledger = await capabilityLedger(c, workflowId);
      const failedIds = new Set(ledger.filter((e) => e.type === 'failed').map((e) => e.effectId));
      // done, or in doubt (started and never known to have failed): not prepared again
      const held = new Set(
        ledger
          .filter((e) => e.type === 'done' || e.type === 'unknown' || (e.type === 'started' && !failedIds.has(e.effectId)))
          .map((e) => e.fingerprint),
      );
      const prepared: PreparedEffect[] = [];
      const left: LeftOut[] = [];
      const policies = await listPolicies(c.workspace, c.dataConfig);
      for (const u of effects) {
        const contract = await contractOfUse(u);
        const means = u.means.via === 'integration' ? await integration(u).catch(() => undefined) : undefined;
        const op = means?.o;
        // C11: a change to the business's own database is tried for each row and rolled back before anyone approves it
        const tryFirst = means?.i.database !== undefined && op?.statement !== undefined ? means : undefined;
        let runTotal = 0;
        // G2f: rows past the run's limit are left out, each with the reason (and those the run did not take from its list)
        for (let k = maxRows; k < b.batch.items.length; k++)
          left.push({ use: u.id, label: b.batch.items[k]!.label, why: `past the ${maxRows.toLocaleString('en')} rows one run works on` });
        if ((b.batch.overLimit ?? 0) > 0)
          left.push({
            use: u.id,
            label: plural(b.batch.overLimit!, 'more row'),
            why: `past the ${maxRows.toLocaleString('en')} rows one run works on; they were not read`,
          });
        for (let k = 0; k < Math.min(b.batch.items.length, maxRows); k++) {
          const item = b.batch.items[k]!;
          const values = rowValues(run, b.batch.items, k);
          // ADR 0095: an installed XO that says a row needs a person (its decision's `needs_person`): never acted on, and named
          // for a person whichever way its other answers went
          const person = needsPerson(run.added[String(k)] ?? {});
          if (person !== undefined && (u.when !== undefined || (u.agree ?? []).length > 0)) {
            // the organisation's rules still speak first (ADR 0094's order): a rule that forbids it is the reason given
            const ruled = policyStops(policies, { capability: u.capability, family: contract.family }, factsOfRow(values), b.asOf);
            left.push(
              ruled !== undefined && ruled.outcome !== 'review'
                ? { use: u.id, label: item.label, why: ruled.why }
                : { use: u.id, label: item.label, why: ruled?.why ?? person, person: true },
            );
            continue;
          }
          // a row whose condition could not be read is left out, and said; never guessed either way
          if (u.when !== undefined && (values[u.when.column] ?? '').trim() === '') {
            // ADR 0093: a decision an installed XO did not give says why (a fact missing, a safety rule)
            const because = Object.values(run.added[String(k)] ?? {}).find((v) =>
              /^(?:withheld by |for a person: |not decided: |not judged: |not sure: |not confirmed: |waiting for a person: )/.test(v),
            );
            // V10: a decision held back for a person's check by the organisation's rule is named for a person
            left.push(
              because?.startsWith(FOR_A_PERSON) === true
                ? { use: u.id, label: item.label, why: because.slice(FOR_A_PERSON.length), person: true }
                : { use: u.id, label: item.label, why: because ?? `“${u.when.column}” could not be read` },
            );
            continue;
          }
          if (u.when !== undefined && truthy(values[u.when.column]) !== (u.when.is === 'yes')) {
            // ADR 0094: another XO that answers the same question and says this row IS one: a disagreement, for a person
            const differs = (u.agree ?? []).find(
              (a) => (values[a.column] ?? '').trim() !== '' && truthy(values[a.column]) === (a.is === 'yes'),
            );
            if (differs !== undefined) left.push({ use: u.id, label: item.label, why: disagreement(u, differs, values) });
            continue;
          }
          // ADR 0094: every other answer to the same question must agree before anything is done
          const unread = (u.agree ?? []).find((a) => (values[a.column] ?? '').trim() === '');
          if (unread !== undefined) {
            const because = Object.values(run.added[String(k)] ?? {}).find((v) =>
              /^(?:withheld by |for a person: |not decided: |not judged: |not sure: |not confirmed: |waiting for a person: )/.test(v),
            );
            left.push(
              because?.startsWith(FOR_A_PERSON) === true
                ? { use: u.id, label: item.label, why: because.slice(FOR_A_PERSON.length), person: true }
                : {
                    use: u.id,
                    label: item.label,
                    why: because ?? `${unread.by} gave no answer (“${unread.column}”), so XO did not act`,
                  },
            );
            continue;
          }
          const against = (u.agree ?? []).find((a) => truthy(values[a.column]) !== (a.is === 'yes'));
          if (against !== undefined) {
            left.push({ use: u.id, label: item.label, why: disagreement(u, against, values) });
            continue;
          }
          // ADR 0094: the organisation's own rules outrank everything else; one that cannot be checked stops the row
          const stop = policyStops(policies, { capability: u.capability, family: contract.family }, factsOfRow(values), b.asOf);
          if (stop !== undefined) {
            // V10: a rule that asks for a person's check names the row for a person; one that forbids leaves it out
            left.push(
              stop.outcome === 'review'
                ? { use: u.id, label: item.label, why: stop.why, person: true }
                : { use: u.id, label: item.label, why: stop.why },
            );
            continue;
          }
          const inputs = inputsOf(u, values, b.asOf);
          const files = Object.values(u.inputs).some((v) => 'files' in v) ? item.files : [];
          const fails = preconditionFails(contract, inputs, files.length);
          if (fails !== undefined) {
            left.push({ use: u.id, label: item.label, why: fails });
            continue;
          }
          if (u.moneyInput !== undefined) {
            const amount = numberOf(inputs[u.moneyInput]) ?? 0;
            if (op?.maxAmount !== undefined && amount > op.maxAmount) {
              left.push({ use: u.id, label: item.label, why: `${amount} is over the most one call may move (${op.maxAmount})` });
              continue;
            }
            if (op?.maxRunTotal !== undefined && runTotal + amount > op.maxRunTotal) {
              left.push({ use: u.id, label: item.label, why: `it would take the run over the most one run may move (${op.maxRunTotal})` });
              continue;
            }
            runTotal += amount;
          }
          const fp = fingerprint(
            u,
            inputs,
            files.map((f) => f.sha256),
          );
          if (held.has(fp)) {
            left.push({ use: u.id, label: item.label, why: 'done before (or in doubt), so not done again' });
            continue;
          }
          let preview: string | undefined;
          if (tryFirst !== undefined) {
            const p = await previewOperation(c, tryFirst.i.integrationId, tryFirst.o.operationId, inputs, opts.egress).catch(
              (e: unknown) => ({ ok: false, words: e instanceof Error ? e.message : 'it could not be tried', rows: undefined }),
            );
            if (!p.ok) {
              left.push({
                use: u.id,
                label: item.label,
                why: p.rows === 0 ? `it would change no row in “${tryFirst.i.name}”` : `tried in “${tryFirst.i.name}”: ${p.words}`,
              });
              continue;
            }
            preview = p.words;
          }
          held.add(fp);
          prepared.push({
            effectId: `ce_${randomBytes(10).toString('hex')}`,
            use: u.id,
            row: k,
            label: item.label,
            inputs,
            ...(files.length > 0 ? { files } : {}),
            fingerprint: fp,
            ...(preview !== undefined ? { preview } : {}),
          });
        }
      }
      await updateRun(c, workflowId, ctx.runId, (l) => ({ ...l, prepared, left }));
      return prepareSummary(effects, prepared, left, money);
    }
    return prepareSummary(effects, run.prepared, run.left ?? [], money);
  };

  // ---- do: exactly what was prepared, once, then checked
  const invoke = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    if (args['decision'] !== 'approved') return { done: 0, failed: 0, unknown: 0, summary: 'Nothing was done: it was not approved.' };
    const u = useOf(args);
    const run = await readRun(c, workflowId, ctx.runId);
    if (run.results?.[u.id] !== undefined) return run.results[u.id]!;
    const contract = await contractOfUse(u);
    const mine = (run.prepared ?? []).filter((p) => p.use === u.id);
    let done = 0;
    let failed = 0;
    let unknown = 0;
    const notes: string[] = [];
    // the ledger once (G2f: a run of thousands of changes reads it once, not once per change); this run's own appends are tracked
    const seen = new Map<string, Set<LedgerEvent['type']>>();
    for (const e of await capabilityLedger(c, workflowId)) {
      const t = seen.get(e.effectId) ?? new Set();
      t.add(e.type);
      seen.set(e.effectId, t);
    }
    // RT12: a cancel stops the changes not yet started (asked before each one: a small read, so a cancel lets no further change start)
    let notStarted = 0;
    let cancelled = false;
    for (const p of mine) {
      const had = seen.get(p.effectId);
      if (had !== undefined && (had.has('done') || had.has('unknown') || had.has('failed'))) continue;
      if (!cancelled && opts.cancelRequested !== undefined) cancelled = await opts.cancelRequested(ctx.runId).catch(() => false);
      if (cancelled) {
        if (had?.has('started') !== true) {
          notStarted++;
          continue;
        }
      }
      if (had?.has('started') === true) {
        unknown++;
        notes.push(`${p.label}: started before and never known to finish`);
        continue;
      }
      await record(c, workflowId, {
        type: 'started',
        at: new Date().toISOString(),
        runId: ctx.runId,
        effectId: p.effectId,
        fingerprint: p.fingerprint,
      });
      const outcome = await doOne(u, contract, p);
      const at = new Date().toISOString();
      if (outcome.kind === 'done') {
        done++;
        await record(c, workflowId, {
          type: 'done',
          at,
          runId: ctx.runId,
          effectId: p.effectId,
          fingerprint: p.fingerprint,
          receipt: outcome.receipt,
          checked: outcome.checked,
        });
        if (outcome.note !== undefined) notes.push(`${p.label}: ${outcome.note}`);
      } else if (outcome.kind === 'failed') {
        failed++;
        await record(c, workflowId, {
          type: 'failed',
          at,
          runId: ctx.runId,
          effectId: p.effectId,
          fingerprint: p.fingerprint,
          why: outcome.why.slice(0, 300),
        });
        notes.push(`${p.label}: ${outcome.why}`);
      } else {
        unknown++;
        await record(c, workflowId, {
          type: 'unknown',
          at,
          runId: ctx.runId,
          effectId: p.effectId,
          fingerprint: p.fingerprint,
          why: outcome.why.slice(0, 300),
        });
        notes.push(`${p.label}: ${outcome.why}`);
      }
    }
    const summary = `${u.title} through ${u.means.name}: ${plural(done, 'done', 'done')}${failed > 0 ? `, ${failed} failed` : ''}${unknown > 0 ? `, ${unknown} unknown (not tried again)` : ''}${notStarted > 0 ? `, ${notStarted} not started (the run was cancelled)` : ''}.${
      notes.length > 0 ? ` ${notes.slice(0, 10).join('; ')}${notes.length > 10 ? ` …and ${notes.length - 10} more` : ''}.` : ''
    }`;
    const result = { done, failed, unknown, summary };
    await updateRun(c, workflowId, ctx.runId, (latest) => ({
      ...latest,
      results: { ...(latest.results ?? {}), [u.id]: result },
      ...(notStarted > 0 ? { cancelled: { notStarted: { ...(latest.cancelled?.notStarted ?? {}), [u.id]: notStarted } } } : {}),
    }));
    return result;
  };

  type Outcome =
    | { kind: 'done'; receipt: Record<string, string>; checked: 'receipt' | 'read_back' | 'status_only'; note?: string }
    | { kind: 'failed'; why: string }
    | { kind: 'unknown'; why: string };

  const doOne = async (u: CapabilityUse, contract: CapabilityContract, p: PreparedEffect): Promise<Outcome> => {
    if (u.means.via === 'integration') {
      const { i, o } = await integration(u).catch((e: unknown) => ({ i: undefined, o: undefined, e }));
      if (i === undefined || o === undefined) return { kind: 'failed', why: 'the operation is no longer usable' };
      let r: CallResult;
      try {
        r = await callOperation(c, i.integrationId, o.operationId, p.inputs, {
          idempotencyKey: p.effectId,
          ...(opts.egress !== undefined ? { egress: opts.egress } : {}),
        });
      } catch (e) {
        // refused before anything was sent: nothing happened; anything else: XO cannot tell
        if (e instanceof ConnectorError && e.code === 'DENIED') return { kind: 'failed', why: e.message };
        return { kind: 'unknown', why: `no answer XO could read (${e instanceof Error ? e.message.slice(0, 120) : 'error'})` };
      }
      if (!r.ok) return { kind: 'failed', why: `the system refused it (status ${r.status})` };
      const receipt = Object.fromEntries(
        Object.entries(r.outputs).filter(([k]) =>
          contract.outputs.some((x) => x.name === k && (x.role === 'identifier' || x.role === 'flag' || x.role === 'status')),
        ),
      );
      const v = contract.verification;
      if (v.kind === 'receipt') {
        const got = r.outputs[v.field];
        if (got === undefined || got === '' || got === 'no')
          return { kind: 'unknown', why: `the system answered ${r.status} but not “${v.field}”, so XO cannot tell it happened` };
        return { kind: 'done', receipt, checked: 'receipt' };
      }
      if (v.kind === 'read_back') {
        // G2g: the answer must first say it happened, as a receipt does
        if (v.receipt !== undefined) {
          const got = r.outputs[v.receipt];
          if (got === undefined || got === '' || got === 'no')
            return { kind: 'unknown', why: `the system answered ${r.status} but not “${v.receipt}”, so XO cannot tell it happened` };
        }
        const reader = i.operations.find((x) => x.capability === v.using && x.verified !== undefined);
        if (reader === undefined)
          return {
            kind: 'done',
            receipt,
            checked: v.receipt !== undefined ? 'receipt' : 'status_only',
            note: `not read back: “${i.name}” has no checked operation for ${contractById(v.using)?.title.toLowerCase() ?? v.using}`,
          };
        const using = contractOfOp(reader);
        if (using === undefined)
          return {
            kind: 'unknown',
            why: `it was accepted, but “${reader.label}” cannot be used to read it back: ${contractWaiting(reader, i.name) ?? 'its contract is unknown'}`,
          };
        const readerInputs = readBackInputs(contract, using, p.inputs, r.outputs);
        if (readerInputs === undefined)
          return {
            kind: 'unknown',
            why: `it was accepted, but the system did not say what it made (“${contract.outputs.find((o) => o.role === 'identifier')?.name ?? 'its id'}”), so XO cannot read it back`,
          };
        let back: CallResult;
        try {
          back = await callOperation(
            c,
            i.integrationId,
            reader.operationId,
            readerInputs,
            opts.egress !== undefined ? { egress: opts.egress } : {},
          );
        } catch {
          return { kind: 'unknown', why: 'it was accepted, and reading it back failed' };
        }
        const mismatch = readBackMismatch(contract, using, p.inputs, back);
        return mismatch === undefined
          ? { kind: 'done', receipt, checked: 'read_back' }
          : { kind: 'unknown', why: `it was accepted, but reading it back ${mismatch}` };
      }
      return { kind: 'done', receipt, checked: 'status_only' };
    }
    if (u.capability === 'communication.email.send') {
      const to = (p.inputs['to'] ?? '').split(/[,;]\s*/).filter((x) => x !== '');
      const message = {
        records: [],
        label: p.label,
        to,
        subject: p.inputs['subject'] ?? '',
        body: p.inputs['body'] ?? '',
        attachments: p.files ?? [],
      };
      const r = await sendOne(c, workflowId, `cap:${p.effectId}`.slice(0, 100), {
        ...message,
        draftId: p.effectId,
        fingerprint: fingerprintOf(message),
      });
      if (r.outcome === 'sent') return { kind: 'done', receipt: { 'Email sent': 'yes' }, checked: 'receipt' };
      if (r.outcome === 'uncertain') return { kind: 'unknown', why: r.why };
      return { kind: 'failed', why: r.why };
    }
    if (u.means.via === 'destination' && u.means.destinationId !== undefined) {
      try {
        const r = await callDestination(
          c,
          u.means.destinationId,
          {
            event: capabilityOperation(u.capability),
            body: JSON.parse(p.inputs['row'] ?? '{}') as Record<string, string>,
            idempotencyKey: p.effectId,
            text: p.inputs['text'] ?? p.label,
          },
          opts.egress,
        );
        return r.ok
          ? { kind: 'done', receipt: { Delivered: 'yes' }, checked: 'receipt' }
          : { kind: 'failed', why: `the destination refused it (status ${r.status})` };
      } catch (e) {
        if (e instanceof ConnectorError && e.code === 'DENIED') return { kind: 'failed', why: e.message };
        return { kind: 'unknown', why: 'no answer from the destination' };
      }
    }
    return { kind: 'failed', why: 'nothing here can do it' };
  };

  // ---- undo: when a person cancels a run, what this run did is undone where the contract allows, and checked
  const undo = async (args: Readonly<Record<string, unknown>>, ctx: { runId: string }): Promise<Json> => {
    const u = useOf(args);
    if (u.undo === undefined || u.means.integrationId === undefined) return { undone: 0, readBack: 0, summary: 'Nothing to undo.' };
    const { i } = await integration(u);
    const run = await readRun(c, workflowId, ctx.runId);
    const ledger = await capabilityLedger(c, workflowId);
    const contract = await contractOfUse(u);
    const undoContract = await contractOfUse({ capability: u.undo.capability, means: u.means }, u.undo.operationId);
    const v = contract.verification;
    const reader = v.kind === 'read_back' ? i.operations.find((x) => x.capability === v.using && x.verified !== undefined) : undefined;
    const readerContract = reader !== undefined ? contractOfOp(reader) : undefined;
    let undone = 0;
    let readBack = 0;
    for (const p of (run.prepared ?? []).filter((x) => x.use === u.id)) {
      const done = ledger.find((e) => e.effectId === p.effectId && e.type === 'done');
      if (done === undefined || done.type !== 'done') continue;
      if (ledger.some((e) => e.effectId === p.effectId && e.type === 'undone')) {
        undone++;
        continue;
      }
      // RT12: the undo names what the change made by what the system returned for it (the identifier it gave the new record), and
      // only otherwise by what the change was asked with
      const undoInputs: Record<string, string> = { ...p.inputs, ...done.receipt };
      for (const inp of undoContract.inputs) {
        const fromReceipt = Object.entries(done.receipt).find(
          ([k, val]) => val !== '' && contract.outputs.some((o) => o.name === k && o.role === inp.role),
        );
        if (fromReceipt !== undefined) undoInputs[inp.name] = fromReceipt[1];
      }
      const r = await callOperation(c, u.means.integrationId, u.undo.operationId!, undoInputs, {
        idempotencyKey: `undo_${p.effectId}`,
        ...(opts.egress !== undefined ? { egress: opts.egress } : {}),
      });
      if (!r.ok) throw new Error(`undoing it for ${p.label} was refused (status ${r.status})`);
      // RT12: read it back: undone only when the system no longer shows the change as it was made
      let checked: 'read_back' | 'status_only' = 'status_only';
      if (reader !== undefined) {
        let back: CallResult;
        try {
          back = await callOperation(
            c,
            i.integrationId,
            reader.operationId,
            p.inputs,
            opts.egress !== undefined ? { egress: opts.egress } : {},
          );
        } catch (e) {
          throw new Error(`${p.label} was undone, and reading it back failed (${e instanceof Error ? e.message.slice(0, 120) : 'error'})`);
        }
        const gone = !back.ok && (back.status === 404 || back.status === 410);
        if (!gone) {
          if (!back.ok) throw new Error(`${p.label} was undone, and reading it back was refused (status ${back.status})`);
          if (readBackMismatch(contract, readerContract ?? contract, p.inputs, back) === undefined)
            throw new Error(`${p.label} was undone, but reading it back still shows the change as it was made`);
        }
        checked = 'read_back';
        readBack++;
      }
      await record(c, workflowId, {
        type: 'undone',
        at: new Date().toISOString(),
        runId: ctx.runId,
        effectId: p.effectId,
        fingerprint: p.fingerprint,
        checked,
      });
      undone++;
    }
    const summary = `${u.title} through ${u.means.name}: ${plural(undone, 'undone', 'undone')}${
      undone === 0 ? '' : readBack === undone ? ', each read back and no longer there as made' : `, ${readBack} read back`
    }.`;
    await updateRun(c, workflowId, ctx.runId, (latest) => ({
      ...latest,
      undone: { ...(latest.undone ?? {}), [u.id]: { undone, readBack, summary } },
    }));
    return { undone, readBack, summary };
  };

  // one connector per integration, with the operations its uses call
  const connectors: Record<string, Connector> = {};
  const opOf = (
    sideEffect: 'read' | 'write' | 'irreversible',
    f: (a: Readonly<Record<string, unknown>>, ctx: { runId: string }) => Promise<Json>,
  ) => ({
    sideEffect,
    idempotency: 'supports_key' as const,
    execute: async (args: Readonly<Record<string, Json>>, ctx: { runId: string }) => f(args as Readonly<Record<string, unknown>>, ctx),
  });
  for (const u of uses) {
    if (u.means.via !== 'integration' || u.means.integrationId === undefined) continue;
    const conn = (connectors[u.means.integrationId] ??= { kind: 'http', operations: {} });
    const ops = conn.operations as Record<string, Connector['operations'][string]>;
    ops[capabilityOperation(u.capability)] =
      u.kind === 'read' ? opOf('read', read) : opOf(u.sideEffect === 'irreversible' ? 'irreversible' : 'write', invoke);
    if (u.undo !== undefined) ops[capabilityOperation(u.undo.capability)] = opOf('write', undo);
  }
  return {
    xo: {
      ...(uses.some((u) => u.kind === 'effect') ? { prepare_effects: prepare } : {}),
      ...(uses.some((u) => u.kind === 'effect' && u.means.via !== 'integration') ? { invoke_capability: invoke } : {}),
      ...(uses.some((u) => u.kind === 'read' && u.means.via === 'package' && !u.capability.startsWith('judgments.')) ? { decide } : {}),
      ...(uses.some((u) => u.kind === 'read' && u.capability.startsWith('judgments.')) ? { judge } : {}),
      ...(uses.some((u) => confirmed(u)) ? { settle_judgment: settleJudgment } : {}),
    },
    connectors,
  };
}

function prepareSummary(
  effects: readonly CapabilityUse[],
  prepared: readonly PreparedEffect[],
  left: readonly LeftOut[],
  money: (u: CapabilityUse, list: readonly PreparedEffect[]) => number,
): Json {
  const parts = effects.map((u) => {
    const mine = prepared.filter((p) => p.use === u.id);
    const notMine = left.filter((x) => x.use === u.id && x.person !== true);
    const forPerson = left.filter((x) => x.use === u.id && x.person === true);
    const total = u.moneyInput !== undefined ? ` (${money(u, mine)} in all)` : '';
    const list = mine
      .slice(0, 15)
      .map(
        (p) =>
          `${p.label}${
            Object.keys(p.inputs).length > 0
              ? ` (${Object.entries(p.inputs)
                  .filter(([k]) => k !== 'body' && k !== 'row')
                  .map(([k, v]) => `${k}: ${v.slice(0, 60)}`)
                  .join(', ')})`
              : ''
          }`,
      )
      .join('; ');
    // C11: each was tried in the database and rolled back; what they would do, counted
    const tried = new Map<string, number>();
    for (const p of mine) if (p.preview !== undefined) tried.set(p.preview, (tried.get(p.preview) ?? 0) + 1);
    const triedWords =
      tried.size === 0
        ? ''
        : ` Tried in ${u.means.name} and rolled back: ${[...tried].map(([w, n]) => (n === 1 ? `1 change ${w}` : `${plural(n, 'change')}, each ${w}`)).join('; ')}; nothing changes until this is approved.`;
    return `${u.title} through ${u.means.name}${u.when !== undefined ? `, where “${u.when.column}” is ${u.when.is}` : ''}: ${mine.length === 0 ? 'nothing' : `${plural(mine.length, 'row')}${total}: ${list}${mine.length > 15 ? ` …and ${mine.length - 15} more` : ''}`}.${triedWords}${
      notMine.length > 0
        ? ` Left out: ${notMine
            .slice(0, 8)
            .map((x) => `${x.label} (${x.why})`)
            .join('; ')}${notMine.length > 8 ? ` and ${notMine.length - 8} more` : ''}.`
        : ''
    }${
      forPerson.length > 0
        ? ` For a person: ${forPerson
            .slice(0, 8)
            .map((x) => `${x.label} (${x.why})`)
            .join('; ')}${forPerson.length > 8 ? ` and ${forPerson.length - 8} more` : ''}.`
        : ''
    }`;
  });
  return {
    count: prepared.length,
    summary: parts.join(' '),
    ...Object.fromEntries(effects.filter((u) => u.moneyInput !== undefined).map((u) => [`money_${u.id}`, money(u, prepared)])),
  };
}

/**
 * G2g: what the read-back is asked with: the change's own inputs, and, for the reader's identifier when the change has none of that
 * name, the identifier the change's answer gave (a message's id, say). Undefined: the reader needs an identifier the answer lacked.
 */
export function readBackInputs(
  change: CapabilityContract,
  reader: CapabilityContract,
  inputs: Readonly<Record<string, string>>,
  answer: Readonly<Record<string, string>>,
): Record<string, string> | undefined {
  const out: Record<string, string> = { ...inputs };
  for (const ri of reader.inputs) {
    if ((out[ri.name] ?? '') !== '' || ri.role !== 'identifier') continue;
    const made = change.outputs.find((o) => o.role === 'identifier');
    const v = made !== undefined ? (answer[made.name] ?? '').trim() : '';
    if (v === '') {
      if (ri.required) return undefined;
      continue;
    }
    out[ri.name] = v;
  }
  return out;
}

/** Text as a chat system may give it back: markup and entities undone, spaces collapsed. */
const plainText = (s: string): string =>
  s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]{0,200}>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/** Whether a read-back shows what the change asked for: compared by role (an amount with an amount, a status with a status). */
function readBackMismatch(
  change: CapabilityContract,
  reader: CapabilityContract,
  inputs: Readonly<Record<string, string>>,
  back: CallResult,
): string | undefined {
  if (!back.ok) return `was refused (status ${back.status})`;
  if (change.verification.kind !== 'read_back') return undefined;
  for (const k of change.verification.compare) {
    const role = change.inputs.find((i) => i.name === k)?.role;
    const want = (inputs[k] ?? '').trim();
    if (want === '') continue;
    if (role === 'identifier') {
      const found = reader.outputs.find((o) => o.role === 'flag');
      const id = reader.outputs.find((o) => o.role === 'identifier');
      if (
        (found !== undefined && back.outputs[found.name] === 'no') ||
        (id !== undefined && back.outputs[id.name] === '' && found === undefined)
      )
        return 'did not find it';
      continue;
    }
    // G2g: an output of the same name first (a message's Text for the text posted), then one of the same role
    const out =
      reader.outputs.find((o) => o.name.toLowerCase() === k.toLowerCase()) ??
      (role !== undefined ? reader.outputs.find((o) => o.role === role) : undefined);
    if (out === undefined) continue;
    const found = reader.outputs.find((o) => o.role === 'flag');
    if (found !== undefined && back.outputs[found.name] === 'no') return 'did not find it';
    const got = (back.outputs[out.name] ?? '').trim();
    const same =
      numberOf(got) !== undefined && numberOf(want) !== undefined
        ? numberOf(got) === numberOf(want)
        : role === undefined || role === 'text'
          ? plainText(got) === plainText(want)
          : got.toLowerCase() === want.toLowerCase();
    if (!same) return `shows “${out.name}” as “${got.slice(0, 40)}”, not “${want.slice(0, 40)}”`;
  }
  return undefined;
}

/** How a plan's capability uses lower onto the engine: each read and change on its connector, with undo and money ceilings. */
export async function lowerCapabilities(
  c: { readonly workspace: PlanContext['workspace']; readonly dataConfig: PlanContext['dataConfig']; readonly env: PlanContext['env'] },
  uses: readonly CapabilityUse[],
): Promise<LoweredCapabilities> {
  const integrations = new Map((await listIntegrations(c)).map((i) => [i.integrationId, i]));
  const reads = uses.filter((u) => u.kind === 'read');
  return {
    reads: reads.map((u, n) => ({
      id: `read_${u.id}`,
      use: u.id,
      connector: u.means.integrationId ?? XO_CONNECTOR,
      operation:
        u.means.via === 'package' ? (u.capability.startsWith('judgments.') ? 'judge' : 'decide') : capabilityOperation(u.capability),
      ...(confirmed(u) ? { confirm: true } : {}),
      // G2d: the earlier reads whose columns it reads; with none, it runs at the same time as them
      after: readsBefore(reads.slice(0, n), u).map((x) => `read_${x.id}`),
    })),
    effects: uses
      .filter((u) => u.kind === 'effect')
      .map((u) => {
        const op =
          u.means.integrationId !== undefined
            ? integrations.get(u.means.integrationId)?.operations.find((o) => o.operationId === u.means.operationId)
            : undefined;
        return {
          use: u.id,
          connector: u.means.via === 'integration' ? u.means.integrationId! : XO_CONNECTOR,
          operation: u.means.via === 'integration' ? capabilityOperation(u.capability) : 'invoke_capability',
          sideEffect: u.sideEffect === 'irreversible' ? ('irreversible' as const) : ('write' as const),
          ...(u.undo !== undefined && u.means.via === 'integration' ? { undo: capabilityOperation(u.undo.capability) } : {}),
          ...(u.moneyInput !== undefined && op?.maxRunTotal !== undefined ? { ceiling: op.maxRunTotal } : {}),
        };
      }),
  };
}

/**
 * G2d: the columns a read takes from each row (its inputs', the condition it runs under and the answers it is checked against),
 * and whether it takes the whole row.
 */
function columnsRead(u: CapabilityUse): { readonly columns: ReadonlySet<string>; readonly wholeRow: boolean } {
  const columns = new Set<string>();
  let wholeRow = false;
  for (const i of Object.values(u.inputs)) {
    if ('column' in i) columns.add(i.column);
    else if ('derived' in i) {
      const d = i.derived;
      if ('column' in d) columns.add(d.column);
      else {
        columns.add(d.a);
        columns.add(d.b);
      }
    } else if ('row' in i) wholeRow = true;
  }
  if (u.when !== undefined) columns.add(u.when.column);
  for (const a of u.agree ?? []) columns.add(a.column);
  return { columns, wholeRow };
}

/**
 * G2d: of the reads before this one (in the order the plan was made, which puts what a read needs before it), those it must
 * wait for: the ones whose columns it reads, or all of them when it takes the whole row. The rest run at the same time as it.
 */
export function readsBefore(earlier: readonly CapabilityUse[], u: CapabilityUse): CapabilityUse[] {
  const { columns, wholeRow } = columnsRead(u);
  return earlier.filter((e) => wholeRow || Object.values(e.outputs).some((col) => columns.has(col)));
}

/**
 * G2d: the reads of a plan that do not wait for each other, as groups of their use ids (two or more), in plan order: reads at the
 * same depth (what they wait for is done equally soon), none of which reads another's columns.
 */
export function runTogether(uses: readonly CapabilityUse[]): string[][] {
  const reads = uses.filter((u) => u.kind === 'read');
  const depth = new Map<string, number>();
  for (const [n, u] of reads.entries())
    depth.set(u.id, Math.max(-1, ...readsBefore(reads.slice(0, n), u).map((x) => depth.get(x.id) ?? 0)) + 1);
  const groups = new Map<number, string[]>();
  for (const u of reads) groups.set(depth.get(u.id)!, [...(groups.get(depth.get(u.id)!) ?? []), u.id]);
  return [...groups.values()].filter((g) => g.length > 1);
}

/** What a disagreement between two answers to one question is said as: who said what, and that a person decides. */
function disagreement(
  u: CapabilityUse,
  other: NonNullable<CapabilityUse['agree']>[number],
  values: Readonly<Record<string, string>>,
): string {
  const first = u.when!;
  return `needs a person: the answers disagree (“${first.column}” is ${values[first.column] ?? ''}, ${other.by}’s “${other.column}” is ${values[other.column] ?? ''}); XO does not settle a disagreement`;
}
