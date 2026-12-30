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
  /**
   * A file's text, for matching by what a file says when its name and folder do not settle it. `recognise: false` (K1): only text had
   * without recognising an image (a text layer, or a scan already read).
   */
  readonly textOf?: (sourceId: string, opts?: { readonly recognise?: boolean }) => Promise<string | undefined>;
  /** ADR 0090: the people of the workspace a plan may alert; `me` is the person asking. */
  readonly members?: readonly PlanMember[];
  /** ADR 0090: places outside XO a plan may send records to (a webhook, a chat channel), named by a manager. */
  readonly destinations?: readonly PlanDestination[];
  /** G2g: drives a plan may file documents into: a person's own Google Drive or OneDrive, through a sign-in that may file there. */
  readonly drives?: readonly PlanDrive[];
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

export interface PlanDrive {
  readonly id: string;
  /** "Google Drive of ops@acme.example". */
  readonly name: string;
  readonly provider: 'google' | 'microsoft';
}

export type FilterTest =
  | 'empty'
  | 'not_empty'
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'above'
  | 'below'
  /** G2c: inclusive bounds (`at least`, `up to`, `between … and …`). */
  | 'at_least'
  | 'at_most'
  | 'date_past'
  | 'date_within'
  | 'date_older_than'
  /** G2c: before or after a calendar day (`value`, YYYY-MM-DD), that day itself excluded. */
  | 'date_before'
  | 'date_after';
export const FILTER_TESTS: readonly FilterTest[] = [
  'empty',
  'not_empty',
  'equals',
  'not_equals',
  'contains',
  'above',
  'below',
  'at_least',
  'at_most',
  'date_past',
  'date_within',
  'date_older_than',
  'date_before',
  'date_after',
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
  /** G2c: the column's distinct values, when it has at most 50 (a status, a city, a category): what "in Pune" can name. */
  readonly values?: readonly string[];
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
      ...(c.distinct > 0 && c.distinct <= 50 ? { values: [...new Set(vals.map((v) => v.trim()))].slice(0, 50) } : {}),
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
// K17: a file's view is worked out once per file, however many lists and columns it is tried against
const views = new WeakMap<PlanFile, FileView>();
const fileView = (f: PlanFile): FileView => {
  const had = views.get(f);
  if (had !== undefined) return had;
  const hay = `${f.folder ?? ''} ${stripExt(f.name)}`;
  const v = { file: f, tokens: new Set(tokens(hay)), compact: compact(hay) };
  views.set(f, v);
  return v;
};

/** A value's parts, worked out once: the words that must all be in a name, its letters and digits, and every word it has. */
interface ValueView {
  readonly record: number;
  /** The words a name must hold (an identifier keeps its one-letter parts); empty when the value is too short to name a file. */
  readonly words: readonly string[];
  readonly compact: string;
  /** Too short to name anything (fewer than 2 letters and digits for an identifier, 3 otherwise). */
  readonly short: boolean;
  readonly all: ReadonlySet<string>;
}

function valueView(record: number, value: string): ValueView {
  const id = /\d/.test(value);
  const c = compact(value);
  return {
    record,
    words: tokens(value).filter((t) => id || t.length >= 2),
    compact: c,
    short: c.length < (id ? 2 : 3),
    all: new Set(tokens(value)),
  };
}

/** How specifically a value names a file (0: not at all): every word of the value is in the name or folder, or its letters and digits are. */
function nameScore(v: ValueView, f: FileView): number {
  if (v.short) return 0;
  if (v.words.length > 0 && v.words.every((t) => f.tokens.has(t))) return v.words.join('').length;
  if (v.compact.length >= 5 && f.compact.includes(v.compact)) return v.compact.length;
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

/** A file's own words: those that tell it apart (not what most files share), at least two long or with a digit. */
const ownWords = (f: FileView, common: ReadonlySet<string>): string[] =>
  [...f.tokens].filter((t) => !common.has(t) && (t.length >= 2 || /\d/.test(t)));

/**
 * The other way round, weaker: every distinctive word of a file's name is in the record's value ("Shah Raj.pdf" for "Raj Kumar
 * Shah"). Words most files share (a folder's name, the kind of document, a year) do not count, and at least two must remain.
 */
function reverseScore(v: ValueView, own: readonly string[]): number {
  if (own.length < 2) return 0;
  return own.every((t) => v.all.has(t)) ? own.join('').length / 2 : 0;
}

/** Words that a fifth or more of the files share (at least three files): they say what kind of file it is, not whose. */
function commonWords(files: readonly FileView[]): Set<string> {
  const df = new Map<string, number>();
  for (const f of files) for (const t of f.tokens) df.set(t, (df.get(t) ?? 0) + 1);
  const limit = Math.max(3, files.length / 5);
  return new Set([...df].filter(([, k]) => k >= limit).map(([t]) => t));
}

const GRAM = 5;

/**
 * K17: the files indexed once, so a value finds the files it could name without being tried against every file: by its rarest word
 * (every word of a value must be in a name), by the rarest run of five letters and digits of its compact form (a name holding the
 * value holds every such run), and each file by its rarest own word (every one of which a value must hold for the reverse match).
 */
interface FileIndex {
  readonly files: readonly FileView[];
  readonly common: ReadonlySet<string>;
  readonly own: readonly (readonly string[])[];
  readonly byWord: ReadonlyMap<string, readonly number[]>;
  readonly byGram: ReadonlyMap<string, readonly number[]>;
  readonly byOwn: ReadonlyMap<string, readonly number[]>;
}

function indexFiles(files: readonly FileView[]): FileIndex {
  const common = commonWords(files);
  const push = (m: Map<string, number[]>, k: string, i: number) => {
    const l = m.get(k);
    if (l === undefined) m.set(k, [i]);
    else if (l[l.length - 1] !== i) l.push(i);
  };
  const byWord = new Map<string, number[]>();
  const byGram = new Map<string, number[]>();
  files.forEach((f, i) => {
    for (const t of f.tokens) push(byWord, t, i);
    for (let p = 0; p + GRAM <= f.compact.length; p++) push(byGram, f.compact.slice(p, p + GRAM), i);
  });
  const own = files.map((f) => ownWords(f, common));
  const byOwn = new Map<string, number[]>();
  own.forEach((ws, i) => {
    if (ws.length < 2) return;
    // filed under its rarest own word (fewest files hold it), so a value looks in few places
    const rarest = ws.reduce((a, b) => ((byWord.get(b)?.length ?? 0) < (byWord.get(a)?.length ?? 0) ? b : a));
    push(byOwn, rarest, i);
  });
  return { files, common, own, byWord, byGram, byOwn };
}

/** Each file goes to the one record whose value names it most specifically; a file two records fit equally goes to neither. */
function assignByName(values: readonly (readonly string[])[], index: FileIndex, taken: Set<string>): Assignment {
  const out: Assignment = { files: new Map(), foundBy: new Map(), ambiguous: [] };
  // per file: the best score and the records that reach it
  const best = new Map<number, { score: number; who: number[] }>();
  const offer = (fi: number, record: number, score: number) => {
    if (score === 0) return;
    const b = best.get(fi);
    if (b === undefined) best.set(fi, { score, who: [record] });
    else if (score > b.score) best.set(fi, { score, who: [record] });
    else if (score === b.score && !b.who.includes(record)) b.who.push(record);
  };
  values.forEach((vs, record) => {
    // a record's score for a file is the best of its values
    const mine = new Map<number, number>();
    for (const raw of vs) {
      if (raw === '') continue;
      const v = valueView(record, raw);
      const seen = new Set<number>();
      const score = (fi: number) => {
        if (seen.has(fi)) return;
        seen.add(fi);
        const f = index.files[fi]!;
        const s = nameScore(v, f) || reverseScore(v, index.own[fi]!);
        if (s > (mine.get(fi) ?? 0)) mine.set(fi, s);
      };
      if (!v.short) {
        if (v.words.length > 0) {
          const rarest = v.words.reduce((a, b) => ((index.byWord.get(b)?.length ?? 0) < (index.byWord.get(a)?.length ?? 0) ? b : a));
          for (const fi of index.byWord.get(rarest) ?? []) score(fi);
        }
        if (v.compact.length >= 5) {
          // every run of five in the value is in a name that holds it: look among the files holding its rarest one (none: no file)
          let fewest: readonly number[] | undefined;
          for (let p = 0; p + GRAM <= v.compact.length; p++) {
            const fs = index.byGram.get(v.compact.slice(p, p + GRAM));
            if (fs === undefined) {
              fewest = [];
              break;
            }
            if (fewest === undefined || fs.length < fewest.length) fewest = fs;
          }
          for (const fi of fewest ?? []) score(fi);
        }
      }
      for (const t of v.all) for (const fi of index.byOwn.get(t) ?? []) score(fi);
    }
    for (const [fi, s] of mine) offer(fi, record, s);
  });
  // in the files' own order, as before
  for (const fi of [...best.keys()].sort((a, b) => a - b)) {
    const f = index.files[fi]!;
    if (taken.has(f.file.sourceId)) continue;
    const b = best.get(fi)!;
    if (b.who.length === 1) {
      const r = b.who[0]!;
      const list = out.files.get(r) ?? [];
      list.push(f.file);
      out.files.set(r, list);
      out.foundBy.set(r, 'name');
      taken.add(f.file.sourceId);
    } else out.ambiguous.push(f.file);
  }
  return out;
}

/** K17: the files a match looks among, and their index, once per list of files and words (a model tries many lists against them). */
const indexes = new WeakMap<
  readonly PlanFile[],
  Map<string, { readonly all: readonly FileView[]; readonly views: readonly FileView[]; readonly index: FileIndex }>
>();
function filesFor(files: readonly PlanFile[], words: readonly string[]) {
  let byWords = indexes.get(files);
  if (byWords === undefined) indexes.set(files, (byWords = new Map()));
  const k = words.join('\u0000');
  const had = byWords.get(k);
  if (had !== undefined) return had;
  const all = files.map(fileView);
  const named = words.length > 0 ? all.filter((v) => hasWord([...v.tokens], words)) : all;
  const views = named.length > 0 ? named : all;
  const made = { all, views, index: indexFiles(views) };
  byWords.set(k, made);
  return made;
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
  const { all, views, index } = filesFor(files, words);
  const named = words.length > 0 && views !== all ? views : words.length > 0 ? [] : all;
  const taken = new Set<string>();
  const perRecord = new Map<number, PlanFile[]>();
  const foundBy = new Map<number, 'name' | 'text'>();
  const ambiguous = new Map<string, PlanFile>();
  const used: string[] = [];
  for (const col of columns) {
    const open = records.map((r, i) => (perRecord.has(i) ? [] : [r[col] ?? '']));
    const a = assignByName(open, index, taken);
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
    /\bbook\w*\s+(?:\w+\s+){0,3}(?:flights?|trains?|tickets?|hotels?|rooms?|cabs?|taxis?|travel)\b/i,
    'booking travel needs a travel service; XO does not book, it can list who needs what',
  ],
  [
    /\b(?:get|collect|obtain|request|gather)\s+(?:\w+\s+){0,2}(?:e-?)?signatures?\b|\be-?sign\b|\b(?:have|get|ask)\s+(?:them|each|every\s+\w+|\w+)\s+(?:to\s+)?sign\b/i,
    'collecting signatures needs a signing service connection',
  ],
  [
    /\b(?:update|enter|upload|book|create)\s+(?:it\s+|them\s+)?(?:in|into|on|to)\s+(?:the\s+|our\s+)?(?!xo\b)[a-z]+/i,
    'changing records in another system needs a connection to that system',
  ],
];

/**
 * G2g: a drive a goal names to file into: "into Google Drive", "to our OneDrive", "in the drive". `provider` is undefined when the
 * goal does not say whose drive ("the drive").
 */
export const DRIVE_NAMED =
  /\b(?:into|in|to|onto|on)\s+(?:(?:our|my|the|their|a)\s+)?(?:(?:shared|team|company)\s+)?(google\s+drive|g-?drive|one\s?drive|drive)\b/i;
export function driveProvider(words: string): 'google' | 'microsoft' | undefined {
  return /google|g-?drive/i.test(words) ? 'google' : /one\s?drive/i.test(words) ? 'microsoft' : undefined;
}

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

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)`;
/** A calendar day or a month a goal names: 2027-03-31, 31/03/2027 (day first), 31 March 2027, March 31, 2027, March 2027. */
const DATE = String.raw`(\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+${MONTH}\.?,?\s+\d{4}|${MONTH}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|${MONTH}\.?\s+\d{4})`;
const monthOf = (m: string): number => MONTH_NAMES.findIndex((n) => n.startsWith(m.toLowerCase().slice(0, 3))) + 1;
const iso = (y: number, mo: number, d: number): string | undefined => {
  const t = Date.UTC(y, mo - 1, d);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === mo - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : undefined;
};
const shift = (day: string, by: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
/** The first and last day a date phrase covers (one day, or a whole month). */
export function daysOf(text: string): { first: string; last: string } | undefined {
  const t = text
    .trim()
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ');
  let m: RegExpExecArray | null;
  let day: string | undefined;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)) !== null) day = iso(+m[1]!, +m[2]!, +m[3]!);
  else if (
    (m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(text.trim())) !== null ||
    (m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text.trim())) !== null
  )
    day = iso(+m[3]!, +m[2]!, +m[1]!);
  else if ((m = /^(\d{1,2}) ([a-z]+) (\d{4})$/.exec(t)) !== null && monthOf(m[2]!) > 0) day = iso(+m[3]!, monthOf(m[2]!), +m[1]!);
  else if ((m = /^([a-z]+) (\d{1,2}) (\d{4})$/.exec(t)) !== null && monthOf(m[1]!) > 0) day = iso(+m[3]!, monthOf(m[1]!), +m[2]!);
  else if ((m = /^([a-z]+) (\d{4})$/.exec(t)) !== null && monthOf(m[1]!) > 0) {
    const first = iso(+m[2]!, monthOf(m[1]!), 1)!;
    const next = monthOf(m[1]!) === 12 ? iso(+m[2]! + 1, 1, 1)! : iso(+m[2]!, monthOf(m[1]!) + 1, 1)!;
    return { first, last: shift(next, -1) };
  }
  return day === undefined ? undefined : { first: day, last: day };
}

const UNITS = String.raw`(days?|weeks?|months?)`;
const daysIn = (n: string, unit: string): number => Number(n) * (unit.startsWith('week') ? 7 : unit.startsWith('month') ? 30 : 1);

/**
 * The conditions a goal states, bound to the columns they speak of (G2c: comparisons, inclusive bounds, ranges, calendar dates and
 * months, a value of a column, and several of them at once). Each condition is bound to the column its own clause names; when
 * the clause names none, to the column the whole goal names best.
 */
export function filtersIn(goal: string, facts: readonly ColumnFact[]): PlanFilter[] {
  const out: PlanFilter[] = [];
  const taken: [number, number][] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  const numbers = (f: ColumnFact) => f.number >= 0.6 && f.date < 0.5;
  const dates = (f: ColumnFact) => f.date >= 0.6;
  const bind = (at: number, ok: (f: ColumnFact) => boolean): ColumnFact | undefined => {
    const words = new Set(wordsOfGoal(clauseAround(goal, at)));
    const hit = facts
      .filter(ok)
      .map((f) => ({ f, n: wordsOfGoal(f.header).filter((w) => words.has(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)[0]?.f;
    return hit ?? namedColumn(goal, facts, ok);
  };
  const add = (f: PlanFilter, m: RegExpExecArray) => {
    taken.push([m.index, m.index + m[0].length]);
    if (!out.some((x) => x.column === f.column && x.test === f.test)) out.push(f);
  };
  const each = (re: string, fn: (m: RegExpExecArray) => void, whole = true) => {
    const r = new RegExp(re, 'giu');
    let m: RegExpExecArray | null;
    while ((m = r.exec(goal)) !== null) if (!whole || free(m.index, m.index + m[0].length)) fn(m);
  };
  const notTime = String.raw`(?!\s*(?:${UNITS.slice(1, -1)}|am|pm|o'?clock|%)\b)`;

  // dates first (their numbers are not amounts)
  each(String.raw`\bbetween\s+${DATE}\s+(?:and|to|-)\s+${DATE}`, (m) => {
    const a = daysOf(m[1]!);
    const b = daysOf(m[5]!); // DATE holds four groups: the second date is the fifth
    const c = bind(m.index, dates);
    if (a === undefined || b === undefined || c === undefined) return;
    add({ column: c.header, test: 'date_after', value: shift(a.first, -1) }, m);
    out.push({ column: c.header, test: 'date_before', value: shift(b.last, 1) });
  });
  each(String.raw`\b(before|earlier\s+than|prior\s+to|until|till|by|after|later\s+than|since|from|in|during)\s+${DATE}`, (m) => {
    const d = daysOf(m[2]!);
    const c = bind(m.index, dates);
    if (d === undefined || c === undefined) return;
    const cue = m[1]!.toLowerCase().replace(/\s+/g, ' ');
    if (cue === 'in' || cue === 'during') {
      add({ column: c.header, test: 'date_after', value: shift(d.first, -1) }, m);
      out.push({ column: c.header, test: 'date_before', value: shift(d.last, 1) });
    } else if (['before', 'earlier than', 'prior to'].includes(cue)) add({ column: c.header, test: 'date_before', value: d.first }, m);
    else if (['until', 'till', 'by'].includes(cue)) add({ column: c.header, test: 'date_before', value: shift(d.last, 1) }, m);
    else if (['after', 'later than'].includes(cue)) add({ column: c.header, test: 'date_after', value: d.last }, m);
    else add({ column: c.header, test: 'date_after', value: shift(d.first, -1) }, m); // since, from: that day included
  });
  each(String.raw`\b(?:within|in\s+the\s+next|next|in)\s+(\d{1,3})\s+${UNITS}\b(?!\s+(?:ago|old))`, (m) => {
    const c = bind(m.index, dates);
    if (c !== undefined) add({ column: c.header, test: 'date_within', days: daysIn(m[1]!, m[2]!) }, m);
  });
  each(String.raw`\b(?:older\s+than|more\s+than|over|at\s+least)\s+(\d{1,4})\s+${UNITS}\s*(?:old|ago|past)?\b`, (m) => {
    const c = bind(m.index, dates);
    if (c !== undefined) add({ column: c.header, test: 'date_older_than', days: daysIn(m[1]!, m[2]!) }, m);
  });
  each(String.raw`\b(?:overdue|past\s+due|expired|lapsed|ended|elapsed|missed)\b`, (m) => {
    const c = bind(m.index, dates);
    if (c !== undefined && !out.some((x) => x.column === c.header)) add({ column: c.header, test: 'date_past' }, m);
  });

  // amounts
  each(String.raw`\bbetween\s+${NUMBER}\s+(?:and|to|-)\s+${NUMBER}${notTime}`, (m) => {
    const c = bind(m.index, numbers);
    if (c === undefined) return;
    add({ column: c.header, test: 'at_least', value: scale(m[1]!, m[2]) }, m);
    out.push({ column: c.header, test: 'at_most', value: scale(m[3]!, m[4]) });
  });
  const cmp: [string, FilterTest][] = [
    [String.raw`\b(?:at\s+least|no\s+less\s+than|not\s+less\s+than|a\s+minimum\s+of|minimum\s+of)\s+${NUMBER}${notTime}`, 'at_least'],
    [String.raw`\b(?:at\s+most|up\s+to|no\s+more\s+than|not\s+more\s+than|a\s+maximum\s+of|maximum\s+of)\s+${NUMBER}${notTime}`, 'at_most'],
    [String.raw`\b(?:over|above|more\s+than|greater\s+than|higher\s+than|exceeding|in\s+excess\s+of)\s+${NUMBER}${notTime}`, 'above'],
    [String.raw`\b(?:under|below|less\s+than|lower\s+than|fewer\s+than)\s+${NUMBER}${notTime}`, 'below'],
    [String.raw`\b${NUMBER}\s+or\s+(?:more|above|over|higher)\b`, 'at_least'],
    [String.raw`\b${NUMBER}\s+or\s+(?:less|below|under|lower|fewer)\b`, 'at_most'],
  ];
  for (const [re, test] of cmp)
    each(re, (m) => {
      const c = bind(m.index, numbers);
      if (c !== undefined) add({ column: c.header, test, value: scale(m[1]!, m[2]) }, m);
    });

  // a value of a column: "whose Status is Open", "where city is not Pune", "in Pune", "from Mumbai", "except Pune"
  each(
    String.raw`\b(?:whose|where|with)\s+([\p{L}][\p{L}\p{N} ]{0,30}?)\s+(is\s+not|isn't|is|equals|=)\s+["'“]?([\p{L}\p{N}][\p{L}\p{N} &.'-]{0,40}?)["'”]?(?=[,.;:!?]|\s+(?:and|or|then|to|by|on|with|every|each)\b|$)`,
    (m) => {
      const named = new Set(wordsOfGoal(m[1]!));
      const c = facts
        .map((f) => ({ f, n: wordsOfGoal(f.header).filter((w) => named.has(w)).length }))
        .filter((x) => x.n > 0)
        .sort((a, b) => b.n - a.n)[0]?.f;
      if (c === undefined) return;
      const v = m[3]!.trim();
      // only a value the column holds: "whose indemnity clause is unlimited" asks for a reading of prose (a judgment), not a match
      const known = c.values?.find((x) => x.toLowerCase() === v.toLowerCase());
      if (known === undefined) return;
      add({ column: c.header, test: /not|n't/i.test(m[2]!) ? 'not_equals' : 'equals', value: known }, m);
    },
  );
  const valued = facts.filter((f) => (f.values?.length ?? 0) > 0 && f.email < 0.3 && f.date < 0.5 && f.number < 0.6);
  each(
    String.raw`\b(not\s+in|not\s+from|except(?:\s+for)?|excluding|other\s+than|apart\s+from|in|from|at|based\s+in|located\s+in|marked(?:\s+as)?|labell?ed(?:\s+as)?|tagged(?:\s+as)?)\s+((?:[\p{L}\p{N}][\p{L}\p{N}&.'-]*)(?:\s+[\p{L}\p{N}][\p{L}\p{N}&.'-]*){0,3})`,
    (m) => {
      const words = m[2]!.split(/\s+/);
      for (let k = words.length; k >= 1; k--) {
        const phrase = words
          .slice(0, k)
          .join(' ')
          .replace(/[.'-]+$/, '');
        if (phrase.length < 2) continue;
        const hits = valued.filter((f) => f.values!.some((v) => v.toLowerCase() === phrase.toLowerCase()));
        if (hits.length === 0) continue;
        const words2 = new Set(wordsOfGoal(clauseAround(goal, m.index)));
        const c = [...hits].sort(
          (a, b) => wordsOfGoal(b.header).filter((w) => words2.has(w)).length - wordsOfGoal(a.header).filter((w) => words2.has(w)).length,
        )[0]!;
        const value = c.values!.find((v) => v.toLowerCase() === phrase.toLowerCase())!;
        const negative = /^(not|except|excluding|other|apart)/i.test(m[1]!);
        // only the cue and the value itself must be free (the words after them may hold another condition)
        if (!free(m.index, m.index + m[1]!.length + 1 + phrase.length)) return;
        add({ column: c.header, test: negative ? 'not_equals' : 'equals', value }, m);
        return;
      }
    },
    false,
  );

  // G2j: a value used as a word for the rows: "every paused member", "the active members", "bookings that are not paid",
  // "members who are on hold". Only a value a sorting column holds (a state or a category), as whole words
  const sorting = valued.filter((f) => (f.values?.length ?? 0) <= 12);
  const valueAt = (phrase: string) => {
    const p = phrase.toLowerCase().replace(/[.'-]+$/, '');
    const hits = sorting.filter((f) => f.values!.some((v) => v.toLowerCase() === p));
    return hits.length === 1 ? { column: hits[0]!.header, value: hits[0]!.values!.find((v) => v.toLowerCase() === p)! } : undefined;
  };
  const phrased = (m: RegExpExecArray, at: number, text: string, negated: boolean) => {
    const words = text.split(/\s+/);
    for (let k = Math.min(3, words.length); k >= 1; k--) {
      const phrase = words.slice(0, k).join(' ');
      // "unpaid", "non-active": the value's own "not" ("Not paid"), or not the value
      const un = !negated && k === 1 ? /^(?:un|non-?)(\p{L}{3,})$/iu.exec(phrase) : null;
      if (un !== null) {
        const whole = valueAt(`not ${un[1]!}`);
        const plain = whole === undefined ? valueAt(un[1]!) : undefined;
        const hit = whole ?? plain;
        if (hit !== undefined && free(at, at + phrase.length)) {
          add({ column: hit.column, test: whole !== undefined ? 'equals' : 'not_equals', value: hit.value }, m);
          return;
        }
      }
      const whole = valueAt(negated ? `not ${phrase}` : phrase);
      const plain = negated ? valueAt(phrase) : undefined;
      const hit = whole ?? plain;
      if (hit === undefined) continue;
      if (!free(at, at + phrase.length)) return;
      add({ column: hit.column, test: whole === undefined && negated ? 'not_equals' : 'equals', value: hit.value }, m);
      return;
    }
  };
  each(
    String.raw`\b(?:that|who|which)\s+(?:[\p{L}]+\s+)?(?:are|is|were|was)\s+(not\s+)?((?:[\p{L}][\p{L}\p{N}'-]*)(?:\s+[\p{L}][\p{L}\p{N}'-]*){0,2})`,
    (m) => phrased(m, m.index + m[0]!.length - m[2]!.length, m[2]!, m[1] !== undefined),
    false,
  );
  each(
    String.raw`\b(?:each|every|all|the|any|our|my)\s+(?=((?:[\p{L}][\p{L}\p{N}'-]*)(?:\s+[\p{L}][\p{L}\p{N}'-]*){0,2})\s+[\p{L}])`,
    // a word for the rows is written in lower case ("every paused member"); a capitalised word is a name ("our Pune folks"), read by
    // "in Pune" or left to the model
    (m) => (m[1]! === m[1]!.toLowerCase() ? phrased(m, m.index + m[0]!.length, m[1]!, false) : undefined),
    false,
  );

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
