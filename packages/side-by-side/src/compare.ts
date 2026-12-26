/**
 * ADR 0124 — two results of the same work, held against each other: which columns speak of the same thing, which rows are the same one, and
 * what differs in them. No model reads them, so the same two always give the same answer, and what could not be compared is said.
 */
import { cellOf, markOf, sameCell, wordsOf, type Cell, type Order, type Orders } from './cells.js';
import type { Grid } from './read.js';

export interface Difference {
  readonly kind: 'cell' | 'only_ours' | 'only_theirs';
  /** The row, by what names it. */
  readonly row: string;
  /** `cell`: the column, by our name for it (theirs, where we have none). */
  readonly column?: string;
  readonly ours?: string;
  readonly theirs?: string;
}
export interface Compared {
  /** What names a row, by our name for the column. */
  readonly by: string;
  readonly columns: readonly { readonly ours: string; readonly theirs: string }[];
  /** Columns only one of them has, or whose cells are sentences: wording is not compared. */
  readonly notCompared: { readonly ours: readonly string[]; readonly theirs: readonly string[]; readonly wording: readonly string[] };
  readonly rows: { readonly ours: number; readonly theirs: number; readonly both: number };
  readonly cells: { readonly compared: number; readonly same: number; readonly rounded: number };
  /** Rows found although their names are written differently ("Asha Caterers", "Asha Caterers Pvt Ltd"). */
  readonly spelt: number;
  /** Lines that only add the others up. */
  readonly totals: number;
  readonly differences: readonly Difference[];
}
export type Outcome =
  | { readonly ok: true; readonly result: Compared }
  /** `nothing`: no rows to compare. `columns`: none of them is about the same thing. `rows`: no row is in both. */
  | { readonly ok: false; readonly why: 'nothing' | 'columns' | 'rows' };

const SHORT: Readonly<Record<string, string>> = {
  amt: 'amount',
  qty: 'quantity',
  no: 'number',
  num: 'number',
  nr: 'number',
  '#': 'number',
  ref: 'reference',
  tel: 'phone',
  telephone: 'phone',
  mobile: 'phone',
  mail: 'email',
  'e-mail': 'email',
  addr: 'address',
  desc: 'description',
  dept: 'department',
  cust: 'customer',
  org: 'organisation',
  organization: 'organisation',
  dt: 'date',
};
const SMALL = new Set([
  'the',
  'of',
  'a',
  'an',
  'in',
  'on',
  'for',
  'to',
  'is',
  'and',
  'by',
  'at',
  'rs',
  'inr',
  'usd',
  'eur',
  'gbp',
  'total',
]);
const headWords = (h: string): Set<string> =>
  new Set(
    wordsOf(h.replace(/([\p{Ll}])([\p{Lu}])/gu, '$1 $2').replace(/_/g, ' '))
      .map((w) => SHORT[w] ?? (w.length > 4 ? w.replace(/(?:es|s)$/, '') : w))
      .filter((w) => !SMALL.has(w)),
  );
function alikeHeads(a: string, b: string): number {
  const [x, y] = [headWords(a), headWords(b)];
  if (x.size === 0 || y.size === 0) return a !== '' && a.trim().toLowerCase() === b.trim().toLowerCase() ? 1 : 0;
  const both = [...x].filter((w) => y.has(w)).length;
  return both === 0 ? 0 : (both / new Set([...x, ...y]).size + both / Math.min(x.size, y.size)) / 2;
}

interface Column {
  readonly at: number;
  readonly head: string;
  readonly cells: readonly Cell[];
  /** Different things said in it, by either reading of its dates; `near`: its days without their year. */
  readonly marks: Readonly<Record<Order | 'near', ReadonlySet<string>>>;
  /** Most of its days have no year. */
  readonly yearless: boolean;
  readonly kind: 'figure' | 'day' | 'yes' | 'words' | 'sentence' | 'empty';
}
function columnOf(g: Grid, at: number): Column {
  const cells = g.rows.map((r) => cellOf(r[at] ?? ''));
  const live = cells.filter((c) => !c.empty);
  const share = (f: (c: Cell) => boolean) => live.filter(f).length / Math.max(1, live.length);
  const kind =
    live.length === 0
      ? 'empty'
      : share((c) => c.day !== undefined || c.monthDay !== undefined) >= 0.6
        ? 'day'
        : share((c) => c.figure !== undefined) >= 0.6
          ? 'figure'
          : share((c) => c.yes !== undefined) >= 0.8
            ? 'yes'
            : live.reduce((n, c) => n + c.words.length, 0) / live.length > 8
              ? 'sentence'
              : 'words';
  const marks = (o: Order) => new Set(live.map((c) => markOf(c, o)).filter((m) => m !== ''));
  const near = new Set(live.flatMap((c) => c.monthDay ?? c.day?.DMY?.slice(5) ?? c.day?.MDY?.slice(5) ?? []));
  return {
    at,
    head: g.headers[at] ?? '',
    cells,
    marks: { DMY: marks('DMY'), MDY: marks('MDY'), near },
    yearless: live.filter((c) => c.monthDay !== undefined).length * 2 > live.length,
    kind,
  };
}
interface Pair {
  readonly ours: Column;
  readonly theirs: Column;
  readonly orders: Orders;
  readonly shared: number;
  readonly score: number;
}
const ORDERS: readonly Orders[] = [
  { ours: 'DMY', theirs: 'DMY' },
  { ours: 'DMY', theirs: 'MDY' },
  { ours: 'MDY', theirs: 'DMY' },
  { ours: 'MDY', theirs: 'MDY' },
];
function pairOf(ours: Column, theirs: Column): Pair {
  let [best, orders]: [number, Orders] = [-1, ORDERS[0]!];
  for (const o of ours.kind === 'day' && theirs.kind === 'day' ? ORDERS : ORDERS.slice(0, 1)) {
    const [x, y] = [ours.marks[o.ours], theirs.marks[o.theirs]];
    // a day read the wrong way round is often no day at all: how many are read counts first
    const read = o.ours === 'DMY' && o.theirs === 'DMY' ? 0.001 : 0;
    const n = [...x].filter((m) => y.has(m)).length + read;
    if (n > best) [best, orders] = [n, o];
  }
  let few = Math.min(ours.marks[orders.ours].size, theirs.marks[orders.theirs].size);
  if (ours.yearless !== theirs.yearless && ours.kind === 'day' && theirs.kind === 'day') {
    best = [...ours.marks.near].filter((m) => theirs.marks.near.has(m)).length;
    few = Math.min(ours.marks.near.size, theirs.marks.near.size);
  }
  let shared = few === 0 ? 0 : Math.floor(best) / few;
  // names are often written longer on one side: those count too, a little less, where both columns name about as many things
  const many = Math.max(ours.marks.DMY.size, theirs.marks.DMY.size);
  if (ours.kind === 'words' && theirs.kind === 'words' && shared < 0.9 && few / many >= 0.3) {
    const more = speltApart(ours, theirs);
    best += more;
    shared = Math.min(0.95, shared + (0.9 * more) / few);
  }
  const heads = alikeHeads(ours.head, theirs.head);
  const fits =
    ours.kind === theirs.kind ||
    ours.kind === 'empty' ||
    theirs.kind === 'empty' ||
    (['words', 'sentence'].includes(ours.kind) && ['words', 'sentence'].includes(theirs.kind));
  // two or three different things said in both proves little: "yes" and "no" are in every column of yes and no
  const proof = shared * Math.min(1, Math.floor(best) / 3);
  const score =
    heads >= 0.99 && fits ? 1 + proof : !fits && shared < 0.5 ? 0 : Math.max(heads >= 0.5 && fits ? 0.4 + 0.4 * heads : 0, 0) + 0.8 * proof;
  return { ours, theirs, orders, shared, score };
}
/** Names in one column that stand in the other in more or fewer words. Looked for by the words they hold, so a long list is no trouble. */
function speltApart(ours: Column, theirs: Column): number {
  const by = new Map<string, Cell[]>();
  const [x, y] = [ours.marks.DMY, theirs.marks.DMY];
  const once = (c: Column, other: ReadonlySet<string>) => [
    ...new Map(c.cells.filter((q) => !q.empty && !other.has(markOf(q, 'DMY'))).map((q) => [markOf(q, 'DMY'), q])).values(),
  ];
  for (const c of once(theirs, x)) for (const w of new Set(c.words)) by.set(w, [...(by.get(w) ?? []), c]);
  let n = 0;
  for (const c of once(ours, y).slice(0, 2000)) {
    const near = new Set(c.words.flatMap((w) => (w.length >= 3 ? (by.get(w) ?? []).slice(0, 50) : [])));
    if ([...near].filter((q) => sameName(c, q)).length === 1) n++;
  }
  return n;
}
function pairUp(ours: Grid, theirs: Grid): Pair[] {
  const [x, y] = [ours.headers.map((_, i) => columnOf(ours, i)), theirs.headers.map((_, i) => columnOf(theirs, i))];
  return assign(
    x.flatMap((a) => y.map((b) => pairOf(a, b))),
    x,
    y,
  );
}
/** Each column with the one it fits best, once. */
function assign(pairs: readonly Pair[], x: readonly Column[], y: readonly Column[]): Pair[] {
  const all = pairs
    .filter((p) => p.score >= 0.35)
    .sort((a, b) => b.score - a.score || Math.abs(a.ours.at - a.theirs.at) - Math.abs(b.ours.at - b.theirs.at));
  const [usedA, usedB] = [new Set<number>(), new Set<number>()];
  const out: Pair[] = [];
  for (const p of all)
    if (!usedA.has(p.ours.at) && !usedB.has(p.theirs.at)) {
      out.push(p);
      usedA.add(p.ours.at);
      usedB.add(p.theirs.at);
    }
  // one column left on each side, of the same kind: with the rest paired, it is the same one whatever it is called
  const [a, b] = [x.filter((c) => !usedA.has(c.at) && c.kind !== 'empty'), y.filter((c) => !usedB.has(c.at) && c.kind !== 'empty')];
  if (out.length > 0 && a.length === 1 && b.length === 1 && a[0]!.kind === b[0]!.kind && (a[0]!.head === '' || b[0]!.head === ''))
    out.push(pairOf(a[0]!, b[0]!));
  return out.sort((p, q) => p.ours.at - q.ours.at);
}

/**
 * Once it is known which rows are the same, the other columns are paired by what they say of the same row, and by their headings. What two
 * columns of yes and no would agree on by chance counts for nothing.
 */
function pairByRows(ours: Grid, theirs: Grid, keys: readonly Pair[], both: readonly (readonly [number, number])[]): Pair[] {
  const left = (g: Grid, side: 'ours' | 'theirs') =>
    g.headers.flatMap((_, i) => (keys.some((k) => k[side].at === i) ? [] : [columnOf(g, i)])).filter((c) => c.kind !== 'empty');
  const [x, y] = [left(ours, 'ours'), left(theirs, 'theirs')];
  const rows = both.length > 400 ? both.filter((_, i) => i % Math.ceil(both.length / 400) === 0) : both;
  const all = x.flatMap((p) =>
    y.map((q): Pair => {
      const first = pairOf(p, q);
      let [best, orders] = [-1, first.orders];
      const live = rows.filter(([i, j]) => !p.cells[i]!.empty && !q.cells[j]!.empty);
      for (const o of p.kind === 'day' && q.kind === 'day' ? ORDERS : [first.orders]) {
        const n = live.filter(([i, j]) => sameCell(p.cells[i]!, q.cells[j]!, o) !== 'differs').length;
        if (n > best) [best, orders] = [n, o];
      }
      const said = (c: Column, at: (r: readonly [number, number]) => number, o: Order) => {
        const by = new Map<string, number>();
        for (const r of live) by.set(markOf(c.cells[at(r)]!, o), (by.get(markOf(c.cells[at(r)]!, o)) ?? 0) + 1 / live.length);
        return by;
      };
      const [m, k] = [said(p, (r) => r[0], orders.ours), said(q, (r) => r[1], orders.theirs)];
      const chance = [...m].reduce((n, [w, s]) => n + s * (k.get(w) ?? 0), 0);
      const agreed = live.length === 0 ? 0 : best / live.length;
      const proof = chance >= 0.95 ? 0 : Math.max(0, (agreed - chance) / (1 - chance)) * Math.min(1, live.length / 4);
      const heads = alikeHeads(p.head, q.head);
      const score = heads >= 0.99 ? 1 + proof : Math.max(heads >= 0.5 && first.score > 0 ? 0.4 + 0.4 * heads : 0, 0) + 0.8 * proof;
      return { ours: p, theirs: q, orders, shared: agreed, score };
    }),
  );
  return assign(all, x, y);
}

const TOTAL = /^(?:grand |sub ?-?|overall )?totals?\b.{0,12}$|^sum$/i;
function withoutTotals(g: Grid): { readonly grid: Grid; readonly totals: number } {
  const rows = g.rows.filter((r) => {
    const said = r.filter((c) => c.trim() !== '' && cellOf(c).figure === undefined);
    return !(said.length > 0 && said.length <= 2 && TOTAL.test(said[0]!.trim()));
  });
  return { grid: { ...g, rows }, totals: g.rows.length - rows.length };
}

/** One slip of the finger apart, in a word long enough to tell. */
function oneSlip(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 5 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const [x, y] = [a.slice(i, a.length - j), b.slice(i, b.length - j)];
  return (x.length <= 1 && y.length <= 1) || (x.length === 2 && y.length === 2 && x[0] === y[1] && x[1] === y[0]);
}
/** The same name, one of them longer or mistyped: every word of the shorter is in the longer. Numbers have to be the same. */
function sameName(a: Cell, b: Cell): boolean {
  if (a.words.length === 0 || b.words.length === 0) return false;
  const [short, long] = a.words.length <= b.words.length ? [a.words, b.words] : [b.words, a.words];
  const digits = (ws: readonly string[]) => ws.filter((w) => /\d/.test(w)).join(' ');
  if (digits(short) !== digits(long)) return false;
  return short.some((w) => w.length >= 3) && short.every((w) => long.some((l) => l === w || oneSlip(l, w)));
}

export function compare(ours: Grid, theirs: Grid): Outcome {
  const [a, b] = [withoutTotals(ours), withoutTotals(theirs)];
  if (a.grid.rows.length === 0 || b.grid.rows.length === 0) return { ok: false, why: 'nothing' };
  let pairs = pairUp(a.grid, b.grid);
  if (pairs.length === 0) return { ok: false, why: 'columns' };
  const n = { ours: a.grid.rows.length, theirs: b.grid.rows.length };

  // what names a row: the pair whose cells are nearly all there and nearly all different, words and references before figures and days
  const own = (p: Pair) => Math.min(p.ours.marks[p.orders.ours].size / n.ours, p.theirs.marks[p.orders.theirs].size / n.theirs);
  const reads = (p: Pair) =>
    isReference(p.ours) || isReference(p.theirs)
      ? 1.2
      : p.ours.kind === 'words'
        ? 1
        : p.ours.kind === 'figure'
          ? 0.05
          : p.ours.kind === 'sentence'
            ? 0.1
            : -0.2;
  const names = (p: Pair) => p.ours.kind === 'words' || isReference(p.ours) || isReference(p.theirs);
  const named = pairs.some((p) => names(p) && own(p) >= 0.6);
  const ranked = [...pairs]
    // where there are names, a figure two rows happen to share does not make them the same row
    .filter((p) => p.ours.kind !== 'yes' && p.ours.kind !== 'empty' && (!named || names(p)))
    .map((p) => ({ p, s: 1.5 * own(p) + p.shared + reads(p) - p.ours.at * 0.01 }))
    .sort((x, y) => y.s - x.s);
  const main = ranked[0]?.p;
  if (main === undefined) return { ok: false, why: 'columns' };
  // names that come more than once are told apart by a second thing said of them
  const second =
    own(main) >= 0.9
      ? undefined
      : pairs
          .filter((p) => p !== main && p.shared >= 0.5 && p.ours.kind !== 'sentence' && p.ours.kind !== 'yes')
          .map((p) => ({ p, own: distinct(main, p, 'ours') + distinct(main, p, 'theirs') }))
          .sort((x, y) => y.own - x.own)[0]?.p;
  const keys = second === undefined ? [main] : [main, second];
  // figures or days alone name a row only where hardly two are alike
  if (!names(main) && keys.length === 1 && own(main) < 0.9) return { ok: false, why: 'rows' };
  const nameOf = (side: 'ours' | 'theirs', i: number) =>
    keys
      .map((p) => (side === 'ours' ? markOf(p.ours.cells[i]!, p.orders.ours) : markOf(p.theirs.cells[i]!, p.orders.theirs)))
      .join('\u0000');

  const agree = (i: number, j: number) =>
    pairs.reduce((m, p) => m + (sameCell(p.ours.cells[i]!, p.theirs.cells[j]!, p.orders) !== 'differs' ? 1 : 0), 0);
  const [leftA, leftB] = [new Set(a.grid.rows.keys()), new Set(b.grid.rows.keys())];
  const both: [number, number][] = [];
  const take = (i: number, j: number) => {
    both.push([i, j]);
    leftA.delete(i);
    leftB.delete(j);
  };
  const byName = new Map<string, number[]>();
  for (const j of leftB) byName.set(nameOf('theirs', j), [...(byName.get(nameOf('theirs', j)) ?? []), j]);
  const groups = new Map<string, number[]>();
  for (const i of leftA) groups.set(nameOf('ours', i), [...(groups.get(nameOf('ours', i)) ?? []), i]);
  for (const [k, is] of groups) {
    const js = byName.get(k) ?? [];
    if (k.replaceAll('\u0000', '') === '' || js.length === 0) continue;
    // several of one name: those that agree in most go together
    const ways =
      is.length * js.length > 1
        ? is.flatMap((i) => js.map((j) => ({ i, j, s: agree(i, j) }))).sort((x, y) => y.s - x.s)
        : [{ i: is[0]!, j: js[0]!, s: 0 }];
    for (const w of ways) if (leftA.has(w.i) && leftB.has(w.j)) take(w.i, w.j);
  }
  // the ones left whose names are written differently, where only one fits
  let spelt = 0;
  if (main.ours.kind === 'words' && leftA.size * leftB.size > 0 && leftA.size * leftB.size <= 1_000_000) {
    const fits = [...leftA].map((i) => ({ i, js: [...leftB].filter((j) => sameName(main.ours.cells[i]!, main.theirs.cells[j]!)) }));
    for (const { i, js } of fits)
      if (js.length === 1 && fits.filter((f) => f.js.includes(js[0]!)).length === 1) {
        take(i, js[0]!);
        spelt++;
      }
  }
  if (both.length === 0) return { ok: false, why: 'rows' };

  pairs = [...keys, ...pairByRows(a.grid, b.grid, keys, both)].sort((p, q) => p.ours.at - q.ours.at);
  const wording = pairs.filter((p) => p !== main && (p.ours.kind === 'sentence' || p.theirs.kind === 'sentence'));
  const held = pairs.filter((p) => !keys.includes(p) && !wording.includes(p));
  const head = (p: Pair) => p.ours.head || p.theirs.head || `Column ${p.ours.at + 1}`;
  const label = (side: 'ours' | 'theirs', i: number) =>
    keys
      .map((p) => p[side].cells[i]!.raw)
      .filter((x) => x !== '')
      .join(', ')
      .slice(0, 200) || `Row ${i + 1}`;
  const differences: Difference[] = [];
  let [compared, same, rounded] = [0, 0, 0];
  for (const [i, j] of both.sort((x, y) => x[0] - y[0]))
    for (const p of held) {
      const [x, y] = [p.ours.cells[i]!, p.theirs.cells[j]!];
      if (x.empty && y.empty) continue;
      compared++;
      const s = sameCell(x, y, p.orders);
      if (s === 'differs') differences.push({ kind: 'cell', row: label('ours', i), column: head(p), ours: x.raw, theirs: y.raw });
      else if (s === 'rounded') rounded++;
      if (s !== 'differs') same++;
    }
  for (const i of [...leftA].sort((x, y) => x - y)) differences.push({ kind: 'only_ours', row: label('ours', i) });
  for (const j of [...leftB].sort((x, y) => x - y)) differences.push({ kind: 'only_theirs', row: label('theirs', j) });
  const without = (g: Grid, used: ReadonlySet<number>) =>
    g.headers.flatMap((h, i) => (used.has(i) || h === '' || !g.rows.some((r) => (r[i] ?? '') !== '') ? [] : [h]));
  return {
    ok: true,
    result: {
      by: keys.map(head).join(', '),
      columns: [...keys, ...held].map((p) => ({ ours: head(p), theirs: p.theirs.head || head(p) })),
      notCompared: {
        ours: without(a.grid, new Set(pairs.map((p) => p.ours.at))),
        theirs: without(b.grid, new Set(pairs.map((p) => p.theirs.at))),
        wording: wording.map(head),
      },
      rows: { ...n, both: both.length },
      cells: { compared, same, rounded },
      spelt,
      totals: a.totals + b.totals,
      differences,
    },
  };
}
/** What is given to things so that they can be told apart: one word with a digit in it, or a number under a heading that says so. */
function isReference(c: Column): boolean {
  const live = c.cells.filter((x) => !x.empty);
  if (live.length === 0) return false;
  if (c.kind === 'words') return live.filter((x) => x.words.length === 1 && /\d/.test(x.words[0]!)).length / live.length >= 0.8;
  return (
    c.kind === 'figure' &&
    /(?:^|[\s_])(?:id|no|nos|number|code|ref|reference|sku|#)\.?$|#|^(?:id|code|ref)\b/i.test(c.head) &&
    live.every((x) => x.figure !== undefined && Number.isInteger(x.figure.n) && x.figure.step === 1)
  );
}
/** How nearly two things said of a row together name it. */
function distinct(p: Pair, q: Pair, side: 'ours' | 'theirs'): number {
  const [x, y] = [p[side].cells, q[side].cells];
  return new Set(x.map((c, i) => `${markOf(c, p.orders[side])}\u0000${markOf(y[i]!, q.orders[side])}`)).size / Math.max(1, x.length);
}

/** Of several tables on each side, the two that are about the same: most rows in both, then most columns. */
export function compareBest(ours: readonly Grid[], theirs: readonly Grid[]): Outcome {
  let best: Outcome = { ok: false, why: ours.length === 0 || theirs.length === 0 ? 'nothing' : 'columns' };
  let top = -1;
  const rank = { nothing: 0, columns: 1, rows: 2 } as const;
  for (const a of ours)
    for (const b of theirs) {
      const r = compare(a, b);
      if (!r.ok) {
        if (!best.ok && rank[r.why] > rank[best.why]) best = r;
        continue;
      }
      const s =
        (2 * r.result.rows.both) / (r.result.rows.ours + r.result.rows.theirs) +
        0.1 * Math.min(5, r.result.columns.length) +
        Math.min(1, r.result.rows.theirs / 50) * 0.1;
      if (s > top) [best, top] = [r, s];
    }
  return best;
}
