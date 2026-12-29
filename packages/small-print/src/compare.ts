/**
 * ADR 0178 — two versions of a paper held against each other. A program does it, so nothing is passed over: what is said of the changes, put into the first
 * version, gives the second one letter by letter (`replay`), and that is what is tested.
 */
import { rootsOf } from '@xo/roads';
import type { Block, Place } from './model.js';
import { squash } from './text.js';
import { daysIn, daysOf, spansIn } from './times.js';

export interface Part {
  readonly kind: 'same' | 'gone' | 'new';
  readonly text: string;
}
export type ChangeKind = 'turned' | 'who' | 'figure' | 'new' | 'gone' | 'words' | 'moved' | 'number' | 'marks';
export interface Swap {
  readonly from: string;
  readonly to: string;
  /** "16 days less", where it can be counted. */
  readonly by?: string;
}
export interface Change {
  readonly id: string;
  readonly kind: ChangeKind;
  /** Where it stood, and where it stands. */
  readonly a?: number;
  readonly b?: number;
  readonly parts: readonly Part[];
  /** Figures, days and lengths that became others. */
  readonly swaps: readonly Swap[];
  /** The line over it. */
  readonly under?: string;
  readonly no?: string;
}
export interface Compared {
  readonly changes: readonly Change[];
  readonly same: number;
  /** Which paragraph became which; those that have no other are alone. */
  readonly pairs: readonly { readonly a?: number; readonly b?: number; readonly same: boolean }[];
}
const tokens = (s: string): string[] => s.match(/[£$€₹]?\d[\d.,/:]*\d|[£$€₹]?\d|\p{L}+(?:['’-]\p{L}+)*|\s+|[^\s\p{L}\d]/gu) ?? [];
const key = (b: Block): string => squash(b.text).toLowerCase();
const plain = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}£$€₹%]+/gu, ' ')
    .trim();
/** The longest run of the same tokens, and what was put in and taken out between. */
export function partsOf(a: string, b: string): Part[] {
  const [x, y] = [tokens(a), tokens(b)];
  let from = 0;
  while (from < x.length && from < y.length && x[from] === y[from]) from++;
  let end = 0;
  while (end < x.length - from && end < y.length - from && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const [m, n] = [x.slice(from, x.length - end), y.slice(from, y.length - end)];
  const out: Part[] = [];
  const put = (kind: Part['kind'], text: string): void => {
    if (text === '') return;
    const p = out.at(-1);
    if (p?.kind === kind) out[out.length - 1] = { kind, text: p.text + text };
    else out.push({ kind, text });
  };
  put('same', x.slice(0, from).join(''));
  if (m.length * n.length > 4_000_000) {
    put('gone', m.join(''));
    put('new', n.join(''));
  } else {
    const w = n.length + 1;
    const len = new Uint32Array((m.length + 1) * w);
    for (let i = m.length - 1; i >= 0; i--)
      for (let k = n.length - 1; k >= 0; k--) len[i * w + k] = m[i] === n[k] ? len[(i + 1) * w + k + 1]! + (/^\s+$/.test(m[i]!) ? 1 : 3) : Math.max(len[(i + 1) * w + k]!, len[i * w + k + 1]!); // prettier-ignore
    let [i, k] = [0, 0];
    while (i < m.length || k < n.length) {
      if (i < m.length && k < n.length && m[i] === n[k]) {
        put('same', m[i]!);
        i++;
        k++;
      } else if (i < m.length && (k >= n.length || len[(i + 1) * w + k]! >= len[i * w + k + 1]!)) put('gone', m[i++]!);
      else put('new', n[k++]!);
    }
  }
  put('same', x.slice(x.length - end).join(''));
  return joined(out);
}
/** A lone "the" between two changes belongs to them: one change is easier to read than three. */
function joined(p: readonly Part[]): Part[] {
  const out: Part[] = [];
  let gone = '';
  let put = '';
  const flush = (): void => {
    if (gone !== '') out.push({ kind: 'gone', text: gone });
    if (put !== '') out.push({ kind: 'new', text: put });
    [gone, put] = ['', ''];
  };
  p.forEach((x, i) => {
    if (x.kind === 'gone') gone += x.text;
    else if (x.kind === 'new') put += x.text;
    else if ((gone !== '' || put !== '') && i < p.length - 1 && (x.text.trim() === '' || (tokens(x.text).filter((t) => t.trim() !== '').length <= 1 && x.text.trim().length <= 4 && gone !== '' && put !== ''))) {
      gone += x.text;
      put += x.text;
    } else {
      flush();
      out.push(x);
    }
  });
  flush();
  return out;
} // prettier-ignore
/** How alike two paragraphs are: the words they share, of the longer. */
function alike(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>, na: number, nb: number): number {
  let n = 0;
  for (const [w, k] of a) n += Math.min(k, b.get(w) ?? 0);
  return Math.max(na, nb) === 0 ? 1 : n / Math.max(na, nb);
}
const bag = (s: string): Map<string, number> => {
  const m = new Map<string, number>();
  for (const w of plain(s).split(' ')) if (w !== '') m.set(w, (m.get(w) ?? 0) + 1);
  return m;
};
const NEG = /\b(?:not|no|never|neither|nor|cannot|without|except|unless|excluding|n['’]t)\b/gi;
const MUST = /\b(?:shall|must|will|may|can|should|is entitled to|has to|agrees to)\b/i;
const WORDS: Readonly<Record<string, number>> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 }; // prettier-ignore
const near = (n: number): string => String(Math.round(n * 100) / 100).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** Which of the old ones became which new one: one after the other where there are as many; else those of a kind of which one is left on either side. */
function twoOf<T>(a: readonly T[], b: readonly T[], id: (x: T) => string, kind: (x: T) => string): [T, T][] {
  if (a.length === b.length) return a.flatMap((x, i): [T, T][] => (id(x) === id(b[i]!) ? [] : [[x, b[i]!]]));
  const rest = [...b];
  const left = a.filter((x) => {
    const i = rest.findIndex((y) => id(y) === id(x));
    if (i >= 0) rest.splice(i, 1);
    return i < 0;
  });
  return left.flatMap((x): [T, T][] => {
    const own = rest.filter((y) => kind(y) === kind(x));
    return own.length === 1 && left.filter((y) => kind(y) === kind(x)).length === 1 ? [[x, own[0]!]] : [];
  });
}
/** "60 days'" is 60 days. */
const bare = (t: string): string => squash(t).replace(/['’]s?$/, '');
/** What a figure, a day or a length became. */
function swapsOf(a: string, b: string, today: string): Swap[] {
  const out: Swap[] = [];
  const own = (t: string) => spansIn(t).filter((x) => !/hour/i.test(x.said));
  const [sa, sb] = [own(a), own(b)];
  const [da, db] = [daysIn(a, today), daysIn(b, today)];
  const covered = (l: readonly { at: number; said: string }[], at: number): boolean => l.some((x) => at >= x.at && at < x.at + x.said.length);
  const num = (t: string, not: readonly { at: number; said: string }[]): { said: string; v: number; unit: string; at: number }[] =>
    [...t.matchAll(/([£$€₹]\s?)?(\d[\d,]*(?:\.\d+)?|(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve)(?=\s+(?:hours?|people|persons?|copies|pages?|rounds?|times)\b))\s?(%|percent|per cent|kg|km|miles?|hours?|people|persons?|tables?|chairs?|pieces?|copies|units?|users?|seats?|litres?|metres?|pages?|rounds?|times)?/gi)].filter((m) => !covered(not, m.index)).map((m) => ({ said: squash(m[0]), v: WORDS[m[2]!.toLowerCase()] ?? Number(m[2]!.replace(/,/g, '')), unit: m[1]?.trim() ?? m[3]?.toLowerCase() ?? '', at: m.index }));
  for (const [x, y] of twoOf(sa, sb, (z) => `${z.span.n} ${z.span.unit}`, (z) => z.span.unit)) {
    const d = x.span.unit === y.span.unit ? y.span.n - x.span.n : undefined;
    const u = y.span.unit === 'workday' ? 'working day' : y.span.unit;
    const more = daysOf(y.span) > daysOf(x.span) ? 'longer' : 'shorter';
    out.push({ from: bare(x.said), to: bare(y.said), ...(d !== undefined ? { by: `${Math.abs(d)} ${u}${Math.abs(d) === 1 ? '' : 's'} ${more}` } : { by: more }) });
  }
  if (da.length === db.length)
    da.forEach((x, i) => {
      const y = db[i]!;
      if (x.day === y.day && x.to === y.to) return;
      const n = Math.round((Date.parse(y.day) - Date.parse(x.day)) / 86_400_000);
      out.push({ from: squash(x.said), to: squash(y.said), ...(n !== 0 ? { by: `${Math.abs(n)} day${Math.abs(n) === 1 ? '' : 's'} ${n > 0 ? 'later' : 'earlier'}` } : {}) });
    });
  const [na, nb] = [num(a, [...sa, ...da]), num(b, [...sb, ...db])];
  for (const [x, y] of twoOf(na, nb, (z) => `${z.v} ${z.unit}`, (z) => z.unit)) {
    const d = y.v - x.v;
    const u = y.unit === '' ? '' : /^[£$€₹]$/.test(y.unit) ? y.unit : ` ${y.unit}`;
    const n = /^[£$€₹]$/.test(y.unit) ? `${y.unit}${near(Math.abs(d))}` : `${near(Math.abs(d))}${u}`;
    out.push({ from: x.said, to: y.said, ...(x.unit === y.unit && d !== 0 ? { by: `${n} ${d > 0 ? 'more' : 'less'}` } : {}) });
  }
  return out;
} // prettier-ignore
export interface CompareOptions {
  readonly today: string;
  /** Whom a sentence binds: "Neither party may" and "The Customer may not" are two things. */
  readonly who?: (sentence: string) => string | undefined;
}
export function compareBlocks(a: readonly Block[], b: readonly Block[], o: CompareOptions): Compared {
  const [ka, kb] = [a.map(key), b.map(key)];
  const [ba, bb] = [a.map((x) => bag(x.text)), b.map((x) => bag(x.text))];
  const size = (m: ReadonlyMap<string, number>): number => [...m.values()].reduce((s, x) => s + x, 0);
  const [za, zb] = [ba.map(size), bb.map(size)];
  const score = (i: number, k: number): number => {
    if (ka[i] === kb[k]) return 1.02;
    const s = alike(ba[i]!, bb[k]!, za[i]!, zb[k]!);
    // the same number, and a good part of the words
    const same = a[i]!.no !== undefined && a[i]!.no === b[k]!.no ? 0.08 : 0;
    return s + same;
  };
  const LIKE = 0.5;
  // in order: the pairs that add up to the most
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w);
  const memo = new Float64Array(a.length * b.length || 1).fill(-1);
  const at = (i: number, k: number): number => {
    const j = i * b.length + k;
    if (memo[j]! < 0) memo[j] = score(i, k);
    return memo[j]!;
  };
  for (let i = a.length - 1; i >= 0; i--)
    for (let k = b.length - 1; k >= 0; k--) {
      const s = at(i, k);
      best[i * w + k] = Math.max(best[(i + 1) * w + k]!, best[i * w + k + 1]!, s >= LIKE ? best[(i + 1) * w + k + 1]! + s : 0);
    }
  const pairs: { a?: number; b?: number }[] = [];
  let [i, k] = [0, 0];
  while (i < a.length || k < b.length) {
    const s = i < a.length && k < b.length ? at(i, k) : 0;
    if (i < a.length && k < b.length && s >= LIKE && Math.abs(best[i * w + k]! - (best[(i + 1) * w + k + 1]! + s)) < 1e-9) pairs.push({ a: i++, b: k++ });
    else if (i < a.length && (k >= b.length || best[(i + 1) * w + k]! >= best[i * w + k + 1]!)) pairs.push({ a: i++ });
    else pairs.push({ b: k++ });
  } // prettier-ignore
  // one that went somewhere else
  const lone = pairs.filter((p) => p.b === undefined);
  const moved = new Map<number, number>();
  for (const p of lone) {
    const to = pairs
      .filter((q) => q.a === undefined && ![...moved.values()].includes(q.b!))
      .map((q) => ({ b: q.b!, s: at(p.a!, q.b!) }))
      .sort((x, y) => y.s - x.s)[0];
    if (to !== undefined && to.s >= 0.72 && za[p.a!]! >= 4) moved.set(p.a!, to.b);
  }
  const over = (l: readonly Block[], n: number): string | undefined => {
    for (let j = n; j >= 0; j--) if (l[j]!.head === true && j !== n) return l[j]!.text;
    return undefined;
  };
  const changes: Change[] = [];
  const put = (c: Omit<Change, 'id'>): void => void changes.push({ id: `c${changes.length + 1}`, ...c });
  const near_ = (n: number | undefined, m: number | undefined): { under?: string; no?: string } => {
    const u = m !== undefined ? over(b, m) : over(a, n!);
    const no = m !== undefined ? b[m]!.no : a[n!]!.no;
    return { ...(u !== undefined ? { under: u } : {}), ...(no !== undefined ? { no } : {}) };
  };
  let same = 0;
  const shown: { a?: number; b?: number; same: boolean }[] = [];
  const goneTo = new Set(moved.values());
  const step = (x: number, y: number, isMoved: boolean): boolean => {
    const [p, q] = [a[x]!, b[y]!];
    if (p.text === q.text && !isMoved) {
      if ((p.no ?? '') !== (q.no ?? '')) put({ kind: 'number', a: x, b: y, parts: [{ kind: 'same', text: q.text }], swaps: [{ from: p.no ?? 'no number', to: q.no ?? 'no number' }], ...near_(x, y) });
      else same++;
      return true;
    }
    const parts = p.text === q.text ? [{ kind: 'same' as const, text: q.text }] : partsOf(p.text, q.text);
    const marks = plain(p.text) === plain(q.text);
    const swaps = marks ? [] : swapsOf(p.text, q.text, o.today);
    const neg = (t: string): number => (t.match(NEG) ?? []).length;
    const [wa, wb] = [o.who?.(p.text), o.who?.(q.text)];
    const modal = (t: string): string | undefined => MUST.exec(t)?.[0].toLowerCase();
    const kind: ChangeKind = marks ? (isMoved ? 'moved' : 'marks') : neg(p.text) !== neg(q.text) && MUST.test(p.text) && MUST.test(q.text) && Math.abs(za[x]! - zb[y]!) <= 6 && wa === wb ? 'turned' : wa !== undefined && wb !== undefined && wa !== wb ? 'who' : swaps.length > 0 ? 'figure' : modal(p.text) !== modal(q.text) && modal(p.text) !== undefined && modal(q.text) !== undefined ? 'turned' : 'words';
    put({ kind, a: x, b: y, parts, swaps, ...near_(x, y) });
    return false;
  }; // prettier-ignore
  for (const p of pairs) {
    if (p.a !== undefined && p.b !== undefined) shown.push({ a: p.a, b: p.b, same: step(p.a, p.b, false) });
    else if (p.a !== undefined) {
      const to = moved.get(p.a);
      if (to === undefined) {
        put({ kind: 'gone', a: p.a, parts: [{ kind: 'gone', text: a[p.a]!.text }], swaps: [], ...near_(p.a, undefined) });
        shown.push({ a: p.a, same: false });
      } else {
        step(p.a, to, true);
        shown.push({ a: p.a, b: to, same: false });
      }
    } else if (!goneTo.has(p.b!)) {
      put({ kind: 'new', b: p.b!, parts: [{ kind: 'new', text: b[p.b!]!.text }], swaps: [], ...near_(undefined, p.b) });
      shown.push({ b: p.b!, same: false });
    }
  }
  return { changes, same, pairs: shown };
}
/** The second version, made of the first and what was said to have changed. */
export function replay(a: readonly Block[], c: Compared): Block[] {
  const made = new Map<number, Block>();
  const by = new Map(c.changes.filter((x) => x.b !== undefined).map((x) => [x.b!, x]));
  for (const p of c.pairs) {
    if (p.b === undefined) continue;
    const x = by.get(p.b);
    const old = p.a === undefined ? undefined : a[p.a]!;
    const text = x === undefined ? old!.text : x.parts.filter((q) => q.kind !== 'gone').map((q) => q.text).join(''); // prettier-ignore
    made.set(p.b, { text });
  }
  return [...made.entries()].sort((x, y) => x[0] - y[0]).map(([, v]) => v);
}
const ORDER: readonly ChangeKind[] = ['turned', 'who', 'figure', 'new', 'gone', 'words', 'moved', 'number', 'marks'];
/** What matters most first: what was turned round, whom it binds, figures; numbering and commas last. */
export const byWeight = (l: readonly Change[]): Change[] => [...l].sort((x, y) => ORDER.indexOf(x.kind) - ORDER.indexOf(y.kind));
export const isSmall = (c: Change): boolean => c.kind === 'number' || c.kind === 'marks' || c.kind === 'moved';
/** Are these two versions of one paper, and how much of it do they share? */
export function shared(a: readonly Block[], b: readonly Block[]): number {
  const [x, y] = [new Set(a.map(key)), new Set(b.map(key))];
  const exact = [...x].filter((t) => y.has(t)).length / Math.max(1, Math.min(x.size, y.size));
  const words = (l: readonly Block[]): Set<string> => new Set(l.flatMap((t) => rootsOf(t.text)));
  const [p, q] = [words(a), words(b)];
  const both = [...p].filter((t) => q.has(t)).length / Math.max(1, Math.max(p.size, q.size));
  return Math.max(exact, both);
}
/** Where the words of a change stand in the second version, or in the first where they are gone. */
export function placeOf(c: Change): Place | undefined {
  const b = c.b ?? c.a;
  if (b === undefined) return undefined;
  let at = 0;
  let [from, to] = [-1, 0];
  for (const p of c.parts) {
    const here = c.b === undefined ? p.kind !== 'new' : p.kind !== 'gone';
    if (p.kind !== 'same' && from < 0) from = at;
    if (here) at += p.text.length;
    if (p.kind !== 'same') to = at;
  }
  return { b, from: Math.max(0, from), to: Math.max(to, from) };
}
