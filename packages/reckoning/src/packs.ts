/**
 * ADR 0161 — two kinds of sum in whole ones: how many it takes where one covers, holds or does so much, and what that costs; and how many one gets for the
 * money there is, once what is paid anyway is taken off.
 */
import type { Asked } from './ask.js';
import { Made } from './build.js';
import { COLLECTS } from './lexicon/words.js';
import { allOf, ln, minus, over, plus, q, times, up, type Expr, type Sum } from './model.js';
import { CALENDAR, measureOf, stem, type Term } from './terms.js';
import { clean } from './work.js';

const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const HOLDS =
  /\b(?:covers?|fills?|holds?|seats?|feeds?|serves?|does|do|takes?|fits?|carr(?:y|ies)|makes?|contains?|works?|lasts?|handles?|cleans?|packs?|enough for|room for)\s+(?:up to\s+|about\s+|around\s+|only\s+)?$/i;
const AGAIN = /^(?:coats?|layers?|rounds?|times|sides?)$/i;
const down = (e: Expr): Expr => minus(times(-1, up(times(-1, e))), 0);
/** "A tin covers 12 m² and costs £29, we have 95 m² to do with two coats", "a bag fills 6 pots, I have 85 pots: how many bags?" */
export function holds(text: string, a: Asked, t: readonly Term[]): Sum | undefined {
  if (a.kind !== 'count' && a.kind !== 'total') return undefined;
  const money = t.filter((x) => x.kind === 'money');
  const counts = t.filter((x) => x.kind === 'number');
  if (t.some((x) => x.kind === 'percent') || money.length !== (a.kind === 'total' ? 1 : 0) || counts.length < 2 || counts.length > 4)
    return undefined;
  const called = (x: Term): boolean =>
    a.kind === 'count' &&
    a.noun !== '?' &&
    (x.per === a.noun ||
      ((
        x.before
          .split(/[.;!?]\s/)
          .at(-1)!
          .match(/\p{L}+/gu) ?? []
      )
        .slice(-6)
        .some((w) => stem(w) === a.noun) &&
        (HOLDS.test(x.before) || /\b(?:is|are|of|have|has)\s+(?:about\s+)?$/i.test(x.before))));
  const of = (x: Term): boolean => /(\p{L}+)\s+of\s*$/iu.test(x.before) && COLLECTS.test(/(\p{L}+)\s+of\s*$/iu.exec(x.before)![1]!);
  const rate = (x: Term): boolean => x.per !== undefined && (x.per in CALENDAR || x.per === 'hour' || measureOf(x.per) !== undefined);
  // "to fill 85 pots" is what is needed
  const wants = (x: Term): boolean => /\b(?:to|must|should|what|how|need(?:s|ed)?)\s+\p{L}+\s*$/iu.test(x.before);
  const one = counts.filter(
    (x) =>
      !rate(x) &&
      !wants(x) &&
      (a.kind === 'count' ? called(x) : HOLDS.test(x.before) || of(x)) &&
      !/\b(?:needs?|uses?|takes?)\s*$/i.test(x.before),
  );
  if (one.length !== 1) return undefined;
  const h = one[0]!;
  const again = counts.filter((x) => x !== h && AGAIN.test(x.thing?.split(' ').at(-1) ?? ''));
  const need = counts.filter((x) => x !== h && !again.includes(x));
  if (need.length !== 1) return undefined;
  const n = need[0]!;
  const what = (x: Term): string =>
    Object.entries(x.dim)
      .filter(([k, v]) => v > 0 && k !== '?')
      .map(([k, v]) => k + v)
      .join();
  if (what(h) !== what(n) && what(h) !== '' && what(n) !== '') return undefined;
  if (Object.values(n.dim).some((v) => v < 0)) return undefined;
  const pay = money[0];
  if (pay?.per !== undefined && pay.per === h.per && !COLLECTS.test(pay.perWord ?? '')) return undefined;
  // "£7 a bag", "bags are £7", "and costs £29": the price of one that holds so much
  if (pay !== undefined && (pay.sentence !== h.sentence || (pay.per !== undefined && (pay.dim[h.noun ?? '-'] ?? 0) !== 0)))
    return undefined;
  const m = new Made(text, t);
  const k = clean(n.scale / h.scale);
  const all = again.reduce<Expr>((e, x) => times(e, q(m.take(x))), q(m.take(n)));
  const box =
    a.kind === 'count'
      ? a.phrase
      : (/\b(?:an?|each|every|one)\s+(\p{L}+)\s+(?:\p{L}+\s+){0,3}(?:covers?|fills?|holds?|seats?|feeds?|serves?|does|takes?|carries|makes|contains)\b/iu.exec(
          text,
        )?.[1] ?? 'piece');
  const plural = a.kind === 'count' ? a.phrase : /s$/i.test(box) ? box : `${box}s`;
  const each = q(m.take(h, `In one ${stem(box.split(' ').at(-1)!)}`));
  const line = m.line(CAP(plural), 'number', up(over(k === 1 ? all : times(all, k), each)), { unit: plural, whole: true });
  if (pay === undefined) return m.done(line);
  return m.done(m.line('Comes to', 'money', times(ln(line), q(m.take(pay, `Price per ${stem(box)}`)))));
}
/** "With £1,500 to spend, how many chairs at £34 can we buy after paying £60 delivery?" */
export function budget(text: string, a: Asked, t: readonly Term[]): Sum | undefined {
  if (a.kind !== 'count' || a.down !== true) return undefined;
  const money = t.filter((x) => x.kind === 'money');
  if (money.length < 2 || money.length !== t.length || money.some((x) => x.per === 'hour' || (x.per ?? '-') in CALENDAR)) return undefined;
  const have = money.filter(
    (x) =>
      /^\s*(?:to spend|budget|in total|left|altogether|\?|$)/i.test(x.after) ||
      /\b(?:budget(?: is| of)?|we have|i have|we've got|i've got|with|spend)\s*(?:only\s+|about\s+|up to\s+)?$/i.test(x.before) ||
      // "how many guests can we have for £2,000?"
      (/\bhow many\b[^.?!£$€₹]*\bfor\s*(?:only\s+|about\s+)?$/i.test(x.before) && x.per === undefined),
  );
  if (have.length !== 1) return undefined;
  const b = have[0]!;
  const price = money.filter(
    (x) =>
      x !== b &&
      (x.per === a.noun ||
        x.per === '?' ||
        (x.per === undefined && /\bat\s*$/i.test(x.before)) ||
        (x.per !== undefined && measureOf(x.per) === undefined) ||
        money.length === 2),
  );
  if (price.length !== 1) return undefined;
  const m = new Made(text, t);
  const first = money.filter((x) => x !== b && x !== price[0]);
  const thing = a.phrase === '' ? 'pieces' : a.phrase;
  const paid = q(m.take(b, 'What there is'));
  const rest =
    first.length === 0
      ? paid
      : ln(
          m.line(
            'Left for it',
            'money',
            minus(
              paid,
              allOf(
                first.map((x) => q(m.take(x))),
                plus,
              ),
            ),
          ),
        );
  return m.done(
    m.line(CAP(thing), 'number', down(over(rest, q(m.take(price[0]!, `Price per ${stem(thing.split(' ').at(-1)!)}`)))), {
      unit: thing,
      whole: true,
    }),
  );
}
