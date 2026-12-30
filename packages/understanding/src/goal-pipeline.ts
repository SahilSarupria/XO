/**
 * Goal planning as a pipeline (ADR 0090, extending ADR 0089): a business goal becomes an ordered list of steps from a closed
 * catalogue, each checked against the workspace's documents and measured before anyone uses it.
 *
 * Where the records come from
 *   records          the rows of a list in the documents (re-read at every run, new documents of its layout included)
 *   documents        the workspace's files themselves, one row per file (all of them, or only those new since the last run)
 * Shaping them
 *   combine          add the rows of another list
 *   lookup           bring columns in from a related list (matched on the column the two share)
 *   filter           keep the rows that meet a condition the goal states
 *   dedupe           keep one row per value of the columns named
 *   compute          a new column: days since or until a date, a difference, a sum, a percentage, a count of files
 *   group            one row per value of the columns named, with counts, totals, smallest, largest, averages, lists
 *   sort             order the rows, and keep the first N
 *   match_files      each row's own files (by name, folder or text)
 *   check_files      whether each row has every kind of file it needs, and which are missing
 *   judge            the workspace's model, row by row: classify, summarise, pull out details, draft a reply (values masked)
 * What happens with them
 *   draft_messages   one email per address, with the row's files; approve; send_messages (never twice)
 *   alert            one email to people of the workspace with what the run found (a digest, or an alert when rows are found)
 *   call_destination each row sent to a place outside XO a manager named (a webhook, a chat channel); approved first
 *   file_documents   each row's files filed into a folder named from the row
 *   report           a table kept with every run
 * When it runs
 *   trigger          on a schedule, and when new documents arrive (and whenever a person runs it)
 *
 * A proposal has no authority. Binding checks every step against the documents, drops what they do not support (and says so),
 * runs the plan on today's documents, and adds an approval before anything leaves the workspace.
 */
import { parseTemplate, renderTemplate } from './template.js';
import { layoutSimilarity } from './layout.js';
import { alignColumns, alignmentShare } from './align.js';
import { dateOrderOf, dayNumber, type DateOrder } from './ledger-construct.js';
import type { Dataset } from './construct.js';
import {
  APPROVE,
  DRAFT_ONLY,
  DRIVE_NAMED,
  EACH,
  FILE_WORDS,
  FILTER_TESTS,
  GENERIC_FILE,
  MESSAGE_VERB,
  NOT_POSSIBLE,
  REPORT,
  SEND_VERB,
  STOP,
  TO_ME,
  TO_RECORDS,
  addressesIn,
  candidateFiles,
  clauseAround,
  columnFacts,
  compact,
  datasetWords,
  driveProvider,
  emailColumn,
  filtersIn,
  findHeader,
  labelColumn,
  lookupForEmail,
  matchFiles,
  matchableColumns,
  numberIn,
  rankMatchColumns,
  recordsOf,
  relation,
  same,
  singular,
  stripExt,
  thingAsked,
  tokens,
  wordsOfGoal,
  type BoundPlanV1,
  type ColumnFact,
  type FilterTest,
  type NotPossible,
  type PlanAttachment,
  type PlanFile,
  type PlanFilter,
  type PlanWorkspace,
} from './goal-plan.js';
import { overlapOf } from './relate.js';
import { entityTypeOfDataset, resolveDocumentKind, resolveEntityType, type OrgDocumentKind } from './organisation.js';

export {
  FILTER_TESTS,
  addressesIn,
  candidateFiles,
  columnFacts,
  matchFiles,
  matchableColumns,
  numberIn,
  rankMatchColumns,
  recordsOf,
  thingAsked,
  wordsOfGoal,
};
export type {
  BoundPlanV1,
  ColumnFact,
  FileMatch,
  FilterTest,
  NotPossible,
  PlanAttachment,
  PlanDestination,
  PlanFile,
  PlanFilter,
  PlanMember,
  PlanWorkspace,
} from './goal-plan.js';

// ---------------------------------------------------------------------------------------------------------------------------
// The catalogue

export type ComputeFn = 'days_since' | 'days_until' | 'difference' | 'sum' | 'percent' | 'count_files';
export const COMPUTE_FNS: readonly ComputeFn[] = ['days_since', 'days_until', 'difference', 'sum', 'percent', 'count_files'];
export type MeasureFn = 'count' | 'sum' | 'min' | 'max' | 'average' | 'list';
export const MEASURE_FNS: readonly MeasureFn[] = ['count', 'sum', 'min', 'max', 'average', 'list'];
export type JudgeTask = 'classify' | 'summarise' | 'extract' | 'draft';
export const JUDGE_TASKS: readonly JudgeTask[] = ['classify', 'summarise', 'extract', 'draft'];

export interface Measure {
  readonly fn: MeasureFn;
  readonly column?: string;
  readonly as: string;
}

export interface Schedule {
  readonly every: 'hour' | 'day' | 'week' | 'month';
  /** HH:MM, in `timezone`. */
  readonly at?: string;
  /** 0 Sunday … 6 Saturday, for every week. */
  readonly weekday?: number;
  /** 1–28, for every month. */
  readonly day?: number;
  readonly timezone: string;
}

/** One step of the pipeline, bound to the documents (headers as the documents write them). */
export type Stage =
  | { readonly op: 'records'; readonly label: string; readonly layout: readonly string[] }
  | { readonly op: 'documents'; readonly words: readonly string[]; readonly extensions: readonly string[]; readonly onlyNew: boolean }
  | {
      readonly op: 'combine';
      readonly label: string;
      readonly layout: readonly string[];
      /** G2a: the other list's headers that fill the first list's columns (a list of a different layout). */
      readonly rename?: Readonly<Record<string, string>>;
    }
  | {
      readonly op: 'lookup';
      readonly label: string;
      readonly layout: readonly string[];
      readonly match: { readonly record: string; readonly other: string };
      readonly columns: readonly string[];
      /** G2a: one row for each matching row of the other list (many to many), not the first match only. */
      readonly each?: boolean;
    }
  | ({ readonly op: 'filter' } & PlanFilter)
  | { readonly op: 'dedupe'; readonly columns: readonly string[] }
  | { readonly op: 'compute'; readonly column: string; readonly fn: ComputeFn; readonly of: readonly string[] }
  | { readonly op: 'group'; readonly by: readonly string[]; readonly measures: readonly Measure[] }
  | { readonly op: 'sort'; readonly column: string; readonly descending: boolean; readonly limit?: number }
  | {
      readonly op: 'match_files';
      readonly columns: readonly string[];
      readonly words: readonly string[];
      readonly extensions: readonly string[];
      readonly byText: boolean;
    }
  | {
      readonly op: 'check_files';
      readonly columns: readonly string[];
      readonly kinds: readonly { readonly label: string; readonly words: readonly string[] }[];
      readonly byText: boolean;
    }
  | {
      readonly op: 'judge';
      readonly task: JudgeTask;
      readonly from: readonly string[];
      readonly files: boolean;
      readonly into: readonly string[];
      readonly labels?: readonly string[];
      readonly instruction: string;
    };

/** A plan bound to the workspace: data, pinned by digest when approved, executed again at every run. */
export interface BoundPlan {
  readonly version: 'xo.goal-plan.v2';
  readonly name: string;
  readonly stages: readonly Stage[];
  readonly message?: {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly attach: boolean;
    readonly send: boolean;
    /** G2b: one message per value of this column (its rows listed with `{#each}`); absent: one per address. */
    readonly groupBy?: string;
  };
  readonly alert?: {
    /** Workspace members, by id (resolved to their addresses at every run). */
    readonly to: readonly string[];
    readonly subject: string;
    readonly intro: string;
    readonly columns: readonly string[];
    /** An alert: sent only when the run found rows. A digest: sent every run. */
    readonly onlyWhenFound: boolean;
  };
  readonly destination?: { readonly id: string; readonly name: string; readonly event: string; readonly fields: readonly string[] };
  readonly filing?: {
    readonly folder: string;
    /**
     * G2g: the person's own drive the documents go into (in the folder, under folders XO makes there), after a person approves; each
     * is read back. Absent: a folder in XO.
     */
    readonly drive?: { readonly id: string; readonly name: string; readonly provider: 'google' | 'microsoft' };
  };
  /**
   * G2e: after a person approves, wait this long before sending: `days` calendar days, or `workingDays` (Monday to Friday), to
   * `at` (HH:MM) in `timezone` on the day it ends. At most 7 calendar days or 5 working days.
   */
  readonly wait?: { readonly days?: number; readonly workingDays?: number; readonly at: string; readonly timezone: string };
  /**
   * RT11: after sending, wait this long for a reply to each email (a message in a connected mailbox whose thread names the one
   * sent), then remind only those who have not replied, after a person approves the reminders. At most 14 calendar days or
   * 10 working days (holidays skipped as well as weekends).
   */
  readonly followUp?: {
    readonly days?: number;
    readonly workingDays?: number;
    readonly at: string;
    readonly timezone: string;
    readonly subject: string;
    readonly body: string;
  };
  readonly report?: { readonly columns: readonly string[]; readonly title: string };
  readonly triggers?: { readonly schedule?: Schedule; readonly onNew?: boolean };
}

export type AnyBoundPlan = BoundPlan | BoundPlanV1;

/** What a reader proposes (headers by name as the reader wrote them; checked when bound). */
export type ProposedStep =
  | { readonly op: 'records'; readonly dataset: string }
  | { readonly op: 'documents'; readonly words?: readonly string[]; readonly extensions?: readonly string[]; readonly onlyNew?: boolean }
  | { readonly op: 'combine'; readonly dataset: string }
  | {
      readonly op: 'lookup';
      readonly dataset: string;
      readonly match: { readonly record: string; readonly other: string };
      readonly columns: readonly string[];
      readonly each?: boolean;
    }
  | { readonly op: 'filter'; readonly column: string; readonly test: FilterTest; readonly value?: string | number; readonly days?: number }
  | { readonly op: 'dedupe'; readonly columns: readonly string[] }
  | { readonly op: 'compute'; readonly column: string; readonly fn: ComputeFn; readonly of: readonly string[] }
  | { readonly op: 'group'; readonly by: readonly string[]; readonly measures: readonly Measure[] }
  | { readonly op: 'sort'; readonly column: string; readonly descending?: boolean; readonly limit?: number }
  | {
      readonly op: 'match_files';
      readonly columns?: readonly string[];
      readonly words?: readonly string[];
      readonly extensions?: readonly string[];
    }
  | {
      readonly op: 'check_files';
      readonly columns?: readonly string[];
      readonly kinds: readonly { readonly label: string; readonly words?: readonly string[] }[];
    }
  | {
      readonly op: 'judge';
      readonly task: JudgeTask;
      readonly from?: readonly string[];
      readonly files?: boolean;
      readonly into: readonly string[];
      readonly labels?: readonly string[];
      readonly instruction?: string;
    }
  | {
      readonly op: 'draft_messages';
      readonly to: string;
      readonly subject: string;
      readonly body: string;
      readonly attach?: boolean;
      /** G2b: one message per value of this column. */
      readonly groupBy?: string;
    }
  | { readonly op: 'approve' }
  /** G2e: wait before sending, after the approval. */
  | { readonly op: 'wait'; readonly days: number; readonly working?: boolean }
  | { readonly op: 'send_messages' }
  | { readonly op: 'follow_up'; readonly days: number; readonly working?: boolean }
  | {
      readonly op: 'alert';
      readonly to?: readonly string[];
      readonly subject?: string;
      readonly intro?: string;
      readonly columns?: readonly string[];
      readonly onlyWhenFound?: boolean;
    }
  | { readonly op: 'call_destination'; readonly destination: string; readonly event?: string; readonly fields?: readonly string[] }
  | { readonly op: 'file_documents'; readonly folder: string; readonly drive?: string }
  | { readonly op: 'report'; readonly columns?: readonly string[]; readonly title?: string }
  | { readonly op: 'trigger'; readonly schedule?: Partial<Schedule>; readonly onNew?: boolean };

export const STEP_OPS: readonly ProposedStep['op'][] = [
  'records',
  'documents',
  'combine',
  'lookup',
  'filter',
  'dedupe',
  'compute',
  'group',
  'sort',
  'match_files',
  'check_files',
  'judge',
  'draft_messages',
  'approve',
  'wait',
  'send_messages',
  'follow_up',
  'alert',
  'call_destination',
  'file_documents',
  'report',
  'trigger',
];

export interface PlanProposal {
  readonly origin: 'goal' | 'model';
  readonly name?: string;
  readonly steps: readonly ProposedStep[];
  readonly notPossible: readonly NotPossible[];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Executing

export interface PlanRow {
  readonly values: Record<string, string>;
  readonly files: readonly PlanAttachment[];
  readonly foundBy?: 'name' | 'text';
  /** Columns the model filled for this row. */
  readonly byModel?: readonly string[];
}

export interface PlanMessage {
  readonly records: readonly number[];
  readonly label: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: readonly PlanAttachment[];
}

export interface PlanAlertDraft {
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
}

export interface PlanCall {
  readonly records: readonly number[];
  readonly label: string;
  readonly body: Readonly<Record<string, string>>;
}

export interface PlanFiling {
  readonly sourceId: string;
  readonly name: string;
  readonly folder: string;
}

export interface PlanItem {
  readonly values: Readonly<Record<string, string>>;
  readonly label: string;
  readonly files: readonly PlanAttachment[];
  readonly foundBy?: 'name' | 'text';
  readonly to: readonly string[];
  readonly byModel?: readonly string[];
}

export interface PlanBatch {
  /** Rows the first step read. */
  readonly read: number;
  readonly headers: readonly string[];
  readonly items: readonly PlanItem[];
  /** How many rows each step left, in order. */
  readonly counts: readonly { readonly step: string; readonly rows: number }[];
  readonly lookupMissed: number;
  readonly files?: {
    readonly candidates: number;
    readonly withOne: number;
    readonly withSeveral: number;
    readonly withNone: number;
    readonly byText: number;
    readonly ambiguous: readonly string[];
  };
  readonly checks?: readonly { readonly label: string; readonly missing: number }[];
  /** Rows the model was asked about, and how many it could not answer (or no model was there to ask). */
  readonly judged?: {
    readonly asked: number;
    readonly unanswered: number;
    readonly noModel: boolean;
    /** G2h: rows whose documents run past what a judgment reads (`JUDGED_DOCUMENT_CHARS`, or more than three files). */
    readonly longDocuments?: number;
  };
  readonly messages: readonly PlanMessage[];
  readonly notDrafted: readonly { readonly label: string; readonly why: string }[];
  readonly sharedAddresses: number;
  readonly alert?: PlanAlertDraft;
  readonly calls: readonly PlanCall[];
  readonly filings: readonly PlanFiling[];
  /** Files the documents step took as rows (for "only new" next time). */
  readonly documentsSeen: readonly string[];
  /** G2f: rows past the run's limit, not taken (said to the person who approves the run). */
  readonly overLimit?: number;
}

/** What the model is asked about one row. Values are the row's own; the caller masks them before they leave. */
export interface JudgeItem {
  readonly key: number;
  readonly fields: Readonly<Record<string, string>>;
  /** Text of the row's files, when the step reads them. */
  readonly text?: string;
}
export interface JudgeRequest {
  readonly task: JudgeTask;
  readonly instruction: string;
  readonly into: readonly string[];
  readonly labels?: readonly string[];
  readonly items: readonly JudgeItem[];
}
/** Answers by row key: column → value. A row it could not answer is left out. */
export type Judge = (r: JudgeRequest) => Promise<ReadonlyMap<number, Readonly<Record<string, string>>>>;

export interface ExecuteOptions {
  readonly today: string;
  readonly judge?: Judge;
  /** At design time the model is asked about a few rows only. */
  readonly judgeLimit?: number;
  /** Files the documents step already took in earlier runs. */
  readonly seen?: ReadonlySet<string>;
  /** Members by id, to address an alert. */
  readonly members?: readonly { readonly id: string; readonly email: string }[];
  /** G9: the fields of the event that started this run, read by `{event.<field>}`. */
  readonly event?: Readonly<Record<string, string>>;
  /** G2f: the most rows a run takes from its lists or documents (default 5,000; a run sets its instance's limit). */
  readonly rowLimit?: number;
}

const ROW_LIMIT = 5000;
const ROW_LIMIT_MAX = 200_000;
const LIST_FILE = /\.(?:xlsx|xlsb|xls|csv|json)$/i;
const attachment = (f: PlanFile): PlanAttachment => ({
  sourceId: f.sourceId,
  name: f.name,
  sha256: f.sha256,
  mediaType: f.mediaType,
  size: f.size,
});

/** The dataset of the workspace with this layout (the one with most records when several are alike). */
function datasetFor(ws: PlanWorkspace, layout: readonly string[]): Dataset | undefined {
  return [...ws.datasets]
    .map((d) => ({ d, s: layoutSimilarity(d.fingerprint.keys, layout) }))
    .filter((x) => x.s >= 0.8)
    .sort((a, b) => b.s - a.s || b.d.documents.length - a.d.documents.length)[0]?.d;
}

const EMPTY = /^(?:-|—|n\/?a|nil|none)$/i;
const isEmpty = (v: string) => v.trim() === '' || EMPTY.test(v.trim());

function orderOfColumn(rows: readonly PlanRow[], c: string): DateOrder {
  return dateOrderOf(rows.map((r) => r.values[c] ?? '').filter((v) => v !== '')).order;
}

function keepRow(r: PlanRow, f: PlanFilter, now: number, order: () => DateOrder): boolean {
  const v = (r.values[f.column] ?? '').trim();
  switch (f.test) {
    case 'empty':
      return isEmpty(v);
    case 'not_empty':
      return !isEmpty(v);
    case 'equals':
      return (
        v.toLowerCase() ===
        String(f.value ?? '')
          .trim()
          .toLowerCase()
      );
    case 'not_equals':
      return (
        v.toLowerCase() !==
        String(f.value ?? '')
          .trim()
          .toLowerCase()
      );
    case 'contains':
      return v.toLowerCase().includes(
        String(f.value ?? '')
          .trim()
          .toLowerCase(),
      );
    case 'above':
    case 'below':
    case 'at_least':
    case 'at_most': {
      const a = numberIn(v);
      if (a === undefined || typeof f.value !== 'number') return false;
      return f.test === 'above' ? a > f.value : f.test === 'below' ? a < f.value : f.test === 'at_least' ? a >= f.value : a <= f.value;
    }
    default: {
      const d = dayNumber(v, order());
      if (d === undefined) return false;
      if (f.test === 'date_before' || f.test === 'date_after') {
        const at = dayNumber(String(f.value ?? ''), 'YMD');
        if (at === undefined) return false;
        return f.test === 'date_before' ? d < at : d > at;
      }
      if (f.test === 'date_past') return d < now;
      if (f.test === 'date_within') return d >= now && d <= now + (f.days ?? 0);
      return d < now - (f.days ?? 0);
    }
  }
}

const fmt = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(2).replace(/\.?0+$/, ''));

function computeValue(r: PlanRow, s: Extract<Stage, { op: 'compute' }>, now: number, order: (c: string) => DateOrder): string {
  const num = (c: string) => numberIn(r.values[c] ?? '');
  switch (s.fn) {
    case 'days_since':
    case 'days_until': {
      const d = dayNumber(r.values[s.of[0]!] ?? '', order(s.of[0]!));
      if (d === undefined) return '';
      return String(s.fn === 'days_since' ? now - d : d - now);
    }
    case 'difference': {
      const a = num(s.of[0]!);
      const b = num(s.of[1]!);
      return a === undefined || b === undefined ? '' : fmt(a - b);
    }
    case 'sum': {
      const xs = s.of.map(num);
      return xs.some((x) => x === undefined) ? '' : fmt(xs.reduce<number>((t, x) => t + x!, 0));
    }
    case 'percent': {
      const a = num(s.of[0]!);
      const b = num(s.of[1]!);
      return a === undefined || b === undefined || b === 0 ? '' : fmt((a / b) * 100);
    }
    case 'count_files':
      return String(r.files.length);
  }
}

function group(rows: readonly PlanRow[], s: Extract<Stage, { op: 'group' }>): PlanRow[] {
  const groups = new Map<string, PlanRow[]>();
  for (const r of rows) {
    const k = s.by.map((c) => compact(r.values[c] ?? '')).join('\u0000');
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.values()].map((g) => {
    const values: Record<string, string> = {};
    for (const c of s.by) values[c] = g[0]!.values[c] ?? '';
    for (const m of s.measures) {
      const raw = m.column !== undefined ? g.map((r) => r.values[m.column!] ?? '') : [];
      const nums = raw.map((v) => numberIn(v)).filter((x): x is number => x !== undefined);
      values[m.as] =
        m.fn === 'count'
          ? String(g.length)
          : m.fn === 'list'
            ? [...new Set(raw.filter((v) => v.trim() !== ''))].slice(0, 50).join('; ')
            : nums.length === 0
              ? ''
              : m.fn === 'sum'
                ? fmt(nums.reduce((t, x) => t + x, 0))
                : m.fn === 'min'
                  ? fmt(Math.min(...nums))
                  : m.fn === 'max'
                    ? fmt(Math.max(...nums))
                    : fmt(nums.reduce((t, x) => t + x, 0) / nums.length);
    }
    const files = new Map<string, PlanAttachment>();
    for (const r of g) for (const f of r.files) files.set(f.sha256, f);
    return { values, files: [...files.values()] };
  });
}

function sortRows(rows: readonly PlanRow[], s: Extract<Stage, { op: 'sort' }>): PlanRow[] {
  const vals = rows.map((r) => r.values[s.column] ?? '');
  const numbers = vals.filter((v) => numberIn(v) !== undefined).length >= vals.filter((v) => v !== '').length * 0.8;
  const order = dateOrderOf(vals.filter((v) => v !== '')).order;
  const dates = !numbers && vals.filter((v) => dayNumber(v, order) !== undefined).length >= vals.filter((v) => v !== '').length * 0.8;
  const key = (v: string): number | string =>
    numbers ? (numberIn(v) ?? -Infinity) : dates ? (dayNumber(v, order) ?? -Infinity) : v.toLowerCase();
  const sorted = rows
    .map((r, i) => ({ r, k: key(r.values[s.column] ?? ''), i }))
    .sort((a, b) => (a.k < b.k ? -1 : a.k > b.k ? 1 : a.i - b.i));
  if (s.descending) sorted.reverse();
  const out = sorted.map((x) => x.r);
  return s.limit !== undefined ? out.slice(0, s.limit) : out;
}

const render = (t: string, r: Readonly<Record<string, string>>, extra: Readonly<Record<string, string>> = {}) =>
  t.replace(/\{([^{}]{1,60})\}/g, (_all, h: string) => extra[h] ?? r[h] ?? Object.entries(r).find(([k]) => same(k, h))?.[1] ?? '');

/** A folder name from a template: each part cleaned, nothing that climbs out. */
export function folderFrom(template: string, values: Readonly<Record<string, string>>): string | undefined {
  const parts = render(template, values)
    .replace(/\\/g, '/')
    .split('/')
    .map((p) => p.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim())
    .filter((p) => p !== '' && p !== '.' && p !== '..');
  const f = parts.join('/').slice(0, 240);
  return f === '' ? undefined : f;
}

function v1ToStages(p: BoundPlanV1): BoundPlan {
  return {
    version: 'xo.goal-plan.v2',
    name: p.name,
    stages: [
      { op: 'records', label: p.records.label, layout: p.records.layout },
      ...p.lookups.map((l) => ({ op: 'lookup' as const, ...l })),
      ...p.filters.map((f) => ({ op: 'filter' as const, ...f })),
      ...(p.files !== undefined ? [{ op: 'match_files' as const, ...p.files }] : []),
    ],
    ...(p.message !== undefined ? { message: p.message } : {}),
    ...(p.report !== undefined ? { report: p.report } : {}),
  };
}

/** Any stored plan, as a pipeline. */
export const asPipeline = (p: AnyBoundPlan): BoundPlan => (p.version === 'xo.goal-plan.v1' ? v1ToStages(p) : p);

/** Runs a plan's steps over the workspace's documents. At design time to measure it, and at every run. */
export async function executePlan(
  plan: AnyBoundPlan,
  ws: PlanWorkspace,
  todayOrOptions: string | ExecuteOptions,
): Promise<PlanBatch | { readonly problem: string }> {
  const o: ExecuteOptions = typeof todayOrOptions === 'string' ? { today: todayOrOptions } : todayOrOptions;
  const p = asPipeline(plan);
  const now = dayNumber(o.today, 'YMD') ?? 0;
  const rowLimit = Math.min(Math.max(o.rowLimit ?? ROW_LIMIT, 1), ROW_LIMIT_MAX);
  let overLimit = 0;
  let rows: PlanRow[] = [];
  let headers: string[] = [];
  let read = 0;
  let lookupMissed = 0;
  let fileFacts: PlanBatch['files'];
  const checks: { label: string; missing: number }[] = [];
  let judged: PlanBatch['judged'];
  const counts: { step: string; rows: number }[] = [];
  const own = new Set<string>(); // the plan's own lists are not attachments
  let documentsSeen: string[] = [];
  for (const s of p.stages) {
    switch (s.op) {
      case 'records':
      case 'combine': {
        const d = datasetFor(ws, s.layout);
        if (d === undefined) {
          if (s.op === 'records') return { problem: `the documents with the layout of “${s.label}” are no longer in the workspace` };
          break;
        }
        for (const x of d.documents) own.add(x.sourceId);
        const rename = s.op === 'combine' ? (s.rename ?? {}) : {};
        const renamed = (v: Record<string, string>) =>
          Object.keys(rename).length === 0 ? v : Object.fromEntries(Object.entries(v).map(([k, x]) => [rename[k] ?? k, x]));
        const add = recordsOf(d).map((values) => ({ values: renamed(values), files: [] }));
        for (const h of d.profile.columns.map((c) => rename[c.header] ?? c.header)) if (!headers.includes(h)) headers.push(h);
        rows = [...rows, ...add];
        if (rows.length > rowLimit) {
          overLimit += rows.length - rowLimit;
          rows = rows.slice(0, rowLimit);
        }
        if (s.op === 'records') read = add.length;
        break;
      }
      case 'documents': {
        const files = await documentsIn(ws, s, o.seen);
        documentsSeen = files.map((f) => f.sourceId);
        overLimit += Math.max(0, files.length - rowLimit);
        rows = files.slice(0, rowLimit).map((f) => ({
          values: {
            File: f.name,
            Folder: f.folder ?? '',
            Type: f.extension.replace(/^\./, '').toUpperCase(),
            Received: (f.receivedAt ?? '').slice(0, 10),
          },
          files: [attachment(f)],
        }));
        headers = ['File', 'Folder', 'Type', 'Received'];
        read = rows.length;
        break;
      }
      case 'lookup': {
        const d = datasetFor(ws, s.layout);
        if (d === undefined) break;
        for (const x of d.documents) own.add(x.sourceId);
        const by = new Map<string, Record<string, string>[]>();
        for (const other of recordsOf(d)) {
          const k = compact(other[s.match.other] ?? '');
          if (k.length >= 2) by.set(k, [...(by.get(k) ?? []), other]);
        }
        if (s.each === true) {
          // G2a: one row for each matching row of the other list; a row with none is kept once, its columns blank
          const out: PlanRow[] = [];
          for (const r of rows) {
            const matches = by.get(compact(r.values[s.match.record] ?? '')) ?? [];
            if (matches.length === 0) {
              lookupMissed++;
              out.push({ ...r, values: { ...r.values, ...Object.fromEntries(s.columns.map((c) => [c, r.values[c] ?? ''])) } });
              continue;
            }
            for (const other of matches) {
              out.push({ ...r, values: { ...r.values, ...Object.fromEntries(s.columns.map((c) => [c, other[c] ?? ''])) } });
            }
          }
          if (out.length > rowLimit) {
            overLimit += out.length - rowLimit;
            out.length = rowLimit;
          }
          rows = out;
        } else
          for (const r of rows) {
            const other = by.get(compact(r.values[s.match.record] ?? ''))?.[0];
            if (other === undefined) lookupMissed++;
            for (const c of s.columns) if (isEmpty(r.values[c] ?? '')) r.values[c] = other?.[c] ?? '';
          }
        for (const c of s.columns) if (!headers.includes(c)) headers.push(c);
        break;
      }
      case 'filter': {
        let order: DateOrder | undefined;
        rows = rows.filter((r) => keepRow(r, s, now, () => (order ??= orderOfColumn(rows, s.column))));
        break;
      }
      case 'dedupe': {
        const seen = new Set<string>();
        rows = rows.filter((r) => {
          const k = s.columns.map((c) => compact(r.values[c] ?? '')).join('\u0000');
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        break;
      }
      case 'compute': {
        const orders = new Map<string, DateOrder>();
        const order = (c: string) => {
          let x = orders.get(c);
          if (x === undefined) orders.set(c, (x = orderOfColumn(rows, c)));
          return x;
        };
        for (const r of rows) r.values[s.column] = computeValue(r, s, now, order);
        if (!headers.includes(s.column)) headers.push(s.column);
        break;
      }
      case 'group':
        rows = group(rows, s);
        headers = [...s.by, ...s.measures.map((m) => m.as)];
        break;
      case 'sort':
        rows = sortRows(rows, s);
        break;
      case 'match_files': {
        const cands = candidateFiles(ws, own, s.words, s.extensions);
        const m = await matchFiles(
          rows.map((r) => r.values),
          s.columns,
          cands,
          s.byText ? ws.textOf : undefined,
          s.words,
        );
        rows = rows.map((r, i) => {
          const fs = m.perRecord.get(i) ?? [];
          const by = m.foundBy.get(i);
          return { ...r, files: [...r.files, ...fs.map(attachment)], ...(by !== undefined ? { foundBy: by } : {}) };
        });
        const n = rows.map((_, i) => m.perRecord.get(i)?.length ?? 0);
        fileFacts = {
          candidates: cands.length,
          withOne: n.filter((c) => c === 1).length,
          withSeveral: n.filter((c) => c > 1).length,
          withNone: n.filter((c) => c === 0).length,
          byText: [...m.foundBy.values()].filter((b) => b === 'text').length,
          ambiguous: m.ambiguous.map((f) => f.name),
        };
        break;
      }
      case 'check_files': {
        const missing: string[][] = rows.map(() => []);
        for (const kind of s.kinds) {
          const kindFiles = await filesOfKind(ws, own, kind.words, s.byText);
          const m = await matchFiles(
            rows.map((r) => r.values),
            s.columns,
            kindFiles,
            s.byText ? ws.textOf : undefined,
          );
          const col = `Has ${kind.label}`;
          let miss = 0;
          rows = rows.map((r, i) => {
            const fs = m.perRecord.get(i) ?? [];
            r.values[col] = fs.length > 0 ? 'yes' : 'no';
            if (fs.length === 0) {
              missing[i]!.push(kind.label);
              miss++;
            }
            return { ...r, files: [...r.files, ...fs.map(attachment)] };
          });
          if (!headers.includes(col)) headers.push(col);
          checks.push({ label: kind.label, missing: miss });
        }
        rows.forEach((r, i) => (r.values['Missing'] = missing[i]!.join(', ')));
        if (!headers.includes('Missing')) headers.push('Missing');
        break;
      }
      case 'judge': {
        const limit = o.judgeLimit ?? rows.length;
        const ask = rows.slice(0, limit);
        let longDocuments = 0;
        let answers: ReadonlyMap<number, Readonly<Record<string, string>>> = new Map();
        if (o.judge !== undefined && ask.length > 0) {
          const items: JudgeItem[] = [];
          for (const [i, r] of ask.entries()) {
            const fields: Record<string, string> = {};
            for (const c of s.from.length > 0 ? s.from : headers)
              if ((r.values[c] ?? '') !== '') fields[c] = (r.values[c] ?? '').slice(0, 2000);
            const read = s.files && ws.textOf !== undefined ? await filesText(ws, r.files) : undefined;
            if (read?.cut === true) longDocuments++;
            items.push({ key: i, fields, ...(read !== undefined && read.text !== '' ? { text: read.text } : {}) });
          }
          try {
            answers = await o.judge({
              task: s.task,
              instruction: s.instruction,
              into: s.into,
              ...(s.labels !== undefined ? { labels: s.labels } : {}),
              items,
            });
          } catch {
            answers = new Map();
          }
        }
        let unanswered = 0;
        rows = rows.map((r, i) => {
          const a = answers.get(i);
          if (i < ask.length && a === undefined) unanswered++;
          for (const c of s.into) {
            let v = a?.[c] ?? '';
            // a classification answers with one of its labels, or not at all
            if (s.task === 'classify' && s.labels !== undefined && v !== '') v = s.labels.find((l) => same(l, v)) ?? '';
            r.values[c] = v.slice(0, s.task === 'draft' ? 5000 : 1000);
          }
          return a !== undefined ? { ...r, byModel: [...(r.byModel ?? []), ...s.into] } : r;
        });
        for (const c of s.into) if (!headers.includes(c)) headers.push(c);
        judged = {
          asked: (judged?.asked ?? 0) + ask.length,
          unanswered: (judged?.unanswered ?? 0) + unanswered,
          noModel: o.judge === undefined,
          ...((judged?.longDocuments ?? 0) + longDocuments > 0 ? { longDocuments: (judged?.longDocuments ?? 0) + longDocuments } : {}),
        };
        break;
      }
    }
    counts.push({ step: s.op, rows: rows.length });
  }
  const label = labelOfHeaders(headers, rows);
  const items: PlanItem[] = rows.map((r, i) => ({
    values: r.values,
    label: (label !== undefined ? r.values[label] : undefined) || `row ${i + 1}`,
    files: r.files,
    ...(r.foundBy !== undefined ? { foundBy: r.foundBy } : {}),
    to: p.message !== undefined ? addressesIn(r.values[p.message.to] ?? '') : [],
    ...(r.byModel !== undefined ? { byModel: r.byModel } : {}),
  }));
  // what happens with them
  const messages: PlanMessage[] = [];
  const notDrafted: { label: string; why: string }[] = [];
  let sharedAddresses = 0;
  if (p.message !== undefined) {
    const byAddress = new Map<string, number[]>();
    const groupBy = p.message.groupBy;
    items.forEach((it, i) => {
      if (it.to.length === 0) return void notDrafted.push({ label: it.label, why: `no address in “${p.message!.to}”` });
      if (p.message!.attach && it.files.length === 0) return void notDrafted.push({ label: it.label, why: 'no file of theirs was found' });
      // G2b: grouped by a column's value (one email per client), else by the address
      const g = groupBy !== undefined ? (it.values[groupBy] ?? '').trim().toLowerCase().replace(/\s+/g, ' ') : '';
      const k =
        groupBy !== undefined && g !== ''
          ? `g:${g}`
          : it.to
              .map((x) => x.toLowerCase())
              .sort()
              .join(',');
      byAddress.set(k, [...(byAddress.get(k) ?? []), i]);
    });
    // G7: the subject and body are templates (fields, formats, fallbacks, conditions); a field a message needs that its row
    // leaves empty holds that message with the reason, never sends it with a hole
    const subjectT = parseTemplate(p.message.subject);
    const bodyT = parseTemplate(p.message.body);
    for (const idx of byAddress.values()) {
      const first = items[idx[0]!]!;
      const of = (it: (typeof items)[number]) => (name: string) =>
        it.values[name] ?? Object.entries(it.values).find(([k]) => same(k, name))?.[1];
      const fromEvent = (name: string) => {
        const k = name.slice(6);
        return o.event?.[k] ?? Object.entries(o.event ?? {}).find(([x]) => same(x, k))?.[1];
      };
      const lookup = (name: string) =>
        name === 'today' ? o.today : name === 'count' ? String(idx.length) : /^event\./i.test(name) ? fromEvent(name) : of(first)(name);
      const rows = idx.map((i) => (name: string) => (/^event\./i.test(name) ? fromEvent(name) : of(items[i]!)(name)));
      let subject: string;
      let body: string;
      if (subjectT.ok && bodyT.ok) {
        const s1 = renderTemplate(subjectT.nodes, lookup, rows);
        const b1 = renderTemplate(bodyT.nodes, lookup, rows);
        const missing = [...new Set([...s1.missing, ...b1.missing])];
        if (missing.length > 0) {
          for (const i of idx)
            notDrafted.push({
              label: items[i]!.label,
              why: `the message needs ${missing.map((m) => `“${m}”`).join(', ')}, which this row leaves empty`,
            });
          continue;
        }
        subject = s1.text;
        body = b1.text;
      } else {
        subject = render(p.message.subject, first.values, { today: o.today });
        body = render(p.message.body, first.values, { today: o.today });
      }
      if (idx.length > 1) sharedAddresses++;
      const files = new Map<string, PlanAttachment>();
      for (const i of idx) for (const f of items[i]!.files) files.set(f.sha256, f);
      // a group's rows may give more than one address: each is written to once
      const to =
        groupBy !== undefined
          ? [...new Map(idx.flatMap((i) => items[i]!.to).map((a) => [a.toLowerCase(), a])).values()].slice(0, 10)
          : first.to;
      messages.push({
        records: idx,
        label: idx.length > 1 ? `${first.label} and ${idx.length - 1} more` : first.label,
        to,
        subject: subject.replace(/\s+/g, ' ').trim().slice(0, 200),
        body: body.replace(/\n{3,}/g, '\n\n'),
        attachments: p.message.attach ? [...files.values()] : [],
      });
    }
  }
  let alert: PlanAlertDraft | undefined;
  if (p.alert !== undefined && !(p.alert.onlyWhenFound && items.length === 0)) {
    const to = p.alert.to.map((id) => o.members?.find((m) => m.id === id)?.email).filter((x): x is string => x !== undefined);
    const extra = { today: o.today, count: String(items.length) };
    alert = {
      to,
      subject: render(p.alert.subject, {}, extra).slice(0, 200),
      body: `${render(p.alert.intro, {}, extra)}\n\n${textTable(p.alert.columns, items, 50)}`,
    };
  }
  const calls: PlanCall[] =
    p.destination !== undefined
      ? items.map((it, i) => ({
          records: [i],
          label: it.label,
          body: Object.fromEntries(p.destination!.fields.map((f) => [f, it.values[f] ?? ''])),
        }))
      : [];
  const filings: PlanFiling[] = [];
  if (p.filing !== undefined)
    for (const it of items) {
      const folder = folderFrom(p.filing.folder, it.values);
      if (folder !== undefined) for (const f of it.files) filings.push({ sourceId: f.sourceId, name: f.name, folder });
    }
  return {
    read,
    headers,
    items,
    counts,
    lookupMissed,
    ...(overLimit > 0 ? { overLimit } : {}),
    ...(fileFacts !== undefined ? { files: fileFacts } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...(judged !== undefined ? { judged } : {}),
    messages,
    notDrafted,
    sharedAddresses,
    ...(alert !== undefined ? { alert } : {}),
    calls,
    filings,
    documentsSeen,
  };
}

function labelOfHeaders(headers: readonly string[], rows: readonly PlanRow[]): string | undefined {
  const facts: ColumnFact[] = headers.map((h) =>
    factOf(
      h,
      rows.map((r) => r.values[h] ?? ''),
    ),
  );
  return labelColumn(facts);
}

/** Facts about a column from its values (for columns a step made). */
export function factOf(header: string, raw: readonly string[]): ColumnFact {
  const vals = raw.filter((v) => v !== '');
  const n = Math.max(1, vals.length);
  const order = dateOrderOf(vals).order;
  const numbers = vals.filter((v) => numberIn(v) !== undefined).length / n;
  return {
    header,
    key: header,
    dominant: numbers >= 0.8 ? 'integer' : /\d/.test(vals.join('')) && new Set(vals).size >= vals.length * 0.9 ? 'identifier' : 'text',
    distinct: new Set(vals).size / n,
    filled: vals.length / Math.max(1, raw.length),
    email: vals.filter((v) => addressesIn(v).length > 0).length / n,
    date: vals.filter((v) => dayNumber(v, order) !== undefined).length / n,
    number: numbers,
  };
}

function textTable(columns: readonly string[], items: readonly PlanItem[], max: number): string {
  if (items.length === 0) return 'Nothing was found this time.';
  const cols = columns.length > 0 ? columns : Object.keys(items[0]!.values).slice(0, 6);
  const lines = items.slice(0, max).map((it) => `• ${cols.map((c) => `${c}: ${it.values[c] ?? ''}`).join(' · ')}`);
  return `${lines.join('\n')}${items.length > max ? `\n…and ${items.length - max} more (the full table is on the run in XO).` : ''}`;
}

async function documentsIn(ws: PlanWorkspace, s: Extract<Stage, { op: 'documents' }>, seen?: ReadonlySet<string>): Promise<PlanFile[]> {
  const lists = new Set(ws.datasets.flatMap((d) => d.documents.filter((x) => LIST_FILE.test(x.filename)).map((x) => x.sourceId)));
  let files = ws.files.filter((f) => !lists.has(f.sourceId) && f.extension !== '.eml');
  if (s.extensions.length > 0) files = files.filter((f) => s.extensions.includes(f.extension.toLowerCase()));
  if (s.words.length > 0) {
    // the kind of document the goal names: by its name or folder, or by what it says near its start. When no document in the
    // workspace is of that kind, the words were not a kind of document, and every document counts.
    const kind: PlanFile[] = [];
    for (const f of files) {
      if (hasWords(`${f.folder ?? ''} ${stripExt(f.name)}`, s.words)) kind.push(f);
      else if (ws.textOf !== undefined) {
        const t = await ws.textOf(f.sourceId);
        if (t !== undefined && hasWords(t.slice(0, 1500), s.words)) kind.push(f);
      }
    }
    if (kind.length > 0) files = kind;
  }
  if (s.onlyNew && seen !== undefined) files = files.filter((f) => !seen.has(f.sourceId));
  return files;
}

const hasWords = (text: string, words: readonly string[]) => {
  const t = tokens(text).map(singular);
  return words.some((w) => t.some((x) => x === w || (w.length >= 4 && x.startsWith(w))));
};

/** Files of a kind: named so, or (when allowed) saying so near their start. */
async function filesOfKind(ws: PlanWorkspace, own: ReadonlySet<string>, words: readonly string[], byText: boolean): Promise<PlanFile[]> {
  const cands = candidateFiles(ws, own, [], []);
  const out: PlanFile[] = [];
  for (const f of cands) {
    if (hasWords(`${f.folder ?? ''} ${stripExt(f.name)}`, words)) out.push(f);
    else if (byText && ws.textOf !== undefined) {
      const t = await ws.textOf(f.sourceId);
      if (t !== undefined && hasWords(t.slice(0, 1500), words)) out.push(f);
    }
  }
  return out;
}

/** G2h: how much of a row's documents a judgment reads (its first three files, in full up to this many characters). */
export const JUDGED_DOCUMENT_CHARS = 60_000;

/** The text a judgment reads for a row's files, and whether it had to stop before the end of them. */
async function filesText(ws: PlanWorkspace, files: readonly PlanAttachment[]): Promise<{ text: string; cut: boolean }> {
  const parts: string[] = [];
  let cut = files.length > 3;
  for (const f of files.slice(0, 3)) {
    const t = await ws.textOf?.(f.sourceId);
    if (t !== undefined && t.trim() !== '') parts.push(`${f.name}:\n${t}`);
  }
  const all = parts.join('\n\n');
  if (all.length > JUDGED_DOCUMENT_CHARS) cut = true;
  return { text: all.slice(0, JUDGED_DOCUMENT_CHARS), cut };
}

/** A run's table: the plan's columns (or every column), then each row's files and its address. */
export function reportRows(plan: AnyBoundPlan, batch: PlanBatch): string[][] {
  const p = asPipeline(plan);
  const cols = p.report?.columns.length ? p.report.columns : batch.headers;
  const hasFiles = batch.items.some((i) => i.files.length > 0);
  const head = [...cols, ...(hasFiles ? ['Files'] : []), ...(p.message !== undefined ? ['Email', 'Emailed'] : [])];
  const drafted = new Set(batch.messages.flatMap((m) => m.records));
  const why = new Map(batch.notDrafted.map((x) => [x.label, x.why]));
  const rows = batch.items.map((it, i) => [
    ...cols.map((c) => it.values[c] ?? ''),
    ...(hasFiles ? [it.files.map((f) => f.name).join('; ')] : []),
    ...(p.message !== undefined ? [it.to.join('; '), drafted.has(i) ? 'drafted' : `not drafted: ${why.get(it.label) ?? ''}`] : []),
  ]);
  return [head, ...rows];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Schedules

const TIME = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export function scheduleProblem(s: Partial<Schedule>): string | undefined {
  if (s.every === undefined || !['hour', 'day', 'week', 'month'].includes(s.every)) return 'a schedule runs every hour, day, week or month';
  if (s.at !== undefined && !TIME.test(s.at)) return 'a time of day is HH:MM';
  if (s.weekday !== undefined && !(Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6)) return 'a weekday is 0 (Sunday) to 6';
  if (s.day !== undefined && !(Number.isInteger(s.day) && s.day >= 1 && s.day <= 28)) return 'a day of the month is 1 to 28';
  if (s.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: s.timezone });
    } catch {
      return `“${s.timezone}” is not a time zone`;
    }
  }
  return undefined;
}

/** The parts of a moment in a time zone. */
function partsIn(d: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p['weekday'] ?? '');
  return { y: Number(p['year']), mo: Number(p['month']), d: Number(p['day']), h: Number(p['hour']), mi: Number(p['minute']), wd };
}

/**
 * The slot a schedule is in at `now` (a key such as `2026-12-14T09:00`), or undefined when it is not due. A slot is due from its
 * time until the next slot; the caller fires each slot once (the key is remembered).
 */
export function dueSlot(s: Schedule, now: Date): string | undefined {
  const t = partsIn(now, s.timezone);
  const [h, mi] = (s.at ?? '09:00').split(':').map(Number) as [number, number];
  const date = `${t.y}-${String(t.mo).padStart(2, '0')}-${String(t.d).padStart(2, '0')}`;
  const afterTime = t.h > h || (t.h === h && t.mi >= mi);
  switch (s.every) {
    case 'hour':
      return t.mi >= (s.at !== undefined ? mi : 0) ? `${date}T${String(t.h).padStart(2, '0')}` : undefined;
    case 'day':
      return afterTime ? `${date}T${s.at ?? '09:00'}` : undefined;
    case 'week':
      return t.wd === (s.weekday ?? 1) && afterTime ? `${date}T${s.at ?? '09:00'}` : undefined;
    case 'month':
      return t.d === (s.day ?? 1) && afterTime ? `${date}T${s.at ?? '09:00'}` : undefined;
  }
}

/** The instant a local date and time in `timeZone` names (the first, where a daylight change repeats an hour). */
export function localInstant(y: number, mo: number, d: number, h: number, mi: number, timeZone: string): Date {
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let t = want;
  for (let i = 0; i < 3; i++) {
    const p = partsIn(new Date(t), timeZone);
    const got = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    if (got === want) break;
    t += want - got;
  }
  return new Date(t);
}

/**
 * G15: the slots a schedule passed through after `afterKey` and up to `now`, newest first (at most `max`), each with its key (as
 * `dueSlot` writes it) and its instant. A slot is in the list from its own time; `afterKey` itself is not. With no `afterKey`, the
 * newest slot alone.
 */
export function slotsSince(s: Schedule, now: Date, afterKey: string | undefined, max = 400): { readonly key: string; readonly at: Date }[] {
  const out: { key: string; at: Date }[] = [];
  const [h, mi] = (s.at ?? '09:00').split(':').map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, '0');
  const today = partsIn(now, s.timezone);
  const limit = afterKey === undefined ? 1 : max;
  if (s.every === 'hour') {
    const minute = s.at !== undefined ? mi : 0;
    // local hours, newest first: from this hour (if its minute has come) back
    let base = Date.UTC(today.y, today.mo - 1, today.d, today.h);
    if (today.mi < minute) base -= 3_600_000;
    for (let i = 0; i < 24 * 62 && out.length < limit; i++) {
      const u = new Date(base - i * 3_600_000);
      const key = `${u.getUTCFullYear()}-${pad(u.getUTCMonth() + 1)}-${pad(u.getUTCDate())}T${pad(u.getUTCHours())}`;
      if (afterKey !== undefined && key <= afterKey) break;
      out.push({ key, at: localInstant(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), u.getUTCHours(), minute, s.timezone) });
    }
    return out;
  }
  const afterTime = today.h > h || (today.h === h && today.mi >= mi);
  // local dates, newest first, for up to about thirteen months (a monthly schedule's year and a little)
  for (let i = 0; i < 400 && out.length < limit; i++) {
    const u = new Date(Date.UTC(today.y, today.mo - 1, today.d) - i * 86_400_000);
    if (i === 0 && !afterTime) continue;
    const matches =
      s.every === 'day' ||
      (s.every === 'week' && u.getUTCDay() === (s.weekday ?? 1)) ||
      (s.every === 'month' && u.getUTCDate() === (s.day ?? 1));
    if (!matches) continue;
    const key = `${u.getUTCFullYear()}-${pad(u.getUTCMonth() + 1)}-${pad(u.getUTCDate())}T${s.at ?? '09:00'}`;
    if (afterKey !== undefined && key <= afterKey) break;
    out.push({ key, at: localInstant(u.getUTCFullYear(), u.getUTCMonth() + 1, u.getUTCDate(), h, mi, s.timezone) });
  }
  return out;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** G2e: "3 working days (to 09:00 Asia/Kolkata)". */
/** RT11: "3 working days (to 09:00, Asia/Kolkata)". */
export function followUpWords(w: NonNullable<BoundPlan['followUp']>): string {
  return waitWords({
    ...(w.workingDays !== undefined ? { workingDays: w.workingDays } : { days: w.days ?? 0 }),
    at: w.at,
    timezone: w.timezone,
  });
}

export function waitWords(w: NonNullable<BoundPlan['wait']>): string {
  const n = w.workingDays ?? w.days ?? 0;
  return `${n} ${w.workingDays !== undefined ? 'working ' : ''}day${n === 1 ? '' : 's'} (to ${w.at}, ${w.timezone === 'UTC' ? 'UTC' : w.timezone.replace(/_/g, ' ')})`;
}

/**
 * G2e: the moment a wait that starts at `from` ends: that many calendar days later, or that many working days later (Saturday
 * and Sunday, and any of `holidays` (YYYY-MM-DD), are skipped), at `at` in the wait's time zone.
 */
export function waitUntil(w: NonNullable<BoundPlan['wait']>, from: Date, holidays: ReadonlySet<string> = new Set()): Date {
  const t = partsIn(from, w.timezone);
  // calendar arithmetic on the local date, in UTC so no daylight change moves it
  let day = Date.UTC(t.y, t.mo - 1, t.d);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  if (w.workingDays !== undefined) {
    let left = w.workingDays;
    while (left > 0) {
      day += 86_400_000;
      const wd = new Date(day).getUTCDay();
      if (wd !== 0 && wd !== 6 && !holidays.has(iso(day))) left--;
    }
  } else day += (w.days ?? 0) * 86_400_000;
  const [h, mi] = w.at.split(':').map(Number) as [number, number];
  const d = new Date(day);
  return zonedTime(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), h, mi, w.timezone);
}

/** The instant that is `y-mo-d h:mi` on the wall clock of `timezone`. */
function zonedTime(y: number, mo: number, d: number, h: number, mi: number, timezone: string): Date {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  // the zone's offset at the guess, then once more at the corrected instant (a daylight change between them)
  const offset = (at: number) => {
    const p = partsIn(new Date(at), timezone);
    return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(at / 60_000) * 60_000;
  };
  const first = guess - offset(guess);
  return new Date(guess - offset(first));
}
export function scheduleWords(s: Schedule): string {
  const at = s.at ?? '09:00';
  const zone = s.timezone === 'UTC' ? 'UTC' : s.timezone.replace(/_/g, ' ');
  switch (s.every) {
    case 'hour':
      return 'every hour';
    case 'day':
      return `every day at ${at} (${zone})`;
    case 'week':
      return `every ${WEEKDAYS[s.weekday ?? 1]} at ${at} (${zone})`;
    case 'month':
      return `on day ${s.day ?? 1} of every month at ${at} (${zone})`;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Reading a goal (no model)

const DOCS_ARRIVE =
  /\b(?:each|every|any|all|new|incoming)\s+(?:new\s+|incoming\s+)?((?:[\p{L}][\p{L}\p{N}-]{1,30}\s+){0,2}[\p{L}][\p{L}\p{N}-]{1,30})\s+(?:that\s+|which\s+)?(?:comes?\s+in|arrives?|(?:is|are|gets?)\s+uploaded|(?:we\s+)?(?:receive|get))\b|\b(?:incoming|new)\s+([\p{L}][\p{L}\p{N}-]{2,30})/iu;
const WHEN_NEW =
  /\b(?:when(?:ever)?|as\s+soon\s+as|each\s+time|every\s+time)\b[^.]{0,60}\b(?:arrives?|comes?\s+in|(?:is|are)\s+(?:uploaded|added|received)|new)\b/i;
const CLASSIFY = /\b(?:classify|categori[sz]e|sort|tag|label|triage)\b[^.]{0,60}?\b(?:into|as|by)\b\s+([^.;]+)/i;
const SUMMARISE = /\b(?:summari[sz]e|summary\s+of\s+each|sum\s+up)\b/i;
const EXTRACT =
  /\b(?:extract|pull\s+out|read|capture|get|pick\s+out|note\s+down)\s+(?:the\s+)?([\p{L}][\p{L}\p{N} ,/&-]{2,120}?)\s+(?:from|in|out\s+of|of)\s+(?:each|every|all|the|our|incoming|new)\b/iu;
const DRAFT_REPLY = /\b(?:draft|write|prepare)\s+(?:a\s+)?(?:reply|response|answer)/i;
const GROUP_BY =
  /\b(?:total|totals|sum|count|number|how\s+many|average)\b(?:\s+of)?\s+([\p{L}][\p{L}\p{N} ]{0,40}?)\s+(?:by|per|for\s+each|for\s+every|grouped\s+by)\s+([\p{L}][\p{L}\p{N} ]{1,40}?)(?=[,.;:!?]|\s+(?:and|then|every|each|in|on|from|to)\b|$)/iu;
/** G2b: "one email per client (listing their policies)": one message for each value of a column, listing that value's rows. */
const ONE_MESSAGE_PER =
  /\b(?:one|a\s+single|a)\s+(?:e-?mail|message|mail|letter|note)\s+(?:per|for\s+each|for\s+every|to\s+each|to\s+every)\s+([\p{L}][\p{L}\p{N}-]{1,30})(?:\s+(?:listing|with|showing|covering|naming|that\s+lists)\s+(?:all\s+)?(?:of\s+)?(?:their|its|his|her)?\s*([\p{L}][\p{L}\p{N} -]{1,40}?))?(?=[,.;:!?]|\s+(?:and|then)\b|$)/iu;
const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const WAIT_DAYS =
  /\b(?:wait(?:\s+for)?|after|in)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s+(working\s+|business\s+|work\s+)?days?\b/i;
/** RT11: "if they have not replied in 3 working days, remind them", "remind anyone who hasn't answered after a week". */
const FOLLOW_UP =
  /\b(?:(?:if|when)\s+(?:they|he|she|it|anyone|someone|nobody|no\s*one|the\s+\p{L}+)?\s*(?:ha(?:ve|s)\s*n['’]?t|ha(?:ve|s)\s+not|do(?:es)?\s*n['’]?t|do(?:es)?\s+not|did\s*n['’]?t|did\s+not)\s+(?:replied|answered|responded|reply|answer|respond)|(?:if|when)\s+(?:there\s+is\s+)?no\s+(?:reply|answer|response)(?:\s+comes)?)\s+(?:with)?in\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|a\s+week)\s*(working\s+|business\s+|work\s+)?(?:days?)?\b|\b(?:remind|chase|follow\s+up\s+with)\s+(?:those|anyone|everyone|the\s+ones|people|clients|customers)?\s*(?:who|that)\s+(?:have|has)\s*(?:n['’]?t|not)\s+(?:replied|answered|responded)\s+(?:after|within|in)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|a\s+week)\s*(working\s+|business\s+|work\s+)?(?:days?)?\b|\bfollow\s+up\s+(?:after|in|within)\s+(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|a\s+week)\s*(working\s+|business\s+|work\s+)?(?:days?)?\s+(?:with|on)\s+(?:those|anyone|everyone|people|the\s+ones)\s+(?:who|that)\s+(?:have|has)\s*(?:n['’]?t|not)\s+(?:yet\s+)?(?:replied|answered|responded)\b/iu;
const TOP_N =
  /\b(?:top|largest|biggest|highest|most|lowest|smallest|least|oldest|newest|latest)\s+(\d{1,4})\b|\b(\d{1,4})\s+(?:largest|biggest|highest|lowest|smallest|oldest|newest|latest)\b/i;
const DEDUPE = /\b(?:duplicates?|de-?dup\w*|unique)\b/i;
const COMBINE = /\b(?:combine|merge|put\s+together|consolidate)\b/i;
/** G2a: "each claim of …", "every item of their …", "all of their entries". */
const EACH_OF =
  /\b(?:(?:each|every|all(?:\s+of)?)\s+(?:(?:their|its|the)\s+)?([a-z]{3,30})\s+(?:of|for|from|on|under|against|in)\b|(?:each|every|all)\s+of\s+(?:its|their)\s+([a-z]{3,30}))/gi;
const CHECK_HAS =
  /\b(?:check|make\s+sure|ensure|verify|see)\b[^.]{0,40}?\b(?:each|every|all)\b[^.]{0,40}?\b(?:has|have)\s+(?:a|an|the|their|its)?\s*([^.;]+)/i;
/** Where a list of things ends and the next instruction begins: ", and email …", " then tell …". */
const NEXT_ACTION =
  /,?\s+(?:(?:and|then)\s+)+(?=(?:e-?mail|send|tell|notify|remind|chase|list|give|ask|let|post|file|report|show|alert)\b)/i;
const MISSING_DOCS = /\bmissing\s+(?:any\s+)?(documents?|files?|papers?|paperwork|forms?)\b/i;
/** G2j: what a record lacks ("missing their ID proof", "have no certificate", "without a signed form", "not sent their form"). */
const LACKS =
  /\b(?:missing|lacking|without|(?:has|have|had)\s+no|(?:has|have)\s*(?:not|n't)\s+(?:yet\s+)?(?:sent|given|submitted|uploaded|got))\s+(?:(?:a|an|the|any)\s+)?([^.;?!]+)/i;
/** G2j: one folder named for every document ("into the Received folder", "in a folder called Received"). */
const FILE_IN_FOLDER =
  /\b(?:file|move|put|save|keep)\b[^.]{0,60}?\b(?:into|in|to)\s+(?:the\s+|a\s+|our\s+)?(?:([\p{L}\p{N}][\p{L}\p{N} &'-]{0,40}?)\s+folder\b|folder\s+(?:called|named)\s+["'“]?([\p{L}\p{N}][\p{L}\p{N} &'-]{0,40}?)["'”]?(?=[,.;:!?]|\s+(?:and|then)\b|$))/iu;
/** G2j: words that say the goal writes to people, not only hands rows to another system. */
const WRITES = /\b(?:e-?mail\w*|write\s+to|message|letter|remind\w*|tell|notify|inform)\b/i;
/** G2g: the kind of document a row owns, said with a possessive ("each member’s certificate", "every claim's photos"). */
const OWN_DOCUMENT =
  /\b(?:each|every|all)\s+[\p{L}][\p{L}\p{N}-]{0,30}?(?:'s|’s|s'|s’)\s+(?:own\s+)?([\p{L}][\p{L}\p{N} -]{1,40}?)(?=\s+(?:in|into|to|onto|on|and|then|as|by|from)\b|[,.;:!?]|$)/iu;
/** G2g: documents sent into a drive the goal names ("upload them to Google Drive", "save the scans in our OneDrive"). */
const DRIVE_FILING =
  /\b(?:file|move|put|save|keep|upload|copy|store|back\s+up|send)\b[^.]{0,80}?\b(?:into|in|to|onto|on)\s+(?:(?:our|my|the|their|a)\s+)?(?:(?:shared|team|company)\s+)?(?:google\s+drive|g-?drive|one\s?drive|drive)\b/i;
const FILE_INTO =
  /\b(?:file|move|put|sort|organi[sz]e)\b[^.]{0,60}?\b(?:into|in)\s+(?:a\s+)?folders?\s+(?:by|per|for\s+each|named\s+(?:after|by))\s+([\p{L}][\p{L}\p{N} ]{1,40}?)(?=[,.;:!?]|\s+(?:and|then)\b|$)/iu;
const ALERT_ME =
  /\b(?:tell|notify|alert|warn|remind|email|send|let)\s+(?:me|us|the\s+team|my\s+team|our\s+team)\b|\b(?:digest|summary|report)\s+(?:to|for)\s+(?:me|us)\b/i;
const WHEN_FOUND = /\b(?:if|when(?:ever)?|in\s+case)\b[^.]{0,80}\b(?:any|there\s+(?:is|are))\b|\balert\b|\bwarn\b/i;
const DESTINATION =
  /\b(?:post|push|send|add|create|log|record)\b[^.]{0,60}?\b(?:to|in|into|on)\s+(?:the\s+|our\s+)?([\p{L}][\p{L}\p{N} -]{1,40}?)(?=[,.;:!?]|\s+(?:and|then|for|every|each|when)\b|$)/giu;

/** The schedule a sentence states ("every Monday at 9", "daily", "on the 1st of every month"), in `timezone`. */
export function scheduleIn(goal: string, timezone: string): Schedule | undefined {
  const at = (() => {
    const m = /\b(?:at|by)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(goal);
    if (m === null) return undefined;
    let h = Number(m[1]);
    if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12;
    if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0;
    return h <= 23 ? `${String(h).padStart(2, '0')}:${m[2] ?? '00'}` : undefined;
  })();
  const day = WEEKDAYS.findIndex((d) => new RegExp(`\\b(?:every|each|on)\\s+${d}s?\\b`, 'i').test(goal));
  if (day >= 0) return { every: 'week', weekday: day, timezone, ...(at !== undefined ? { at } : {}) };
  if (/\b(?:weekly|every\s+week|each\s+week)\b/i.test(goal))
    return { every: 'week', weekday: 1, timezone, ...(at !== undefined ? { at } : {}) };
  if (/\b(?:daily|every\s+(?:day|morning|evening)|each\s+(?:day|morning))\b/i.test(goal))
    return { every: 'day', timezone, ...(at !== undefined ? { at } : /\bevening\b/i.test(goal) ? { at: '18:00' } : {}) };
  if (/\b(?:monthly|every\s+month|each\s+month|start\s+of\s+(?:the\s+|every\s+)?month)\b/i.test(goal))
    return { every: 'month', day: 1, timezone, ...(at !== undefined ? { at } : {}) };
  if (/\b(?:hourly|every\s+hour)\b/i.test(goal)) return { every: 'hour', timezone };
  return undefined;
}

/** The labels a classification names: "into urgent, routine and spam". */
function labelsIn(text: string): string[] {
  return text
    .replace(/\b(?:and|or)\b/gi, ',')
    .split(/[,/]/)
    .map((x) => x.replace(/\b(?:categories|category|groups?|buckets?|types?|the|a|an)\b/gi, '').trim())
    .filter((x) => x.length >= 2 && x.length <= 40)
    .slice(0, 12);
}

/** Field names a goal asks to pull out: "the amount, due date and supplier". */
function fieldsIn(text: string): string[] {
  return text
    .replace(/\b(?:and|&)\b/gi, ',')
    .split(/[,/]/)
    .map((x) => x.replace(/\b(?:the|a|an|their|its)\b/gi, '').trim())
    .filter((x) => x.length >= 2 && x.length <= 40)
    .map((x) => x.replace(/\b\w/g, (c) => c.toUpperCase()))
    .slice(0, 10);
}

/** A proposal read from the goal's own words, using the documents to name the lists and columns. */
/**
 * ADR 0091: the kind of document a goal asks to attach, among those the organisation model says belong to a list's records: the
 * one the goal's words name, or, when the goal names none (or names one only the documents' text could tell), the only one there
 * is. Never a kind that belongs to another list.
 */
function ownedKind(
  org: NonNullable<PlanWorkspace['organisation']>,
  datasetId: string,
  words: readonly string[],
): OrgDocumentKind | undefined {
  const e = entityTypeOfDataset(org, datasetId);
  if (e === undefined) return undefined;
  const owned = org.documentKinds.filter((k) => k.belongsTo?.entityTypeId === e.id);
  if (words.length > 0) {
    const named = resolveDocumentKind(org, words);
    if (named !== undefined) return named.element.belongsTo?.entityTypeId === e.id ? named.element : undefined;
  }
  return owned.length === 1 ? owned[0] : undefined;
}

/** Words a kind's files are named or filed by, for scoping a match to them. */
function kindWords(k: OrgDocumentKind): string[] {
  return [...new Set([...(k.signature.folder !== undefined ? wordsOfGoal(k.signature.folder) : []), ...k.signature.words])];
}

export function readGoal(goal: string, ws: PlanWorkspace, opts: { readonly timezone?: string } = {}): PlanProposal {
  const notPossible: NotPossible[] = [];
  const destinations = ws.destinations ?? [];
  const destination = (() => {
    for (const m of goal.matchAll(DESTINATION)) {
      const words = wordsOfGoal(m[1]!);
      const d = destinations.find((x) => wordsOfGoal(x.name).some((w) => words.includes(w)));
      if (d !== undefined) return d;
    }
    return undefined;
  })();
  for (const [re, needs] of NOT_POSSIBLE) {
    const m = re.exec(goal);
    // a change in another system the workspace has a destination for is possible
    if (
      m !== null &&
      !((destination !== undefined || (DRIVE_NAMED.test(goal) && (ws.drives ?? []).length > 0)) && needs.startsWith('changing records'))
    )
      notPossible.push({ part: clauseAround(goal, m.index), needs });
  }
  const steps: ProposedStep[] = [];
  const toMe = TO_ME.test(goal) || ALERT_ME.test(goal);
  const withoutMe = goal.replace(TO_ME, ' ').replace(ALERT_ME, ' ');
  const perGroup = ONE_MESSAGE_PER.exec(goal);
  // G2j: "send the paused members to the CRM" hands the rows to the place it names; it writes to nobody unless it says so
  const handOnly = destination !== undefined && !WRITES.test(withoutMe);
  const messageToRecords = (!handOnly && MESSAGE_VERB.test(withoutMe) && TO_RECORDS.test(goal)) || perGroup !== null;
  const thing = thingAsked(goal);
  const goalWords = new Set(wordsOfGoal(goal));
  const each = EACH.exec(goal)?.[1];
  const eachWord = each !== undefined ? wordsOfGoal(each)[0] : undefined;

  // where the rows come from: a list, or the files themselves ("each form that comes in", "new documents")
  const arrive = DOCS_ARRIVE.exec(goal);
  const arriving = arrive !== null ? wordsOfGoal(arrive[1] ?? arrive[2] ?? '').filter((w) => !['file', 'document'].includes(w)) : [];
  // ADR 0091: the organisation's own word for the records ("each client") names a list even when no file or header says it
  const org = ws.organisation;
  const meant =
    org === undefined
      ? undefined
      : ((eachWord !== undefined ? resolveEntityType(org, [eachWord]) : undefined) ?? resolveEntityType(org, [...goalWords]));
  const ranked = [...ws.datasets]
    .map((d) => {
      const facts = columnFacts(d);
      const own = emailColumn(facts) !== undefined;
      const via = !own && messageToRecords ? lookupForEmail(ws, d) : undefined;
      const words = new Set(datasetWords(d).filter((w) => goalWords.has(w))).size;
      const named = eachWord !== undefined && wordsOfGoal(d.label).includes(eachWord) ? 5 : 0;
      const understood = meant !== undefined && meant.element.datasetId === d.id ? (meant.from === 'derived' ? 6 : 10) : 0;
      const records = d.documents.reduce((n, x) => n + x.records, 0);
      return {
        d,
        facts,
        own,
        via,
        score: (messageToRecords ? (own ? 6 : via !== undefined ? 4 : 0) : 0) + words * 2 + named + understood,
        records,
      };
    })
    .sort((a, b) => b.score - a.score || b.records - a.records);
  const listNamed = ranked[0] !== undefined && ranked[0].score >= 2;
  const fromDocuments = arrive !== null && (!listNamed || WHEN_NEW.test(goal) || /\b(?:incoming|comes?\s+in|arrives?)\b/i.test(goal));
  const top = fromDocuments ? undefined : ranked[0];
  if (!fromDocuments && top === undefined) return { origin: 'goal', steps: [], notPossible };
  let scope: ColumnFact[] = [];
  if (fromDocuments) {
    steps.push({
      op: 'documents',
      words: arriving,
      extensions: /\bpdfs?\b/i.test(goal) ? ['.pdf'] : [],
      onlyNew: WHEN_NEW.test(goal) || /\b(?:new|incoming|comes?\s+in|arrives?)\b/i.test(goal),
    });
  } else {
    steps.push({ op: 'records', dataset: top!.d.id });
    scope = [...top!.facts];
    if (COMBINE.test(goal))
      for (const o of ws.datasets)
        if (
          o.id !== top!.d.id &&
          (layoutSimilarity(o.fingerprint.keys, top!.d.fingerprint.keys) >= 0.5 ||
            // G2a: a list of a different layout whose columns fill at least half of the first list's
            alignmentShare(columnFacts(top!.d), alignColumns(columnFacts(top!.d), columnFacts(o))) >= 0.5)
        )
          steps.push({ op: 'combine', dataset: o.id });
    // G2a: "each claim of each policy": one row per matching row of a related list (many to many)
    for (const m of goal.matchAll(EACH_OF)) {
      const noun = singular((m[1] ?? m[2] ?? '').toLowerCase());
      if (noun === '' || wordsOfGoal(top!.d.label).map(singular).includes(noun)) continue;
      const o = ws.datasets.find((x) => x.id !== top!.d.id && wordsOfGoal(x.label).map(singular).includes(noun));
      if (o === undefined || steps.some((x) => x.op === 'lookup' && x.dataset === o.id)) continue;
      const r = relation(top!.d, o);
      if (r === undefined) continue;
      const own = new Set(columnFacts(top!.d).map((f) => f.header));
      const cols = columnFacts(o)
        .map((f) => f.header)
        .filter((h) => h !== r.other && !own.has(h));
      if (cols.length > 0)
        steps.push({ op: 'lookup', dataset: o.id, match: { record: r.record, other: r.other }, columns: cols, each: true });
    }
    if (top!.via !== undefined) {
      steps.push({
        op: 'lookup',
        dataset: top!.via.dataset.id,
        match: { record: top!.via.record, other: top!.via.other },
        columns: [top!.via.email],
      });
      scope.push(...columnFacts(top!.via.dataset).filter((f) => same(f.header, top!.via!.email)));
    }
  }

  // judgment by the model
  const extract = EXTRACT.exec(goal);
  if (extract !== null) {
    const into = fieldsIn(extract[1]!);
    if (into.length > 0)
      steps.push({
        op: 'judge',
        task: 'extract',
        files: true,
        into,
        instruction: `Read the ${into.join(', ').toLowerCase()} from the document.`,
      });
  }
  const classify = CLASSIFY.exec(goal);
  if (classify !== null) {
    const labels = labelsIn(classify[1]!.split(NEXT_ACTION)[0]!);
    if (labels.length >= 2)
      steps.push({
        op: 'judge',
        task: 'classify',
        files: fromDocuments,
        into: ['Category'],
        labels,
        instruction: `Choose the category that fits best: ${labels.join(', ')}.`,
      });
  }
  if (SUMMARISE.test(goal))
    steps.push({
      op: 'judge',
      task: 'summarise',
      files: fromDocuments,
      into: ['Summary'],
      instruction: 'Summarise it in two or three plain sentences.',
    });
  if (DRAFT_REPLY.test(goal))
    steps.push({ op: 'judge', task: 'draft', files: fromDocuments, into: ['Draft reply'], instruction: 'Draft a short, polite reply.' });

  // conditions
  if (!fromDocuments) {
    let conditions = filtersIn(goal, scope);
    if (conditions.length === 0)
      for (const o of ws.datasets) {
        if (o.id === top!.d.id) continue;
        const of = columnFacts(o).filter((f) => !scope.some((x) => same(x.header, f.header)));
        const fs = filtersIn(goal, of);
        const r = fs.length > 0 ? relation(top!.d, o) : undefined;
        if (r === undefined) continue;
        const cols = [...new Set(fs.map((f) => f.column))];
        const lk = steps.find((x): x is Extract<ProposedStep, { op: 'lookup' }> => x.op === 'lookup' && x.dataset === o.id);
        if (lk !== undefined) steps[steps.indexOf(lk)] = { ...lk, columns: [...lk.columns, ...cols] };
        else steps.push({ op: 'lookup', dataset: o.id, match: { record: r.record, other: r.other }, columns: cols });
        scope.push(...of.filter((f) => cols.includes(f.header)));
        conditions = fs;
        break;
      }
    for (const f of conditions) steps.push({ op: 'filter', ...f });
    if (DEDUPE.test(goal)) {
      const key = matchableColumns(scope)[0] ?? scope[0]?.header;
      if (key !== undefined) steps.push({ op: 'dedupe', columns: [key] });
    }
  }

  // files: each record's own, or whether each has every kind it needs
  const check = CHECK_HAS.exec(goal);
  const missingDocs = MISSING_DOCS.test(goal);
  // G2j: "missing their ID proof", "have no certificate", "without a signed form": kinds of file the workspace's own files name
  const lacks = LACKS.exec(goal);
  const fileWords = new Set(ws.files.flatMap((f) => wordsOfGoal(f.name.replace(/\.[a-z0-9]{1,5}$/i, ''))));
  const scopeWords = new Set(scope.flatMap((f) => wordsOfGoal(f.header)));
  const lacked =
    lacks !== null
      ? labelsIn(lacks[1]!.split(NEXT_ACTION)[0]!.replace(/\b(?:their|his|her|its|any|own)\b/gi, ' '))
          .map((label) => ({ label: label.trim(), words: wordsOfGoal(label).filter((w) => !GENERIC_FILE.has(w)) }))
          .filter((k) => k.words.length > 0 && k.words.every((w) => fileWords.has(w)) && !k.words.some((w) => scopeWords.has(w)))
      : [];
  if (!fromDocuments && (check !== null || missingDocs || lacked.length > 0)) {
    const kinds =
      check !== null
        ? labelsIn(check[1]!.split(NEXT_ACTION)[0]!)
            .map((label) => ({ label, words: wordsOfGoal(label).filter((w) => !GENERIC_FILE.has(w)) }))
            .filter((k) => k.words.length > 0)
        : lacked;
    if (kinds.length > 0) {
      steps.push({ op: 'check_files', kinds });
      steps.push({ op: 'filter', column: 'Missing', test: 'not_empty' });
    }
  }
  const thingIsColumn = thing !== undefined && scope.some((f) => wordsOfGoal(f.header).some((w) => wordsOfGoal(thing).includes(w)));
  const wantsFiles =
    !fromDocuments &&
    !steps.some((s) => s.op === 'check_files') &&
    (FILE_WORDS.test(goal) || (thing !== undefined && !thingIsColumn && messageToRecords));
  if (wantsFiles) {
    // "their certificate", or (G2g) "each member’s certificate"
    const asked = thing ?? OWN_DOCUMENT.exec(goal)?.[1];
    const words = asked !== undefined ? wordsOfGoal(asked).filter((w) => !GENERIC_FILE.has(w)) : [];
    const kind = org !== undefined && top !== undefined ? ownedKind(org, top.d.id, words) : undefined;
    // G2g: a kind the goal did not name (the records' only kind of document) still keeps the words the goal asked for
    const named = org !== undefined && words.length > 0 && resolveDocumentKind(org, words) !== undefined;
    // ADR 0091: a kind of document the organisation keeps for these records is matched the way it is known to belong to them
    if (kind?.belongsTo !== undefined)
      steps.push({
        op: 'match_files',
        columns: [...kind.belongsTo.columns],
        words: named ? kindWords(kind) : [...new Set([...kindWords(kind), ...words])],
        extensions: /\bpdfs?\b/i.test(goal) ? ['.pdf'] : [],
      });
    else steps.push({ op: 'match_files', words, extensions: /\bpdfs?\b/i.test(goal) ? ['.pdf'] : [] });
  }

  // grouping and ordering
  const g = GROUP_BY.exec(goal);
  if (g !== null && !fromDocuments) {
    const byCol = scope.find((f) => wordsOfGoal(f.header).some((w) => wordsOfGoal(g[2]!).includes(w)));
    if (byCol !== undefined) {
      const ofWords = wordsOfGoal(g[1]!);
      const num = scope.filter((f) => f.number >= 0.6 && f.date < 0.5).find((f) => wordsOfGoal(f.header).some((w) => ofWords.includes(w)));
      const counting = /\b(?:count|number|how\s+many)\b/i.test(g[0]);
      const fn: MeasureFn = /\baverage\b/i.test(g[0]) ? 'average' : counting || num === undefined ? 'count' : 'sum';
      steps.push({
        op: 'group',
        by: [byCol.header],
        measures: [
          fn === 'count' ? { fn, as: 'Count' } : { fn, column: num!.header, as: `${fn === 'sum' ? 'Total' : 'Average'} ${num!.header}` },
        ],
      });
    }
  }
  const top_ = TOP_N.exec(goal);
  if (top_ !== null && !fromDocuments) {
    const limit = Number(top_[1] ?? top_[2]);
    const lowest = /\b(?:lowest|smallest|least|oldest)\b/i.test(top_[0]);
    const grouped = steps.find((s): s is Extract<ProposedStep, { op: 'group' }> => s.op === 'group');
    const column = grouped?.measures[0]?.as ?? namedNumber(goal, scope)?.header;
    if (column !== undefined) steps.push({ op: 'sort', column, descending: !lowest, limit });
  }

  // what happens with them
  if (messageToRecords && !fromDocuments) {
    const to = emailColumn(scope)?.header ?? '';
    const name = labelColumn(scope);
    const thingWords = thing !== undefined && !thingIsColumn ? thing : wantsFiles ? 'documents' : undefined;
    const subject = thingWords !== undefined ? `Your ${thingWords}` : `A message about ${top!.d.label.toLowerCase()}`;
    const filters = steps.filter(
      (s): s is Extract<ProposedStep, { op: 'filter' }> => s.op === 'filter' && s.test !== 'empty' && s.column !== 'Missing',
    );
    const missingLine = steps.some((s) => s.op === 'check_files') ? 'We do not yet have: {Missing}. Could you send it to us?' : undefined;
    const lines = [
      name !== undefined ? `Hello {${name}},` : 'Hello,',
      '',
      missingLine ??
        (wantsFiles
          ? `Please find attached your ${thingWords ?? 'documents'}.`
          : filters.length > 0
            ? filters.map((f) => `${f.column}: {${f.column}}`).join('\n')
            : `This is about ${top!.d.label.toLowerCase()}.`),
      '',
      'Kind regards',
    ];
    // G2b: one message per value of a column, its rows listed in it
    const groupCol =
      perGroup !== null
        ? scope.find((f) => wordsOfGoal(f.header).some((w) => wordsOfGoal(perGroup[1]!).includes(w)) && f.header !== to)
        : undefined;
    if (groupCol !== undefined) {
      const listing = perGroup![2] !== undefined ? wordsOfGoal(perGroup![2]) : [];
      const others = scope.filter((f) => f.header !== groupCol.header && f.header !== to && f.email < 0.3);
      const named = others.filter((f) => wordsOfGoal(f.header).some((w) => listing.includes(w)));
      const cols = [...named, ...others.filter((f) => !named.includes(f))]
        .slice(0, 4)
        .map((f) => (f.date >= 0.6 ? `${f.header}:date` : f.header));
      const what = perGroup![2]?.trim() || 'records';
      const grouped = [
        `Hello {${groupCol.header}},`,
        '',
        `These are your ${what} with us ({count}):`,
        `{#each}- ${cols.map((c) => `{${c}}`).join(' · ')}\n{/each}`,
        'Kind regards',
      ];
      steps.push({
        op: 'draft_messages',
        to,
        subject: `Your ${what}`,
        body: grouped.join('\n'),
        attach: wantsFiles,
        groupBy: groupCol.header,
      });
    } else steps.push({ op: 'draft_messages', to, subject, body: lines.join('\n'), attach: wantsFiles });
    const sends = SEND_VERB.test(withoutMe) && !(DRAFT_ONLY.test(goal) && !/\bsend\b/i.test(goal));
    if (sends) {
      if (APPROVE.test(goal)) steps.push({ op: 'approve' });
      // RT11: "if they have not replied in 3 working days, remind them": a follow-up after the send, not a wait before it
      const f = FOLLOW_UP.exec(goal);
      const followDays = f === null ? undefined : (f[1] ?? f[3] ?? f[5])!.toLowerCase();
      // G2e: "wait 3 working days, then send", "send it after two days"
      const w = WAIT_DAYS.exec(f !== null ? goal.replace(f[0], ' ') : goal);
      if (w !== null) {
        const days = /^\d+$/.test(w[1]!) ? Number(w[1]) : NUMBER_WORDS.indexOf(w[1]!.toLowerCase());
        if (days > 0) steps.push({ op: 'wait', days, ...(w[2] !== undefined ? { working: true } : {}) });
      }
      steps.push({ op: 'send_messages' });
      if (f !== null && followDays !== undefined) {
        const days = /^\d+$/.test(followDays) ? Number(followDays) : /week/.test(followDays) ? 7 : NUMBER_WORDS.indexOf(followDays);
        if (days > 0) steps.push({ op: 'follow_up', days, ...((f[2] ?? f[4] ?? f[6]) !== undefined ? { working: true } : {}) });
      }
    }
  }
  if (destination !== undefined) steps.push({ op: 'call_destination', destination: destination.id });
  // G2g: "into Google Drive", "to our OneDrive": the person's own drive, when one is connected that may file there
  const driveSaid = DRIVE_NAMED.exec(goal);
  const drive = (() => {
    if (driveSaid === null) return undefined;
    const provider = driveProvider(driveSaid[1]!);
    const fits = (ws.drives ?? []).filter((d) => provider === undefined || d.provider === provider);
    if (fits.length === 1) return fits[0];
    notPossible.push({
      part: clauseAround(goal, driveSaid.index),
      needs:
        fits.length === 0
          ? `filing into ${provider === 'microsoft' ? 'OneDrive' : provider === 'google' ? 'Google Drive' : 'a drive'} needs a sign-in that may file there: connect one under Settings → Connected accounts (File documents into a drive)`
          : `${fits.length} drives could be meant (${fits.map((d) => d.name).join(', ')}): say which, by its account`,
    });
    return undefined;
  })();
  const fileInto = FILE_INTO.exec(goal);
  // G2j: "file new certificates into the Certificates folder", "put them in a folder called Received": one folder for all
  const fileInFolder = fileInto === null ? FILE_IN_FOLDER.exec(goal) : null;
  if (fileInFolder !== null) {
    const folder = (fileInFolder[1] ?? fileInFolder[2] ?? '').trim().replace(/[{}]/g, '');
    if (folder !== '')
      steps.push({ op: 'file_documents', folder: folder.slice(0, 120), ...(drive !== undefined ? { drive: drive.id } : {}) });
  }
  if (fileInto !== null) {
    const col = fromDocuments
      ? ((steps.find((s): s is Extract<ProposedStep, { op: 'judge' }> => s.op === 'judge')?.into ?? []).find((c) =>
          wordsOfGoal(c).some((w) => wordsOfGoal(fileInto[1]!).includes(w)),
        ) ?? steps.find((s): s is Extract<ProposedStep, { op: 'judge' }> => s.op === 'judge')?.into[0])
      : scope.find((f) => wordsOfGoal(f.header).some((w) => wordsOfGoal(fileInto[1]!).includes(w)))?.header;
    if (col !== undefined) steps.push({ op: 'file_documents', folder: `{${col}}`, ...(drive !== undefined ? { drive: drive.id } : {}) });
  }
  // "upload each claim's photos to Google Drive": no folder named, so one folder XO makes there
  if (drive !== undefined && !steps.some((x) => x.op === 'file_documents') && DRIVE_FILING.test(goal))
    steps.push({ op: 'file_documents', folder: 'Filed by XO', drive: drive.id });
  // G2g: filing a row's documents needs the row's documents: matched to each row when the goal did not already ask for them
  const firstFiling = steps.findIndex((x) => x.op === 'file_documents');
  if (firstFiling >= 0 && !fromDocuments && !steps.some((x) => x.op === 'match_files' || x.op === 'check_files')) {
    // what kind of document: "their certificate", "each member’s certificate", "each claim's photos"
    const kind = thing ?? OWN_DOCUMENT.exec(goal)?.[1];
    steps.splice(firstFiling, 0, {
      op: 'match_files',
      words: kind !== undefined ? wordsOfGoal(kind).filter((w) => !GENERIC_FILE.has(w)) : [],
      extensions: /\bpdfs?\b/i.test(goal) ? ['.pdf'] : [],
    });
  }
  if (toMe) {
    const found = WHEN_FOUND.test(goal);
    steps.push({ op: 'alert', to: ['me'], onlyWhenFound: found });
  }
  const wantsReport = REPORT.test(goal);
  if (
    wantsReport ||
    (!messageToRecords &&
      !toMe &&
      destination === undefined &&
      fileInto === null &&
      fileInFolder === null &&
      !steps.some((x) => x.op === 'file_documents'))
  )
    steps.push({ op: 'report' });

  // when it runs
  const schedule = scheduleIn(goal, opts.timezone ?? 'UTC');
  const onNew = WHEN_NEW.test(goal) || (fromDocuments && steps.some((s) => s.op === 'documents' && s.onlyNew === true));
  if (schedule !== undefined || onNew)
    steps.push({ op: 'trigger', ...(schedule !== undefined ? { schedule } : {}), ...(onNew ? { onNew: true } : {}) });
  return { origin: 'goal', steps, notPossible };
}

function namedNumber(goal: string, facts: readonly ColumnFact[]): ColumnFact | undefined {
  const g = new Set(wordsOfGoal(goal));
  const nums = facts.filter((f) => f.number >= 0.6 && f.date < 0.5);
  return nums.find((f) => wordsOfGoal(f.header).some((w) => g.has(w))) ?? nums[0];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Binding: every step checked against the documents, and measured

export interface BindResult {
  readonly plan: BoundPlan;
  readonly steps: readonly string[];
  readonly evidence: readonly string[];
  readonly warnings: readonly string[];
  readonly notBuilt: readonly string[];
  readonly dropped: readonly string[];
  readonly batch: PlanBatch;
}

export type BindOutcome =
  | ({ readonly outcome: 'composed' } & BindResult)
  | { readonly outcome: 'gap'; readonly why: string; readonly next: string; readonly dropped: readonly string[] };

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const has = (k: number) => (k === 1 ? 'has' : 'have');
const q = (s: string) => `“${s}”`;
const qs = (xs: readonly string[]) => xs.map(q).join(', ');

export interface BindOptions {
  readonly judge?: Judge;
  readonly timezone?: string;
  readonly seen?: ReadonlySet<string>;
}

/** Binds a proposal to the workspace, step by step, and measures what it would do today. */
/**
 * G2h: a judgment that reads each row's files needs them found first. A step that finds the files, proposed after such a judgment
 * ("extract the renewal date from the contract file of each member"), is moved to just before it.
 */
function filesFoundFirst(steps: readonly ProposedStep[]): readonly ProposedStep[] {
  const reads = steps.findIndex((s) => s.op === 'judge' && s.files === true);
  const finds = steps.findIndex((s) => s.op === 'match_files');
  if (reads < 0 || finds < 0 || finds < reads) return steps;
  const out = steps.filter((_s, i) => i !== finds);
  out.splice(reads, 0, steps[finds]!);
  return out;
}

export async function bindPlan(
  p: PlanProposal,
  ws: PlanWorkspace,
  goal: string,
  today: string,
  bo: BindOptions = {},
): Promise<BindOutcome> {
  const dropped: string[] = [];
  const warnings: string[] = [];
  const stages: Stage[] = [];
  const datasetOf = (ref: string) => ws.datasets.find((d) => d.id === ref || same(d.label, ref));
  // the first step says where the rows come from
  const first = p.steps.find((s) => s.op === 'records' || s.op === 'documents');
  if (first === undefined || (first.op === 'records' && datasetOf(first.dataset) === undefined)) {
    if (first?.op === 'records') dropped.push(`the list ${q(first.dataset)}, which is not among the workspace’s documents`);
    return {
      outcome: 'gap',
      why:
        ws.datasets.length === 0 && ws.files.length === 0
          ? 'the workspace has no documents yet'
          : 'no list or set of files in the documents fits the goal',
      next: 'Upload the list or the files the work is about, then ask again.',
      dropped,
    };
  }
  let source: Dataset | undefined;
  if (first.op === 'records') {
    source = datasetOf(first.dataset)!;
    stages.push({ op: 'records', label: source.label, layout: [...source.fingerprint.keys] });
  } else {
    stages.push({
      op: 'documents',
      words: (first.words ?? []).flatMap((w) => wordsOfGoal(w)).filter((w) => !GENERIC_FILE.has(w)),
      extensions: (first.extensions ?? []).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase()),
      onlyNew: first.onlyNew === true,
    });
  }
  // the table as it stands after the steps bound so far: measured as we go
  const sample = async () => {
    const b = await executePlan({ version: 'xo.goal-plan.v2', name: '', stages }, ws, {
      today,
      judgeLimit: 0,
      ...(bo.seen !== undefined ? { seen: bo.seen } : {}),
    });
    return 'problem' in b ? undefined : b;
  };
  let now = await sample();
  if (now === undefined) return { outcome: 'gap', why: 'the list’s documents could not be read', next: 'Upload the list again.', dropped };
  const headersNow = () => now!.headers;
  // what a column holds is judged on the last table that had rows: a condition that keeps no row today does not make its
  // columns unknowable
  let shown: PlanBatch = now;
  const factsNow = () =>
    headersNow().map((h) =>
      factOf(
        h,
        (now!.items.length > 0 ? now! : shown).items.map((i) => i.values[h] ?? ''),
      ),
    );
  const fact = (h: string) => factsNow().find((f) => f.header === h);
  const header = (h: string) => findHeader(headersNow(), h);
  const refresh = async () => {
    now = (await sample()) ?? now;
    if (now!.items.length > 0) shown = now!;
  };
  let message: BoundPlan['message'];
  let wait: BoundPlan['wait'];
  let followUpDays: { days?: number; workingDays?: number } | undefined;
  let alert: BoundPlan['alert'];
  let destination: BoundPlan['destination'];
  let filing: BoundPlan['filing'];
  let report: BoundPlan['report'];
  let triggers: BoundPlan['triggers'];
  let judged = false;
  for (const s of filesFoundFirst(p.steps)) {
    switch (s.op) {
      case 'records':
      case 'documents':
        break;
      case 'combine': {
        const d = datasetOf(s.dataset);
        if (d === undefined || source === undefined || d.id === source.id) {
          dropped.push(`adding the rows of ${q(s.dataset)}: no such other list`);
          break;
        }
        // G2a: a list of another layout fills the first list's columns where they hold the same thing
        const al = alignColumns(columnFacts(source), columnFacts(d));
        const rename = Object.fromEntries(Object.entries(al.rename).filter(([a, b]) => a !== b));
        stages.push({
          op: 'combine',
          label: d.label,
          layout: [...d.fingerprint.keys],
          ...(Object.keys(rename).length > 0 ? { rename } : {}),
        });
        await refresh();
        break;
      }
      case 'lookup': {
        const d = datasetOf(s.dataset);
        const rh = header(s.match.record);
        const oh =
          d !== undefined
            ? findHeader(
                d.profile.columns.map((c) => c.header),
                s.match.other,
              )
            : undefined;
        const cols =
          d !== undefined
            ? s.columns
                .map((c) =>
                  findHeader(
                    d.profile.columns.map((x) => x.header),
                    c,
                  ),
                )
                .filter((x): x is string => x !== undefined)
            : [];
        if (d === undefined || rh === undefined || oh === undefined || cols.length === 0) {
          dropped.push(`bringing in ${qs(s.columns)} from ${q(s.dataset)}: the documents have no such list or columns`);
          break;
        }
        const ov = overlapOf(
          now.items.map((i) => i.values[rh] ?? ''),
          recordsOf(d).map((r) => r[oh] ?? ''),
        );
        if (ov.matched === 0) {
          dropped.push(`matching ${q(rh)} to ${q(oh)} in ${d.label}: no value is in both`);
          break;
        }
        stages.push({
          op: 'lookup',
          label: d.label,
          layout: [...d.fingerprint.keys],
          match: { record: rh, other: oh },
          columns: cols,
          ...(s.each === true ? { each: true } : {}),
        });
        await refresh();
        break;
      }
      case 'filter': {
        const h = header(s.column);
        const f = h !== undefined ? fact(h) : undefined;
        if (f === undefined || !FILTER_TESTS.includes(s.test)) {
          dropped.push(`the condition on ${q(s.column)}: no such column`);
          break;
        }
        const amount = s.test === 'above' || s.test === 'below' || s.test === 'at_least' || s.test === 'at_most';
        const value = amount && typeof s.value === 'string' ? numberIn(s.value) : s.value;
        if ((s.test === 'date_before' || s.test === 'date_after') && !/^\d{4}-\d{2}-\d{2}$/.test(String(s.value ?? ''))) {
          dropped.push(`the date condition on ${q(h!)}: it needs a day (YYYY-MM-DD)`);
          break;
        }
        if (amount && (f.number < 0.6 || typeof value !== 'number')) {
          dropped.push(`${q(h!)} ${s.test} ${String(s.value)}: ${q(h!)} does not hold amounts`);
          break;
        }
        if (s.test.startsWith('date_') && f.date < 0.6) {
          dropped.push(`the date condition on ${q(h!)}: ${q(h!)} does not hold dates`);
          break;
        }
        if ((s.test === 'date_within' || s.test === 'date_older_than') && !(typeof s.days === 'number' && s.days > 0 && s.days <= 3650)) {
          dropped.push(`the date condition on ${q(h!)}: it needs a number of days`);
          break;
        }
        if (
          (s.test === 'equals' || s.test === 'not_equals' || s.test === 'contains') &&
          (value === undefined || String(value).trim() === '')
        ) {
          dropped.push(`the condition on ${q(h!)}: it needs a value`);
          break;
        }
        stages.push({
          op: 'filter',
          column: h!,
          test: s.test,
          ...(value !== undefined ? { value } : {}),
          ...(s.days !== undefined ? { days: s.days } : {}),
        });
        await refresh();
        break;
      }
      case 'dedupe': {
        const cols = s.columns.map(header).filter((x): x is string => x !== undefined);
        if (cols.length === 0) {
          dropped.push(`removing duplicates by ${qs(s.columns)}: no such column`);
          break;
        }
        stages.push({ op: 'dedupe', columns: cols });
        await refresh();
        break;
      }
      case 'compute': {
        const of = s.of.map(header).filter((x): x is string => x !== undefined);
        const need = s.fn === 'count_files' ? 0 : s.fn === 'days_since' || s.fn === 'days_until' ? 1 : 2;
        const name = s.column.trim().slice(0, 60);
        const ok =
          COMPUTE_FNS.includes(s.fn) &&
          of.length >= need &&
          name !== '' &&
          header(name) === undefined &&
          (s.fn.startsWith('days_')
            ? (fact(of[0]!)?.date ?? 0) >= 0.6
            : s.fn === 'count_files' || of.slice(0, need).every((c) => (fact(c)?.number ?? 0) >= 0.6));
        if (!ok) {
          dropped.push(
            `the column ${q(s.column)} (${s.fn.replace('_', ' ')} of ${qs(s.of)}): the columns it needs are not there or do not fit`,
          );
          break;
        }
        stages.push({ op: 'compute', column: name, fn: s.fn, of: of.slice(0, Math.max(need, s.fn === 'sum' ? of.length : need)) });
        await refresh();
        break;
      }
      case 'group': {
        const by = s.by.map(header).filter((x): x is string => x !== undefined);
        const measures: Measure[] = [];
        for (const m of s.measures) {
          const c = m.column !== undefined ? header(m.column) : undefined;
          const as = (m.as ?? '').trim().slice(0, 60) || (m.fn === 'count' ? 'Count' : `${m.fn} ${c ?? ''}`.trim());
          if (!MEASURE_FNS.includes(m.fn)) continue;
          if (m.fn === 'count') measures.push({ fn: 'count', as });
          else if (c !== undefined && (m.fn === 'list' || (fact(c)?.number ?? 0) >= 0.6)) measures.push({ fn: m.fn, column: c, as });
          else dropped.push(`the ${m.fn} of ${q(m.column ?? '')}: no such column of amounts`);
        }
        if (by.length === 0) {
          dropped.push(`grouping by ${qs(s.by)}: no such column`);
          break;
        }
        stages.push({ op: 'group', by, measures: measures.length > 0 ? measures : [{ fn: 'count', as: 'Count' }] });
        await refresh();
        break;
      }
      case 'sort': {
        const c = header(s.column);
        if (c === undefined) {
          dropped.push(`ordering by ${q(s.column)}: no such column`);
          break;
        }
        const limit = typeof s.limit === 'number' && s.limit >= 1 && s.limit <= 10_000 ? Math.floor(s.limit) : undefined;
        stages.push({ op: 'sort', column: c, descending: s.descending !== false, ...(limit !== undefined ? { limit } : {}) });
        await refresh();
        break;
      }
      case 'match_files':
      case 'check_files': {
        const own = new Set(
          stages.flatMap((st) =>
            st.op === 'records' || st.op === 'combine' || st.op === 'lookup'
              ? (datasetFor(ws, st.layout)?.documents.map((x) => x.sourceId) ?? [])
              : [],
          ),
        );
        const cands = candidateFiles(ws, own, [], []);
        if (cands.length === 0) {
          dropped.push(`${s.op === 'match_files' ? 'attaching files' : 'checking files'}: the workspace holds no files besides its lists`);
          break;
        }
        const facts = factsNow();
        const proposed = (s.columns ?? []).map(header).filter((x): x is string => x !== undefined);
        const words = s.op === 'match_files' ? (s.words ?? []).flatMap((w) => wordsOfGoal(w)).filter((w) => !GENERIC_FILE.has(w)) : [];
        const ranked = await rankMatchColumns(
          now.items.map((i) => i.values),
          matchableColumns(facts),
          cands,
          words,
        );
        const order = [...new Set([...proposed.filter((c) => ranked.some((r) => r.column === c)), ...ranked.map((r) => r.column)])].slice(
          0,
          2,
        );
        const byText = ws.textOf !== undefined;
        const columns = order.length > 0 ? order : matchableColumns(facts).slice(0, 2);
        if (columns.length === 0) {
          dropped.push(`${s.op === 'match_files' ? 'attaching files' : 'checking files'}: no column tells the rows apart`);
          break;
        }
        if (s.op === 'match_files') {
          const extensions = (s.extensions ?? []).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase());
          stages.push({ op: 'match_files', columns, words, extensions, byText });
          await refresh();
          if ((now.files?.withOne ?? 0) + (now.files?.withSeveral ?? 0) === 0) {
            stages.pop();
            await refresh();
            dropped.push('attaching files: no file’s name, folder or text holds a value from the rows');
          }
        } else {
          const kinds = s.kinds
            .map((k) => ({
              label: k.label.trim().slice(0, 40),
              words: (k.words?.length ? k.words : wordsOfGoal(k.label)).flatMap((w) => wordsOfGoal(w)).filter((w) => !GENERIC_FILE.has(w)),
            }))
            .filter((k) => k.label !== '' && k.words.length > 0)
            .slice(0, 12);
          if (kinds.length === 0) {
            dropped.push('checking files: no kind of file was named');
            break;
          }
          stages.push({ op: 'check_files', columns, kinds, byText });
          await refresh();
        }
        break;
      }
      case 'judge': {
        const from = (s.from ?? []).map(header).filter((x): x is string => x !== undefined);
        const into = s.into.map((c) => c.trim().slice(0, 60)).filter((c) => c !== '' && header(c) === undefined);
        const labels = s.labels?.map((l) => l.trim().slice(0, 60)).filter((l) => l !== '');
        const files = s.files === true || (s.files === undefined && now.items.some((i) => i.files.length > 0));
        if (
          !JUDGE_TASKS.includes(s.task) ||
          into.length === 0 ||
          (s.task !== 'extract' && into.length > 1) ||
          (s.task === 'classify' && (labels?.length ?? 0) < 2)
        ) {
          dropped.push(
            `asking the model to ${s.task} into ${qs(s.into)}: ${s.task === 'classify' ? 'a classification needs at least two categories and one new column' : 'it needs new columns to fill'}`,
          );
          break;
        }
        if (files && ws.textOf === undefined && from.length === 0) {
          dropped.push(`asking the model to ${s.task}: there is nothing for it to read`);
          break;
        }
        const instruction = (s.instruction ?? '').trim().slice(0, 600) || defaultInstruction(s.task, into, labels);
        stages.push({
          op: 'judge',
          task: s.task,
          from,
          files,
          into: s.task === 'extract' ? into.slice(0, 12) : into.slice(0, 1),
          ...(s.task === 'classify' ? { labels: labels! } : {}),
          instruction,
        });
        judged = true;
        await refresh();
        break;
      }
      case 'draft_messages': {
        const to = header(s.to);
        const toFact = to !== undefined ? fact(to) : undefined;
        const address = toFact !== undefined && toFact.email >= 0.3 ? toFact : emailColumn(factsNow());
        if (address === undefined) {
          dropped.push(
            'emailing each row: no column holds email addresses (upload a list that has them, or one that shares a column with it)',
          );
          break;
        }
        if (to === undefined || address.header !== to)
          warnings.push(
            `the address is taken from ${q(address.header)}${s.to !== '' ? ` (the proposal named ${q(s.to)}, which does not hold addresses)` : ''}`,
          );
        const subject = fixPlaceholders(s.subject, headersNow(), 'subject', dropped).replace(/\s+/g, ' ').trim().slice(0, 200);
        const body = fixPlaceholders(s.body, headersNow(), 'wording', dropped).trim().slice(0, 5000);
        const groupBy = s.groupBy !== undefined ? header(s.groupBy) : undefined;
        if (s.groupBy !== undefined && groupBy === undefined)
          warnings.push(`one message per ${q(s.groupBy)} was asked for, but no column is called that: one message per address instead`);
        message = {
          to: address.header,
          subject: subject === '' ? 'A message for you' : subject,
          body: body === '' ? 'Hello,' : body,
          attach: (s.attach ?? stages.some((x) => x.op === 'match_files')) && now.items.some((i) => i.files.length > 0),
          send: false,
          ...(groupBy !== undefined ? { groupBy } : {}),
        };
        break;
      }
      case 'approve':
        break;
      case 'send_messages':
        if (message !== undefined) message = { ...message, send: true };
        else dropped.push('sending: there is nothing drafted to send');
        break;
      case 'wait': {
        const days = Math.floor(s.days);
        const working = s.working === true;
        if (!Number.isFinite(days) || days < 1 || (working ? days > 5 : days > 7)) {
          dropped.push(
            `waiting ${s.days} ${working ? 'working ' : ''}days: a plan waits at most 7 days, or 5 working days, before it sends`,
          );
          break;
        }
        wait = { ...(working ? { workingDays: days } : { days }), at: '09:00', timezone: bo.timezone ?? 'UTC' };
        break;
      }
      case 'follow_up': {
        const days = Math.floor(s.days);
        const working = s.working === true;
        if (!Number.isFinite(days) || days < 1 || (working ? days > 10 : days > 14)) {
          dropped.push(`waiting ${s.days} ${working ? 'working ' : ''}days for replies: a plan waits at most 14 days, or 10 working days`);
          break;
        }
        followUpDays = { ...(working ? { workingDays: days } : { days }) };
        break;
      }
      case 'alert': {
        const members = ws.members ?? [];
        const to = (s.to ?? ['me'])
          .map((x) =>
            x === 'me'
              ? members.find((m) => m.me)
              : members.find((m) => m.id === x || same(m.email, x) || (m.name !== undefined && same(m.name, x))),
          )
          .filter((m): m is NonNullable<typeof m> => m !== undefined);
        if (to.length === 0) {
          dropped.push(
            `telling ${qs(s.to ?? ['me'])}: ${members.length === 0 ? 'XO does not know who that is here' : 'they are not people of this workspace'}`,
          );
          break;
        }
        const cols = (s.columns ?? []).map(header).filter((x): x is string => x !== undefined);
        const onlyWhenFound = s.onlyWhenFound ?? false;
        alert = {
          to: [...new Set(to.map((m) => m.id))],
          subject:
            (s.subject ?? '').trim().slice(0, 200) ||
            (onlyWhenFound ? `XO found {count} for “${p.name ?? 'your workflow'}”` : `Your update from XO, {today}`),
          intro:
            fixPlaceholders((s.intro ?? '').trim().slice(0, 1000), [], 'alert', dropped) ||
            (onlyWhenFound ? 'XO found these:' : 'Here is what XO found this time:'),
          columns: cols.length > 0 ? cols.slice(0, 8) : defaultColumns(headersNow(), factsNow()),
          onlyWhenFound,
        };
        break;
      }
      case 'call_destination': {
        const d = (ws.destinations ?? []).find((x) => x.id === s.destination || same(x.name, s.destination));
        if (d === undefined) {
          dropped.push(`sending to ${q(s.destination)}: no such destination; a manager adds one under Settings → Destinations`);
          break;
        }
        const fields = (s.fields ?? []).map(header).filter((x): x is string => x !== undefined);
        const event = (s.event ?? '').replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 64) || 'xo.record';
        destination = { id: d.id, name: d.name, event, fields: fields.length > 0 ? fields : headersNow().slice(0, 30) };
        break;
      }
      case 'file_documents': {
        const unknown = [...s.folder.matchAll(/\{([^{}]{1,60})\}/g)].map((m) => m[1]!).filter((h) => header(h) === undefined);
        if (unknown.length > 0 || s.folder.trim() === '') {
          dropped.push(`filing into ${q(s.folder)}: the rows have no column ${qs(unknown)}`);
          break;
        }
        const folder = s.folder.replace(/\{([^{}]{1,60})\}/g, (_a, h: string) => `{${header(h)!}}`).slice(0, 200);
        // G2g: the person's own drive, when the plan names one a sign-in may file into; otherwise a folder in XO
        const named = s.drive;
        const d = named === undefined ? undefined : (ws.drives ?? []).find((x) => x.id === named || same(x.name, named));
        if (named !== undefined && d === undefined)
          dropped.push(
            `filing into ${q(named)}: no such drive; a person connects one under Settings → Connected accounts (File documents into a drive), so the documents are filed in XO`,
          );
        filing = { folder, ...(d !== undefined ? { drive: { id: d.id, name: d.name, provider: d.provider } } : {}) };
        break;
      }
      case 'report': {
        const cols = (s.columns ?? []).map(header).filter((x): x is string => x !== undefined);
        report = { columns: cols, title: (s.title ?? '').trim().slice(0, 120) || (p.name ?? '').trim().slice(0, 120) || 'Table' };
        break;
      }
      case 'trigger': {
        const sch = s.schedule !== undefined ? { timezone: bo.timezone ?? 'UTC', ...s.schedule } : undefined;
        const problem = sch !== undefined ? scheduleProblem(sch) : undefined;
        if (problem !== undefined) dropped.push(`the schedule: ${problem}`);
        triggers = {
          ...(sch !== undefined && problem === undefined ? { schedule: sch as Schedule } : {}),
          ...(s.onNew === true ? { onNew: true } : {}),
        };
        if (triggers.schedule === undefined && triggers.onNew !== true) triggers = undefined;
        break;
      }
    }
  }
  if (message === undefined && alert === undefined && destination === undefined && filing === undefined && report === undefined)
    report = { columns: [], title: (p.name ?? '').trim().slice(0, 120) || 'Table' };
  const plan: BoundPlan = {
    version: 'xo.goal-plan.v2',
    name: nameOf(p, goal, stages, message, report),
    stages,
    ...(message !== undefined ? { message } : {}),
    ...(alert !== undefined ? { alert } : {}),
    ...(destination !== undefined ? { destination } : {}),
    ...(filing !== undefined ? { filing } : {}),
    ...(wait !== undefined && (message?.send === true || destination !== undefined) ? { wait } : {}),
    // RT11: a reminder in the same thread, quoting what was sent; only emails can be replied to
    ...(followUpDays !== undefined && message?.send === true
      ? {
          followUp: {
            ...followUpDays,
            at: '09:00',
            timezone: bo.timezone ?? 'UTC',
            subject: `Re: ${message.subject}`,
            body: `A short reminder about my message below; I have not had a reply yet.\n\n---\n${message.body}`,
          },
        }
      : {}),
    ...(report !== undefined ? { report } : {}),
    ...(triggers !== undefined ? { triggers } : {}),
  };
  const batch = await executePlan(plan, ws, {
    today,
    judgeLimit: 3,
    ...(bo.judge !== undefined ? { judge: bo.judge } : {}),
    ...(bo.seen !== undefined ? { seen: bo.seen } : {}),
    members: ws.members ?? [],
  });
  if ('problem' in batch) return { outcome: 'gap', why: batch.problem, next: 'Upload the documents again, then ask again.', dropped };
  const words = planWords(plan, batch, !p.steps.some((s) => s.op === 'approve'));
  if (judged)
    warnings.push(
      bo.judge === undefined
        ? 'the model fills some columns when it runs, and no model is chosen: choose one under Settings → Models and runtime, or those columns stay empty'
        : 'the model fills some columns: read its answers on each run before anything goes out (its first answers are below)',
    );
  return {
    outcome: 'composed',
    plan,
    steps: words.steps,
    evidence: words.evidence,
    warnings: [...warnings, ...words.warnings],
    notBuilt: p.notPossible.map((x) => `${q(x.part)}: ${x.needs}`),
    dropped,
    batch,
  };
}

function defaultInstruction(task: JudgeTask, into: readonly string[], labels?: readonly string[]): string {
  switch (task) {
    case 'classify':
      return `Choose the category that fits best: ${(labels ?? []).join(', ')}.`;
    case 'summarise':
      return 'Summarise it in two or three plain sentences.';
    case 'extract':
      return `Read the ${into.join(', ').toLowerCase()}.`;
    case 'draft':
      return 'Draft a short, polite reply.';
  }
}

function defaultColumns(headers: readonly string[], facts: readonly ColumnFact[]): string[] {
  const label = labelColumn(facts);
  const rest = headers.filter((h) => h !== label);
  return [...(label !== undefined ? [label] : []), ...rest].slice(0, 5);
}

function fixPlaceholders(t: string, headers: readonly string[], what: string, dropped: string[]): string {
  return t.replace(/\{([^{}]{1,120})\}/g, (all, inner: string) => {
    // G7: a condition names its column after `#if`/`#unless`; a field may carry a format and a fallback
    const cond = /^(#(?:if|unless)\s+)(.+?)(\s*(?:!=|>=|<=|=|>|<|\bcontains\b).*)?$/i.exec(inner);
    if (/^(else|\/if|\/unless|#each|\/each)$/i.test(inner.trim())) return all;
    const [prefix, h, suffix] =
      cond !== null
        ? [cond[1]!, cond[2]!.trim(), cond[3] ?? '']
        : (() => {
            const m = /^([^:|]+)(.*)$/.exec(inner)!;
            return ['', m[1]!.trim(), m[2]!];
          })();
    if (h === 'today' || h === 'count' || /^event\.[\w.-]+$/i.test(h)) return all;
    const real = findHeader(headers, h);
    if (real !== undefined) return `{${prefix}${real}${suffix}}`;
    dropped.push(`“{${inner}}” in the ${what}: the rows have no such column`);
    return '';
  });
}

/**
 * G3: the goal's first instruction as a name: polite openers and who-asks dropped, the clause that says what to do kept, the
 * request to show or send the result to the asker left out ("… and give me the list"). Undefined when no verb leads it.
 */
export function goalName(goal: string): string | undefined {
  let g = goal
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
  g = g.replace(/^(?:(?:please|kindly|hey xo|xo)[,\s]+)+/i, '');
  g = g.replace(/^(?:can you|could you|would you|i (?:want|need|would like) (?:you |xo )?to|i want xo to|help me(?: to)?|let'?s)\s+/i, '');
  g = g.replace(
    /^(?:every|each) (?:day|week|month|morning|evening|monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?: at [^,]+)?,\s*/i,
    '',
  );
  // the first instruction: stop at "and then", a semicolon, or a request to hand the result to the asker
  g = g.split(/;|\band then\b|\bthen\b(?= [a-z])/i)[0]!.trim();
  g = g.replace(/,?\s+and (?:give|send|show|email|tell|report)(?: it| them)? (?:to )?(?:me|us)\b.*$/i, '').trim();
  if (!/^[A-Za-z]{2,}/.test(g) || g.split(' ').length < 2) return undefined;
  const name = g.charAt(0).toUpperCase() + g.slice(1);
  return name.length <= 80 ? name : `${name.slice(0, 79).replace(/\s+\S*$/, '')}…`;
}

function nameOf(
  p: PlanProposal,
  goal: string,
  stages: readonly Stage[],
  message: BoundPlan['message'],
  report: BoundPlan['report'],
): string {
  const given = (p.name ?? '').trim();
  if (given.length >= 3) return given.slice(0, 80);
  // G3: a design is named after its goal, in the goal's own verb and object
  const fromGoal = goalName(goal);
  if (fromGoal !== undefined) return fromGoal;
  const first = stages[0]!;
  const what = first.op === 'records' ? first.label : 'new documents';
  const thing = thingAsked(goal);
  const each = EACH.exec(goal)?.[1];
  const who = each !== undefined && !STOP.has(each.toLowerCase()) ? `each ${each.toLowerCase()}` : `everyone in ${what}`;
  if (message !== undefined)
    return `${message.send ? 'Email' : 'Draft an email to'} ${who}${stages.some((s) => s.op === 'match_files') ? ` their ${thing ?? 'files'}` : ''}`.slice(
      0,
      80,
    );
  const g = stages.find((s): s is Extract<Stage, { op: 'group' }> => s.op === 'group');
  if (g !== undefined) return `${g.measures.map((m) => m.as).join(', ')} by ${g.by.join(', ')}`.slice(0, 80);
  const j = stages.find((s): s is Extract<Stage, { op: 'judge' }> => s.op === 'judge');
  if (j !== undefined)
    return `${j.task === 'classify' ? 'Sort' : j.task === 'extract' ? 'Read' : j.task === 'summarise' ? 'Summarise' : 'Draft replies to'} ${what}`.slice(
      0,
      80,
    );
  if (report !== undefined && report.title !== 'Table') return report.title.slice(0, 80);
  return `Work on ${what}`.slice(0, 80);
}

export function filterWords(f: PlanFilter): string {
  switch (f.test) {
    case 'empty':
      return `with no ${q(f.column)}`;
    case 'not_empty':
      return `with a ${q(f.column)}`;
    case 'equals':
      return `whose ${q(f.column)} is ${q(String(f.value))}`;
    case 'not_equals':
      return `whose ${q(f.column)} is not ${q(String(f.value))}`;
    case 'contains':
      return `whose ${q(f.column)} contains ${q(String(f.value))}`;
    case 'above':
      return `whose ${q(f.column)} is over ${String(f.value)}`;
    case 'below':
      return `whose ${q(f.column)} is under ${String(f.value)}`;
    case 'date_past':
      return `whose ${q(f.column)} has passed`;
    case 'date_within':
      return `whose ${q(f.column)} falls within the next ${f.days} days`;
    case 'date_older_than':
      return `whose ${q(f.column)} is more than ${f.days} days ago`;
    case 'at_least':
      return `whose ${q(f.column)} is at least ${String(f.value)}`;
    case 'at_most':
      return `whose ${q(f.column)} is at most ${String(f.value)}`;
    case 'date_before':
      return `whose ${q(f.column)} is before ${String(f.value)}`;
    case 'date_after':
      return `whose ${q(f.column)} is after ${String(f.value)}`;
  }
}

const COMPUTE_WORDS: Record<ComputeFn, (of: readonly string[]) => string> = {
  days_since: (of) => `days since ${q(of[0]!)}`,
  days_until: (of) => `days until ${q(of[0]!)}`,
  difference: (of) => `${q(of[0]!)} minus ${q(of[1]!)}`,
  sum: (of) => of.map(q).join(' plus '),
  percent: (of) => `${q(of[0]!)} as a percentage of ${q(of[1]!)}`,
  count_files: () => 'the number of files found',
};
const MEASURE_WORDS: Record<MeasureFn, string> = {
  count: 'the count',
  sum: 'the total of',
  min: 'the smallest',
  max: 'the largest',
  average: 'the average of',
  list: 'the list of',
};

/** The plan in plain words, what it rests on today, and what a person must check. */
export function planWords(
  plan: BoundPlan,
  batch: PlanBatch,
  approvalAdded = false,
): { steps: string[]; evidence: string[]; warnings: string[] } {
  const steps: string[] = [];
  const evidence: string[] = [];
  const warnings: string[] = [];
  batch.counts.forEach((c, i) => {
    const s = plan.stages[i];
    if (s === undefined) return;
    const before = i === 0 ? batch.read : batch.counts[i - 1]!.rows;
    switch (s.op) {
      case 'records':
        steps.push(`Read the rows of ${q(s.label)} (new documents of the same layout are read at every run)`);
        evidence.push(`${q(s.label)}: ${n(batch.read, 'row')} today`);
        break;
      case 'documents':
        steps.push(
          `Take ${s.onlyNew ? 'each new document since the last run' : 'the workspace’s documents'}${s.words.length > 0 ? ` named or about ${s.words.map(q).join(', ')}` : ''}${s.extensions.length > 0 ? ` (${s.extensions.join(', ')})` : ''}, one row per document`,
        );
        evidence.push(`${n(batch.read, 'document')} ${s.onlyNew ? 'not yet seen' : 'in the workspace'} today`);
        break;
      case 'combine':
        steps.push(
          `Add the rows of ${q(s.label)}${
            s.rename !== undefined && Object.keys(s.rename).length > 0
              ? ` (${Object.entries(s.rename)
                  .map(([a, b]) => `its ${q(a)} as ${q(b)}`)
                  .join(', ')})`
              : ''
          }`,
        );
        evidence.push(`${n(c.rows - before, 'row')} added from ${q(s.label)}`);
        break;
      case 'lookup':
        steps.push(
          s.each === true
            ? `One row for each row of ${q(s.label)} whose ${q(s.match.other)} is the row’s ${q(s.match.record)}, with its ${qs(s.columns)}`
            : `Bring in ${qs(s.columns)} from ${q(s.label)}, where ${q(s.match.other)} is the row’s ${q(s.match.record)}`,
        );
        evidence.push(`${n(Math.max(0, c.rows - batch.lookupMissed), 'row')} found in ${q(s.label)}`);
        break;
      case 'filter':
        steps.push(`Keep only rows ${filterWords(s)}`);
        evidence.push(`${c.rows} of ${before} rows ${filterWords(s)} today`);
        break;
      case 'dedupe':
        steps.push(`Keep one row per ${qs(s.columns)}`);
        if (c.rows < before) evidence.push(`${n(before - c.rows, 'duplicate')} removed`);
        break;
      case 'compute':
        steps.push(`Add the column ${q(s.column)}: ${COMPUTE_WORDS[s.fn](s.of)}`);
        break;
      case 'group':
        steps.push(
          `One row per ${qs(s.by)}, with ${s.measures.map((m) => `${MEASURE_WORDS[m.fn]}${m.column !== undefined ? ` ${q(m.column)}` : ' of rows'} as ${q(m.as)}`).join(', ')}`,
        );
        evidence.push(`${n(c.rows, 'group')} from ${n(before, 'row')}`);
        break;
      case 'sort':
        steps.push(
          `Order by ${q(s.column)}, ${s.descending ? 'largest' : 'smallest'} first${s.limit !== undefined ? `, and keep the first ${s.limit}` : ''}`,
        );
        break;
      case 'match_files':
        steps.push(
          `Find each row’s own files: a file belongs to a row when ${s.byText ? 'its name, its folder or its text' : 'its name or its folder'} holds the row’s ${s.columns.map(q).join(' (or else ')}${s.columns.length > 1 ? ')' : ''}`,
        );
        if (batch.files !== undefined) {
          evidence.push(
            `of ${n(c.rows, 'row')}: ${batch.files.withOne} have one file, ${batch.files.withSeveral} several, ${batch.files.withNone} none (${n(batch.files.candidates, 'file')} looked at${s.words.length > 0 ? `; files named or about ${s.words.map(q).join(', ')} first` : ''})`,
          );
          if (batch.files.byText > 0)
            warnings.push(
              `${n(batch.files.byText, 'row')} ${has(batch.files.byText)} a file found only by what the file says, not by its name: check those`,
            );
          if (batch.files.withNone > 0)
            warnings.push(
              `${n(batch.files.withNone, 'row')} ${has(batch.files.withNone)} no file: ${plan.message?.attach ? 'nothing is sent to them' : 'they are listed'}`,
            );
          if (batch.files.withSeveral > 0)
            warnings.push(`${n(batch.files.withSeveral, 'row')} ${has(batch.files.withSeveral)} more than one file: all of them are used`);
          if (batch.files.ambiguous.length > 0)
            warnings.push(
              `${n(batch.files.ambiguous.length, 'file')} fit more than one row equally and ${batch.files.ambiguous.length === 1 ? 'is' : 'are'} used for none`,
            );
        }
        break;
      case 'check_files':
        steps.push(
          `Check each row has ${s.kinds.map((k) => q(k.label)).join(', ')} (by file name or folder${s.byText ? ', or what a file says' : ''}), and note what is missing`,
        );
        for (const k of batch.checks ?? [])
          evidence.push(`${n(k.missing, 'row')} ${k.missing === 1 ? 'is' : 'are'} missing ${q(k.label)} today`);
        break;
      case 'judge':
        steps.push(
          `The workspace’s model ${s.task === 'classify' ? `sorts each row into ${s.labels!.map(q).join(', ')}` : s.task === 'summarise' ? 'summarises each row' : s.task === 'extract' ? `reads ${qs(s.into)} for each row` : 'drafts a reply for each row'}${s.files ? ', from its documents' : ''}, as ${qs(s.into)} (values protected; a person reads its answers)`,
        );
        if (batch.judged !== undefined && !batch.judged.noModel)
          evidence.push(`the model answered ${batch.judged.asked - batch.judged.unanswered} of the first ${batch.judged.asked} rows today`);
        if ((batch.judged?.longDocuments ?? 0) > 0)
          warnings.push(
            `${batch.judged!.longDocuments} ${batch.judged!.longDocuments === 1 ? 'row has' : 'rows have'} documents longer than the model reads (the first ${JUDGED_DOCUMENT_CHARS.toLocaleString('en-US')} characters of up to three files): what comes after is not read`,
          );
        break;
    }
  });
  if (plan.message !== undefined) {
    steps.push(
      `Draft one email per address, to ${q(plan.message.to)}${plan.message.attach ? ', with the row’s files attached' : ''}${plan.message.send ? '' : ' (drafts only: nothing is sent)'}`,
    );
    evidence.push(`${n(batch.messages.length, 'email')} would be drafted today`);
    const noAddress = batch.notDrafted.filter((x) => x.why.startsWith('no address')).length;
    if (noAddress > 0)
      warnings.push(`${n(noAddress, 'row')} ${has(noAddress)} no email address in ${q(plan.message.to)}: nothing is sent to them`);
    if (batch.sharedAddresses > 0)
      warnings.push(
        `${n(batch.sharedAddresses, 'address', 'addresses')} ${batch.sharedAddresses === 1 ? 'belongs' : 'belong'} to more than one row: those rows go in one email`,
      );
  }
  const leaves = plan.message?.send === true || plan.destination !== undefined || plan.filing?.drive !== undefined;
  if (leaves)
    steps.push(
      `A person approves exactly what would leave the workspace: ${[
        plan.message?.send ? 'each email’s recipient, subject and attachments' : '',
        plan.destination !== undefined ? `each row sent to ${q(plan.destination.name)}` : '',
        plan.filing?.drive !== undefined ? `each document filed into ${q(plan.filing.drive.name)}` : '',
      ]
        .filter((x) => x !== '')
        .join(', and ')}`,
    );
  if (plan.wait !== undefined && leaves) steps.push(`Then wait ${waitWords(plan.wait)} before sending`);
  if (plan.message?.send === true) {
    steps.push(
      'Send exactly the approved emails, each only to its own row’s address, through the workspace’s email connection; an email already sent is never sent again',
    );
  }
  if (plan.followUp !== undefined && plan.message?.send === true)
    steps.push(
      `Then wait ${followUpWords(plan.followUp)} for replies (a message in a connected mailbox answering the email); a person approves a reminder to each who has not replied, in the same thread`,
    );
  if (plan.destination !== undefined) {
    steps.push(
      `Send each approved row (${plan.destination.fields.slice(0, 6).map(q).join(', ')}${plan.destination.fields.length > 6 ? ', …' : ''}) to ${q(plan.destination.name)}; a row already sent is not sent again`,
    );
    evidence.push(`${n(batch.calls.length, 'row')} would be sent to ${q(plan.destination.name)} today`);
  }
  if (leaves && approvalAdded)
    warnings.push('XO added an approval before anything leaves the workspace: nothing goes without a person approving it');
  if (plan.filing !== undefined) {
    steps.push(
      plan.filing.drive !== undefined
        ? `File each row’s documents into the folder ${q(plan.filing.folder)} in ${q(plan.filing.drive.name)} (folders XO makes there), and read each one back; a document already filed there is not filed again`
        : `File each row’s documents into the folder ${q(plan.filing.folder)}`,
    );
    evidence.push(
      `${n(batch.filings.length, 'document')} would be filed today${plan.filing.drive !== undefined ? ` into ${q(plan.filing.drive.name)}` : ''}`,
    );
  }
  if (plan.alert !== undefined) {
    steps.push(
      `${plan.alert.onlyWhenFound ? 'When the run finds rows, email' : 'Email'} ${plan.alert.to.length === 1 ? 'one person' : `${plan.alert.to.length} people`} of the workspace what it found (${plan.alert.columns.map(q).join(', ')})`,
    );
  }
  if (plan.report !== undefined) steps.push('Keep the table with every run, to download');
  if (plan.triggers !== undefined) {
    const when = [
      plan.triggers.schedule !== undefined ? scheduleWords(plan.triggers.schedule) : '',
      plan.triggers.onNew ? 'when new documents arrive' : '',
    ].filter((x) => x !== '');
    steps.push(
      `Runs ${when.join(', and ')}, and whenever someone runs it${leaves ? ' (each run still waits for approval before anything leaves)' : ''}`,
    );
  }
  if (batch.items.length === 0) warnings.push('no row meets the conditions today: a run would do nothing until one does');
  return { steps, evidence, warnings };
}

// ---------------------------------------------------------------------------------------------------------------------------
// For a model: the workspace's structure (never a value) and measured facts

export interface PlanBrief {
  readonly datasets: readonly {
    readonly id: string;
    readonly name: string;
    readonly records: number;
    readonly columns: readonly { readonly header: string; readonly shape: string; readonly filled: number; readonly distinct: number }[];
    readonly filesNamedBy: readonly { readonly header: string; readonly records: number }[];
  }[];
  readonly related: readonly {
    readonly a: string;
    readonly aColumn: string;
    readonly b: string;
    readonly bColumn: string;
    readonly shared: number;
  }[];
  readonly files: { readonly count: number; readonly byType: Readonly<Record<string, number>>; readonly inFolders: number };
  readonly destinations: readonly { readonly id: string; readonly name: string; readonly kind: string }[];
  /** G2g: drives a plan may file documents into (a person's own Google Drive or OneDrive). */
  readonly drives: readonly { readonly id: string; readonly name: string }[];
  readonly people: number;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export async function planBrief(ws: PlanWorkspace): Promise<PlanBrief> {
  const lists = new Set(ws.datasets.flatMap((d) => d.documents.filter((x) => LIST_FILE.test(x.filename)).map((x) => x.sourceId)));
  const files = candidateFiles(ws, lists, [], []);
  const datasets = [];
  for (const d of ws.datasets.slice(0, 12)) {
    const facts = columnFacts(d);
    const rows = recordsOf(d);
    const named =
      files.length > 0 && files.length <= 3000 ? await rankMatchColumns(rows.slice(0, 500), matchableColumns(facts), files) : [];
    datasets.push({
      id: d.id,
      name: d.label,
      records: rows.length,
      columns: facts.slice(0, 40).map((f) => ({
        header: f.header,
        shape: f.email >= 0.5 ? 'email' : f.date >= 0.6 ? 'date' : f.number >= 0.6 ? 'number' : f.dominant,
        filled: r2(f.filled),
        distinct: r2(f.distinct),
      })),
      filesNamedBy: named.slice(0, 4).map((x) => ({ header: x.column, records: x.matched })),
    });
  }
  const related = [];
  for (const a of ws.datasets.slice(0, 12))
    for (const b of ws.datasets.slice(0, 12)) {
      if (a.id >= b.id) continue;
      const r = relation(a, b);
      if (r !== undefined) related.push({ a: a.id, aColumn: r.record, b: b.id, bColumn: r.other, shared: r.matched });
    }
  const byType: Record<string, number> = {};
  for (const f of files) byType[f.extension] = (byType[f.extension] ?? 0) + 1;
  return {
    datasets,
    related,
    files: { count: files.length, byType, inFolders: files.filter((f) => (f.folder ?? '') !== '').length },
    destinations: (ws.destinations ?? []).map((d) => ({ id: d.id, name: d.name, kind: d.kind })),
    drives: (ws.drives ?? []).map((d) => ({ id: d.id, name: d.name })),
    people: (ws.members ?? []).length,
  };
}

/** A model's answer as a proposal; anything outside the catalogue is dropped and said. */
export function proposalFromModel(answer: string): { proposal?: PlanProposal; problems: string[] } {
  const problems: string[] = [];
  const body = answer.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  let o: unknown;
  try {
    o = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
  } catch {
    return { problems: ['the model’s answer is not JSON'] };
  }
  if (typeof o !== 'object' || o === null) return { problems: ['the model’s answer is not an object'] };
  const rec = o as Record<string, unknown>;
  const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : undefined);
  const strs = (v: unknown, max = 80) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.slice(0, max))
          .slice(0, 30)
      : [];
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : undefined);
  const steps: ProposedStep[] = [];
  for (const raw of Array.isArray(rec['steps']) ? rec['steps'].slice(0, 30) : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const s = raw as Record<string, unknown>;
    const op = s['op'];
    switch (op) {
      case 'records':
      case 'combine':
        if (str(s['dataset']) !== undefined) steps.push({ op, dataset: str(s['dataset'])! });
        break;
      case 'documents':
        steps.push({ op, words: strs(s['words']), extensions: strs(s['extensions']), onlyNew: s['onlyNew'] === true });
        break;
      case 'lookup': {
        const m = (s['match'] ?? {}) as Record<string, unknown>;
        if (str(s['dataset']) !== undefined && str(m['record']) !== undefined && str(m['other']) !== undefined)
          steps.push({
            op,
            dataset: str(s['dataset'])!,
            match: { record: str(m['record'])!, other: str(m['other'])! },
            columns: strs(s['columns']),
            ...(s['each'] === true ? { each: true } : {}),
          });
        break;
      }
      case 'filter': {
        const test = s['test'];
        if (str(s['column']) === undefined || !FILTER_TESTS.includes(test as FilterTest)) {
          problems.push(`a condition the catalogue does not have (${String(test)})`);
          break;
        }
        const raw2 = typeof s['value'] === 'number' ? s['value'] : str(s['value'], 120);
        const value =
          (test === 'above' || test === 'below') && typeof raw2 === 'string' && numberIn(raw2) !== undefined ? numberIn(raw2)! : raw2;
        const days = num(s['days']);
        steps.push({
          op,
          column: str(s['column'])!,
          test: test as FilterTest,
          ...(value !== undefined && value !== '' ? { value } : {}),
          ...(days !== undefined ? { days } : {}),
        });
        break;
      }
      case 'dedupe':
        steps.push({ op, columns: strs(s['columns']) });
        break;
      case 'compute':
        if (str(s['column']) !== undefined && COMPUTE_FNS.includes(s['fn'] as ComputeFn))
          steps.push({ op, column: str(s['column'], 60)!, fn: s['fn'] as ComputeFn, of: strs(s['of']) });
        else problems.push(`a calculation the catalogue does not have (${String(s['fn'])})`);
        break;
      case 'group': {
        const measures: Measure[] = [];
        for (const m of Array.isArray(s['measures']) ? s['measures'].slice(0, 8) : []) {
          if (typeof m !== 'object' || m === null) continue;
          const mm = m as Record<string, unknown>;
          if (!MEASURE_FNS.includes(mm['fn'] as MeasureFn)) continue;
          measures.push({
            fn: mm['fn'] as MeasureFn,
            ...(str(mm['column']) !== undefined ? { column: str(mm['column'])! } : {}),
            as: str(mm['as'], 60) ?? '',
          });
        }
        steps.push({ op, by: strs(s['by']), measures });
        break;
      }
      case 'sort': {
        const limit = num(s['limit']);
        if (str(s['column']) !== undefined)
          steps.push({ op, column: str(s['column'])!, descending: s['descending'] !== false, ...(limit !== undefined ? { limit } : {}) });
        break;
      }
      case 'match_files':
        steps.push({ op, columns: strs(s['columns']), words: strs(s['words']), extensions: strs(s['extensions']) });
        break;
      case 'check_files': {
        const kinds = (Array.isArray(s['kinds']) ? s['kinds'] : [])
          .map((k) =>
            typeof k === 'string'
              ? { label: k }
              : typeof k === 'object' && k !== null
                ? { label: str((k as Record<string, unknown>)['label'], 40) ?? '', words: strs((k as Record<string, unknown>)['words']) }
                : undefined,
          )
          .filter((k): k is { label: string; words?: string[] } => k !== undefined && k.label !== '');
        steps.push({ op, columns: strs(s['columns']), kinds });
        break;
      }
      case 'judge':
        if (!JUDGE_TASKS.includes(s['task'] as JudgeTask)) {
          problems.push(`a judgment the catalogue does not have (${String(s['task'])})`);
          break;
        }
        steps.push({
          op,
          task: s['task'] as JudgeTask,
          from: strs(s['from']),
          ...(typeof s['files'] === 'boolean' ? { files: s['files'] } : {}),
          into: strs(s['into'], 60),
          ...(Array.isArray(s['labels']) ? { labels: strs(s['labels'], 60) } : {}),
          ...(str(s['instruction'], 600) !== undefined ? { instruction: str(s['instruction'], 600)! } : {}),
        });
        break;
      case 'draft_messages':
        steps.push({
          op,
          to: str(s['to']) ?? '',
          subject: str(s['subject']) ?? '',
          body: str(s['body'], 5000) ?? '',
          ...(typeof s['attach'] === 'boolean' ? { attach: s['attach'] } : {}),
        });
        break;
      case 'approve':
      case 'send_messages':
        steps.push({ op });
        break;
      case 'wait':
      case 'follow_up': {
        const days = typeof s['days'] === 'number' ? s['days'] : Number.NaN;
        if (Number.isInteger(days) && days > 0) steps.push({ op, days, ...(s['working'] === true ? { working: true } : {}) });
        break;
      }
      case 'alert':
        steps.push({
          op,
          to: strs(s['recipients']).length > 0 ? strs(s['recipients']) : strs(s['to']).length > 0 ? strs(s['to']) : ['me'],
          ...(str(s['subject']) !== undefined ? { subject: str(s['subject'])! } : {}),
          ...(str(s['intro'], 1000) !== undefined ? { intro: str(s['intro'], 1000)! } : {}),
          columns: strs(s['columns']),
          onlyWhenFound: s['onlyWhenFound'] === true,
        });
        break;
      case 'call_destination':
        if (str(s['destination']) !== undefined)
          steps.push({
            op,
            destination: str(s['destination'])!,
            ...(str(s['event'], 64) !== undefined ? { event: str(s['event'], 64)! } : {}),
            fields: strs(s['fields']),
          });
        break;
      case 'file_documents':
        if (str(s['folder']) !== undefined)
          steps.push({ op, folder: str(s['folder'])!, ...(str(s['drive']) !== undefined ? { drive: str(s['drive'])! } : {}) });
        break;
      case 'report':
        steps.push({ op, columns: strs(s['columns']), ...(str(s['title']) !== undefined ? { title: str(s['title'])! } : {}) });
        break;
      case 'trigger': {
        const sch = (s['schedule'] ?? undefined) as Record<string, unknown> | undefined;
        const every = sch?.['every'];
        steps.push({
          op,
          ...(sch !== undefined && typeof every === 'string'
            ? {
                schedule: {
                  every: every as Schedule['every'],
                  ...(str(sch['at'], 5) !== undefined ? { at: str(sch['at'], 5)! } : {}),
                  ...(num(sch['weekday']) !== undefined ? { weekday: num(sch['weekday'])! } : {}),
                  ...(num(sch['day']) !== undefined ? { day: num(sch['day'])! } : {}),
                },
              }
            : {}),
          ...(s['onNew'] === true ? { onNew: true } : {}),
        });
        break;
      }
      default:
        problems.push(`a step the catalogue does not have (${String(op).slice(0, 40)})`);
    }
  }
  const notPossible: NotPossible[] = [];
  for (const raw of Array.isArray(rec['notPossible']) ? rec['notPossible'].slice(0, 8) : [])
    if (typeof raw === 'object' && raw !== null) {
      const x = raw as Record<string, unknown>;
      if (str(x['part']) !== undefined && str(x['needs']) !== undefined)
        notPossible.push({ part: str(x['part'], 120)!, needs: str(x['needs'], 240)! });
    }
  if (steps.length === 0 && notPossible.length === 0) problems.push('the model proposed no step');
  const name = str(rec['name'], 80);
  return { proposal: { origin: 'model', ...(name !== undefined ? { name } : {}), steps, notPossible }, problems };
}
