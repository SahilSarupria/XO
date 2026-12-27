/**
 * ADR 0144 — what stands beside what. A paper says things in a few ways only: a word with a colon and what follows it, a word with something
 * to its right or right below it, a word and a figure in one breath, a sentence. Each is kept with the words before the value and its place.
 */
import { between, cell, type Cell, type Laid, type Placed } from './page.js';
import { foundIn, type Found, type Order } from './values.js';

export type How = 'colon' | 'beside' | 'below' | 'inside' | 'said' | 'term';
export interface Fact {
  /** The words that say what it is, as the paper prints them; for a sentence, those before the value. */
  readonly label: string;
  /** The words after it, for a sentence or a unit. */
  readonly after?: string;
  /** All that stands there. */
  readonly text: string;
  readonly found: readonly Found[];
  /** The value this is about, where the words are about one of several. */
  readonly one?: Found;
  readonly words: readonly Placed[];
  readonly page: number;
  readonly line: number;
  readonly how: How;
  /** How plainly the one belongs to the other, 0 to 1. */
  readonly near: number;
  readonly tall: number;
}
const letters = (s: string) => s.replace(/[^\p{L}]/gu, '').length;
/** It could be the name of something: words, not a value and not a sentence. */
export function labelLike(s: string, o: { readonly order?: Order; readonly picture?: boolean } = {}): boolean {
  const t = s.trim().replace(/[:：]$/, '');
  // a form that asks: "3. Which post are you applying for?"
  if (/^(?:\d{1,2}[.)]\s*)?\p{Lu}[^.!?]{3,90}\?$/u.test(t) && t.split(/\s+/).length <= 14) return true;
  if (t.length > 48 || letters(t) < 2 || t.split(/\s+/).length > 7) return false;
  if (letters(t.replace(/\(?\d+(?:[.,]\d+)?\s?%\)?/g, '')) < t.replace(/\(?\d+(?:[.,]\d+)?\s?%\)?|\s/g, '').length * 0.6) return false;
  if (/[.!?]$/.test(t) && !/\b(?:no|nr|tel|ref|dept|inv|qty|cert|reg)\.$/i.test(t)) return false;
  return !foundIn(t, o).some((f) => f.kind === 'date' || f.kind === 'money' || f.kind === 'email' || f.kind === 'phone');
}

/** Lines that run on: what they say, and which word stands where in it. */
export interface Passage {
  readonly text: string;
  readonly words: readonly { readonly from: number; readonly to: number; readonly w: Placed }[];
  readonly page: number;
  readonly line: number;
  readonly tall: number;
}
export function passages(laid: Laid): Passage[] {
  const out: Passage[] = [];
  let now:
    | {
        text: string;
        words: { from: number; to: number; w: Placed }[];
        page: number;
        line: number;
        tall: number;
        b: number;
        l: number;
        r: number;
        last: number;
      }
    | undefined;
  const end = () => {
    if (now !== undefined && now.text.split(/\s+/).length >= 4) out.push(now);
    now = undefined;
  };
  for (const [n, line] of laid.lines.entries()) {
    const c = line.cells[0]!;
    if (line.cells.length > 1) {
      end();
      // a line of several cells may still be one sentence with a wide gap in it
      continue;
    }
    // a sentence goes on where the line before it was a full one; short lines under each other are lines of their own
    if (
      now !== undefined &&
      (line.page !== now.page ||
        line.t - now.b > now.tall * 1.1 ||
        Math.abs(c.tall - now.tall) > now.tall * 0.35 ||
        now.r - now.l < 420 ||
        now.last < 5)
    )
      end();
    now ??= { text: '', words: [], page: line.page, line: n, tall: c.tall, b: line.b, l: c.l, r: c.r, last: 0 };
    for (const w of c.words) {
      if (now.text !== '') now.text += ' ';
      now.words.push({ from: now.text.length, to: now.text.length + w.text.length, w });
      now.text += w.text;
    }
    now.b = line.b;
    now.r = c.r;
    now.last = c.words.length;
  }
  end();
  return out;
}

/** Where in a cell a colon ends a name: not the one in a time. */
const colons = (s: string): number[] => {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) if (/[:：]/.test(s[i]!) && !(/\d/.test(s[i - 1] ?? '') && /\d/.test(s[i + 1] ?? ''))) out.push(i);
  return out;
};
const NEXT_NAME = /(?:^|\s)(\p{Lu}[\p{L}.'-]*(?:\s(?:\p{L}[\p{L}.'-]*|no\.)){0,3})\s*$/u;

export function factsOf(laid: Laid, o: { readonly order?: Order } = {}): Fact[] {
  const out: Fact[] = [];
  const opt = { ...o, picture: laid.from === 'picture' };
  const put = (label: string, words: readonly Placed[], c: { page: number; line: number; tall: number }, how: How, near: number) => {
    const first = words[0];
    if (first === undefined) return;
    let ws = words;
    let text = ws.map((w) => w.text).join(' ');
    // ": Asha" where the colons stand in a row of their own
    if (/^[:：]/.test(text)) {
      if (/^[:：]$/.test(first.text)) ws = ws.slice(1);
      text = text.replace(/^[:：]\s*/, '');
    }
    if (text === '' || ws.length === 0) return;
    out.push({
      label: label.replace(/[\s:：]+$/, ''),
      text,
      found: foundIn(text, opt),
      words: ws,
      page: c.page,
      line: c.line,
      how,
      near,
      tall: c.tall,
    });
  };
  const { lines, tall } = laid;
  const belowOf = (c: Cell, most = 2.6): Cell | undefined => {
    let best: Cell | undefined;
    for (let k = c.line + 1; k < Math.min(lines.length, c.line + 4); k++) {
      const line = lines[k]!;
      if (line.page !== c.page) break;
      for (const d of line.cells) {
        if (d.t - c.b > most * Math.max(c.tall, d.tall * 0.8, tall * 0.8)) continue;
        const aligned =
          Math.abs(d.l - c.l) < 1.2 * tall || Math.abs(d.r - c.r) < 1.2 * tall || Math.abs(d.l + d.r - c.l - c.r) < 2.4 * tall;
        if (aligned && (best === undefined || d.line < best.line)) best = d;
      }
      if (best !== undefined) return best;
    }
    return best;
  };
  /** A line of names with what they name right under it, as on a form; not a line of names each with its value beside it. */
  const overs = lines.map((line, n) => {
    const under = lines[n + 1];
    if (under === undefined || under.page !== line.page || !line.cells.every((c) => labelLike(c.text, opt))) return false;
    if (under.t - line.b > 1.6 * tall) return false;
    const pairs = line.cells.flatMap((c) => {
      const d = under.cells.find(
        (x) => Math.abs(x.l - c.l) < 1.2 * tall || Math.abs(x.r - c.r) < 1.2 * tall || Math.abs(x.l + x.r - c.l - c.r) < 2.4 * tall,
      );
      return d === undefined ? [] : [{ c, d }];
    });
    if (pairs.length < Math.max(1, line.cells.length * 0.5)) return false;
    const loud = (s: string) => s === s.toUpperCase() && letters(s) > 2;
    const styled = pairs.filter(({ c, d }) => Math.abs(d.tall / c.tall - 1) > 0.12 || loud(c.text) !== loud(d.text)).length;
    const valued = pairs.filter(({ d }) => !labelLike(d.text, opt) || foundIn(d.text, opt).length > 0).length;
    // the line below is itself names with something beside them
    const same = line.cells.length > 1 && Math.max(...line.cells.map((c) => c.tall)) / Math.min(...line.cells.map((c) => c.tall)) < 1.12;
    const heads = line.cells.length > 1 && line.cells.every((c) => loud(c.text)) && !pairs.every(({ d }) => loud(d.text));
    return (
      (styled === pairs.length && (same || line.cells.length === 1)) || (line.cells.length > 1 && valued > pairs.length * 0.6) || heads
    );
  });
  /** A line of names over several lines of the same make is the head of a table, and what stands under it is about those lines, not the paper. */
  const heads = lines.map((line, n) => {
    if (line.cells.length < 3 || overs[n] !== true) return false;
    const under = lines.slice(n + 1, n + 3).filter((l) => l.page === line.page && l.cells.length >= line.cells.length - 1);
    return under.length === 2 && under.every((l) => l.cells.filter((d) => foundIn(d.text, opt).length > 0).length >= 2);
  });
  /** The next cell is itself a name with its own value beside it: "Sold to    Order number   HF-2041". */
  const takenUp = (cells: readonly Cell[], k: number): boolean => {
    const [a, b] = [cells[k], cells[k + 1]];
    return a !== undefined && b !== undefined && labelLike(a.text, opt) && !labelLike(b.text, opt) && cells.length === 3;
  };
  for (const [n, line] of lines.entries()) {
    for (const [k, c] of line.cells.entries()) {
      const next = line.cells[k + 1];
      const at = colons(c.text);
      const where = { page: c.page, line: n, tall: c.tall };
      if (at.length > 0) {
        let from = 0;
        for (const [i, p] of at.entries()) {
          const label = c.text.slice(from, p).trim();
          let to = c.text.length;
          if (i + 1 < at.length) {
            const m = NEXT_NAME.exec(c.text.slice(p + 1, at[i + 1]));
            to = m !== null ? p + 1 + m.index : at[i + 1]!;
          }
          from = to;
          if (letters(label) < 2 || label.length > 60) continue;
          const words = between(c, p + 1, to);
          // the colon itself may be part of the word before it
          const value = words.filter(
            (w) => !/^[:：]$/.test(w.text) && !(c.text.slice(0, p + 1).endsWith(w.text) && words[0] === w && /[:：]$/.test(w.text)),
          );
          const shown = value.length > 0 ? value : undefined;
          if (shown !== undefined) put(label, shown, where, 'colon', 1);
          else if (i === at.length - 1) {
            if (next !== undefined && next.l - c.r < 420) put(label, next.words, { ...where, tall: next.tall }, 'colon', 0.98);
            const below = belowOf(c);
            if (below !== undefined && !/[:：]/.test(below.text))
              put(label, below.words, { page: below.page, line: below.line, tall: below.tall }, 'below', next === undefined ? 0.95 : 0.6);
          }
        }
      }
      const named = labelLike(c.text, opt);
      if (named && at.length === 0) {
        if (next !== undefined && !/^[:：]?$/.test(next.text))
          put(c.text, next.words, { ...where, tall: next.tall }, 'beside', overs[n] === true || takenUp(line.cells, k + 1) ? 0.45 : 0.95);
        else if (next !== undefined && line.cells[k + 2] !== undefined) put(c.text, line.cells[k + 2]!.words, where, 'colon', 0.98);
        const below = belowOf(c);
        if (below !== undefined && !colons(below.text).length)
          put(
            c.text,
            below.words,
            { page: below.page, line: below.line, tall: below.tall },
            'below',
            heads[n] === true
              ? 0.55
              : overs[n] === true && below.line === n + 1
                ? 0.96
                : (labelLike(below.text, opt) && foundIn(below.text, opt).length === 0 ? 0.82 : 0.9) *
                  (below.tall > c.tall * 1.7 ? 0.7 : 1),
          );
      }
      // a word and what it says in one breath: "Certificate no. FA1234", "45 minutes"
      const found = foundIn(c.text, opt);
      let start = 0;
      let last = '';
      for (const f of found) {
        const before = c.text
          .slice(start, f.from)
          .split(/(?<=[.!?;])\s+(?=\p{Lu})/u)
          .at(-1)!;
        // "VAT 20% £34.10": the rate stands between the name and the amount
        const label = before.replace(/[\s:：#(@]+$/, '').trim() || last;
        last = f.kind === 'percent' ? label : '';
        const after = f.unit ?? /^\s+([\p{L}][\p{L} ]{1,24})/u.exec(c.text.slice(f.to))?.[1];
        start = f.to;
        if (letters(label) < 2 && after === undefined && !/^no\.?$/i.test(label)) continue;
        const words = between(c, f.from, f.to);
        if (words.length === 0) continue;
        const short = label.split(/\s+/).length;
        out.push({
          label,
          ...(after !== undefined ? { after } : {}),
          text: f.text,
          found: [{ ...f, from: 0, to: f.text.length }],
          one: f,
          words,
          page: c.page,
          line: n,
          how: 'inside',
          near: short <= 4 ? 0.93 : 0.8,
          tall: c.tall,
        });
      }
      // a name given to somebody for the rest of the paper: … ("the Tenant")
      for (const m of c.text.matchAll(
        /([^()]{3,80}?)\s*\(\s*(?:hereinafter |the |each |called )*["“”'‘]\s*(?:the\s+)?(\p{Lu}[\p{L} ]{2,24})["”’'‘]\s*\)/gu,
      )) {
        const said = m[1]!.replace(/^\(?\d+[.)]\s*/, '');
        const from = m.index + m[0].indexOf(said);
        const names = foundIn(said, opt).filter((f) => f.kind === 'name');
        const f = names.at(-1);
        const words = f !== undefined ? between(c, from + f.from, from + f.to) : between(c, from, from + said.length);
        if (words.length > 0) put(m[2]!, words, where, 'term', 1);
      }
    }
  }
  for (const p of passages(laid)) {
    const found = foundIn(p.text, opt);
    for (const f of found) {
      const start = Math.max(
        0,
        ...[...p.text.slice(0, f.from).matchAll(/[.!?;]\s+(?=\p{Lu}|\()|\b\d+\.\s/gu)].map((m) => m.index + m[0].length),
      );
      const stop = /[.!?;](?:\s|$)/.exec(p.text.slice(f.to));
      const words = p.words.filter((w) => w.to > f.from && w.from < f.to).map((w) => w.w);
      if (words.length === 0) continue;
      out.push({
        label: p.text.slice(start, f.from).trim(),
        after: p.text.slice(f.to, stop === null ? undefined : f.to + stop.index).trim(),
        text: f.text,
        found: [{ ...f, from: 0, to: f.text.length }],
        one: f,
        words,
        page: p.page,
        line: p.line,
        how: 'said',
        near: 0.8,
        tall: p.tall,
      });
    }
  }
  return out;
}
export { cell };
