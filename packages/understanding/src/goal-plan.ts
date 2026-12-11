/**
 * Goal planning (ADR 0089, ADR 0090) — what the planner sees and the helpers every step uses: the workspace's lists and files,
 * column facts, words, record-to-file matching, and the goal phrases each step is read from. The pipeline itself (steps, binding,
 * execution) is in goal-pipeline.ts. No domain words: the domain comes in with the documents.
 */
import type { Dataset } from './construct.js';
import type { OrganisationModel } from './organisation.js';
import { dateOrderOf, dayNumber } from './ledger-construct.js';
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
  /** When XO received it (ISO date-time), when known. */
  readonly receivedAt?: string;
}

export interface PlanWorkspace {
  readonly datasets: readonly Dataset[];
  readonly files: readonly PlanFile[];
  /** A file's text, for matching by what a file says when its name and folder do not settle it. */
  readonly textOf?: (sourceId: string) => Promise<string | undefined>;
  /** ADR 0090: the people of the workspace a plan may alert; `me` is the person asking. */
  readonly members?: readonly PlanMember[];
  /** ADR 0090: places outside XO a plan may send records to (a webhook, a chat channel), named by a manager. */
  readonly destinations?: readonly PlanDestination[];
  /**
   * ADR 0091: what XO understands about the organisation (its things, their names and the words its people use, its kinds of
   * documents and whose they are). Goals are read through it before the documents' own words.
   */
  readonly organisation?: OrganisationModel;
}

export interface PlanMember {
  readonly id: string;
  readonly email: string;
  readonly name?: string;
  readonly me?: boolean;
}

export interface PlanDestination {
  readonly id: string;
  readonly name: string;
  readonly kind: 'webhook' | 'chat';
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

export interface NotPossible {
  /** The goal's words. */
  readonly part: string;
  /** What it would take. */
  readonly needs: string;
}

export interface PlanFilter {
  readonly column: string;
  readonly test: FilterTest;
  readonly value?: string | number;
  readonly days?: number;
}

/** ADR 0089's first plans (v1): still run, read as a pipeline. */
export interface BoundPlanV1 {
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

export const same = (a: string, b: string) => headerKey(a) === headerKey(b);
export const findHeader = (headers: readonly string[], h: string): string | undefined => headers.find((x) => same(x, h));
export const NAMEISH = /\bname\b/i;

/** The column that names a record for people: a header that says name, else the first text column whose values differ. */
export function labelColumn(facts: readonly ColumnFact[]): string | undefined {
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

export const STOP = new Set(
  'the a an and or of to for in on at by with from into their them they our your my me us each every all any own new this that these those it its is are be as per who whose which when where what one ones please also then send email mail share make sure get have has will would should can could just only'.split(
    ' ',
  ),
);
export const singular = (w: string) =>
  w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w;
export const wordsOfGoal = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 && !STOP.has(w))
    .map(singular);
export const tokens = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
export const compact = (s: string): string =>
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

export const stripExt = (n: string) => n.replace(/\.[a-z0-9]{1,5}$/i, '');
const fileView = (f: PlanFile): FileView => {
  const hay = `${f.folder ?? ''} ${stripExt(f.name)}`;
  return { file: f, tokens: new Set(tokens(hay)), compact: compact(hay) };
};

/** How specifically a value names a file (0: not at all): every word of the value is in the name or folder, or its letters and digits are. */
function nameScore(value: string, f: FileView): number {
  // an identifier ("A-1", "B 12") keeps its one-letter parts: they are what tells it apart
  const id = /\d/.test(value);
  const vt = tokens(value).filter((t) => id || t.length >= 2);
  const c = compact(value);
  if (c.length < (id ? 2 : 3)) return 0;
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

export const MESSAGE_VERB =
  /\b(?:send|sends|sending|e-?mail\w*|mail|share|forward|distribute|deliver|notify|remind\w*|inform|tell|write\s+to|message)\b/i;
export const SEND_VERB =
  /\b(?:send|sends|sending|e-?mail\w*|mail|share|forward|distribute|deliver|notify|remind\w*|inform|tell|message)\b/i;
export const DRAFT_ONLY = /\b(?:draft|prepare|write)\b/i;
export const TO_ME =
  /\b(?:send|e-?mail|mail|give|share|forward)\s+(?:it|them|this|that|the\s+\w+(?:\s+\w+)?|a\s+\w+)?\s*(?:to\s+)?(?:me|us)\b|\b(?:let\s+me\s+know|tell\s+me|show\s+me|give\s+me)\b/i;
export const TO_RECORDS = /\b(?:each|every|everyone|everybody|all\s+(?:the\s+|our\s+)?\w+|their|them)\b/i;
export const FILE_WORDS = /\b(?:files?|documents?|attachments?|attach\w*|pdfs?|cop(?:y|ies)|scans?|papers?)\b/i;
export const REPORT =
  /\b(?:give|send|show|e-?mail|make|prepare|create|build|export|produce|keep)\s+(?:me\s+|us\s+)?(?:a\s+|an\s+|the\s+)?(?:\w+\s+)?(?:list|report|summary|spreadsheet|table)\b|\b(?:list|export|summari[sz]e)\s+(?:the|all|every|each|which|who|our)\b|\bwhich\b|\b(?:let\s+me\s+know|tell\s+me|show\s+me)\b/i;
export const APPROVE = /\b(?:approv\w*|sign[- ]?off|signs?\s+off|let\s+me\s+(?:see|check|review)|check\s+with\s+me|review\w*)\b/i;
export const EACH = /\b(?:each|every|all(?:\s+the|\s+our)?)\s+([\p{L}]+)/iu;
export const GENERIC_FILE = new Set([
  'file',
  'document',
  'attachment',
  'copy',
  'own',
  'pdf',
  'scan',
  'paper',
  'latest',
  'current',
  'relevant',
]);

/** What XO does not do, and what it would take: said when a goal asks for it. */
export const NOT_POSSIBLE: readonly [RegExp, string][] = [
  [
    /\b(?:pay|pays|paying|payout|transfer|refund\w*|charge|disburse\w*)\b/i,
    'making payments needs a connection to a payment system; XO does not move money',
  ],
  [/\b(?:sms|text\s+message|whatsapp|texts?\s+them)\b/i, 'text messages need a messaging connection; XO sends email only'],
  [/\b(?:call|phone|ring)\s+(?:each|every|them|the|our)\b/i, 'phone calls are made by people; XO can list who to call'],
  [/\b(?:print|post\s+(?:a\s+)?letters?|courier)\b/i, 'printing and post are done by people; XO can list what to print'],
  [
    /\b(?:get|collect|obtain|request|gather)\s+(?:\w+\s+){0,2}(?:e-?)?signatures?\b|\be-?sign\b|\b(?:have|get|ask)\s+(?:them|each|every\s+\w+|\w+)\s+(?:to\s+)?sign\b/i,
    'collecting signatures needs a signing service connection',
  ],
  [
    /\b(?:update|enter|upload|book|create)\s+(?:it\s+|them\s+)?(?:in|into|on|to)\s+(?:the\s+|our\s+)?(?!xo\b)[a-z]+/i,
    'changing records in another system needs a connection to that system',
  ],
];

export const emailColumn = (facts: readonly ColumnFact[]) =>
  [...facts].filter((f) => f.email >= 0.5).sort((a, b) => b.email - a.email || b.filled - a.filled)[0];

/** The pair of columns two datasets share most (exact identifiers after normalising), when they share enough to join. */
export function relation(source: Dataset, o: Dataset): { record: string; other: string; matched: number } | undefined {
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
export function lookupForEmail(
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

export function datasetWords(d: Dataset): string[] {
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
export function namedColumn(goal: string, facts: readonly ColumnFact[], ok: (f: ColumnFact) => boolean): ColumnFact | undefined {
  const g = new Set(wordsOfGoal(goal));
  return [...facts]
    .filter(ok)
    .map((f) => ({ f, n: wordsOfGoal(f.header).filter((w) => g.has(w)).length }))
    .sort((a, b) => b.n - a.n)[0]?.f;
}

export const NUMBER = String.raw`(?:rs\.?|inr|usd|eur|gbp|[$€£₹])?\s*(\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakh|lakhs|crore|crores|m|million)?`;
export const scale = (n: string, unit: string | undefined): number => {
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
export function filtersIn(goal: string, facts: readonly ColumnFact[]): PlanFilter[] {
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

export function clauseAround(goal: string, at: number): string {
  const start = Math.max(0, ...[',', ';', '.', ' and ', ' then '].map((s) => goal.lastIndexOf(s, at)).map((i) => (i < 0 ? 0 : i + 1)));
  const ends = [',', ';', '.', ' and ', ' then '].map((s) => goal.indexOf(s, at)).filter((i) => i >= 0);
  return goal
    .slice(start, ends.length > 0 ? Math.min(...ends) : goal.length)
    .trim()
    .slice(0, 120);
}
