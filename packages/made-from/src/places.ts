/**
 * ADR 0127 — where a figure of a finished document came from. No model guesses at it: the figure is looked for in what the documents
 * say, and in what their tables add up to, and it counts as found only where the words around it name the same thing: the row, the
 * column, the month. What is found is a place, not a value, so the same place can be read again in the next version of the file.
 */
import { figuresIn, isoOf, says, type Figure, type Kind } from './figures.js';
import type { Finished, Piece } from './pieces.js';
import { headStems, monthIn, said, stems } from './words.js';

/** A document it may have come from, by a key that its next version keeps. */
export interface Source {
  readonly key: string;
  readonly name: string;
  readonly tables: readonly { readonly name?: string; readonly rows: readonly (readonly string[])[] }[];
  /** What it says outside its tables. */
  readonly text?: string;
}
export type Of = 'cell' | 'sum' | 'average' | 'highest' | 'lowest' | 'count' | 'kinds' | 'share' | 'share_of_rows';
export interface Filter {
  readonly column: string;
  /** What the column says there, or the month (2026-11) or year (2026) its day falls in. */
  readonly is: string;
  readonly by: 'words' | 'month' | 'year';
}
export type Place =
  | {
      readonly kind: 'table';
      readonly sheet?: string;
      readonly of: Of;
      /** Empty for a count of rows. */
      readonly column: string;
      readonly where: readonly Filter[];
      /** 0.18 in the sheet for 18% in the document. */
      readonly hundred?: true;
    }
  | {
      readonly kind: 'text';
      /** The sentence it stands in there. */
      readonly sentence: string;
      /** Which of the sentence's figures of this kind. */
      readonly nth: number;
    };
export interface Rest {
  readonly piece: number;
  readonly from: number;
  readonly to: number;
  readonly raw: string;
  readonly kind: Kind;
  readonly n: number;
  readonly step: number;
  readonly source: string;
  readonly place: Place;
  /** Other places in the same document that say it as well: it is called wrong only when none of them says it any more. */
  readonly also?: readonly Place[];
}
export const TRACE = { figures: 2000, rows: 20_000, values: 3000, accept: 3.5 } as const;

// ---- tables --------------------------------------------------------------------------------------------------------------------------

interface Value {
  readonly n: number;
  readonly kind: Kind;
}
const plain = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
function valueOf(raw: string): Value | undefined {
  const s = raw.trim();
  if (s === '' || s.length > 60 || !/\d/.test(s)) return undefined;
  if (plain.test(s)) return /^0\d/.test(s) || s.replace(/\D/g, '').length > 15 ? undefined : { n: Number(s), kind: 'number' };
  const f = figuresIn(s);
  // one figure and at most a unit after it: "12 kg" is 12, "Room 12" is a name
  return f.length === 1 && said(s.slice(0, f[0]!.from)).length === 0 && said(s.slice(f[0]!.to)).length <= 1
    ? { n: f[0]!.n, kind: f[0]!.kind }
    : undefined;
}
interface Column {
  readonly name: string;
  readonly stems: readonly string[];
  readonly values: readonly (Value | undefined)[];
  readonly numeric: boolean;
  readonly days: boolean;
  /** For a column of words: each thing it says, with the rows that say it. */
  readonly says: ReadonlyMap<string, { readonly words: readonly string[]; readonly rows: readonly number[]; readonly as: string }>;
}
interface Table {
  readonly source: Source;
  readonly sheet?: string;
  readonly columns: readonly Column[];
  readonly rows: number;
  /** Words of the file's and the sheet's name. */
  readonly named: ReadonlySet<string>;
}
/** The number of a thing, not how much of it. */
const NAMES_A_THING = /(?:^|[\s_.-])(?:id|no|nr|num|number|code|phone|mobile|pin|zip|sr|sl|s\.?no|ref|year)\.?$|^#$/i;
const TOTAL = /^\s*(?:grand |sub[- ]?)?totals?\b/i;
const keyOf = (s: string) => stems(s).join(' ');

function tableOf(source: Source, rows: readonly (readonly string[])[], sheet?: string): Table | undefined {
  const live = rows.slice(0, TRACE.rows).filter((r) => r.some((c) => c.trim() !== ''));
  const filled = (r: readonly string[]) => r.filter((c) => c.trim() !== '').length;
  if (live.length < 2) return undefined;
  const usual = live
    .slice(0, 200)
    .map(filled)
    .sort((a, b) => a - b)[Math.floor(Math.min(live.length, 200) / 2)]!;
  const at = live
    .slice(0, 20)
    .findIndex((r) => filled(r) >= Math.max(2, usual - 1) && r.every((c) => c.trim() === '' || valueOf(c) === undefined));
  if (at < 0) return undefined;
  const head = live[at]!.map((c) => c.replace(/\s+/g, ' ').trim());
  // a row of totals is what the rows add up to, not one of them
  const body = live.slice(at + 1).filter((r) => !r.some((c) => TOTAL.test(c)) && filled(r) >= Math.min(2, usual));
  if (body.length === 0) return undefined;
  const columns = head.flatMap((name, k): Column[] => {
    if (name === '') return [];
    const cells = body.map((r) => r[k] ?? '');
    const values = cells.map(valueOf);
    const full = cells.filter((c) => c.trim() !== '').length;
    const numbers = values.filter((v) => v !== undefined && v.kind !== 'date' && v.kind !== 'time').length;
    const days = values.filter((v) => v?.kind === 'date').length;
    const says = new Map<string, { words: string[]; rows: number[]; as: string }>();
    if (full > 0 && numbers + days < full * 0.7)
      cells.forEach((c, i) => {
        if (says.size >= TRACE.values) return;
        const key = keyOf(c);
        if (key === '' || key.length > 120) return;
        const have = says.get(key);
        if (have === undefined) says.set(key, { words: [...new Set(key.split(' '))], rows: [i], as: c.trim() });
        else have.rows.push(i);
      });
    return [
      { name, stems: headStems(name), values, numeric: full > 0 && numbers >= full * 0.7, days: days >= Math.max(1, full * 0.7), says },
    ];
  });
  const file = source.name.replace(/\.[a-z0-9]+$/i, '');
  return {
    source,
    ...(sheet !== undefined ? { sheet } : {}),
    columns,
    rows: body.length,
    named: new Set(headStems(`${file} ${sheet ?? ''}`)),
  };
}

const monthOfDay = (n: number) => isoOf(n).slice(0, 7);
type Rows = readonly number[] | 'all';
const both = (a: Rows, b: Rows): Rows => {
  if (a === 'all') return b;
  if (b === 'all') return a;
  const has = new Set(b);
  return a.filter((x) => has.has(x));
};
function rowsWhere(t: Table, f: Filter): readonly number[] {
  const c = t.columns.find((x) => x.name === f.column);
  if (c === undefined) return [];
  if (f.by === 'words') return c.says.get(keyOf(f.is))?.rows ?? [];
  return c.values.flatMap((v, i) => (v?.kind === 'date' && isoOf(v.n).startsWith(f.is) ? [i] : []));
}
function work(t: Table, of: Of, column: string, rows: Rows, base: Rows = 'all'): Value | undefined {
  const idx = rows === 'all' ? Array.from({ length: t.rows }, (_, i) => i) : rows;
  if (of === 'count') return { n: idx.length, kind: 'number' };
  const all = base === 'all' ? t.rows : base.length;
  if (of === 'share_of_rows') return all === 0 ? undefined : { n: (idx.length / all) * 100, kind: 'percent' };
  const c = t.columns.find((x) => x.name === column);
  if (c === undefined) return undefined;
  if (of === 'kinds') {
    const here = new Set(idx);
    return { n: [...c.says.values()].filter((v) => v.rows.some((r) => here.has(r))).length, kind: 'number' };
  }
  const vs = idx.flatMap((i) => (c.values[i] !== undefined ? [c.values[i]!] : []));
  if (vs.length === 0) return undefined;
  if (of === 'cell') return vs.length === 1 ? vs[0] : undefined;
  const ns = vs.map((v) => v.n);
  const sum = ns.reduce((a, b) => a + b, 0);
  const kind = vs[0]!.kind;
  switch (of) {
    case 'sum':
      return { n: sum, kind };
    case 'average':
      return { n: sum / ns.length, kind };
    case 'highest':
      return { n: ns.reduce((a, b) => Math.max(a, b), -Infinity), kind };
    case 'lowest':
      return { n: ns.reduce((a, b) => Math.min(a, b), Infinity), kind };
    case 'share': {
      const whole = work(t, 'sum', column, base);
      return whole === undefined || whole.n === 0 ? undefined : { n: (sum / whole.n) * 100, kind: 'percent' };
    }
  }
}

// ---- what is written -----------------------------------------------------------------------------------------------------------------

interface Sentence {
  readonly source: Source;
  readonly text: string;
  readonly words: ReadonlySet<string>;
  readonly figures: readonly Figure[];
}
export const sentencesIn = (text: string): string[] =>
  text
    .split(/\n+|(?<=[.!?।])\s+(?=[\p{Lu}\p{Lo}“"•-])/u)
    .map((s) => s.replace(/^[-*•#>\s]+/u, '').trim())
    .filter((s) => s.length >= 6 && s.length <= 600);
const wordsBut = (s: string, fs: readonly Figure[]): Set<string> => {
  let t = s;
  for (const f of [...fs].reverse()) t = `${t.slice(0, f.from)} ${t.slice(f.to)}`;
  return new Set(stems(t));
};

/** Everything a figure may have come from, laid out so that it is found by the words around it. */
export class Shelf {
  readonly tables: readonly Table[];
  readonly sentences: readonly Sentence[];
  private readonly byWord = new Map<string, { t: Table; c: Column; key: string }[]>();
  private readonly bySentence = new Map<string, number[]>();
  constructor(readonly sources: readonly Source[]) {
    this.tables = sources.flatMap((s) => s.tables.flatMap((x) => tableOf(s, x.rows, x.name) ?? []));
    for (const t of this.tables)
      for (const c of t.columns)
        for (const [key, v] of c.says) {
          const w = v.words[0]!;
          const at = this.byWord.get(w);
          if (at === undefined) this.byWord.set(w, [{ t, c, key }]);
          else at.push({ t, c, key });
        }
    this.sentences = sources.flatMap((source) =>
      sentencesIn(source.text ?? '').flatMap((text) => {
        const figures = figuresIn(text);
        return figures.length === 0 ? [] : [{ source, text, words: wordsBut(text, figures), figures }];
      }),
    );
    this.sentences.forEach((s, i) => {
      for (const w of s.words) {
        const at = this.bySentence.get(w);
        if (at === undefined) this.bySentence.set(w, [i]);
        else at.push(i);
      }
    });
  }
  /** What the words name, by table: "North" where a column says North. */
  named(words: ReadonlySet<string>): Map<Table, Filter[]> {
    const out = new Map<Table, Filter[]>();
    for (const w of words)
      for (const { t, c, key } of this.byWord.get(w) ?? []) {
        const v = c.says.get(key)!;
        if (!v.words.every((x) => words.has(x))) continue;
        const list = out.get(t) ?? [];
        list.push({ column: c.name, is: v.as, by: 'words' });
        out.set(t, list);
      }
    return out;
  }
  /** Whether a column somewhere says exactly this. */
  isName(s: string): boolean {
    const key = keyOf(s);
    return (this.byWord.get(key.split(' ')[0]!) ?? []).some((x) => x.key === key);
  }
  sharing(words: ReadonlySet<string>): Map<Sentence, number> {
    const n = new Map<number, number>();
    for (const w of words) for (const i of this.bySentence.get(w) ?? []) n.set(i, (n.get(i) ?? 0) + 1);
    return new Map([...n].flatMap(([i, k]) => (k >= 2 ? [[this.sentences[i]!, k] as const] : [])));
  }
}

// ---- finding -------------------------------------------------------------------------------------------------------------------------

const SUM = new Set(stems('total totals sum altogether overall combined together entire whole grand'));
const AVERAGE = new Set(stems('average mean typical typically'));
const HIGH = new Set(stems('highest largest biggest most maximum max top peak'));
const ROWS = new Set(stems('rows entries records lines'));
const LOW = new Set(stems('lowest smallest least minimum min fewest'));
const some = (a: Iterable<string>, b: ReadonlySet<string>) => [...a].some((x) => b.has(x));

interface Around {
  /** The words that say what the figure is. */
  readonly words: ReadonlySet<string>;
  /** Words of the heading it stands under: they help, and prove nothing alone. */
  readonly under: ReadonlySet<string>;
  /** What its column is called in the document. */
  readonly head: ReadonlySet<string>;
  /** The word right after it: "12 suppliers". */
  readonly next?: string;
  readonly months: readonly number[];
  readonly years: readonly string[];
}
function around(p: Piece, f: Figure): Around {
  const under = `${p.under ?? ''} ${p.where?.replace(/^Slide \d+$/, '') ?? ''}`;
  const cell = p.cells?.find((c) => f.from >= c.from && f.to <= c.to);
  let own: string;
  if (cell !== undefined)
    own = [
      ...p.cells!.filter((c) => c === cell || valueOf(p.text.slice(c.from, c.to)) === undefined).map((c) => p.text.slice(c.from, c.to)),
      cell.head,
    ].join(' ');
  else {
    // the sentence it stands in
    const before = p.text.slice(0, f.from);
    const from = Math.max(...[...before.matchAll(/[.!?।]\s+(?=[\p{Lu}\p{Lo}“"])|\n/gu)].map((m) => m.index + m[0].length), 0);
    const end = /[.!?।](?=\s+[\p{Lu}\p{Lo}“"]|\s*$)|\n/u.exec(p.text.slice(f.to));
    own = p.text.slice(from, end === null ? undefined : f.to + end.index);
  }
  const without = own.replace(f.raw, ' ');
  const words = new Set(stems(without));
  const all = said(`${without} ${under}`);
  const next = /^\s+([\p{L}-]+)/u.exec(p.text.slice(f.to))?.[1];
  return {
    words,
    under: new Set(stems(under)),
    head: new Set(headStems(cell?.head ?? '')),
    ...(next !== undefined && stems(next)[0] !== undefined ? { next: stems(next)[0]! } : {}),
    months: [...new Set(all.map(monthIn).filter((m) => m >= 0))],
    years: [...new Set(all.filter((w) => /^(?:19|20)\d\d$/.test(w)))],
  };
}
interface Found {
  readonly source: Source;
  readonly place: Place;
  readonly score: number;
}
/**
 * How unlikely it is that two figures agree by chance. Round ones are written everywhere, so of 45,000 two digits count; but what many
 * rows add up to is seldom round, and then all of them do.
 */
const byDigits = (f: Figure, addedUp = false) => {
  const digits = addedUp ? Math.max(f.digits, Math.floor(Math.log10(Math.max(1, Math.abs(f.n) / f.step))) + 1) : f.digits;
  return f.kind === 'date' ? 1.5 : f.kind === 'time' ? 0.5 : digits >= 5 ? 2 : digits === 4 ? 1 : digits === 3 ? 0 : -1.5;
};
/** Money, a share and a day are not each other. */
const alike = (f: Figure, v: Value) =>
  f.kind === v.kind || (f.kind !== 'date' && f.kind !== 'time' && v.kind === 'number') || (f.kind === 'number' && v.kind === 'money');

function inTables(f: Figure, a: Around, shelf: Shelf, all: ReadonlyMap<Table, readonly Filter[]>, likely: ReadonlySet<string>): Found[] {
  const out: Found[] = [];
  const tops: (Place & { kind: 'table' })[] = [];
  const day = f.kind === 'date' || f.kind === 'time';
  for (const t of shelf.tables) {
    const words = [...(all.get(t) ?? [])]
      // of "North" and "North East" the longer is meant, unless both are said
      .filter(
        (x, _, xs) =>
          !xs.some(
            (y) => y !== x && y.column === x.column && y.is.length > x.is.length && stems(x.is).every((w) => stems(y.is).includes(w)),
          ),
      )
      .slice(0, 8);
    const periods = t.columns.flatMap((c): Filter[] => {
      if (!c.days) return [];
      const has = new Set(c.values.flatMap((v) => (v?.kind === 'date' ? [monthOfDay(v.n)] : [])));
      const months = a.months.flatMap((m) => {
        const mm = String(m + 1).padStart(2, '0');
        const at = [...has].filter((x) => x.endsWith(`-${mm}`) && (a.years.length === 0 || a.years.includes(x.slice(0, 4)))).sort();
        return at.length > 0 ? [{ column: c.name, is: at.at(-1)!, by: 'month' as const }] : [];
      });
      const years =
        a.months.length > 0
          ? []
          : a.years.filter((y) => [...has].some((x) => x.startsWith(y))).map((y) => ({ column: c.name, is: y, by: 'year' as const }));
      return [...months, ...years];
    });
    const filters = [...words, ...periods.slice(0, 3)];
    // the most said of the same rows comes first
    const sets: Filter[][] = [];
    for (let i = 0; i < filters.length; i++)
      for (let j = i + 1; j < filters.length; j++) if (filters[i]!.column !== filters[j]!.column) sets.push([filters[i]!, filters[j]!]);
    sets.push(...filters.map((x) => [x]), []);
    const seen = new Set<string>();
    const measures = t.columns.filter((c) => c.numeric && !NAMES_A_THING.test(c.name));
    for (const where of sets) {
      const rows = where.reduce<Rows>((r, x) => both(r, rowsWhere(t, x)), 'all');
      if (rows !== 'all' && rows.length === 0) continue;
      const size = rows === 'all' ? t.rows : rows.length;
      // two ways of saying the same rows are one
      const key = rows === 'all' ? 'all' : rows.length === t.rows ? 'all' : rows.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const names = where.reduce((n, x) => n + (x.by === 'words' ? 2 + 0.5 * Math.min(3, stems(x.is).length - 1) : 1.5), 0);
      const file = Math.min(1, 0.5 * [...t.named].filter((w) => a.words.has(w) || a.under.has(w)).length);
      const try_ = (of: Of, c: Column | undefined, extra: number, part?: Filter) => {
        const rest = where.filter((y) => y !== part);
        const base = part === undefined ? undefined : rest.reduce<Rows>((r, y) => both(r, rowsWhere(t, y)), 'all');
        const v = work(t, of, c?.name ?? '', rows, base);
        if (v === undefined || !alike(f, v)) return;
        const hundred =
          f.kind === 'percent' && v.kind === 'number' && of !== 'share' && Math.abs(v.n) <= 1 && !says(f, v.n) && says(f, v.n * 100);
        if (!says(f, hundred ? v.n * 100 : v.n)) return;
        // a small whole number is not a short 11.7
        if (f.digits <= 2 && f.step >= 1 && f.kind !== 'percent' && f.n < 100 && Math.abs(v.n - f.n) > 1e-9) return;
        const head = c === undefined || c.stems.length === 0 ? 0 : c.stems.filter((w) => a.words.has(w)).length / c.stems.length;
        const own = c !== undefined && some(c.stems, a.head) ? 1 : 0;
        // a list of marks with one column of numbers: "the marks" are that column
        const only =
          head < 0.5 && c !== undefined && measures.length === 1 && c === measures[0]
            ? some(a.words, t.named)
              ? 1.5
              : where.length > 0
                ? 0.5
                : 0
            : 0;
        const score =
          names +
          file +
          (head >= 0.5 ? 2 * head : only) +
          own +
          byDigits(f, size > 1 && (of === 'sum' || of === 'average')) +
          extra +
          (likely.has(t.source.key) ? 1 : 0);
        const named = where.length > 0 || head >= 0.5 || only > 0 || own > 0 || extra > 0;
        const place = {
          kind: 'table' as const,
          ...(t.sheet !== undefined ? { sheet: t.sheet } : {}),
          of,
          column: c?.name ?? '',
          where: part === undefined ? where : [...rest, part],
          ...(hundred ? { hundred: true as const } : {}),
        };
        if (of === 'highest' || of === 'lowest') tops.push(place);
        if (named && score >= TRACE.accept) out.push({ source: t.source, place, score });
      };
      for (const c of t.columns) {
        if (size === 1) {
          if (c.numeric || c.days || c.values.some((v) => v !== undefined)) try_('cell', c, where.length > 0 ? 1 : 0);
          continue;
        }
        if (day || !c.numeric || NAMES_A_THING.test(c.name)) continue;
        const mean = some(a.words, AVERAGE) || some(a.head, AVERAGE);
        if (f.kind !== 'percent') try_('sum', c, (some(a.words, SUM) ? 1 : 0) - (mean ? 3 : 0));
        if (mean) try_('average', c, 3);
        if (some(a.words, HIGH)) try_('highest', c, 1.5);
        if (some(a.words, LOW)) try_('lowest', c, 1.5);
        if (f.kind === 'percent') for (const x of where) if (x.by === 'words') try_('share', c, 1.5, x);
      }
      if (day || f.kind === 'money') continue;
      if (f.kind === 'percent') {
        for (const x of where) if (x.by === 'words') try_('share_of_rows', undefined, 1, x);
        continue;
      }
      // "12 suppliers": what is counted is what the list is of
      if (f.step === 1 && a.next !== undefined) {
        const few = f.digits <= 2 ? 1.5 : 0;
        const of = t.columns.filter((c) => c.says.size > 0 && c.stems.at(-1) === a.next);
        if (t.named.has(a.next) || ROWS.has(a.next) || of.length > 0) try_('count', undefined, 3.5 + few);
        for (const c of of) try_('kinds', c, 1 + few);
      }
    }
  }
  // "the highest was 88,101, from Rhea": the highest of all, though it is Rhea's highest too
  return out.map((x) => {
    const p = x.place;
    if (p.kind !== 'table' || (p.of !== 'highest' && p.of !== 'lowest' && p.of !== 'cell')) return x;
    const wide = tops
      .filter(
        (q) => q.sheet === p.sheet && q.column === p.column && q.where.length < p.where.length && q.where.every((w) => p.where.includes(w)),
      )
      .sort((a, b) => a.where.length - b.where.length)[0];
    return wide === undefined ? x : { ...x, place: wide };
  });
}
function inText(f: Figure, a: Around, near: ReadonlyMap<Sentence, number>, likely: ReadonlySet<string>): Found[] {
  if (f.digits < 2 && f.kind === 'number') return [];
  return [...near].flatMap(([s, shared]): Found[] => {
    const like = s.figures.filter((g) => g.kind === f.kind);
    const nth = like.findIndex((g) => says(f, g.n));
    if (nth < 0) return [];
    const part = shared / Math.min(a.words.size, s.words.size);
    const round = f.digits <= 2 && f.kind !== 'number' ? 0 : byDigits(f);
    const score = Math.min(4, shared) + round + (part >= 0.6 ? 1.5 : part >= 0.4 ? 0.5 : -1) + (likely.has(s.source.key) ? 1 : 0);
    return score >= TRACE.accept ? [{ source: s.source, place: { kind: 'text', sentence: s.text, nth }, score }] : [];
  });
}

/** Where each figure of a document came from, for those whose words say so. `likely`: the documents it is known to be made from. */
export function trace(
  doc: Finished,
  shelf: Shelf,
  likely: ReadonlySet<string> = new Set(),
): { readonly rests: Rest[]; readonly figures: number } {
  const rests: Rest[] = [];
  let count = 0;
  for (const p of doc.pieces) {
    if (count >= TRACE.figures) break;
    for (const f of figuresIn(p.text)) {
      // the 10 of "Class 10" is part of a name
      const before = /([\p{L}]+)\s+$/u.exec(p.text.slice(0, f.from))?.[1];
      if (f.kind === 'number' && f.step === 1 && before !== undefined && shelf.isName(`${before} ${f.raw}`)) continue;
      if (p.cells?.some((c) => c.formula === true && f.from >= c.from && f.to <= c.to) === true) continue;
      if (++count > TRACE.figures) break;
      const a = around(p, f);
      const wide = new Set([...a.words, ...a.under]);
      const found = [...inTables(f, a, shelf, shelf.named(wide), likely), ...inText(f, a, shelf.sharing(a.words), likely)].sort(
        (x, y) => y.score - x.score,
      );
      const best = found[0];
      if (best === undefined) continue;
      const also = found.slice(1).flatMap((x) => (x.source.key === best.source.key && x.score >= best.score - 0.5 ? [x.place] : []));
      rests.push({
        piece: p.id,
        from: f.from,
        to: f.to,
        raw: f.raw,
        kind: f.kind,
        n: f.n,
        step: f.step,
        source: best.source.key,
        place: best.place,
        ...(also.length > 0 ? { also: also.slice(0, 3) } : {}),
      });
    }
  }
  return { rests, figures: Math.min(count, TRACE.figures) };
}

// ---- reading a place again -----------------------------------------------------------------------------------------------------------

/** What a place says in a version of its document. Undefined: the place is not there any more. */
export function readPlace(place: Place, kind: Kind, shelf: Shelf): number | undefined {
  if (place.kind === 'table') {
    const has = (t: Table) =>
      [place.column, ...place.where.map((w) => w.column)].every((n) => n === '' || t.columns.some((c) => c.name === n));
    const all = shelf.tables.filter(has);
    const t = all.find((x) => x.sheet === place.sheet) ?? (all.length === 1 ? all[0] : undefined);
    if (t === undefined) return undefined;
    const sets = place.where.map((w) => rowsWhere(t, w));
    // nothing for North is nothing said of it, unless rows are being counted
    if (sets.some((r) => r.length === 0) && place.of !== 'count' && place.of !== 'sum') return undefined;
    if (place.of === 'sum' && place.where.some((w, i) => w.by === 'words' && sets[i]!.length === 0)) return undefined;
    const rows = sets.reduce<Rows>((r, x) => both(r, x), 'all');
    // a share is of everything but the last thing named
    const base = sets.slice(0, -1).reduce<Rows>((r, x) => both(r, x), 'all');
    if (place.of === 'cell' && rows !== 'all' && rows.length !== 1) return undefined;
    const v = work(t, place.of, place.column, rows, base);
    return v === undefined ? undefined : place.hundred === true ? v.n * 100 : v.n;
  }
  const was = figuresIn(place.sentence);
  const words = wordsBut(place.sentence, was);
  let best: { s: Sentence; like: number } | undefined;
  for (const [s, shared] of shelf.sharing(words)) {
    const like = (2 * shared) / (words.size + s.words.size);
    if (like >= 0.75 && (best === undefined || like > best.like || (like === best.like && s.text === place.sentence))) best = { s, like };
  }
  const same = best?.s.figures.filter((g) => g.kind === kind);
  return same?.length === was.filter((g) => g.kind === kind).length ? same[place.nth]?.n : undefined;
}
export type Now =
  | { readonly is: 'right' }
  /** `or`: what the other places say it could have come from, where they no longer agree: a person says which is meant. */
  | { readonly is: 'wrong'; readonly n: number; readonly or?: readonly number[] }
  | { readonly is: 'gone' };
/** Whether a figure still says what the place it came from says now. */
export function check(r: Rest, shelf: Shelf): Now {
  const n = readPlace(r.place, r.kind, shelf);
  if (n !== undefined && says(r, n)) return { is: 'right' };
  const or: number[] = [];
  for (const p of r.also ?? []) {
    const m = readPlace(p, r.kind, shelf);
    if (m !== undefined && says(r, m)) return { is: 'right' };
    if (m !== undefined && n !== undefined && !says({ n, step: r.step }, m) && !or.includes(m)) or.push(m);
  }
  return n === undefined ? { is: 'gone' } : { is: 'wrong', n, ...(or.length > 0 ? { or } : {}) };
}
