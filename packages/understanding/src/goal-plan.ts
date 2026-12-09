/**
 * Goal planning (ADR 0089): from a business goal to a workflow made of the steps XO runs itself.
 *
 * A goal is read into a proposal: an ordered list of steps from a closed catalogue. The goal's own words make one proposal; a
 * model, when the workspace allows one, may make another. A proposal has no authority. Binding checks every step against the
 * workspace's documents, measures what it would do today, and keeps only what the documents support:
 *
 *   records         the records of one dataset (a list in the workspace's documents), read again at every run
 *   lookup          columns brought in from a second dataset, matched on a column the two share
 *   filter          keep the records that meet a condition the goal states (a value, an amount, a date, a missing value)
 *   match_files     each record's own files: a file belongs to a record when its name, folder or text holds the record's value
 *   draft_messages  one email per address, its wording from the plan with each record's values put in, its files attached
 *   approve         a person approves exactly what would be sent (added before every send, whatever the goal says)
 *   send_messages   send exactly the approved emails, to the addresses in the records, never twice
 *   report          a table of the records, their files and addresses, kept with every run
 *
 * Anything else the goal asks for is named as not possible, with what it would take. Nothing here sends, writes or decides: it
 * proposes, measures and executes over data the caller supplies. No domain words: the domain comes in with the documents.
 */
import type { Dataset } from './construct.js';
import { dateOrderOf, dayNumber, type DateOrder } from './ledger-construct.js';
import { layoutSimilarity } from './layout.js';
import { overlapOf } from './relate.js';
import { headerKey } from './text.js';

// ---------------------------------------------------------------------------------------------------------------------------
// What the planner sees

export interface PlanFile {
  readonly sourceId: string;
  readonly name: string;
  /** The folder the file came from, relative (a connected folder, or a folder a person uploaded), when known. */
  readonly folder?: string;
  readonly extension: string;
  readonly sha256: string;
  readonly size: number;
  readonly mediaType: string;
}

export interface PlanWorkspace {
  readonly datasets: readonly Dataset[];
  readonly files: readonly PlanFile[];
  /** A file's text, for matching by what a file says when its name and folder do not settle it. */
  readonly textOf?: (sourceId: string) => Promise<string | undefined>;
}

export type FilterTest =
  'empty' | 'not_empty' | 'equals' | 'not_equals' | 'contains' | 'above' | 'below' | 'date_past' | 'date_within' | 'date_older_than';
export const FILTER_TESTS: readonly FilterTest[] = [
  'empty',
  'not_empty',
  'equals',
  'not_equals',
  'contains',
  'above',
  'below',
  'date_past',
  'date_within',
  'date_older_than',
];

export type ProposedStep =
  | { readonly op: 'records'; readonly dataset: string }
  | {
      readonly op: 'lookup';
      readonly dataset: string;
      readonly match: { readonly record: string; readonly other: string };
      readonly columns: readonly string[];
    }
  | {
      readonly op: 'filter';
      readonly column: string;
      readonly test: FilterTest;
      readonly value?: string | number;
      readonly days?: number;
    }
  | {
      readonly op: 'match_files';
      readonly columns?: readonly string[];
      readonly words?: readonly string[];
      readonly extensions?: readonly string[];
    }
  | {
      readonly op: 'draft_messages';
      readonly to: string;
      readonly subject: string;
      readonly body: string;
      readonly attach?: boolean;
    }
  | { readonly op: 'approve' }
  | { readonly op: 'send_messages' }
  | { readonly op: 'report'; readonly columns?: readonly string[]; readonly title?: string };

export const STEP_OPS = ['records', 'lookup', 'filter', 'match_files', 'draft_messages', 'approve', 'send_messages', 'report'] as const;

export interface NotPossible {
  /** The goal's words. */
  readonly part: string;
  /** What it would take. */
  readonly needs: string;
}

export interface PlanProposal {
  readonly origin: 'goal' | 'model';
  readonly name?: string;
  readonly steps: readonly ProposedStep[];
  readonly notPossible: readonly NotPossible[];
}

export interface PlanFilter {
  readonly column: string;
  readonly test: FilterTest;
  readonly value?: string | number;
  readonly days?: number;
}

/** A plan bound to the workspace's documents: data, pinned by digest when approved, executed again at every run. */
export interface BoundPlan {
  readonly version: 'xo.goal-plan.v1';
  readonly name: string;
  readonly records: { readonly label: string; readonly layout: readonly string[] };
  readonly lookups: readonly {
    readonly label: string;
    readonly layout: readonly string[];
    readonly match: { readonly record: string; readonly other: string };
    readonly columns: readonly string[];
  }[];
  readonly filters: readonly PlanFilter[];
  readonly files?: {
    readonly columns: readonly string[];
    readonly words: readonly string[];
    readonly extensions: readonly string[];
    readonly byText: boolean;
  };
  readonly message?: {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly attach: boolean;
    readonly send: boolean;
  };
  readonly report?: { readonly columns: readonly string[]; readonly title: string };
}

export interface PlanAttachment {
  readonly sourceId: string;
  readonly name: string;
  readonly sha256: string;
  readonly mediaType: string;
  readonly size: number;
}

export interface PlanMessage {
  /** Records (by position in the batch) this message is for. */
  readonly records: readonly number[];
  /** The record's label, for people. */
  readonly label: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly body: string;
  readonly attachments: readonly PlanAttachment[];
}

export interface PlanItem {
  readonly values: Readonly<Record<string, string>>;
  readonly label: string;
  readonly files: readonly PlanAttachment[];
  /** How its files were found: by name or folder, or by what a file says. */
  readonly foundBy?: 'name' | 'text';
  readonly to: readonly string[];
}

export interface PlanBatch {
  /** Records read before the filters. */
  readonly read: number;
  readonly items: readonly PlanItem[];
  readonly lookupMissed: number;
  readonly files?: {
    readonly candidates: number;
    readonly withOne: number;
    readonly withSeveral: number;
    readonly withNone: number;
    readonly byText: number;
    /** Files that fit more than one record equally: attached to none. */
    readonly ambiguous: readonly string[];
  };
  readonly messages: readonly PlanMessage[];
  readonly notDrafted: readonly { readonly label: string; readonly why: string }[];
  /** Addresses that more than one record shares (their records go in one email). */
  readonly sharedAddresses: number;
}

// ---------------------------------------------------------------------------------------------------------------------------
// Columns and records

export interface ColumnFact {
  readonly header: string;
  readonly key: string;
  readonly dominant: string;
  readonly distinct: number;
  readonly filled: number;
  /** Share of filled cells holding an email address. */
  readonly email: number;
  /** Share of filled cells that read as a date. */
  readonly date: number;
  /** Share of filled cells that read as a number. */
  readonly number: number;
}

/** A cell as a number, or undefined: currency signs, grouping commas and a trailing Cr/Dr are allowed, nothing else. */
export function numberIn(v: string): number | undefined {
  let s = v
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/^(?:[$€£¥₹]|rs\.?|inr|usd|eur|gbp)\s*/, '')
    .replace(/\s*(?:cr|dr)$/, '');
  const neg = /^\(.*\)$/.test(s) || s.startsWith('-');
  s = s
    .replace(/^[(+-]|\)$/g, '')
    .replace(/,/g, '')
    .trim();
  if (!/^\d+(?:\.\d+)?$/.test(s)) return undefined;
  return (neg ? -1 : 1) * Number(s);
}

const EMAIL = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]{2,}$/;
/** The email addresses in a cell (a cell may hold several, separated by commas, semicolons or spaces). */
export const addressesIn = (cell: string): string[] =>
  cell
    .split(/[,;\s]+/)
    .map((x) =>
      x
        .trim()
        .replace(/^mailto:/i, '')
        .replace(/^<|>$/g, ''),
    )
    .filter((x) => EMAIL.test(x));

export function columnFacts(d: Dataset): ColumnFact[] {
  return d.profile.columns.map((c) => {
    const vals = (d.values[c.key] ?? []).map((v) => v.value).filter((v) => v !== '');
    const n = Math.max(1, vals.length);
    const order = dateOrderOf(vals).order;
    return {
      header: c.header,
      key: c.key,
      dominant: c.dominant,
      distinct: c.distinct,
      filled: c.filled,
      email: vals.filter((v) => addressesIn(v).length > 0).length / n,
      date: vals.filter((v) => dayNumber(v, order) !== undefined).length / n,
      number: vals.filter((v) => numberIn(v) !== undefined).length / n,
    };
  });
}

/** One dataset's records, each as header (as written) to value. */
export function recordsOf(d: Dataset): Record<string, string>[] {
  const cols = d.profile.columns;
  const n = Math.max(0, ...cols.map((c) => (d.values[c.key] ?? []).length));
  const out: Record<string, string>[] = [];
  for (let i = 0; i < n; i++) {
    const r: Record<string, string> = {};
    for (const c of cols) r[c.header] = (d.values[c.key]?.[i]?.value ?? '').trim();
    out.push(r);
  }
  return out;
}

const same = (a: string, b: string) => headerKey(a) === headerKey(b);
const findHeader = (headers: readonly string[], h: string): string | undefined => headers.find((x) => same(x, h));
const NAMEISH = /\bname\b/i;

/** The column that names a record for people: a header that says name, else the first text column whose values differ. */
function labelColumn(facts: readonly ColumnFact[]): string | undefined {
  const text = facts.filter((f) => f.dominant === 'text' && f.email < 0.5);
  return (
    text.find((f) => NAMEISH.test(f.header) && f.distinct >= 0.3)?.header ??
    text.find((f) => f.distinct >= 0.5)?.header ??
    facts.find((f) => f.dominant === 'identifier')?.header ??
    facts[0]?.header
  );
}

// ---------------------------------------------------------------------------------------------------------------------------
// Words

const STOP = new Set(
  'the a an and or of to for in on at by with from into their them they our your my me us each every all any own new this that these those it its is are be as per who whose which when where what one ones please also then send email mail share make sure get have has will would should can could just only'.split(
    ' ',
  ),
);
const singular = (w: string) =>
  w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;
export const wordsOfGoal = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(singular);
const tokens = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
const compact = (s: string): string =>
  s
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

// ---------------------------------------------------------------------------------------------------------------------------
// Matching records to files

interface FileView {
  readonly file: PlanFile;
  readonly tokens: ReadonlySet<string>;
  readonly compact: string;
}

const stripExt = (n: string) => n.replace(/\.[a-z0-9]{1,5}$/i, '');
const fileView = (f: PlanFile): FileView => {
  const hay = `${f.folder ?? ''} ${stripExt(f.name)}`;
  return { file: f, tokens: new Set(tokens(hay)), compact: compact(hay) };
};

/** How specifically a value names a file (0: not at all): every word of the value is in the name or folder, or its letters and digits are. */
function nameScore(value: string, f: FileView): number {
  const vt = tokens(value).filter((t) => t.length >= 2 || /\d/.test(t));
  const c = compact(value);
  if (c.length < 3) return 0;
  if (vt.length > 0 && vt.every((t) => f.tokens.has(t))) return vt.join('').length;
  if (c.length >= 5 && f.compact.includes(c)) return c.length;
  return 0;
}

/** How specifically a value appears in a file's text (as a phrase, or an identifier's letters and digits). */
function textScore(value: string, text: { phrase: string; compact: string }): number {
  const vt = tokens(value).filter((t) => t.length >= 2 || /\d/.test(t));
  const c = compact(value);
  if (c.length < 4 || vt.length === 0) return 0;
  if (text.phrase.includes(` ${vt.join(' ')} `)) return c.length;
  if (/\d/.test(c) && c.length >= 6 && text.compact.includes(c)) return c.length;
  return 0;
}

interface Assignment {
  readonly files: Map<number, PlanFile[]>;
  readonly foundBy: Map<number, 'name' | 'text'>;
  readonly ambiguous: PlanFile[];
}

/**
 * The other way round, weaker: every distinctive word of a file's name is in the record's value ("Shah Raj.pdf" for "Raj Kumar
 * Shah"). Words most files share (a folder's name, the kind of document, a year) do not count, and at least two must remain.
 */
function reverseScore(value: string, f: FileView, common: ReadonlySet<string>): number {
  const own = [...f.tokens].filter((t) => !common.has(t) && (t.length >= 2 || /\d/.test(t)));
  if (own.length < 2) return 0;
  const vt = new Set(tokens(value));
  return own.every((t) => vt.has(t)) ? own.join('').length / 2 : 0;
}

/** Words that a fifth or more of the files share (at least three files): they say what kind of file it is, not whose. */
function commonWords(files: readonly FileView[]): Set<string> {
  const df = new Map<string, number>();
  for (const f of files) for (const t of f.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  const limit = Math.max(3, files.length / 5);
  return new Set([...df].filter(([, k]) => k >= limit).map(([t]) => t));
}

/** Each file goes to the one record whose value names it most specifically; a file two records fit equally goes to neither. */
function assignByName(values: readonly (readonly string[])[], files: readonly FileView[], taken: Set<string>): Assignment {
  const out: Assignment = { files: new Map(), foundBy: new Map(), ambiguous: [] };
  const common = commonWords(files);
  for (const f of files) {
    if (taken.has(f.file.sourceId)) continue;
    let best = 0;
    let who: number[] = [];
    values.forEach((vs, i) => {
      const s = Math.max(0, ...vs.map((v) => (v === '' ? 0 : nameScore(v, f) || reverseScore(v, f, common))));
      if (s === 0) return;
      if (s > best) [best, who] = [s, [i]];
      else if (s === best) who.push(i);
    });
    if (who.length === 1) {
      const list = out.files.get(who[0]!) ?? [];
      list.push(f.file);
      out.files.set(who[0]!, list);
      out.foundBy.set(who[0]!, 'name');
      taken.add(f.file.sourceId);
    } else if (who.length > 1) out.ambiguous.push(f.file);
  }
  return out;
}

export interface FileMatch {
  readonly columns: readonly string[];
  readonly perRecord: ReadonlyMap<number, readonly PlanFile[]>;
  readonly foundBy: ReadonlyMap<number, 'name' | 'text'>;
  readonly ambiguous: readonly PlanFile[];
  readonly candidates: number;
  readonly byText: number;
}

/** Files a plan may attach: not the plan's own lists, not emails, of the file types the goal names when it names any. */
export function candidateFiles(
  ws: PlanWorkspace,
  exclude: ReadonlySet<string>,
  _words: readonly string[],
  extensions: readonly string[],
): PlanFile[] {
  let files = ws.files.filter((f) => !exclude.has(f.sourceId) && f.extension !== '.eml');
  if (extensions.length > 0) {
    const narrowed = files.filter((f) => extensions.includes(f.extension.toLowerCase()));
    if (narrowed.length > 0) files = narrowed;
  }
  return files;
}

const hasWord = (tokensOf: readonly string[], words: readonly string[]) => {
  const t = tokensOf.map(singular);
  return words.some((w) => t.some((x) => x === w || (w.length >= 4 && x.startsWith(w))));
};

/** Columns whose values might name a file: identifiers, codes and text that tell records apart. */
export function matchableColumns(facts: readonly ColumnFact[]): string[] {
  return facts
    .filter((f) => f.email < 0.5 && f.date < 0.5 && f.distinct >= 0.5 && f.filled >= 0.5)
    .filter((f) => f.dominant === 'identifier' || f.dominant === 'code' || f.dominant === 'text' || f.dominant === 'integer')
    .map((f) => f.header);
}

/**
 * Matches records to files: by name and folder first, column by column in the order given (the next column only for records the
 * one before left without a file); then, when allowed, by what the files left over say.
 */
export async function matchFiles(
  records: readonly Readonly<Record<string, string>>[],
  columns: readonly string[],
  files: readonly PlanFile[],
  textOf?: (sourceId: string) => Promise<string | undefined>,
  words: readonly string[] = [],
): Promise<FileMatch> {
  // the kind of file the goal names ("their own X"): by name and folder when any file is named so, else by what a file says
  const all = files.map(fileView);
  const named = words.length > 0 ? all.filter((v) => hasWord([...v.tokens], words)) : all;
  const views = named.length > 0 ? named : all;
  const taken = new Set<string>();
  const perRecord = new Map<number, PlanFile[]>();
  const foundBy = new Map<number, 'name' | 'text'>();
  const ambiguous = new Map<string, PlanFile>();
  const used: string[] = [];
  for (const col of columns) {
    const open = records.map((r, i) => (perRecord.has(i) ? [] : [r[col] ?? '']));
    const a = assignByName(open, views, taken);
    if (a.files.size > 0) used.push(col);
    for (const [i, fs] of a.files) {
      perRecord.set(i, fs);
      foundBy.set(i, 'name');
    }
    for (const f of a.ambiguous) ambiguous.set(f.sourceId, f);
  }
  let byText = 0;
  if (textOf !== undefined && perRecord.size < records.length) {
    const vals = records.map((r) => columns.map((c) => r[c] ?? '').filter((v) => v !== ''));
    for (const v of all) {
      if (taken.has(v.file.sourceId) || ambiguous.has(v.file.sourceId)) continue;
      const raw = await textOf(v.file.sourceId);
      if (raw === undefined || raw.trim() === '') continue;
      const t = raw.slice(0, 60_000);
      // a file not named as the kind of file the goal asks for is used only when its text says it is one
      if (words.length > 0 && named.length > 0 && !views.includes(v) && !hasWord(tokens(t.slice(0, 4000)), words)) continue;
      const text = { phrase: ` ${tokens(t).join(' ')} `, compact: compact(t) };
      let best = 0;
      let who: number[] = [];
      vals.forEach((vs, i) => {
        const s = Math.max(0, ...vs.map((x) => textScore(x, text)));
        if (s === 0) return;
        if (s > best) [best, who] = [s, [i]];
        else if (s === best) who.push(i);
      });
      if (who.length !== 1) {
        if (who.length > 1) ambiguous.set(v.file.sourceId, v.file);
        continue;
      }
      const i = who[0]!;
      perRecord.set(i, [...(perRecord.get(i) ?? []), v.file]);
      if (!foundBy.has(i)) {
        foundBy.set(i, 'text');
        byText++;
      }
      taken.add(v.file.sourceId);
    }
  }
  return {
    columns: used.length > 0 ? used : [...columns],
    perRecord,
    foundBy,
    ambiguous: [...ambiguous.values()],
    candidates: files.length,
    byText,
  };
}

/** Tries each matchable column on its own and orders them by how many records they give a file (names and folders only). */
export async function rankMatchColumns(
  records: readonly Readonly<Record<string, string>>[],
  columns: readonly string[],
  files: readonly PlanFile[],
  words: readonly string[] = [],
): Promise<{ readonly column: string; readonly matched: number }[]> {
  const out: { column: string; matched: number }[] = [];
  for (const c of columns) {
    const m = await matchFiles(records, [c], files, undefined, words);
    out.push({ column: c, matched: m.perRecord.size });
  }
  return out.filter((x) => x.matched > 0).sort((a, b) => b.matched - a.matched);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Reading a goal (no model)

const MESSAGE_VERB =
  /\b(?:send|sends|sending|e-?mail\w*|mail|share|forward|distribute|deliver|notify|remind\w*|inform|tell|write\s+to|message)\b/i;
const SEND_VERB = /\b(?:send|sends|sending|e-?mail\w*|mail|share|forward|distribute|deliver|notify|remind\w*|inform|tell|message)\b/i;
const DRAFT_ONLY = /\b(?:draft|prepare|write)\b/i;
const TO_ME =
  /\b(?:send|e-?mail|mail|give|share|forward)\s+(?:it|them|this|that|the\s+\w+(?:\s+\w+)?|a\s+\w+)?\s*(?:to\s+)?(?:me|us)\b|\b(?:let\s+me\s+know|tell\s+me|show\s+me|give\s+me)\b/i;
const TO_RECORDS = /\b(?:each|every|everyone|everybody|all\s+(?:the\s+|our\s+)?\w+|their|them)\b/i;
const FILE_WORDS = /\b(?:files?|documents?|attachments?|attach\w*|pdfs?|cop(?:y|ies)|scans?|papers?)\b/i;
const REPORT =
  /\b(?:give|send|show|e-?mail|make|prepare|create|build|export|produce|keep)\s+(?:me\s+|us\s+)?(?:a\s+|an\s+|the\s+)?(?:\w+\s+)?(?:list|report|summary|spreadsheet|table)\b|\b(?:list|export|summari[sz]e)\s+(?:the|all|every|each|which|who|our)\b|\bwhich\b|\b(?:let\s+me\s+know|tell\s+me|show\s+me)\b/i;
const APPROVE = /\b(?:approv\w*|sign[- ]?off|signs?\s+off|let\s+me\s+(?:see|check|review)|check\s+with\s+me|review\w*)\b/i;
const EACH = /\b(?:each|every|all(?:\s+the|\s+our)?)\s+([\p{L}]+)/iu;
const GENERIC_FILE = new Set(['file', 'document', 'attachment', 'copy', 'own', 'pdf', 'scan', 'paper', 'latest', 'current', 'relevant']);

/** What XO does not do, and what it would take: said when a goal asks for it. */
const NOT_POSSIBLE: readonly [RegExp, string][] = [
  [
    /\b(?:pay|pays|paying|payout|transfer|refund\w*|charge|disburse\w*)\b/i,
    'making payments needs a connection to a payment system; XO does not move money',
  ],
  [/\b(?:sms|text\s+message|whatsapp|texts?\s+them)\b/i, 'text messages need a messaging connection; XO sends email only'],
  [/\b(?:call|phone|ring)\s+(?:each|every|them|the|our)\b/i, 'phone calls are made by people; XO can list who to call'],
  [/\b(?:print|post\s+(?:a\s+)?letters?|courier)\b/i, 'printing and post are done by people; XO can list what to print'],
  [/\b(?:sign|signature|e-?sign)\w*\b/i, 'collecting signatures needs a signing service connection'],
  [
    /\b(?:update|enter|upload|book|create)\s+(?:it\s+|them\s+)?(?:in|into|on|to)\s+(?:the\s+|our\s+)?(?!xo\b)[a-z]+/i,
    'changing records in another system needs a connection to that system',
  ],
];

interface Scope {
  readonly headers: readonly string[];
  readonly facts: readonly ColumnFact[];
}

function scopeOf(ws: PlanWorkspace, recordsId: string, lookups: readonly { dataset: string; columns: readonly string[] }[]): Scope {
  const d = ws.datasets.find((x) => x.id === recordsId)!;
  const facts = [...columnFacts(d)];
  for (const l of lookups) {
    const o = ws.datasets.find((x) => x.id === l.dataset);
    if (o === undefined) continue;
    for (const f of columnFacts(o))
      if (l.columns.some((c) => same(c, f.header)) && !facts.some((x) => same(x.header, f.header))) facts.push(f);
  }
  return { headers: facts.map((f) => f.header), facts };
}

const emailColumn = (facts: readonly ColumnFact[]) =>
  [...facts].filter((f) => f.email >= 0.5).sort((a, b) => b.email - a.email || b.filled - a.filled)[0];

/** The pair of columns two datasets share most (exact identifiers after normalising), when they share enough to join. */
function relation(source: Dataset, o: Dataset): { record: string; other: string; matched: number } | undefined {
  let best: { record: string; other: string; matched: number } | undefined;
  const plain = (f: ColumnFact) => f.email < 0.5 && f.date < 0.5;
  const of = columnFacts(o).filter(plain);
  for (const a of columnFacts(source).filter(plain))
    for (const b of of) {
      const p = overlapOf(
        (source.values[a.key] ?? []).map((v) => v.value),
        (o.values[b.key] ?? []).map((v) => v.value),
      );
      if (p.matched >= 2 && p.overlap >= 0.5 && (best === undefined || p.matched > best.matched))
        best = { record: a.header, other: b.header, matched: p.matched };
    }
  return best;
}

/** The best way to bring an email column in from another dataset: the pair of columns the two share most. */
function lookupForEmail(
  ws: PlanWorkspace,
  source: Dataset,
): { dataset: Dataset; record: string; other: string; email: string; matched: number } | undefined {
  let best: { dataset: Dataset; record: string; other: string; email: string; matched: number } | undefined;
  for (const o of ws.datasets) {
    if (o.id === source.id) continue;
    const em = emailColumn(columnFacts(o));
    if (em === undefined) continue;
    const r = relation(source, o);
    if (r !== undefined && (best === undefined || r.matched > best.matched)) best = { dataset: o, ...r, email: em.header };
  }
  return best;
}

function datasetWords(d: Dataset): string[] {
  return wordsOfGoal(`${d.label} ${d.profile.columns.map((c) => c.header).join(' ')}`);
}

/** The noun a goal says each record gets ("their own X", "send each … their X"), for scoping files and wording. */
export function thingAsked(goal: string): string | undefined {
  const m =
    /\btheir\s+(?:own\s+)?(?:latest\s+|current\s+|new\s+)?([\p{L}][\p{L}\p{N} -]{1,40}?)(?=\s+(?:by|via|through|as|from|in|with|to|and|then|once|after|before|when|if)\b|[,.;:!?]|$)/iu.exec(
      goal,
    );
  return m?.[1]?.trim();
}

/** The column the goal's words name best, among those that pass a test. */
function namedColumn(goal: string, facts: readonly ColumnFact[], ok: (f: ColumnFact) => boolean): ColumnFact | undefined {
  const g = new Set(wordsOfGoal(goal));
  return [...facts]
    .filter(ok)
    .map((f) => ({ f, n: wordsOfGoal(f.header).filter((w) => g.has(w)).length }))
    .sort((a, b) => b.n - a.n)[0]?.f;
}

const NUMBER = String.raw`(?:rs\.?|inr|usd|eur|gbp|[$€£₹])?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|crore|crores|m|million)?`;
const scale = (n: string, unit: string | undefined): number => {
  const x = Number(n.replace(/,/g, ''));
  const u = (unit ?? '').toLowerCase();
  return u === 'k' || u === 'thousand'
    ? x * 1_000
    : u.startsWith('lakh')
      ? x * 100_000
      : u.startsWith('crore')
        ? x * 10_000_000
        : u === 'm' || u === 'million'
          ? x * 1_000_000
          : x;
};

/** The conditions a goal states, bound to the columns they speak of. */
function filtersIn(goal: string, facts: readonly ColumnFact[]): PlanFilter[] {
  const out: PlanFilter[] = [];
  const numbers = (f: ColumnFact) => f.number >= 0.6 && f.date < 0.5;
  const dates = (f: ColumnFact) => f.date >= 0.6;
  let m: RegExpExecArray | null;
  if ((m = new RegExp(String.raw`\b(?:over|above|more\s+than|greater\s+than|exceeding|at\s+least)\s+${NUMBER}`, 'i').exec(goal)) !== null) {
    const c = namedColumn(goal, facts, numbers);
    if (c !== undefined) out.push({ column: c.header, test: 'above', value: scale(m[1]!, m[2]) });
  }
  if ((m = new RegExp(String.raw`\b(?:under|below|less\s+than|up\s+to|at\s+most)\s+${NUMBER}`, 'i').exec(goal)) !== null) {
    const c = namedColumn(goal, facts, numbers);
    if (c !== undefined) out.push({ column: c.header, test: 'below', value: scale(m[1]!, m[2]) });
  }
  if ((m = /\b(?:within|in\s+the\s+next|next|in)\s+(\d{1,3})\s+days?\b/i.exec(goal)) !== null) {
    const c = namedColumn(goal, facts, dates);
    if (c !== undefined) out.push({ column: c.header, test: 'date_within', days: Number(m[1]) });
  } else if ((m = /\b(?:older\s+than|more\s+than|over)\s+(\d{1,4})\s+days?\s+(?:old|ago|past)\b/i.exec(goal)) !== null) {
    const c = namedColumn(goal, facts, dates);
    if (c !== undefined) out.push({ column: c.header, test: 'date_older_than', days: Number(m[1]) });
  } else if (/\b(?:overdue|past\s+due|expired|lapsed|ended|elapsed|missed)\b/i.test(goal)) {
    const c = namedColumn(goal, facts, dates);
    if (c !== undefined) out.push({ column: c.header, test: 'date_past' });
  }
  // "without a X", "missing X", "no X", "X is blank": the record has no value in the column X names
  const missing =
    /\b(?:without(?:\s+an?)?|missing|with\s+no|no|lacking)\s+([\p{L}][\p{L}\p{N} ]{1,30}?)(?=[,.;:!?]|\s+(?:and|or|then|to|by|from|in|on|yet)\b|$)/iu.exec(
      goal,
    );
  if (missing !== null) {
    const ws = new Set(wordsOfGoal(missing[1]!));
    const c = facts
      .map((f) => ({ f, n: wordsOfGoal(f.header).filter((w) => ws.has(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)[0]?.f;
    if (c !== undefined) out.push({ column: c.header, test: 'empty' });
  }
  return out;
}

/** A proposal read from the goal's own words, using the documents to name the lists and columns. */
export function readGoal(goal: string, ws: PlanWorkspace): PlanProposal {
  const notPossible: NotPossible[] = [];
  for (const [re, needs] of NOT_POSSIBLE) {
    const m = re.exec(goal);
    if (m !== null) notPossible.push({ part: clauseAround(goal, m.index), needs });
  }
  const toMe = TO_ME.test(goal);
  const messageToRecords = MESSAGE_VERB.test(goal.replace(TO_ME, ' ')) && (TO_RECORDS.test(goal) || !toMe);
  const wantsReport = REPORT.test(goal) || toMe;
  const thing = thingAsked(goal);
  const goalWords = new Set(wordsOfGoal(goal));
  const each = EACH.exec(goal)?.[1];
  const eachWord = each !== undefined ? wordsOfGoal(each)[0] : undefined;
  // the list the work is about: its words and headers shared with the goal; one with addresses when the work sends to records
  const ranked = [...ws.datasets]
    .map((d) => {
      const facts = columnFacts(d);
      const own = emailColumn(facts) !== undefined;
      const via = !own && messageToRecords ? lookupForEmail(ws, d) : undefined;
      const words = new Set(datasetWords(d).filter((w) => goalWords.has(w))).size;
      // the list the goal's "each …" names, by the words of its documents' names
      const named = eachWord !== undefined && wordsOfGoal(d.label).includes(eachWord) ? 5 : 0;
      const records = d.documents.reduce((n, x) => n + x.records, 0);
      return { d, facts, own, via, score: (messageToRecords ? (own ? 6 : via !== undefined ? 4 : 0) : 0) + words * 2 + named, records };
    })
    .sort((a, b) => b.score - a.score || b.records - a.records);
  const top = ranked[0];
  if (top === undefined) return { origin: 'goal', steps: [], notPossible };
  const steps: ProposedStep[] = [{ op: 'records', dataset: top.d.id }];
  if (top.via !== undefined)
    steps.push({
      op: 'lookup',
      dataset: top.via.dataset.id,
      match: { record: top.via.record, other: top.via.other },
      columns: [top.via.email],
    });
  const scope = [
    ...top.facts,
    ...(top.via !== undefined ? columnFacts(top.via.dataset).filter((f) => same(f.header, top.via!.email)) : []),
  ];
  let conditions = filtersIn(goal, scope);
  if (conditions.length === 0) {
    // the condition may be about a column another list holds: bring that column in, matched on the columns the two share
    for (const o of ws.datasets) {
      if (o.id === top.d.id) continue;
      const of = columnFacts(o).filter((f) => !scope.some((x) => same(x.header, f.header)));
      const fs = filtersIn(goal, of);
      const r = fs.length > 0 ? relation(top.d, o) : undefined;
      if (r === undefined) continue;
      const lk = steps.find((x): x is Extract<ProposedStep, { op: 'lookup' }> => x.op === 'lookup' && x.dataset === o.id);
      const cols = [...new Set(fs.map((f) => f.column))];
      if (lk !== undefined) steps[steps.indexOf(lk)] = { ...lk, columns: [...lk.columns, ...cols] };
      else steps.push({ op: 'lookup', dataset: o.id, match: { record: r.record, other: r.other }, columns: cols });
      scope.push(...of.filter((f) => cols.includes(f.header)));
      conditions = fs;
      break;
    }
  }
  for (const f of conditions) steps.push({ op: 'filter', ...f });
  const thingIsColumn = thing !== undefined && scope.some((f) => wordsOfGoal(f.header).some((w) => wordsOfGoal(thing).includes(w)));
  const wantsFiles = FILE_WORDS.test(goal) || (thing !== undefined && !thingIsColumn && messageToRecords);
  if (wantsFiles) {
    const words = thing !== undefined ? wordsOfGoal(thing).filter((w) => !GENERIC_FILE.has(w)) : [];
    const ext = /\bpdfs?\b/i.test(goal) ? ['.pdf'] : [];
    steps.push({ op: 'match_files', words, extensions: ext });
  }
  if (messageToRecords) {
    const facts = scope;
    const to = emailColumn(facts)?.header ?? '';
    const name = labelColumn(top.facts);
    const thingWords = thing !== undefined && !thingIsColumn ? thing : wantsFiles ? 'documents' : undefined;
    const subject = thingWords !== undefined ? `Your ${thingWords}` : `A message about ${top.d.label.toLowerCase()}`;
    const filters = steps.filter((s): s is Extract<ProposedStep, { op: 'filter' }> => s.op === 'filter' && s.test !== 'empty');
    const lines = [
      name !== undefined ? `Hello {${name}},` : 'Hello,',
      '',
      wantsFiles
        ? `Please find attached your ${thingWords ?? 'documents'}.`
        : filters.length > 0
          ? filters.map((f) => `${f.column}: {${f.column}}`).join('\n')
          : `This is about ${top.d.label.toLowerCase()}.`,
      '',
      'Kind regards',
    ];
    steps.push({ op: 'draft_messages', to, subject, body: lines.join('\n'), attach: wantsFiles });
    const sends = SEND_VERB.test(goal.replace(TO_ME, ' ')) && !(DRAFT_ONLY.test(goal) && !/\bsend\b/i.test(goal));
    if (sends) {
      // an approval comes before every send in any case; the proposal says so only when the goal asked for one
      if (APPROVE.test(goal)) steps.push({ op: 'approve' });
      steps.push({ op: 'send_messages' });
    }
  }
  if (wantsReport || !messageToRecords) steps.push({ op: 'report' });
  return { origin: 'goal', steps, notPossible };
}

function clauseAround(goal: string, at: number): string {
  const start = Math.max(0, ...[',', ';', '.', ' and ', ' then '].map((s) => goal.lastIndexOf(s, at)).map((i) => (i < 0 ? 0 : i + 1)));
  const ends = [',', ';', '.', ' and ', ' then '].map((s) => goal.indexOf(s, at)).filter((i) => i >= 0);
  return goal
    .slice(start, ends.length > 0 ? Math.min(...ends) : goal.length)
    .trim()
    .slice(0, 120);
}

// ---------------------------------------------------------------------------------------------------------------------------
// Binding: every step checked against the documents, and measured

export interface BindResult {
  readonly plan: BoundPlan;
  /** The plan in plain words, step by step. */
  readonly steps: readonly string[];
  /** What it rests on, measured on today's documents. */
  readonly evidence: readonly string[];
  /** What a person must check before using it. */
  readonly warnings: readonly string[];
  /** What the goal asks that XO did not build, and what it would take. */
  readonly notBuilt: readonly string[];
  /** Parts of the proposal the documents do not support (dropped). */
  readonly dropped: readonly string[];
  readonly batch: PlanBatch;
}

export type BindOutcome =
  | ({ readonly outcome: 'composed' } & BindResult)
  | { readonly outcome: 'gap'; readonly why: string; readonly next: string; readonly dropped: readonly string[] };

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const has = (k: number) => (k === 1 ? 'has' : 'have');

/** Binds a proposal to the workspace and measures what it would do today. */
export async function bindPlan(p: PlanProposal, ws: PlanWorkspace, goal: string, today: string): Promise<BindOutcome> {
  const dropped: string[] = [];
  const rec = p.steps.find((s): s is Extract<ProposedStep, { op: 'records' }> => s.op === 'records');
  const source = rec !== undefined ? ws.datasets.find((d) => d.id === rec.dataset || same(d.label, rec.dataset)) : undefined;
  if (source === undefined) {
    if (rec !== undefined) dropped.push(`the list “${rec.dataset}”, which is not among the workspace’s documents`);
    return {
      outcome: 'gap',
      why:
        ws.datasets.length === 0
          ? 'the workspace has no list of records in its documents (a spreadsheet, a CSV or a table)'
          : 'no list in the documents fits the goal',
      next: 'Upload the list the work is about (for example a spreadsheet with one row per person or item), then ask again.',
      dropped,
    };
  }
  // lookups
  const lookups: { dataset: Dataset; match: { record: string; other: string }; columns: string[]; matched: number }[] = [];
  for (const s of p.steps) {
    if (s.op !== 'lookup') continue;
    const o = ws.datasets.find((d) => (d.id === s.dataset || same(d.label, s.dataset)) && d.id !== source.id);
    const rh = findHeader(
      source.profile.columns.map((c) => c.header),
      s.match.record,
    );
    const oh =
      o !== undefined
        ? findHeader(
            o.profile.columns.map((c) => c.header),
            s.match.other,
          )
        : undefined;
    const cols =
      o !== undefined
        ? s.columns
            .map((c) =>
              findHeader(
                o.profile.columns.map((x) => x.header),
                c,
              ),
            )
            .filter((x): x is string => x !== undefined)
        : [];
    if (o === undefined || rh === undefined || oh === undefined || cols.length === 0) {
      dropped.push(
        `bringing in ${s.columns.map((c) => `“${c}”`).join(', ')} from “${s.dataset}”: the documents have no such list or columns`,
      );
      continue;
    }
    const rk = source.profile.columns.find((c) => c.header === rh)!.key;
    const ok = o.profile.columns.find((c) => c.header === oh)!.key;
    const ov = overlapOf(
      (source.values[rk] ?? []).map((v) => v.value),
      (o.values[ok] ?? []).map((v) => v.value),
    );
    if (ov.matched === 0) {
      dropped.push(`matching “${rh}” to “${oh}” in ${o.label}: no value is in both`);
      continue;
    }
    lookups.push({ dataset: o, match: { record: rh, other: oh }, columns: cols, matched: ov.matched });
  }
  const scope = scopeOf(
    ws,
    source.id,
    lookups.map((l) => ({ dataset: l.dataset.id, columns: l.columns })),
  );
  // filters
  const filters: PlanFilter[] = [];
  for (const s of p.steps) {
    if (s.op !== 'filter') continue;
    const h = findHeader(scope.headers, s.column);
    const f = h !== undefined ? scope.facts.find((x) => x.header === h) : undefined;
    if (f === undefined || !FILTER_TESTS.includes(s.test)) {
      dropped.push(`the condition on “${s.column}”: no such column`);
      continue;
    }
    if ((s.test === 'above' || s.test === 'below') && (f.number < 0.6 || typeof s.value !== 'number')) {
      dropped.push(`“${h}” ${s.test} ${String(s.value)}: “${h}” does not hold amounts`);
      continue;
    }
    if (s.test.startsWith('date_') && f.date < 0.6) {
      dropped.push(`the date condition on “${h}”: “${h}” does not hold dates`);
      continue;
    }
    if ((s.test === 'date_within' || s.test === 'date_older_than') && !(typeof s.days === 'number' && s.days > 0 && s.days <= 3650)) {
      dropped.push(`the date condition on “${h}”: it needs a number of days`);
      continue;
    }
    if (
      (s.test === 'equals' || s.test === 'not_equals' || s.test === 'contains') &&
      (s.value === undefined || String(s.value).trim() === '')
    ) {
      dropped.push(`the condition on “${h}”: it needs a value`);
      continue;
    }
    filters.push({
      column: h!,
      test: s.test,
      ...(s.value !== undefined ? { value: s.value } : {}),
      ...(s.days !== undefined ? { days: s.days } : {}),
    });
  }
  // files
  // the plan's own lists are not attachments; any other file may be (a document with a table in it is still a document)
  const exclude = new Set([source, ...lookups.map((l) => l.dataset)].flatMap((d) => d.documents.map((x) => x.sourceId)));
  const fm = p.steps.find((s): s is Extract<ProposedStep, { op: 'match_files' }> => s.op === 'match_files');
  let files: BoundPlan['files'];
  if (fm !== undefined) {
    const words = (fm.words ?? []).flatMap((w) => wordsOfGoal(w)).filter((w) => !GENERIC_FILE.has(w));
    const extensions = (fm.extensions ?? []).map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase());
    const cands = candidateFiles(ws, exclude, words, extensions);
    const all = applyFilters(rowsWithLookups(source, lookups, scope.headers), filters, today).rows;
    const proposed = (fm.columns ?? []).map((c) => findHeader(scope.headers, c)).filter((x): x is string => x !== undefined);
    const ranked = await rankMatchColumns(all, matchableColumns(scope.facts), cands, words);
    const order = [...new Set([...proposed.filter((c) => ranked.some((r) => r.column === c)), ...ranked.map((r) => r.column)])].slice(0, 2);
    if (cands.length === 0) dropped.push('attaching files: the workspace holds no files besides its lists');
    else if (order.length === 0 && ws.textOf === undefined)
      dropped.push('attaching files: no file’s name or folder holds a value from the records');
    const byText = ws.textOf !== undefined;
    const columns = order.length > 0 ? order : matchableColumns(scope.facts).slice(0, 2);
    if (cands.length > 0 && columns.length > 0) {
      const m = await matchFiles(all, columns, cands, byText ? ws.textOf : undefined, words);
      if (m.perRecord.size > 0) files = { columns: m.columns, words, extensions, byText };
      else dropped.push('attaching files: no file’s name, folder or text holds a value from the records');
    }
  }
  // message
  const dm = p.steps.find((s): s is Extract<ProposedStep, { op: 'draft_messages' }> => s.op === 'draft_messages');
  const sends = p.steps.some((s) => s.op === 'send_messages');
  let message: BoundPlan['message'];
  const warnings: string[] = [];
  if (dm !== undefined) {
    const to = findHeader(scope.headers, dm.to);
    const toFact = to !== undefined ? scope.facts.find((f) => f.header === to) : undefined;
    const address = toFact !== undefined && toFact.email >= 0.3 ? toFact : emailColumn(scope.facts);
    if (address === undefined)
      dropped.push('emailing each record: no column of the list (or of a list it shares a column with) holds email addresses');
    else {
      if (to === undefined || address.header !== to)
        warnings.push(
          `the address is taken from “${address.header}”${dm.to !== '' ? ` (the proposal named “${dm.to}”, which does not hold addresses)` : ''}`,
        );
      const fix = (t: string, what: string) =>
        t.replace(/\{([^{}]{1,60})\}/g, (all, h: string) => {
          if (h === 'today') return all;
          const real = findHeader(scope.headers, h);
          if (real !== undefined) return `{${real}}`;
          dropped.push(`“{${h}}” in the ${what}: the records have no such column`);
          return '';
        });
      const subject = fix(dm.subject, 'subject').replace(/\s+/g, ' ').trim().slice(0, 200);
      const body = fix(dm.body, 'wording').trim().slice(0, 5000);
      message = {
        to: address.header,
        subject: subject === '' ? 'A message for you' : subject,
        body: body === '' ? 'Hello,' : body,
        attach: (dm.attach ?? fm !== undefined) && files !== undefined,
        send: sends,
      };
    }
  } else if (sends) dropped.push('sending: there is nothing drafted to send');
  // report
  const rp = p.steps.find((s): s is Extract<ProposedStep, { op: 'report' }> => s.op === 'report');
  let report: BoundPlan['report'];
  if (rp !== undefined || (message === undefined && files === undefined)) {
    const cols = (rp?.columns ?? []).map((c) => findHeader(scope.headers, c)).filter((x): x is string => x !== undefined);
    report = {
      columns: cols.length > 0 ? cols : [...scope.headers].slice(0, 30),
      title: (rp?.title ?? '').trim().slice(0, 120) || (p.name ?? '').trim().slice(0, 120) || `${source.label} list`,
    };
  }
  const plan: BoundPlan = {
    version: 'xo.goal-plan.v1',
    name: nameOf(p, goal, source, message, files, report),
    records: { label: source.label, layout: [...source.fingerprint.keys] },
    lookups: lookups.map((l) => ({
      label: l.dataset.label,
      layout: [...l.dataset.fingerprint.keys],
      match: l.match,
      columns: l.columns,
    })),
    filters,
    ...(files !== undefined ? { files } : {}),
    ...(message !== undefined ? { message } : {}),
    ...(report !== undefined ? { report } : {}),
  };
  const batch = await executePlan(plan, ws, today);
  if ('problem' in batch) return { outcome: 'gap', why: batch.problem, next: 'Upload the list again, then ask again.', dropped };
  // what it does, in words, and what it rests on
  const steps: string[] = [];
  const evidence: string[] = [];
  const recordsRead = source.documents.reduce((k, d) => k + d.records, 0);
  steps.push(`Read the records in “${source.label}” (new documents of the same layout are read at every run)`);
  evidence.push(`“${source.label}”: ${n(recordsRead, 'record')} in ${n(source.documents.length, 'document')} today`);
  for (const l of lookups) {
    steps.push(
      `Bring in ${l.columns.map((c) => `“${c}”`).join(', ')} from “${l.dataset.label}”, where “${l.match.other}” is the record’s “${l.match.record}”`,
    );
    evidence.push(`${l.matched} of the records’ “${l.match.record}” values are in “${l.dataset.label}”`);
  }
  for (const f of filters) steps.push(`Keep only records ${filterWords(f)}`);
  if (filters.length > 0) evidence.push(`${n(batch.items.length, 'record')} meet the conditions today, of ${batch.read}`);
  if (files !== undefined && batch.files !== undefined) {
    const where = files.byText ? 'its name, its folder or its text' : 'its name or its folder';
    steps.push(
      `Find each record’s own files: a file belongs to a record when ${where} holds the record’s ${files.columns.map((c) => `“${c}”`).join(' (or else ')}${files.columns.length > 1 ? ')' : ''}`,
    );
    evidence.push(
      `of ${n(batch.items.length, 'record')}: ${batch.files.withOne} have one file, ${batch.files.withSeveral} several, ${batch.files.withNone} none (${n(batch.files.candidates, 'file')} looked at${files.words.length > 0 ? `; files named or about “${files.words.join('”, “')}” first` : ''})`,
    );
    if (batch.files.byText > 0)
      warnings.push(
        `${n(batch.files.byText, 'record')} ${batch.files.byText === 1 ? 'has' : 'have'} a file found only by what the file says, not by its name: check those`,
      );
    if (batch.files.withNone > 0)
      warnings.push(
        `${n(batch.files.withNone, 'record')} ${has(batch.files.withNone)} no file: ${message !== undefined && message.attach ? 'nothing is sent to them' : 'they are listed'}`,
      );
    if (batch.files.withSeveral > 0)
      warnings.push(`${n(batch.files.withSeveral, 'record')} ${has(batch.files.withSeveral)} more than one file: all of them are attached`);
    if (batch.files.ambiguous.length > 0)
      warnings.push(
        `${n(batch.files.ambiguous.length, 'file')} fit more than one record equally and ${batch.files.ambiguous.length === 1 ? 'is' : 'are'} attached to none`,
      );
  }
  if (message !== undefined) {
    steps.push(
      `Draft one email per address, to “${message.to}”${message.attach ? ', with the record’s files attached' : ''}${message.send ? '' : ' (drafts only: nothing is sent)'}`,
    );
    evidence.push(`${n(batch.messages.length, 'email')} would be drafted today`);
    const noAddress = batch.notDrafted.filter((x) => x.why.startsWith('no address')).length;
    if (noAddress > 0)
      warnings.push(`${n(noAddress, 'record')} ${has(noAddress)} no email address in “${message.to}”: nothing is sent to them`);
    if (batch.sharedAddresses > 0)
      warnings.push(
        `${n(batch.sharedAddresses, 'address', 'addresses')} ${batch.sharedAddresses === 1 ? 'belongs' : 'belong'} to more than one record: those records go in one email`,
      );
    if (message.send) {
      steps.push('A person approves exactly what would be sent: each email’s recipient, subject and attachments');
      steps.push(
        'Send exactly the approved emails, each only to its own record’s address, through the workspace’s email connection; an email already sent is never sent again',
      );
      if (!p.steps.some((s) => s.op === 'approve'))
        warnings.push('XO added an approval before sending: nothing is sent without a person approving it');
    }
  }
  if (report !== undefined)
    steps.push(
      `Keep a table of the records${files !== undefined ? ', their files' : ''}${message !== undefined ? ' and their addresses' : ''} with every run, to download`,
    );
  const notBuilt = p.notPossible.map((x) => `“${x.part}”: ${x.needs}`);
  if (batch.items.length === 0) warnings.push('no record meets the conditions today: a run would do nothing until one does');
  return { outcome: 'composed', plan, steps, evidence, warnings, notBuilt, dropped, batch };
}

function nameOf(
  p: PlanProposal,
  goal: string,
  source: Dataset,
  message: BoundPlan['message'],
  files: BoundPlan['files'],
  report: BoundPlan['report'],
): string {
  const given = (p.name ?? '').trim();
  if (given.length >= 3) return given.slice(0, 80);
  const thing = thingAsked(goal);
  // the goal's own "each …" names who the emails go to; failing that, the list
  const each = EACH.exec(goal)?.[1];
  const who = each !== undefined && !STOP.has(each.toLowerCase()) ? `each ${each.toLowerCase()}` : `everyone in ${source.label}`;
  if (message !== undefined)
    return `${message.send ? 'Email' : 'Draft an email to'} ${who}${files !== undefined ? ` their ${thing ?? 'files'}` : ''}`.slice(0, 80);
  if (report !== undefined) return report.title.slice(0, 80);
  return `Work on ${source.label}`;
}

export function filterWords(f: PlanFilter): string {
  switch (f.test) {
    case 'empty':
      return `with no “${f.column}”`;
    case 'not_empty':
      return `with a “${f.column}”`;
    case 'equals':
      return `whose “${f.column}” is “${String(f.value)}”`;
    case 'not_equals':
      return `whose “${f.column}” is not “${String(f.value)}”`;
    case 'contains':
      return `whose “${f.column}” contains “${String(f.value)}”`;
    case 'above':
      return `whose “${f.column}” is over ${String(f.value)}`;
    case 'below':
      return `whose “${f.column}” is under ${String(f.value)}`;
    case 'date_past':
      return `whose “${f.column}” has passed`;
    case 'date_within':
      return `whose “${f.column}” falls within the next ${f.days} days`;
    case 'date_older_than':
      return `whose “${f.column}” is more than ${f.days} days ago`;
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// Executing a bound plan over the workspace's documents (at design time to measure it, and at every run)

function rowsWithLookups(
  source: Dataset,
  lookups: readonly { dataset: Dataset; match: { record: string; other: string }; columns: readonly string[] }[],
  headers: readonly string[],
): Record<string, string>[] {
  const rows = recordsOf(source);
  for (const l of lookups) {
    const others = recordsOf(l.dataset);
    const by = new Map<string, Record<string, string>>();
    for (const o of others) {
      const k = compact(o[l.match.other] ?? '');
      if (k.length >= 2 && !by.has(k)) by.set(k, o);
    }
    for (const r of rows) {
      const o = by.get(compact(r[l.match.record] ?? ''));
      for (const c of l.columns) if (r[c] === undefined || r[c] === '') r[c] = o?.[c] ?? '';
    }
  }
  for (const r of rows) for (const h of headers) r[h] ??= '';
  return rows;
}

function applyFilters(rows: Record<string, string>[], filters: readonly PlanFilter[], today: string): { rows: Record<string, string>[] } {
  const now = dayNumber(today, 'YMD') ?? 0;
  const orders = new Map<string, DateOrder>();
  const orderOf = (c: string) => {
    let o = orders.get(c);
    if (o === undefined) orders.set(c, (o = dateOrderOf(rows.map((r) => r[c] ?? '').filter((v) => v !== '')).order));
    return o;
  };
  const keep = (r: Record<string, string>, f: PlanFilter): boolean => {
    const v = (r[f.column] ?? '').trim();
    switch (f.test) {
      case 'empty':
        return v === '' || /^(?:-|—|n\/?a|nil|none)$/i.test(v);
      case 'not_empty':
        return !(v === '' || /^(?:-|—|n\/?a|nil|none)$/i.test(v));
      case 'equals':
        return v.toLowerCase() === String(f.value).trim().toLowerCase();
      case 'not_equals':
        return v.toLowerCase() !== String(f.value).trim().toLowerCase();
      case 'contains':
        return v.toLowerCase().includes(String(f.value).trim().toLowerCase());
      case 'above':
      case 'below': {
        const a = numberIn(v);
        if (a === undefined || typeof f.value !== 'number') return false;
        return f.test === 'above' ? a > f.value : a < f.value;
      }
      default: {
        const d = dayNumber(v, orderOf(f.column));
        if (d === undefined) return false;
        if (f.test === 'date_past') return d < now;
        if (f.test === 'date_within') return d >= now && d <= now + (f.days ?? 0);
        return d < now - (f.days ?? 0);
      }
    }
  };
  return { rows: rows.filter((r) => filters.every((f) => keep(r, f))) };
}

/** The dataset of the workspace with this layout (the one with most records when several are alike). */
function datasetFor(ws: PlanWorkspace, layout: readonly string[]): Dataset | undefined {
  return [...ws.datasets]
    .map((d) => ({ d, s: layoutSimilarity(d.fingerprint.keys, layout) }))
    .filter((x) => x.s >= 0.8)
    .sort((a, b) => b.s - a.s || b.d.documents.length - a.d.documents.length)[0]?.d;
}

const render = (t: string, r: Readonly<Record<string, string>>, today: string) =>
  t.replace(/\{([^{}]{1,60})\}/g, (all, h: string) =>
    h === 'today' ? today : (r[h] ?? Object.entries(r).find(([k]) => same(k, h))?.[1] ?? ''),
  );

const attachment = (f: PlanFile): PlanAttachment => ({
  sourceId: f.sourceId,
  name: f.name,
  sha256: f.sha256,
  mediaType: f.mediaType,
  size: f.size,
});

export async function executePlan(plan: BoundPlan, ws: PlanWorkspace, today: string): Promise<PlanBatch | { readonly problem: string }> {
  const source = datasetFor(ws, plan.records.layout);
  if (source === undefined) return { problem: `the documents with the layout of “${plan.records.label}” are no longer in the workspace` };
  const lookups: { dataset: Dataset; match: { record: string; other: string }; columns: readonly string[] }[] = [];
  for (const l of plan.lookups) {
    const d = datasetFor(ws, l.layout);
    if (d !== undefined) lookups.push({ dataset: d, match: l.match, columns: l.columns });
  }
  const headers = [...source.profile.columns.map((c) => c.header), ...plan.lookups.flatMap((l) => l.columns)];
  const all = rowsWithLookups(source, lookups, headers);
  const lookupMissed =
    lookups.length === 0 ? 0 : all.filter((r) => lookups.some((l) => l.columns.every((c) => (r[c] ?? '') === ''))).length;
  const kept = applyFilters(all, plan.filters, today).rows.slice(0, 2000);
  const label = labelColumn(columnFacts(source));
  let fileFacts: PlanBatch['files'];
  const per = new Map<number, readonly PlanFile[]>();
  const foundBy = new Map<number, 'name' | 'text'>();
  if (plan.files !== undefined) {
    const exclude = new Set([source, ...lookups.map((l) => l.dataset)].flatMap((d) => d.documents.map((x) => x.sourceId)));
    const cands = candidateFiles(ws, exclude, plan.files.words, plan.files.extensions);
    const m = await matchFiles(kept, plan.files.columns, cands, plan.files.byText ? ws.textOf : undefined, plan.files.words);
    for (const [i, fs] of m.perRecord) per.set(i, fs);
    for (const [i, b] of m.foundBy) foundBy.set(i, b);
    const counts = kept.map((_, i) => per.get(i)?.length ?? 0);
    fileFacts = {
      candidates: cands.length,
      withOne: counts.filter((c) => c === 1).length,
      withSeveral: counts.filter((c) => c > 1).length,
      withNone: counts.filter((c) => c === 0).length,
      byText: [...foundBy.values()].filter((b) => b === 'text').length,
      ambiguous: m.ambiguous.map((f) => f.name),
    };
  }
  const items: PlanItem[] = kept.map((r, i) => ({
    values: r,
    label: (label !== undefined ? r[label] : undefined) || `record ${i + 1}`,
    files: (per.get(i) ?? []).map(attachment),
    ...(foundBy.has(i) ? { foundBy: foundBy.get(i)! } : {}),
    to: plan.message !== undefined ? addressesIn(r[plan.message.to] ?? '') : [],
  }));
  const messages: PlanMessage[] = [];
  const notDrafted: { label: string; why: string }[] = [];
  let sharedAddresses = 0;
  if (plan.message !== undefined) {
    const byAddress = new Map<string, number[]>();
    items.forEach((it, i) => {
      if (it.to.length === 0) return void notDrafted.push({ label: it.label, why: `no address in “${plan.message!.to}”` });
      if (plan.message!.attach && it.files.length === 0)
        return void notDrafted.push({ label: it.label, why: 'no file of theirs was found' });
      const k = it.to
        .map((x) => x.toLowerCase())
        .sort()
        .join(',');
      byAddress.set(k, [...(byAddress.get(k) ?? []), i]);
    });
    for (const idx of byAddress.values()) {
      if (idx.length > 1) sharedAddresses++;
      const first = items[idx[0]!]!;
      const files = new Map<string, PlanAttachment>();
      for (const i of idx) for (const f of items[i]!.files) files.set(f.sha256, f);
      messages.push({
        records: idx,
        label: idx.length > 1 ? `${first.label} and ${idx.length - 1} more` : first.label,
        to: first.to,
        subject: render(plan.message.subject, first.values, today).replace(/\s+/g, ' ').trim().slice(0, 200),
        body: render(plan.message.body, first.values, today),
        attachments: plan.message.attach ? [...files.values()] : [],
      });
    }
  }
  return {
    read: all.length,
    items,
    lookupMissed,
    ...(fileFacts !== undefined ? { files: fileFacts } : {}),
    messages,
    notDrafted,
    sharedAddresses,
  };
}

/** A run's table: the plan's columns, then each record's files and its address. */
export function reportRows(plan: BoundPlan, batch: PlanBatch): string[][] {
  const cols = plan.report?.columns ?? [];
  const head = [...cols, ...(plan.files !== undefined ? ['Files'] : []), ...(plan.message !== undefined ? ['Email', 'Emailed'] : [])];
  const drafted = new Set(batch.messages.flatMap((m) => m.records));
  const why = new Map(batch.notDrafted.map((x) => [x.label, x.why]));
  const rows = batch.items.map((it, i) => [
    ...cols.map((c) => it.values[c] ?? ''),
    ...(plan.files !== undefined ? [it.files.map((f) => f.name).join('; ')] : []),
    ...(plan.message !== undefined ? [it.to.join('; '), drafted.has(i) ? 'drafted' : `not drafted: ${why.get(it.label) ?? ''}`] : []),
  ]);
  return [head, ...rows];
}

// ---------------------------------------------------------------------------------------------------------------------------
// For a model: the workspace's structure (never a value) and the measured facts that help choose

export interface PlanBrief {
  readonly datasets: readonly {
    readonly id: string;
    readonly name: string;
    readonly records: number;
    readonly documents: number;
    readonly columns: readonly {
      readonly header: string;
      readonly shape: string;
      readonly filled: number;
      readonly distinct: number;
      readonly emails: number;
      readonly dates: number;
    }[];
    /** Measured: how many records have a file whose name or folder holds the column's value. */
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
}

const r2 = (x: number) => Math.round(x * 100) / 100;

const LIST_FILE = /\.(?:xlsx|xlsb|xls|csv)$/i;

export async function planBrief(ws: PlanWorkspace): Promise<PlanBrief> {
  // spreadsheets that hold the lists are not counted as files to attach
  const exclude = new Set(ws.datasets.flatMap((d) => d.documents.filter((x) => LIST_FILE.test(x.filename)).map((x) => x.sourceId)));
  const files = candidateFiles(ws, exclude, [], []);
  const datasets = [];
  for (const d of ws.datasets.slice(0, 12)) {
    const facts = columnFacts(d);
    const rows = recordsOf(d);
    const named = files.length > 0 ? await rankMatchColumns(rows.slice(0, 1000), matchableColumns(facts), files) : [];
    datasets.push({
      id: d.id,
      name: d.label,
      records: rows.length,
      documents: d.documents.length,
      columns: facts.slice(0, 40).map((f) => ({
        header: f.header,
        shape: f.email >= 0.5 ? 'email' : f.dominant,
        filled: r2(f.filled),
        distinct: r2(f.distinct),
        emails: r2(f.email),
        dates: r2(f.date),
      })),
      filesNamedBy: named.slice(0, 4).map((x) => ({ header: x.column, records: x.matched })),
    });
  }
  const related = [];
  for (const a of ws.datasets.slice(0, 12))
    for (const b of ws.datasets.slice(0, 12)) {
      if (a.id >= b.id) continue;
      let best: { aColumn: string; bColumn: string; shared: number } | undefined;
      for (const ca of a.profile.columns)
        for (const cb of b.profile.columns) {
          const o = overlapOf(
            (a.values[ca.key] ?? []).map((v) => v.value),
            (b.values[cb.key] ?? []).map((v) => v.value),
          );
          if (o.matched >= 2 && o.overlap >= 0.3 && (best === undefined || o.matched > best.shared))
            best = { aColumn: ca.header, bColumn: cb.header, shared: o.matched };
        }
      if (best !== undefined) related.push({ a: a.id, b: b.id, ...best });
    }
  const byType: Record<string, number> = {};
  for (const f of files) byType[f.extension] = (byType[f.extension] ?? 0) + 1;
  return {
    datasets,
    related,
    files: { count: files.length, byType, inFolders: files.filter((f) => f.folder !== undefined && f.folder !== '').length },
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
  const strs = (v: unknown) =>
    Array.isArray(v)
      ? v
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.slice(0, 80))
          .slice(0, 12)
      : [];
  const steps: ProposedStep[] = [];
  for (const raw of Array.isArray(rec['steps']) ? rec['steps'].slice(0, 20) : []) {
    if (typeof raw !== 'object' || raw === null) continue;
    const s = raw as Record<string, unknown>;
    const op = s['op'];
    switch (op) {
      case 'records':
        if (str(s['dataset']) !== undefined) steps.push({ op, dataset: str(s['dataset'])! });
        break;
      case 'lookup': {
        const m = (s['match'] ?? {}) as Record<string, unknown>;
        if (str(s['dataset']) !== undefined && str(m['record']) !== undefined && str(m['other']) !== undefined)
          steps.push({
            op,
            dataset: str(s['dataset'])!,
            match: { record: str(m['record'])!, other: str(m['other'])! },
            columns: strs(s['columns']),
          });
        break;
      }
      case 'filter': {
        const test = s['test'];
        if (str(s['column']) === undefined || !FILTER_TESTS.includes(test as FilterTest)) {
          problems.push(`a filter the catalogue does not have (${String(test)})`);
          break;
        }
        const raw = typeof s['value'] === 'number' ? s['value'] : str(s['value'], 120);
        // an amount asked for as text is read as a number
        const value =
          (test === 'above' || test === 'below') && typeof raw === 'string' && numberIn(raw) !== undefined ? numberIn(raw)! : raw;
        const days = typeof s['days'] === 'number' ? s['days'] : undefined;
        steps.push({
          op,
          column: str(s['column'])!,
          test: test as FilterTest,
          ...(value !== undefined ? { value } : {}),
          ...(days !== undefined ? { days } : {}),
        });
        break;
      }
      case 'match_files':
        steps.push({ op, columns: strs(s['columns']), words: strs(s['words']), extensions: strs(s['extensions']) });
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
      case 'report':
        steps.push({ op, columns: strs(s['columns']), ...(str(s['title']) !== undefined ? { title: str(s['title'])! } : {}) });
        break;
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
