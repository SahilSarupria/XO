/**
 * ADR 0137 — a page somebody asked for: its text, the facts for it and where each comes from, and what only a person knows, left open.
 * The text is plain: "# " and "## " head it, "- " and "☐ " begin a line of a list, "| … |" is a row, and "[…]" is still to be filled.
 */
import { figuresIn, type Figure } from '@xo/made-from';
import type { View } from '@xo/pictures';

export type What = 'message' | 'paper' | 'summary' | 'steps' | 'notice';
/** Where a fact stands, so that a person can look. */
export type From =
  | { readonly kind: 'row'; readonly table: string; readonly source: string; readonly row: number; readonly column: string }
  /** Worked out from rows: how, never the number. */
  | { readonly kind: 'figure'; readonly source: string; readonly view: View; readonly read: string }
  | { readonly kind: 'text'; readonly source: string; readonly sentence: string }
  /** The day it is, or the day a word like "Friday" means. */
  | { readonly kind: 'day' }
  | { readonly kind: 'name' };
export interface Fact {
  readonly id: string;
  readonly label: string;
  /** As it stands in the text. */
  readonly as: string;
  readonly from: From;
}
export interface Say {
  readonly say: string;
  /** Why it is offered: "the last time, 14 December 2026". */
  readonly why?: string;
  readonly from?: From;
}
export interface Blank {
  readonly label: string;
  readonly say: readonly Say[];
}
export interface Page {
  readonly what: What;
  /** What the person called it. */
  readonly called: string;
  readonly title: string;
  readonly subject?: string;
  readonly to?: { readonly name: string; readonly email?: string; readonly row?: Extract<From, { kind: 'row' }> };
  readonly text: string;
  readonly facts: readonly Fact[];
  readonly blanks: readonly Blank[];
  /** The records it could be about as well: "which repair?". */
  readonly pick?: { readonly label: string; readonly on: string; readonly say: readonly { readonly id: string; readonly label: string }[] };
  /** For everybody of a list, not for one of them. */
  readonly every?: { readonly table: string; readonly source: string };
  /** The list says otherwise than the person did: "ready", where its status is Collected. */
  readonly against?: { readonly column: string; readonly says: string };
  /** What was said of it that others can share: everybody like this one is everybody for whom that holds. */
  readonly like?: readonly { readonly column: string; readonly value: string; readonly not?: true }[];
  /** Rows that were not counted in, and what they say: a person can have them put in. */
  readonly leftOut?: { readonly rows: number; readonly says: string };
}

export class Facts {
  readonly all: Fact[] = [];
  /** Keeps it, and gives back how it stands in the text. */
  add(label: string, as: string, from: From): string {
    const v = as.replace(/\s+/g, ' ').trim();
    if (v !== '' && !this.all.some((f) => f.as === v && f.label === label))
      this.all.push({ id: `f${this.all.length + 1}`, label, as: v, from });
    return v;
  }
}

export const BLANK = /\[([^[\]\n]{1,160})\]/g;
export interface Span {
  readonly from: number;
  readonly to: number;
  /** `sum`: added up on the page. `yours`: a figure the person wrote. `unknown`: nothing here says it. */
  readonly is: 'fact' | 'blank' | 'sum' | 'yours' | 'unknown';
  readonly fact?: string;
}
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const alike = (a: Figure, b: Figure) =>
  Math.abs(a.n - b.n) < 1e-9 &&
  (a.kind === b.kind ||
    (a.kind !== 'date' && a.kind !== 'time' && b.kind !== 'date' && b.kind !== 'time' && (a.kind === 'number' || b.kind === 'number')));
const PLAIN = new Set(
  'january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday i dear hello hi thank thanks kind best warm regards yours subject re total ps faq ok am pm the a an and of for we you your our happy new year merry christmas easter good morning afternoon evening it its this that these those they he she his her their there here if when what where who why how in on at to by from with as is are was were has have had will would can could may please not no yes all any each every some so but or'.split(
    ' ',
  ),
);
/**
 * The text held against its facts: what comes from the records, what is still open, what the person wrote, and what nothing says. `names`
 * looks at names as well, for a text a model wrote; `known` is everything else that may be named without being a fact.
 */
export function held(
  text: string,
  facts: readonly Fact[],
  o: { readonly said?: string; readonly names?: boolean; readonly known?: string } = {},
): Span[] {
  const out: Span[] = [];
  const free = (a: number, b: number) => !out.some((s) => a < s.to && b > s.from);
  for (const m of text.matchAll(BLANK)) out.push({ from: m.index, to: m.index + m[0].length, is: 'blank' });
  for (const s of sumsIn(text)) if (free(s.from, s.to)) out.push({ ...s, is: 'sum' });
  for (const s of countsIn(text)) out.push({ ...s, is: 'yours' });
  // a value never stands for a part of a longer day or time: 26 is not in "26 March 2027"
  const days = figuresIn(text).filter((g) => g.kind === 'date' || g.kind === 'time');
  const within = (a: number, b: number) => days.some((g) => g.from <= a && g.to >= b && g.to - g.from > b - a);
  for (const f of [...facts].sort((a, b) => b.as.length - a.as.length)) {
    if (f.as.length < 2 && !/\d/.test(f.as)) continue;
    for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc(f.as)}(?![\\p{L}\\p{N}]|[.,]\\d)`, 'gu')))
      if (free(m.index, m.index + m[0].length) && !within(m.index, m.index + m[0].length))
        out.push({ from: m.index, to: m.index + m[0].length, is: 'fact', fact: f.id });
  }
  const own = figuresIn(o.said ?? '');
  const figures = facts.map((f) => [f, figuresIn(f.as)] as const);
  for (const g of figuresIn(text)) {
    if (!free(g.from, g.to)) continue;
    const f = figures.find(([, xs]) => xs.some((x) => alike(x, g)))?.[0];
    if (f !== undefined) out.push({ from: g.from, to: g.to, is: 'fact', fact: f.id });
    else out.push({ from: g.from, to: g.to, is: own.some((x) => alike(x, g)) ? 'yours' : 'unknown' });
  }
  if (o.names === true) {
    const known = ` ${[o.known ?? '', o.said ?? '', ...facts.map((f) => f.as)]
      .join(' ')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    // a year on its own is no figure anywhere else; here somebody says that something was so
    for (const m of text.matchAll(/(?<![\p{L}\p{N}.,-])(?:19|20)\d\d(?![\p{L}\p{N}-]|[.,]\d)/gu))
      if (free(m.index, m.index + 4) && !known.includes(` ${m[0]} `)) out.push({ from: m.index, to: m.index + 4, is: 'unknown' });
    const NAME = /\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+)*/gu;
    for (const m of text.matchAll(NAME)) {
      if (/[\p{L}\p{N}]/u.test(text[m.index - 1] ?? '') || /^#/.test(text.slice(text.lastIndexOf('\n', m.index) + 1))) continue;
      const words = [...m[0].matchAll(/[\p{L}'’-]+/gu)].map((w) => ({
        at: m.index + w.index,
        end: m.index + w.index + w[0].length,
        is: w[0]
          .toLowerCase()
          .replace(/['’]s$/, '')
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean),
      }));
      // a capital says nothing about the first word of a sentence: there, a name is two of them or more
      const begins = !/[\p{Ll}\p{N},;:)’”"] $/u.test(text.slice(Math.max(0, m.index - 2), m.index));
      while (words.length > 0 && words[0]!.is.every((w) => PLAIN.has(w))) words.shift();
      if (words.length === 0 || (begins && words[0]!.at === m.index && words.length < 2)) continue;
      const [from, to] = [words[0]!.at, words[words.length - 1]!.end];
      if (free(from, to) && words.some((w) => w.is.some((x) => !PLAIN.has(x) && !known.includes(` ${x} `))))
        out.push({ from, to, is: 'unknown' });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}

// ---- sums on the page ------------------------------------------------------------------------------------------------------------------

export const cellsOf = (line: string): string[] | undefined =>
  /^\s*\|.*\|\s*$/.test(line)
    ? line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim())
    : undefined;
export const rowOf = (cells: readonly string[]): string => `| ${cells.map((c) => c.replace(/[|\n]+/g, ' ').trim()).join(' | ')} |`;
const only = (s: string): Figure | undefined => {
  const f = figuresIn(s).filter((x) => x.kind !== 'date' && x.kind !== 'time');
  return f.length === 1 ? f[0] : undefined;
};
/** Money as it is written on a page, with its pence. */
export const money = (n: number, sign: string, grouping: 'indian' | 'western' = 'western'): string =>
  `${n < 0 ? '−' : ''}${sign}${Math.abs(n).toLocaleString(grouping === 'indian' ? 'en-IN' : 'en-GB', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const HOW_MANY = 'How many';
export const EACH = 'Each';
/**
 * Every sum on the page, worked out again: a line is how many times each, and a row that begins with "Total" is the lines above it. Where a
 * line is still open so is the total. Nobody has to remember to do it after a change, and no model is asked to.
 */
export function addUp(text: string, grouping: 'indian' | 'western' = 'western'): string {
  const lines = text.split('\n');
  let head: string[] | undefined;
  let sum = 0;
  let sign = '';
  let open = false;
  let any = false;
  const signOf = (raw: string) => /[₹$€£¥]/.exec(raw)?.[0] ?? '';
  for (let i = 0; i < lines.length; i++) {
    const c = cellsOf(lines[i]!);
    if (c === undefined) {
      head = undefined;
      continue;
    }
    if (head === undefined) {
      [head, sum, sign, open, any] = [c, 0, '', false, false];
      continue;
    }
    const last = c.length - 1;
    if (/^total\b/i.test(c[0]!)) {
      if (any || open) {
        c[last] = open ? '[Total]' : money(Math.round(sum * 100) / 100, sign, grouping);
        lines[i] = rowOf(c);
      }
      continue;
    }
    const [many, each] = [head.indexOf(HOW_MANY), head.indexOf(EACH)];
    if (many > 0 && each > 0) {
      const [a, b] = [only(c[many] ?? ''), only(c[each] ?? '')];
      if (b !== undefined) sign = signOf(c[each]!) || sign;
      c[last] = a !== undefined && b !== undefined ? money(Math.round(a.n * b.n * 100) / 100, signOf(c[each]!), grouping) : '[Amount]';
      lines[i] = rowOf(c);
    }
    const f = only(c[last] ?? '');
    if (f !== undefined) {
      sum += f.n;
      sign = signOf(c[last]!) || sign;
      any = true;
    } else if (/\[[^\]]+\]/.test(c[last] ?? '')) open = true;
  }
  return lines.join('\n');
}
/** The sums XO did on the page: they come from the lines, and are nobody's claim. */
export function sumsIn(text: string): { readonly from: number; readonly to: number }[] {
  const out: { from: number; to: number }[] = [];
  let at = 0;
  let head: string[] | undefined;
  for (const l of text.split('\n')) {
    const c = cellsOf(l);
    if (c === undefined) head = undefined;
    else if (head === undefined) head = c;
    else if (/^total\b/i.test(c[0]!) || (head.includes(HOW_MANY) && head.includes(EACH))) {
      const from = at + l.lastIndexOf(c.at(-1)!);
      if (!/^\[/.test(c.at(-1)!)) out.push({ from, to: from + c.at(-1)!.length });
    }
    at += l.length + 1;
  }
  return out;
}
/** How many of each: what the person asked for. */
function countsIn(text: string): { readonly from: number; readonly to: number }[] {
  const out: { from: number; to: number }[] = [];
  let at = 0;
  let k = -1;
  for (const l of text.split('\n')) {
    const c = cellsOf(l);
    if (c === undefined) k = -1;
    else if (k < 0) k = c.includes(HOW_MANY) ? c.indexOf(HOW_MANY) : 99;
    else if (k < c.length && /\d/.test(c[k]!)) {
      const from =
        at +
        l
          .split('|')
          .slice(0, k + 1)
          .join('|').length +
        1 +
        (l.split('|')[k + 1]!.length - l.split('|')[k + 1]!.trimStart().length);
      out.push({ from, to: from + c[k]!.length });
    }
    at += l.length + 1;
  }
  return out;
}
/** What is still open, each once. */
export const openIn = (text: string): string[] => [...new Set([...text.matchAll(BLANK)].map((m) => m[1]!))];
export const fillIn = (text: string, label: string, say: string): string => text.split(`[${label}]`).join(say);
