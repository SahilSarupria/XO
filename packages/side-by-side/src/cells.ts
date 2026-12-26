/** ADR 0124 — when two cells say the same: 1,20,000 and ₹120000.00; 3 Jan 2026 and 2026-01-03; Yes and ✓; "Smith, John" and John Smith. */
import { datesFrom, datesIn, normalizeText, numbersIn } from '@xo/document-fields';
import { bare } from './read.js';

export type Order = 'DMY' | 'MDY';
interface Figure {
  readonly n: number;
  /** The smallest step it was written in: 0.01 for 12.50, 10,000 for 1.2 lakh. */
  readonly step: number;
  readonly percent: boolean;
  readonly with: string;
}
export interface Cell {
  readonly raw: string;
  readonly empty: boolean;
  readonly words: readonly string[];
  readonly figure?: Figure;
  readonly day?: Readonly<Record<Order, string | undefined>>;
  /** "3 Jan", with no year. */
  readonly monthDay?: string;
  readonly yes?: boolean;
}
const EMPTY = /^(?:[-–—.?]*|n\/?a|nil|null|none|blank|unknown|not (?:given|available|found|known|stated|specified))$/i;
const YES = new Map<string, boolean>(
  (
    [
      ['yes', true],
      ['y', true],
      ['true', true],
      ['✓', true],
      ['✔', true],
      ['✅', true],
      ['no', false],
      ['n', false],
      ['false', false],
      ['✗', false],
      ['✘', false],
      ['❌', false],
    ] as const
  ).map((x) => x),
);
const TIMES: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  lakh: 1e5,
  lac: 1e5,
  million: 1e6,
  mn: 1e6,
  m: 1e6,
  crore: 1e7,
  cr: 1e7,
  billion: 1e9,
  bn: 1e9,
};
const MONEY = /₹|\$|€|£|¥|\b(?:rs\.?|inr|usd|us\$|eur|gbp|aed|sgd|cad|aud|rupees|dollars|euros|pounds)(?![\p{L}])/giu;
export const wordsOf = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}\p{M}]+(?:[.'’/_#-][\p{L}\p{N}\p{M}]+)*/gu)
    ?.map((w) => w.replace(/[.'’]/g, '')) ?? [];

function figureOf(t: string): Figure | undefined {
  const s = t.replace(MONEY, ' ').replace(/\/-/g, ' ').trim();
  const big = /^([-(]?\s*\d[\d,]*(?:\.\d+)?)\s*(k|thousand|lakhs?|lacs?|m|mn|million|crores?|cr|bn|billion)\b\.?\)?$/i.exec(s);
  if (big !== null) {
    const by = TIMES[big[2]!.toLowerCase().replace(/s$/, '')]!;
    const n = numbersIn(big[1]!)[0];
    // "12,400 Cr" is a credit in a statement, not crores: only a small figure is multiplied
    if (n !== undefined && Math.abs(n) < 1000) {
      const decimals = (big[1]!.split('.')[1] ?? '').length;
      return { n: n * by, step: by / 10 ** decimals, percent: false, with: '' };
    }
  }
  const ns = numbersIn(s.replace(/%/g, ' '));
  if (ns.length !== 1) return undefined;
  const around = wordsOf(s.replace(/[-(]?\s*\d[\d,]*(?:\.\d+)?\s*[%)]?/, ' '));
  if (around.length > 3 || around.some((w) => /\d/.test(w))) return undefined;
  const decimals = (/\d\.(\d+)/.exec(s)?.[1] ?? '').length;
  return { n: ns[0]!, step: 10 ** -decimals, percent: s.includes('%'), with: around.filter((w) => w !== 'cr' && w !== 'dr').join(' ') };
}

export function cellOf(raw: string): Cell {
  const t = normalizeText(bare(raw));
  if (EMPTY.test(t)) return { raw: t, empty: true, words: [] };
  const words = wordsOf(t);
  const yes = YES.get(t.toLowerCase());
  const letters = words.filter((w) => !/\d/.test(w)).length;
  const [dmy, mdy] = letters <= 4 && /\d/.test(t) && t.length <= 40 ? [datesIn(t, 'DMY'), datesIn(t, 'MDY')] : [[], []];
  if (dmy.length === 1 || mdy.length === 1)
    return {
      raw: t,
      empty: false,
      words,
      day: { DMY: dmy.length === 1 ? dmy[0] : undefined, MDY: mdy.length === 1 ? mdy[0] : undefined },
    };
  // a leap year, so 29 February is a day too
  const near = letters >= 1 && letters <= 3 && /\d/.test(t) && t.length <= 30 ? datesFrom(t, '2000-01-01') : [];
  if (near.length === 1 && dmy.length + mdy.length === 0) return { raw: t, empty: false, words, monthDay: near[0]!.slice(5) };
  const figure = figureOf(t);
  return {
    raw: t,
    empty: words.length === 0 && figure === undefined && yes === undefined,
    words,
    ...(figure !== undefined ? { figure } : {}),
    ...(yes !== undefined ? { yes } : {}),
  };
}
/** "Smith, John" as John Smith; everything else in its own order. */
function phraseOf(c: Cell): string {
  const m = /^([^,;]+),\s*([^,;]+)$/.exec(c.raw);
  const [a, b] = m === null ? [[], []] : [wordsOf(m[1]!), wordsOf(m[2]!)];
  return m !== null && a.length <= 2 && b.length <= 2 && a.length > 0 && b.length > 0 ? [...b, ...a].join(' ') : c.words.join(' ');
}
/** Several things in one cell, in whatever order they stand. */
const listOf = (c: Cell): string[] =>
  c.raw
    .split(/[;,\n]|\s\/\s|\s&\s|\sand\s/)
    .map((p) => wordsOf(p).join(' '))
    .filter((p) => p !== '')
    .sort();

export type Same = 'same' | 'rounded' | 'differs';
export interface Orders {
  readonly ours: Order;
  readonly theirs: Order;
}
export function sameCell(a: Cell, b: Cell, o: Orders): Same {
  if (a.empty || b.empty) return a.empty === b.empty ? 'same' : 'differs';
  if (a.yes !== undefined && b.yes !== undefined) return a.yes === b.yes ? 'same' : 'differs';
  if ((a.day ?? a.monthDay) !== undefined && (b.day ?? b.monthDay) !== undefined) {
    if (a.day !== undefined && b.day !== undefined)
      return a.day[o.ours] !== undefined && a.day[o.ours] === b.day[o.theirs] ? 'same' : 'differs';
    const [x, y] = [a.monthDay ?? a.day![o.ours]?.slice(5), b.monthDay ?? b.day![o.theirs]?.slice(5)];
    return x !== undefined && x === y ? 'same' : 'differs';
  }
  if (a.figure !== undefined && b.figure !== undefined) {
    const [x, y] = [a.figure, b.figure];
    if (x.with !== y.with && x.with !== '' && y.with !== '' && !x.with.startsWith(y.with) && !y.with.startsWith(x.with)) return 'differs';
    const near = (p: number, q: number) => Math.abs(p - q) <= 1e-9 * Math.max(1, Math.abs(p), Math.abs(q));
    if (near(x.n, y.n)) return 'same';
    // 18% and 0.18
    if (x.percent !== y.percent && (near(x.percent ? x.n / 100 : x.n, y.percent ? y.n / 100 : y.n) || near(x.n, y.n))) return 'same';
    // one is the other, written shorter: 1.2 lakh for 1,18,750, or 1,234.57 for 1,234.5678. A small whole number is not a short 3.4
    const step = Math.max(x.step, y.step);
    if (
      x.step !== y.step &&
      Math.abs(x.n - y.n) <= step / 2 + 1e-9 &&
      (step < 1 || Math.min(Math.abs(x.n), Math.abs(y.n)) >= 100 * step || step > 1)
    )
      return 'rounded';
    return 'differs';
  }
  if (a.words.length === 0) return 'differs';
  if (a.words.join(' ') === b.words.join(' ') || phraseOf(a) === phraseOf(b)) return 'same';
  const [x, y] = [listOf(a), listOf(b)];
  return x.length > 1 && x.join('\n') === y.join('\n') ? 'same' : 'differs';
}
/** One word for what a cell says, so that columns and rows are found by what is in them. */
export const markOf = (c: Cell, order: Order): string =>
  c.empty
    ? ''
    : c.day !== undefined
      ? (c.day[order] ?? c.raw.toLowerCase())
      : c.monthDay !== undefined
        ? c.monthDay
        : c.figure !== undefined
          ? `${Math.round(c.figure.n * 100) / 100}`
          : phraseOf(c);
