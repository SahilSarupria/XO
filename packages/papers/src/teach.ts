/**
 * ADR 0145 — shown once, known from then on. A person points at a value on a paper; what is kept is how that sender's papers are laid out
 * (as prints that say nothing by themselves), the word that stands beside the value, and where it stands. The next paper of the same make is
 * read there first.
 */
import type { Fact } from './facts.js';
import { frameOf, senders, type Known, type Read } from './match.js';
import { spotOf, type Cell, type Placed, type Spot } from './page.js';
import { foundIn, plain, type Found } from './values.js';
import { norm, type Want } from './want.js';

export interface Taught {
  /** Which column it is for, by what it asks. */
  readonly column: string;
  /** The words that stand on papers of this make, as prints. */
  readonly frame: readonly string[];
  /** The word beside the value, plainly written; none where nothing stands beside it. */
  readonly label?: string;
  readonly spot: Spot;
  /** Where nothing stands beside it: what stands above and under it on every paper of the make, as prints, and how far off it is from there. */
  readonly near?: readonly { readonly print: string; readonly dx: number; readonly dy: number }[];
  /** What the value looks like (a day, an amount, a name, words), so that something else that stands there is not taken for it. */
  readonly look?: string;
  /** It was all that stands there, not a part of it. */
  readonly whole?: boolean;
  /** Of several that look like it there, the one it is: the second day of "1 May to 30 June". */
  readonly nth?: number;
}
export const columnKey = (w: Want): string =>
  `${w.concept ?? ''}|${[...w.own].sort().join('+')}|${w.concept === undefined && w.own.length === 0 ? norm(w.title) : ''}`;

/** A short print of some words: the same for the same words, and no way back from it. */
export function printOf(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  // a digit in front, so that a print is never taken for a mark that stands before one
  return `0${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
/**
 * Whose paper it is (`w`), the words that stand beside its values (`l`; `p` where they are half a sentence, as on an agreement), and the
 * lines that hold no figure: all as prints.
 */
export function framePrints(k: Known): string[] {
  const who = senders(k, undefined)[0]?.value;
  const labels = new Set(k.facts.filter((f) => f.how !== 'said').map((f) => labelOf(f.label)));
  labels.delete('');
  const some = [...labels].slice(0, 40);
  return [
    ...(typeof who === 'string' && plain(who).length > 3 ? [`w${printOf(plain(who))}`] : []),
    ...some.map((x) => `l${printOf(x)}`),
    ...some.filter((x) => x.split(' ').length >= 3).map((x) => `p${printOf(x)}`),
    ...[...frameOf(k)].map(printOf),
  ];
}
const marked = (x: readonly string[], c: string) => x.filter((p) => p.startsWith(c));
const share = (a: readonly string[], b: readonly string[], least: number): number => {
  const has = new Set(b);
  return Math.min(a.length, b.length) < least ? 0 : a.filter((x) => has.has(x)).length / Math.min(a.length, b.length);
};
/** Do both name their sender, and is it the same one? Undefined where one of them names none. */
export function sameSender(a: readonly string[], b: readonly string[]): boolean | undefined {
  const [x, y] = [marked(a, 'w'), marked(b, 'w')];
  return x.length === 0 || y.length === 0 ? undefined : x.some((p) => y.includes(p));
}
/**
 * How far two papers are laid out with the same words, 0 to 1. Many papers say "total" and "date": beside those words it takes one sender, or
 * nearly all of them, as papers from one program have.
 */
export function sameMake(a: readonly string[], b: readonly string[]): number {
  const lines = (x: readonly string[]) => x.filter((p) => p.startsWith('0'));
  const as = share(lines(a), lines(b), 3);
  if (as >= 0.5) return as;
  const labels = share(marked(a, 'l'), marked(b, 'l'), 3);
  if (sameSender(a, b) === true && labels >= 0.5) return 0.6;
  if (share(marked(a, 'p'), marked(b, 'p'), 3) >= 0.6) return 0.6;
  return labels >= 0.8 && share(marked(a, 'l'), marked(b, 'l'), 5) > 0 ? 0.55 : as;
}
/** Words that stand before a value and say nothing of it: "the", "on", "Dear Asha". */
const IDLE = /^(?:(?:the|a|an|of|and|our|your|on|at|in|to|by)(?: |$))*$|^dear\b/;
const DAYS =
  /^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day|mon|tue|wed|thu|fri|sat|sun|january|february|march|april|june|july|august|september|october|november|december)$/;

/** A line by its first words, which stay the same where a number at its end does not. */
const opening = (c: Cell): string => {
  const words = c.text
    .split(/\s+/)
    .slice(0, 3)
    .filter((x) => !/\d/.test(x));
  const p = plain(words.join(''));
  return p.length >= 4 ? p : '';
};
const lookOf = (text: string): string => {
  const f = foundIn(text).find((x) => x.to - x.from >= text.length * 0.8);
  return f !== undefined ? f.kind : /\d/.test(text) ? 'digits' : 'words';
};
/** The words beside a value as they are on every paper of the make: a figure among them changes, and "the" or "Monday" is no name for it. */
function labelOf(s: string): string {
  const n = norm(s)
    .split(' ')
    .filter((x) => !/\d/.test(x) && !DAYS.test(x))
    .join(' ');
  return IDLE.test(n) || n.length < 3 || (n !== norm(s) && n.split(' ').length < 2) ? '' : n;
}
/** What stands on this paper once, and is not the value itself: the nearest above and under it. */
function anchorsOf(k: Known, spot: Spot, own: Cell): NonNullable<Taught['near']> {
  const seen = new Map<string, number>();
  for (const c of k.laid.cells) {
    const o = opening(c);
    if (o !== '') seen.set(o, (seen.get(o) ?? 0) + 1);
  }
  return k.laid.cells
    .filter((c) => c !== own && c.page === spot.page && seen.get(opening(c)) === 1)
    .map((c) => ({ print: printOf(opening(c)), dx: spot.x0 - c.words[0]!.at.x0, dy: spot.y0 - c.words[0]!.at.y0 }))
    .sort((a, b) => Math.abs(a.dy) + Math.abs(a.dx) * 0.2 - (Math.abs(b.dy) + Math.abs(b.dx) * 0.2))
    .slice(0, 8)
    .map((x) => ({ print: x.print, dx: Math.round(x.dx * 1e4) / 1e4, dy: Math.round(x.dy * 1e4) / 1e4 }));
}

const covers = (w: Placed, s: Spot, page: number): boolean => {
  if (page !== s.page) return false;
  const x = Math.min(w.at.x1, s.x1) - Math.max(w.at.x0, s.x0);
  const y = Math.min(w.at.y1, s.y1) - Math.max(w.at.y0, s.y0);
  return x > (w.at.x1 - w.at.x0) * 0.35 && y > (w.at.y1 - w.at.y0) * 0.35;
};
/** The words in a box somebody drew or tapped; for a tap, the word there with those that belong to it. */
export function wordsAt(k: Known, s: Spot): { readonly words: readonly Placed[]; readonly cell: Cell } | undefined {
  for (const c of k.laid.cells) {
    const hit = c.words.filter((w) => covers(w, s, c.page));
    if (hit.length > 0) return { words: hit, cell: c };
  }
  // a tap is a point, and a finger is wide: the word it falls on, or the nearest one within a finger's reach
  const [x, y] = [(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2];
  let best: { readonly word: Placed; readonly cell: Cell; readonly far: number } | undefined;
  for (const c of k.laid.cells)
    if (c.page === s.page)
      for (const w of c.words) {
        const dx = Math.max(w.at.x0 - x, 0, x - w.at.x1);
        const dy = Math.max(w.at.y0 - y, 0, y - w.at.y1);
        const far = dx + dy * 1.6;
        if (dx <= 0.03 && dy <= 0.014 && (best === undefined || far < best.far)) best = { word: w, cell: c, far };
      }
  return best === undefined ? undefined : { words: [best.word], cell: best.cell };
}
const read = (w: Want, words: readonly Placed[], page: number, label: string, picture: boolean): Read => {
  const text = words.map((x) => x.text).join(' ');
  const found = foundIn(text, { picture });
  const f: Found | undefined =
    found.find((x) => x.kind === w.kind) ??
    (w.kind === 'any' || w.kind === 'text' || w.kind === 'name' || w.kind === 'code'
      ? found.find((x) => x.to - x.from >= text.length * 0.8 && x.kind !== 'name')
      : found[0]);
  const typed = f !== undefined && w.kind !== 'text' && w.kind !== 'name' && !(w.kind === 'code' && f.kind !== 'code');
  return {
    value: typed ? f.value : text,
    kind: typed ? f.kind : w.kind === 'any' ? 'text' : w.kind === 'date' || w.kind === 'money' || w.kind === 'number' ? 'text' : w.kind,
    text,
    spot: spotOf(words, page),
    label,
    score: 1,
    ...(typed && f.currency !== undefined ? { currency: f.currency } : {}),
    others: [],
  };
};
/** The label that belongs to a place, among all that was found beside it. */
function labelAt(k: Known, words: readonly Placed[]): Fact | undefined {
  const at = new Set(words.map((w) => w.at));
  return k.facts
    .filter(
      (f) =>
        f.how !== 'said' &&
        labelOf(f.label) !== '' &&
        f.words.filter((w) => at.has(w.at)).length >= Math.min(at.size, f.words.length) * 0.6,
    )
    .sort((a, b) => b.near - a.near)[0];
}
/** What a person pointed at is the value; and what to remember of it. */
export function pointedAt(k: Known, w: Want, s: Spot): { readonly read: Read; readonly taught: Taught } | undefined {
  const at = wordsAt(k, s);
  if (at === undefined) return undefined;
  // one tapped word of a name or a day stands for all of it
  let words = at.words;
  if (words.length === 1) {
    const from = at.cell.text.indexOf(words[0]!.text);
    const f = foundIn(at.cell.text).find(
      (x) => x.from <= from && x.to > from && (x.kind === w.kind || (w.kind === 'any' && x.kind !== 'code')),
    );
    if (f !== undefined) {
      let p = 0;
      words = at.cell.words.filter((x) => {
        const a = p;
        p += x.text.length + 1;
        return a < f.to && p - 1 > f.from;
      });
    } else if (w.kind === 'text' || w.kind === 'any' || w.kind === 'name') {
      const l = labelAt(k, at.words);
      words = l !== undefined && l.words.length <= 8 ? l.words : at.cell.words.length <= 8 ? at.cell.words : words;
    }
  }
  const fact = labelAt(k, words);
  const r = read(w, words, at.cell.page, fact?.label ?? '', k.laid.from === 'picture');
  const look = lookOf(r.text);
  const all = foundIn((fact?.words ?? at.cell.words).map((x) => x.text).join(' ')).filter((x) => x.kind === look);
  const nth = all.findIndex((x) => x.value === r.value);
  return {
    read: r,
    taught: {
      column: columnKey(w),
      frame: framePrints(k),
      ...(fact !== undefined ? { label: labelOf(fact.label) } : {}),
      near: anchorsOf(k, r.spot, at.cell),
      look,
      ...(nth > 0 ? { nth } : {}),
      whole: words.length === (fact?.words.length ?? at.cell.words.length),
      spot: r.spot,
    },
  };
}
/** The part of some words that looks like the value did: the phone number of "0131 496 0110 / asha@mail.example". */
function partOf(words: readonly Placed[], t: Taught): { readonly words: readonly Placed[]; readonly fits: boolean } {
  const text = words.map((x) => x.text).join(' ');
  if (t.look === undefined || lookOf(text) === t.look) return { words, fits: true };
  const alike = foundIn(text).filter((x) => x.kind === t.look);
  const f = alike[t.nth ?? 0] ?? alike[0];
  if (f === undefined) return { words, fits: t.look === 'words' && t.whole !== false && /^(?:words|name|digits|code)$/.test(lookOf(text)) };
  let p = 0;
  const some = words.filter((x) => {
    const a = p;
    p += x.text.length + 1;
    return a < f.to && p - 1 > f.from;
  });
  return { words: some, fits: some.length > 0 };
}
/** The same place on another paper of that make: by the word beside it, and by what stands around it where there is none. */
export function asTaught(k: Known, w: Want, all: readonly Taught[]): Read | undefined {
  const key = columnKey(w);
  const mine = all.filter((t) => t.column === key);
  if (mine.length === 0) return undefined;
  const frame = framePrints(k);
  const t = mine
    .map((x) => ({ x, s: sameMake(frame, x.frame), own: sameSender(frame, x.frame) === true ? 1 : 0 }))
    .filter((x) => x.s >= 0.5)
    .sort((a, b) => b.own - a.own || b.s - a.s)[0]?.x;
  if (t === undefined) return undefined;
  const picture = k.laid.from === 'picture';
  if (t.label !== undefined) {
    const fs = k.facts.filter((f) => f.how !== 'said' && labelOf(f.label) === t.label);
    // of several with that word beside them, the one that stands where it stood
    const near = (f: Fact) =>
      Math.abs(f.words[0]!.at.y0 - t.spot.y0) + Math.abs(f.words[0]!.at.x0 - t.spot.x0) + (f.page === t.spot.page ? 0 : 1);
    const f = [...fs].sort((a, b) => near(a) - near(b))[0];
    if (f !== undefined) {
      const part = partOf(f.words, t);
      const r = read(w, part.words, f.page, f.label, picture);
      return part.fits ? r : { ...r, doubt: 'guess' };
    }
  }
  const at = around(k, t);
  if (at === undefined) return undefined;
  const r = read(w, at.words, at.page, '', picture);
  // the word that stood beside it is gone, or it was a part of a sentence, or only one thing says it is here: a person looks
  return t.label === undefined && at.sure && (t.whole === true || t.look !== 'words') ? r : { ...r, doubt: 'guess' };
}
/** A list on one paper is longer than on the next, and what stands under it moves: a value is found from what stands above and under it. */
function around(k: Known, t: Taught): { readonly words: readonly Placed[]; readonly page: number; readonly sure: boolean } | undefined {
  const [wide, tall] = [t.spot.x1 - t.spot.x0, t.spot.y1 - t.spot.y0];
  const there = (x0: number, y0: number, page: number): { readonly words: readonly Placed[]; readonly cell: Cell } | undefined => {
    const s = { page, x0: x0 - 0.004, x1: x0 + wide, y0, y1: y0 + tall };
    const at = wordsAt(k, s);
    if (at === undefined || Math.abs((at.words[0]!.at.y0 + at.words[0]!.at.y1) / 2 - (y0 + tall / 2)) > Math.max(0.008, tall * 0.6))
      return undefined;
    const words =
      t.whole === true && t.label === undefined
        ? at.cell.words
        : at.cell.words.filter((x) => x.at.x1 > s.x0 - 0.02 && x.at.x0 < Math.max(s.x1, at.words.at(-1)!.at.x1) + 0.02);
    const part = partOf(words, t);
    return part.fits ? { words: part.words, cell: at.cell } : undefined;
  };
  const cells = new Map<string, Cell[]>();
  for (const c of k.laid.cells) {
    const o = opening(c);
    if (o !== '') cells.set(printOf(o), [...(cells.get(printOf(o)) ?? []), c]);
  }
  const from = (t.near ?? []).flatMap((n) => {
    const c = cells.get(n.print);
    return c?.length === 1 ? [{ under: n.dy > 0, at: there(c[0]!.words[0]!.at.x0 + n.dx, c[0]!.words[0]!.at.y0 + n.dy, c[0]!.page) }] : [];
  });
  const says = (c: Cell) => from.filter((x) => x.at?.cell === c);
  const found = from.flatMap((x) => (x.at !== undefined ? [x.at] : [])).sort((a, b) => says(b.cell).length - says(a.cell).length)[0];
  if (found !== undefined) {
    // what stands above and what stands under it say the same place, or everything that is known of it does
    const by = says(found.cell);
    const sure = by.length > 1 && (by.length === from.length || new Set(by.map((x) => x.under)).size === 2);
    return { words: found.words, page: found.cell.page, sure };
  }
  // nothing that stood around it is on this paper: the same place on the page is all there is to go by
  const at = from.length > 0 ? undefined : there(t.spot.x0, t.spot.y0, t.spot.page);
  return at === undefined ? undefined : { words: at.words, page: at.cell.page, sure: false };
}

/** Where on the paper some words stand: for a value somebody typed, or a quote a model gave. */
export function placeOf(k: Known, said: string | number): { readonly words: readonly Placed[]; readonly page: number } | undefined {
  const want = plain(said);
  if (want === '') return undefined;
  for (const c of k.laid.cells) {
    if (typeof said === 'number') {
      const f = foundIn(c.text).find((x) => typeof x.value === 'number' && Math.abs(x.value - said) < 0.005);
      if (f !== undefined) {
        let p = 0;
        const words = c.words.filter((x) => {
          const a = p;
          p += x.text.length + 1;
          return a < f.to && p - 1 > f.from;
        });
        return { words, page: c.page };
      }
      continue;
    }
    for (let i = 0; i < c.words.length; i++) {
      let s = '';
      for (let j = i; j < Math.min(c.words.length, i + 14); j++) {
        s += plain(c.words[j]!.text);
        if (s === want) return { words: c.words.slice(i, j + 1), page: c.page };
        if (!want.startsWith(s)) break;
      }
    }
  }
  // a day, however it is written there
  if (typeof said === 'string' && /^\d{4}-\d\d-\d\d$/.test(said))
    for (const c of k.laid.cells) {
      const f = foundIn(c.text).find((x) => x.kind === 'date' && x.value === said);
      if (f === undefined) continue;
      let p = 0;
      const words = c.words.filter((x) => {
        const a = p;
        p += x.text.length + 1;
        return a < f.to && p - 1 > f.from;
      });
      return { words, page: c.page };
    }
  return undefined;
}
