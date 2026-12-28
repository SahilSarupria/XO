/** ADR 0161 — a sum out of a sentence. Whatever number was said and is not used is named, so that nobody takes a sum for more than it is. */
import { askedIn, questionOf, type Asked } from './ask.js';
import { WAYS } from './build.js';
import { doubtsOf, type Doubt } from './doubt.js';
import { LIMITS, lineOf, quantityOf, type Expr, type Sum } from './model.js';
import { CALENDAR, stem, termsIn, type Term } from './terms.js';
import { worked } from './work.js';

export interface Read {
  readonly sum: Sum;
  readonly way: string;
  readonly asked: Asked;
  /** Why it may have been meant otherwise: a person is asked before it counts. */
  readonly doubts: readonly Doubt[];
}
export interface ReadRules {
  readonly currency?: string;
}
/** What is paid for one and what is paid once are never added up as they stand: "food £6 a head" beside "the hall £450" needs how many there are. */
export function mixesOneAndAll(sum: Sum): boolean {
  let mixed = false;
  type Paid = 'one' | 'once' | undefined;
  const plain = (e: Expr): boolean =>
    typeof e === 'number' || 'share' in e || ('op' in e ? plain(e.a) && plain(e.b) : 'q' in e && quantityOf(sum, e.q)?.kind === 'percent');
  const paid = (e: Expr): Paid => {
    if (typeof e === 'number' || 'share' in e) return undefined;
    if ('up' in e) return paid(e.up);
    if ('line' in e) return paid(lineOf(sum, e.line)?.expr ?? 0);
    if ('q' in e) {
      const x = quantityOf(sum, e.q);
      if (x?.kind !== 'money') return undefined;
      if (/^(?:price|cost) (?:per (?!hour|day|week|month|year)|of one)/i.test(x.name)) return 'one';
      if (x.per === undefined) return 'once';
      return x.per in CALENDAR || x.per === 'hour' ? undefined : 'one';
    }
    const [a, b] = [paid(e.a), paid(e.b)];
    if (e.op === '+' || e.op === '-') {
      if (e.op === '+' && a !== undefined && b !== undefined && a !== b) mixed = true;
      return a ?? b;
    }
    return plain(e.b) ? a : plain(e.a) ? b : undefined;
  };
  for (const x of sum.lines) paid(x.expr);
  return mixed;
}
export function readSum(text: string, rules: ReadRules = {}): Read | undefined {
  const t = text.trim();
  if (t.length < 8 || t.length > LIMITS.text) return undefined;
  const said = askedIn(t);
  if (said === undefined) return undefined;
  // "Two quotes: one is …" says how many things follow, and is no number to work with
  const all: readonly Term[] = termsIn(t, rules);
  const terms = all
    .filter(
      (x) =>
        !(
          x.i === 0 &&
          x.kind === 'number' &&
          x.v <= 10 &&
          x.v === all.length - 1 - all.filter((y) => y.kind === 'percent').length &&
          /^\s*:/.test(x.after)
        ),
    )
    .map((x, i, kept) => ({ ...x, i, ...(x.of !== undefined ? { of: kept.findIndex((y) => y.i === x.of) } : {}) }));
  if (terms.length === 0 || terms.length > 20) return undefined;
  // "each class has 9 people … what's left per class?": all of it is about one class
  const one = /\b(?:per|for each|for one|each|every)\s+(\p{L}+)\s*\?/iu.exec(questionOf(t.replace(/\s+/g, ' ')))?.[1];
  const about = one === undefined ? undefined : stem(one);
  if (about !== undefined && said.kind === 'left' && !terms.some((x) => (x.dim[about] ?? 0) > 0))
    for (const [i, x] of terms.entries())
      if (x.kind === 'number' && x.dim[about] === -1) {
        const { [about]: _d, ...dim } = x.dim;
        const { per: _p, perWord: _w, ...rest } = x;
        terms[i] = { ...rest, dim };
      }
  // "32 hours a week at £17.40, what do I earn in a year?": with nothing that goes out, it is a sum of what comes in
  const asked: Asked =
    said.kind === 'left' &&
    said.every !== undefined &&
    terms.filter((x) => x.kind === 'money').length === 1 &&
    !terms.some((x) => x.kind === 'percent')
      ? { kind: 'total', every: said.every }
      : said;
  let best: Read | undefined;
  for (const [way, f] of WAYS) {
    const sum = f(t, asked, terms);
    if (sum === undefined) continue;
    // "what do I keep per candle?": all of it is for one
    if (mixesOneAndAll(sum) && !(way === 'left' && sum.quantities.every((x) => x.kind !== 'number'))) continue;
    const w = worked(sum);
    if (w.never !== true && w.values.get(sum.answer) === undefined) continue;
    // "how much each?" is no sum of everything
    if (
      way === 'total' &&
      asked.kind === 'each' &&
      asked.per === undefined &&
      /\b(?:how much|what)\b[^?]*\b(?:each|everybody|everyone)\b\s*\?/i.test(t)
    )
      continue;
    const r: Read = { sum, way, asked, doubts: doubtsOf(t, asked, terms, sum, way) };
    if ((sum.unused ?? []).length === 0) return r;
    if (best === undefined || (sum.unused ?? []).length < (best.sum.unused ?? []).length) best = r;
  }
  return best;
}
