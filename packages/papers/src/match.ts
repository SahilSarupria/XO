/**
 * ADR 0144 — which value of a paper a column asks for. Every value is held against the words beside it; the best is taken, what else it could
 * be is kept, and what is not certain says why. Nothing is made up: what no paper says stays empty.
 */
import { factsOf, type Fact } from './facts.js';
import { mendAmounts } from './habit.js';
import { BEGINS_NO_NAME } from './lexicon/called.js';
import { COMPANY, CONCEPTS, DEAR, HEADING, PAPER_WORD, SAID, SOMEBODY, STREET } from './lexicon/concepts.js';
import { lay, spotOf, type Cell, type Laid, type Paper, type Placed, type Spot } from './page.js';
import { foundIn, namesIn, plain, type Found, type Kind, type Order } from './values.js';
import { aside, conceptOf, family, norm, specific, type Want } from './want.js';

/** Why a person should look: another value fits as well; no word on the paper says it is this; hard to read; day and month could be swapped. */
export type Doubt = 'two' | 'guess' | 'blurred' | 'order' | 'sum' | 'odd';
export interface Read {
  readonly value: string | number;
  readonly kind: Kind;
  /** As the paper has it. */
  readonly text: string;
  readonly spot: Spot;
  /** The words of the paper that say what it is. */
  readonly label: string;
  readonly score: number;
  readonly currency?: string;
  readonly doubt?: Doubt;
  /** What else it could be, best first. */
  readonly others: readonly { readonly value: string | number; readonly text: string; readonly spot: Spot; readonly label: string }[];
}
export interface Known {
  readonly id: string;
  readonly laid: Laid;
  readonly facts: readonly Fact[];
}
/** The words that stand on a paper and hold no figure: what it is laid out with. */
export const frameOf = (k: Known): Set<string> =>
  new Set(k.laid.cells.map((c) => (/\d/.test(c.text) ? '' : plain(c.text))).filter((t) => t.length > 2));
export const know = (id: string, paper: Paper, order: Order = 'DMY'): Known => {
  const laid = mendAmounts(lay(paper));
  return { id, laid, facts: factsOf(laid, { order }) };
};

interface Candidate {
  readonly value: string | number;
  readonly kind: Kind;
  readonly text: string;
  readonly words: readonly Placed[];
  readonly page: number;
  readonly label: string;
  readonly score: number;
  readonly currency?: string;
  readonly mended?: boolean;
  readonly either?: string;
}

/** How well the words beside a value say what is asked for, 0 to 1. */
export function says(w: Want, label: string): number {
  const n = norm(label);
  if (n === '') return 0;
  const c = conceptOf(w.concept);
  let known = 0;
  if (c !== undefined && !(c.not?.test(n) ?? false)) for (const [re, x] of c.prints) if (x > known && re.test(n)) known = x;
  const words = specific(label).map(family);
  if (w.own.length === 0) {
    if (c === undefined) return 0;
    // "Ticket: CCR5512", "Receipt 1204": the paper's own name with a number beside it
    if (c.id === 'number' && w.paper === undefined && n.split(' ').every((x) => PAPER_WORD.test(x))) return 0.84;
    const more = words.filter((x) => !(c.plain ?? /^$/).test(x) && x !== family(c.id)).length;
    const on = n.split(' ').filter((x) => PAPER_WORD.test(x));
    // "our order number": printed as "your order", and the delivery note's own number is another one
    const same = w.paper?.some((x) => on.includes(x)) === true;
    const other = !same && w.paper !== undefined;
    return Math.min(
      1,
      Math.max(known, same && w.kind === 'code' ? 0.8 : same && known > 0.6 ? 0.96 : 0) -
        Math.min(0.12, more * 0.04) +
        (same ? 0.06 : 0) -
        (other ? (on.length > 0 ? 0.2 : 0.1) : 0),
    );
  }
  const by = aside(label);
  const hit =
    w.own.reduce((s, x) => s + (words.includes(x) ? (by.has(x) ? 0.75 : 1) : SAID[x]?.test(n) === true ? 0.95 : 0), 0) / w.own.length;
  if (hit === 0) return known * 0.42;
  const extra = words.filter((x) => !w.own.includes(x) && !(c?.plain ?? /^$/).test(x)).length;
  const t = hit * (0.7 + 0.3 / (1 + extra * 0.6));
  return Math.max(known > 0 ? Math.min(1, t * 0.9 + known * 0.1) : t * 0.96, known * 0.42);
}
/** The same for a sentence: the words count for more the nearer they stand. */
function saysIn(w: Want, before: string, after: string): number {
  const b = before.split(/\s+/).filter((x) => x !== '');
  let best = 0;
  // "sort code 20-11-43, account 5551…": what stands a few words before says which number it is
  if (w.concept === 'number' && conceptOf('number')?.not?.test(norm(b.slice(-7).join(' '))) === true) return 0;
  for (const k of [2, 3, 4, 6, 9]) {
    if (b.length < k && best > 0) break;
    best = Math.max(best, says(w, b.slice(-k).join(' ')) * (k <= 4 ? 0.95 : k <= 6 ? 0.88 : 0.74));
  }
  const a = after
    .split(/\s+/)
    .filter((x) => x !== '')
    .slice(0, 3)
    .join(' ');
  return Math.max(best, a === '' ? 0 : says(w, a) * 0.72);
}

const fits = (kind: Want['kind'], f: Found): number => {
  if (kind === f.kind) return 1;
  if (kind === 'money') return f.kind === 'number' ? 0.8 : 0;
  if (kind === 'text') return f.kind === 'name' ? 0.9 : 0;
  if (kind === 'number')
    return f.kind === 'percent'
      ? 0.95
      : f.kind === 'money' && f.currency === undefined
        ? 0.9
        : f.kind === 'code' && /^\d+$/.test(String(f.value))
          ? 0.6
          : 0;
  if (kind === 'code') return f.kind === 'number' ? 0.95 : f.kind === 'phone' ? 0.3 : 0;
  return 0;
};
const digits = (s: string) => /\d/.test(s);

/** What a fact gives for a want: the value of the right kind in it, or all of it where any will do. */
function taken(
  w: Want,
  f: Fact,
):
  | {
      readonly value: string | number;
      readonly kind: Kind;
      readonly text: string;
      readonly words: readonly Placed[];
      readonly fit: number;
      readonly found?: Found;
    }
  | undefined {
  const whole = { value: f.text, text: f.text, words: f.words };
  const part = (x: Found) => {
    if (f.one !== undefined) return { value: x.value, kind: x.kind, text: x.text, words: f.words, found: x };
    let at = 0;
    const words = f.words.filter((p) => {
      const from = f.text.indexOf(p.text, Math.max(0, at - 1));
      const s = from < 0 ? at : from;
      at = s + p.text.length;
      return s < x.to && at > x.from;
    });
    return { value: x.value, kind: x.kind, text: x.text, words: words.length > 0 ? words : f.words, found: x };
  };
  if (w.kind === 'any') {
    if (f.how === 'said' || f.how === 'inside') {
      const x = f.found[0]!;
      return x.kind === 'name' ||
        x.kind === 'code' ||
        x.kind === 'date' ||
        x.kind === 'money' ||
        x.kind === 'number' ||
        x.kind === 'percent'
        ? { ...part(x), fit: 0.8 }
        : undefined;
    }
    const main = f.found.find((x) => x.to - x.from >= f.text.length * 0.6 && x.kind !== 'name' && x.kind !== 'code');
    if (main !== undefined) return { ...part(main), fit: 1 };
    if (f.text.split(/\s+/).length > 12) return undefined;
    return { ...whole, kind: 'text', fit: 0.96 };
  }
  if (w.kind === 'name') {
    const x = f.found.find((y) => y.kind === 'name');
    if (x !== undefined) return { ...part(x), fit: 1 };
    // a name of one word, or one no list of words would call a name, where the paper plainly says that it is one
    if (f.how !== 'said' && f.how !== 'inside' && !digits(f.text) && f.text.split(/\s+/).length <= 5)
      return { ...whole, kind: 'name', fit: 0.8 };
    return undefined;
  }
  if (w.kind === 'text') {
    if (f.how === 'said' || f.how === 'inside' || f.text.split(/\s+/).length > 12) return undefined;
    return { ...whole, kind: 'text', fit: 1 };
  }
  if (
    w.kind === 'code' &&
    f.how !== 'said' &&
    f.how !== 'inside' &&
    (digits(f.text) || /^[\p{Lu}\d-]{4,12}$/u.test(f.text)) &&
    f.text.length <= 24 &&
    f.text.split(/\s+/).length <= 4
  ) {
    const other = f.found.find((x) => x.kind === 'date' || x.kind === 'money' || x.kind === 'email');
    if (other === undefined) return { ...whole, kind: 'code', fit: 1 };
  }
  let best: { x: Found; k: number } | undefined;
  for (const x of f.found) {
    // "your reference is 251 891 1071": it looks like a phone number, and is what the words before it say
    const k = w.kind === 'code' && x.kind === 'phone' && !/\b(?:phone|tel|call|mobile|fax|ring)/i.test(f.label) ? 0.9 : fits(w.kind, x);
    if (k > 0 && (best === undefined || k > best.k)) best = { x, k };
  }
  return best === undefined ? undefined : { ...part(best.x), fit: best.k };
}

/** Who made the paper: said so, or what stands largest at its head and is neither its title nor an address. */
export function senders(k: Known, still: ReadonlySet<string> | undefined): Candidate[] {
  const { laid } = k;
  const out: Candidate[] = [];
  // whom it is addressed to is not who sent it, however large the name stands
  const to = conceptOf('addressee')!;
  const names = new Set(
    k.facts
      .filter((f) => (f.how === 'below' || f.how === 'beside' || f.how === 'colon') && to.prints[0]![0].test(norm(f.label)))
      .map((f) => f.words[0]),
  );
  const theirs = new Set(laid.cells.filter((c) => names.has(c.words[0])));
  const top = laid.lines.filter((l) => l.page === laid.lines[0]?.page && l.t < (laid.depth[0] ?? 1400) * 0.3);
  const most = Math.max(1, ...top.flatMap((l) => l.cells.map((c) => c.tall)));
  for (const [i, line] of top.entries())
    for (const c of line.cells) {
      const t = c.text.trim();
      if (t.replace(/[^\p{L}]/gu, '').length < 3 || t.length > 60) continue;
      if (HEADING.test(t) || /[:：]/.test(t) || /@|\bwww\b/.test(t)) continue;
      const found = foundIn(t);
      if (found.some((f) => ['date', 'money', 'email', 'phone', 'percent'].includes(f.kind))) continue;
      const company = COMPANY.test(t);
      if (/^\d|\d{3,}/.test(t) || (/,\s*\p{Lu}/u.test(t) && !company)) continue;
      if (theirs.has(c)) continue;
      const words = t.split(/\s+/).length;
      let score = 0.3 + 0.42 * (c.tall / most) + (company ? 0.2 : 0) + (i === 0 ? 0.08 : i < 3 ? 0.04 : 0) - (words > 6 ? 0.3 : 0);
      if (still !== undefined) score += still.has(plain(t)) ? 0.08 : -0.25;
      if (BEGINS_NO_NAME.test(t)) score -= 0.35;
      if (STREET.test(t)) score -= 0.22;
      // who signs for them is not their name
      if (/\b(?:team|department|secretary|manager|director|treasurer|reception|office)$/i.test(t) && !company) score -= 0.3;
      out.push({ value: t, kind: 'text', text: t, words: c.words, page: c.page, label: '', score: Math.min(0.9, score) });
    }
  return out.sort((a, b) => b.score - a.score);
}

/** Everything on a paper that could be what is asked for, best first; one entry for each value. */
export function candidates(k: Known, w: Want, still?: ReadonlySet<string>): Candidate[] {
  const all: Candidate[] = [];
  const depth = k.laid.depth.reduce((a, b) => a + b, 0) || 1400;
  const c = conceptOf(w.concept);
  for (const f of k.facts) {
    const label =
      f.how === 'said'
        ? saysIn(w, f.label, f.after ?? '')
        : Math.max(says(w, f.label), f.after !== undefined ? says(w, f.after) * 0.86 : 0);
    if (label < 0.25) continue;
    const t = taken(w, f);
    if (t === undefined) continue;
    // "from the 3rd to the 9th": a "to" in the middle of words is nobody
    if (c?.id === 'addressee' && (f.how === 'said' || f.how === 'inside') && t.kind !== 'name') continue;
    let score = label * f.near * t.fit;
    // "Supplier   Ship to": what stands beside a name may be the next name
    if ((t.kind === 'text' || t.kind === 'name') && isName(t.text)) score *= 0.5;
    // "Reference FZAN5G" beside something else: its own name is part of it
    if (t.kind === 'code' && /\s/.test(t.text) && isNumbered(t.text)) score *= 0.6;
    if (c?.id === 'total' && t.kind === 'number' && t.found?.unit !== undefined) continue;
    // "Page 1 of 2" is on every paper and is the number of none
    if (c?.id === 'number' && /^(?:page|sheet)\b/i.test(t.text)) continue;
    // "VAT GB 288 4410 21": a bare number in the middle of words is seldom an amount
    if (w.kind === 'money' && t.kind !== 'money' && (f.how === 'inside' || f.how === 'said')) score *= 0.55;
    if (c?.id === 'total') score += 0.02 * Math.min(2, f.tall / k.laid.tall) + 0.03 * (f.line / Math.max(1, k.laid.lines.length));
    all.push({
      value: t.value,
      kind: t.kind,
      text: t.text,
      words: t.words,
      page: f.page,
      label: f.how === 'said' ? f.label.split(/\s+/).slice(-6).join(' ') : f.label !== '' ? f.label : (f.after ?? ''),
      score,
      ...(t.found?.currency !== undefined ? { currency: t.found.currency } : {}),
      ...(t.found?.mended === true ? { mended: true } : {}),
      ...(t.found?.either !== undefined ? { either: t.found.either } : {}),
    });
  }
  if (c?.id === 'sender') all.push(...senders(k, still));
  all.push(...begunBy(k, w));
  void depth;
  if (w.own.length === 0 || c?.id === 'person') all.push(...unsaid(k, w));
  const best = new Map<string, Candidate>();
  for (const x of all.sort((a, b) => b.score - a.score)) {
    const key = plain(x.value);
    if (key !== '' && !best.has(key)) best.set(key, x);
  }
  return [...best.values()];
}

/** Words that only ever name something on a paper: "Ship to", "Order number". */
const isName = (s: string): boolean => {
  const n = norm(s);
  return n.length < 24 && CONCEPTS.some((c) => c.prints.some(([re, x]) => x === 1 && re.source.startsWith('^') && re.test(n)));
};
const isNumbered = (s: string): boolean => /\b(?:number|nr|ref|reference|code|id)\b/.test(norm(s));
/** "Site Canal Side café", with nothing between the name and what it names; and whom a letter is to, where nothing else says who it is about. */
function begunBy(k: Known, w: Want): Candidate[] {
  const out: Candidate[] = [];
  for (const c of k.laid.cells) {
    const n = c.words.length;
    if (n < 2 || n > 8 || /[:：]/.test(c.text)) continue;
    const dear = DEAR.test(norm(c.words[0]!.text)) && w.own.length <= 1 && (w.concept === 'person' || SOMEBODY.test(norm(w.title)));
    const saysAt = (i: number) =>
      says(
        w,
        c.words
          .slice(0, i)
          .map((x) => x.text)
          .join(' '),
      );
    // the words that say it best, and no more of them than it takes
    const by = [1, 2, 3].filter((i) => i < n).sort((a, b) => saysAt(b) - saysAt(a) || a - b)[0]!;
    if (dear || w.own.length > 0 || w.kind === 'code') {
      const i = dear ? 1 : by;
      const rest = c.words.slice(i);
      const label = c.words
        .slice(0, i)
        .map((x) => x.text)
        .join(' ');
      const s = dear ? 0.62 : says(w, label);
      if (s < (w.kind === 'code' ? 0.75 : 0.85) && !dear) continue;
      const text = rest
        .map((x) => x.text)
        .join(' ')
        .replace(/,$/, '');
      // more words of a sentence, not a value
      if (!dear && /^\p{Ll}/u.test(text)) continue;
      const code = w.kind === 'code' && rest.length === 1 && /^[\p{Lu}\d-]{4,14}$/u.test(text);
      if (w.kind !== 'any' && w.kind !== 'text' && w.kind !== 'name' && !code) continue;
      const f = foundIn(text).find((x) => x.to - x.from >= text.length * 0.8);
      out.push({
        value: f !== undefined && f.kind !== 'code' && f.kind !== 'name' ? f.value : text,
        kind: f?.kind ?? (code ? 'code' : 'text'),
        text,
        words: rest,
        page: c.page,
        label,
        score: s * (dear ? 0.9 : code ? 0.92 : 0.8),
      });
    }
  }
  return out;
}

/** A value no word points to: the only day on the paper, the largest amount, the one name that stands out. Always for a person to see. */
function unsaid(k: Known, w: Want): Candidate[] {
  const kind = w.kind;
  if (kind !== 'date' && kind !== 'money' && kind !== 'name' && kind !== 'email' && kind !== 'phone') return [];
  const seen: { f: Found; c: Cell }[] = k.laid.cells.flatMap((c) =>
    foundIn(c.text, { picture: k.laid.from === 'picture' })
      .filter((f) => f.kind === kind)
      .map((f) => ({ f, c })),
  );
  if (seen.length === 0) return [];
  const make = (x: { f: Found; c: Cell }, score: number): Candidate => {
    let at = 0;
    const words = x.c.words.filter((p) => {
      const s = at;
      at += p.text.length + 1;
      return s < x.f.to && at - 1 > x.f.from;
    });
    return {
      value: x.f.value,
      kind,
      text: x.f.text,
      words: words.length > 0 ? words : x.c.words,
      page: x.c.page,
      label: '',
      score,
      ...(x.f.currency !== undefined ? { currency: x.f.currency } : {}),
      ...(x.f.either !== undefined ? { either: x.f.either } : {}),
    };
  };
  const only = new Set(seen.map((x) => plain(x.f.value))).size === 1;
  if (w.concept === 'due' || w.concept === 'expires' || w.concept === 'next' || w.concept === 'tax' || w.concept === 'net') return [];
  if (kind === 'money') {
    const top = seen.reduce((a, b) => (Number(b.f.value) > Number(a.f.value) ? b : a));
    return [make(top, only ? 0.62 : 0.5)];
  }
  if (kind === 'name') {
    // the one that is written larger than the rest
    const t = Math.max(...seen.map((x) => x.c.tall));
    const big = seen.filter((x) => x.c.tall > t * 0.92 && !COMPANY.test(x.c.text));
    return big.length === 1 || only ? [make(big[0] ?? seen[0]!, t > k.laid.tall * 1.35 ? 0.72 : 0.5)] : [];
  }
  if (kind === 'date') return [make(seen[0]!, only ? 0.7 : 0.45)];
  return [make(seen[0]!, only ? 0.72 : 0.5)];
}

const ENOUGH = 0.42;
export function readFrom(list: readonly Candidate[], o: { readonly orderKnown?: boolean } = {}): Read | undefined {
  const top = list[0];
  if (top === undefined || top.score < ENOUGH) return undefined;
  const near = list
    .slice(1)
    .filter((x) => x.score > Math.max(0.4, top.score - 0.3))
    .slice(0, 4);
  const least = Math.min(...top.words.map((x) => x.sure));
  const doubt: Doubt | undefined =
    near[0] !== undefined && top.score - near[0].score < 0.06 && top.score < 0.97
      ? 'two'
      : top.score < 0.6
        ? 'guess'
        : least < 0.6 || top.mended === true || top.words.some((x) => x.mended === true)
          ? 'blurred'
          : top.either !== undefined && o.orderKnown !== true
            ? 'order'
            : undefined;
  return {
    value: top.value,
    kind: top.kind,
    text: top.text,
    spot: spotOf(top.words, top.page),
    label: top.label,
    score: Math.round(top.score * 100) / 100,
    ...(top.currency !== undefined ? { currency: top.currency } : {}),
    ...(doubt !== undefined ? { doubt } : {}),
    others: near.map((x) => ({ value: x.value, text: x.text, spot: spotOf(x.words, x.page), label: x.label })),
  };
}
export { namesIn };
