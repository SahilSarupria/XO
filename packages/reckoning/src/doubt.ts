/**
 * ADR 0161 — a second look at a sum that was read. It is held against the words once more, by rules of its own: do the units come out as what was asked, is a
 * price multiplied by something nobody said it is paid for, does what comes in stand among what goes out, was a word passed over that changes a sum? Where
 * one of these does not hold the sum may still be right, and a person is asked before it counts as an answer.
 */
import { questionOf, type Asked } from './ask.js';
import { PERSON } from './lexicon/words.js';
import { CHANGES, WORK, IN, THEY_PAY, OUT, PLAIN, PLAIN_IN, DOES } from './lexicon/plain.js';
import { isThing, linked } from './linked.js';
import { lineOf, quantityOf, type Expr, type Sum } from './model.js';
import { CALENDAR, measureOf, SOLD, stem, type Term } from './terms.js';

export type Doubt = 'words' | 'times' | 'each' | 'changes' | 'reach' | 'asked' | 'unnamed' | 'units' | 'sides' | 'share';
type Dims = Record<string, number>;
/** Twelve months to a year, and what else is worked with without being said. */
const KNOWN: readonly (readonly [number, string, string])[] = [
  [12, 'month', 'year'],
  [52, 'week', 'year'],
  [52 / 12, 'week', 'month'],
  [7, 'day', 'week'],
  [365, 'day', 'year'],
  [365 / 12, 'day', 'month'],
];
const constant = (n: number): Dims => {
  for (const [v, small, big] of KNOWN) {
    if (Math.abs(n / v - 1) < 1e-3) return { [small]: 1, [big]: -1 };
    if (Math.abs(n * v - 1) < 1e-3) return { [small]: -1, [big]: 1 };
  }
  return {};
};
const TIMED = (k: string): boolean => k === '$' || k === 'hour' || k in CALENDAR;
const only = (d: Dims): Dims => Object.fromEntries(Object.entries(d).filter(([k, n]) => n !== 0 && TIMED(k)));
const key = (d: Dims): string =>
  Object.entries(d)
    .filter(([, n]) => n !== 0)
    .map(([k, n]) => k + n)
    .sort()
    .join(' ');

export function doubtsOf(text: string, asked: Asked, terms: readonly Term[], sum: Sum, way = ''): Doubt[] {
  const out = new Set<Doubt>();
  const rest = [...terms];
  const behind = new Map<string, Term>();
  for (const q of sum.quantities) {
    const i = rest.findIndex((t) => t.said.slice(0, 160) === q.said && t.v === q.value);
    if (i >= 0) behind.set(q.id, rest.splice(i, 1)[0]!);
  }
  const used = [...behind.values()];
  const money = used.filter((t) => t.kind === 'money');
  const ask = questionOf(text.replace(/\s+/g, ' ').trim());
  const under = (e: Expr, times: boolean, into: Term[]): Term[] => {
    if (typeof e === 'number' || 'share' in e) return into;
    if ('up' in e) return under(e.up, times, into);
    if ('line' in e) return under(lineOf(sum, e.line)?.expr ?? 0, times, into);
    if ('q' in e) {
      const t = behind.get(e.q);
      if (t !== undefined) into.push(t);
      return into;
    }
    if (!times || e.op === '*') under(e.b, times, under(e.a, times, into));
    return into;
  };
  // ---- every word is one of a plain sum, or names a number of it
  const named = new Set(
    [
      ...used.flatMap((t) => [
        t.kind === 'number'
          ? ''
          : t.label
              .split(' ')
              .filter((w) => !DOES.test(w))
              .join(' '),
        t.thing ?? '',
        t.perWord ?? '',
        t.noun ?? '',
        t.said,
      ]),
      asked.kind === 'count' ? asked.phrase : asked.kind === 'each' ? (asked.phrase ?? '') : '',
    ].flatMap((x) => (x.toLowerCase().match(/[\p{L}'’]+/gu) ?? []).map(stem)),
  );
  const ways = new Set((PLAIN_IN[way] ?? '').split(' '));
  // what it is for: "for a summer party"; and a sentence with no number in it, where nothing is asked, only tells the story
  const story = text
    .split(/(?<=[.!?])\s+|\n+/)
    .filter((x) => /\d|\?/.test(x) || used.some((t) => x.includes(t.said)))
    .join(' ')
    .replace(/\bfor\s+(?:a|an|the|our|my)\s+(?:\p{L}+\s+)?\p{L}+(?=\s*(?:[.,?!:;]|$|at\b|with\b|and\b))/giu, ' ')
    // "what does the party cost?", "less 8%"
    .replace(/\b(?:does|will|would|did)\s+(?:the|our|my|this|that)\s+(?:\p{L}+\s+)?\p{L}+\s+(?=cost\b|come to\b)/giu, ' ')
    .replace(/\b(?:less|minus)\s+(?=\d[\d.]*\s?%)/gi, ' ')
    .toLowerCase()
    .replace(/’/g, "'");
  if (
    (story.match(/\p{L}[\p{L}']*/gu) ?? []).some(
      (w) =>
        !PLAIN.has(w) &&
        !ways.has(w) &&
        !named.has(stem(w)) &&
        measureOf(w) === undefined &&
        !/^(?:one|two|three|four|five|six|seven|eight|nine|ten|p|k|x|m)$/.test(w),
    )
  )
    out.add('words');
  // ---- pounds, hours, days and months come out as what was asked
  const periods = new Set(money.flatMap((t) => Object.keys(t.dim).filter((k) => k in CALENDAR && t.dim[k]! < 0)));
  const dims = (e: Expr): Dims | undefined => {
    if (typeof e === 'number') return constant(e);
    if ('share' in e) return {};
    if ('up' in e) return dims(e.up);
    if ('line' in e) return dims(lineOf(sum, e.line)?.expr ?? 0);
    if ('q' in e) {
      const x = quantityOf(sum, e.q)!;
      if (x.kind === 'percent') return {};
      if (x.guess !== undefined && /^months?$/i.test(x.unit ?? '')) return { year: -1 };
      const t = behind.get(e.q);
      if (t !== undefined) return only(t.dim);
      return e.q === sum.free ? (x.kind === 'money' ? undefined : asked.kind === 'count' ? only(asked.dim) : undefined) : {};
    }
    const [a, b] = [dims(e.a), dims(e.b)];
    if (e.op === '^') return a;
    if (e.op === '+' || e.op === '-') {
      if (e.a === 0 || e.b === 0 || e.a === 1 || e.b === 1) return e.a === 0 || e.a === 1 ? b : a;
      if (a !== undefined && b !== undefined && key(a) !== key(b)) {
        // members who pay by the month, and costs that nobody says are for a month: these belong together where one says how many
        const bare = (d: Dims): string => key(Object.fromEntries(Object.entries(d).filter(([k]) => !(k in CALENDAR))));
        if (bare(a) !== bare(b) || !['enough', 'left', 'lasts'].includes(way) || periods.size > 1) out.add('units');
      }
      return a ?? b;
    }
    if (a === undefined || b === undefined) return undefined;
    const d: Dims = { ...a };
    for (const [k, n] of Object.entries(b)) d[k] = (d[k] ?? 0) + (e.op === '*' ? n : -n);
    return d;
  };
  for (const l of sum.lines) dims({ line: l.id });
  const period =
    /\b(?:a|an|per|each|every|in an?|over an?|for an?|this|in one)\s+(?:\p{L}+\s+)?(day|week|month|year)\b(?!\s+(?:at|for)\b)|\b(dai|week|month|year|annual)ly\b/iu.exec(
      ask.replace(
        /[£$€₹]\s?[\d.,]+\s*(?:\p{L}+\s+){0,2}(?:a|an|per|each|every)\s+\p{L}+|\d[\d.,]*\s+(?:\p{L}+\s+)?(?:a|an|per|each|every)\s+\p{L}+/giu,
        ' ',
      ),
    );
  const by = period === null ? undefined : (period[1] ?? period[2]!).toLowerCase().replace('dai', 'day').replace('annual', 'year');
  const answer = sum.free === undefined ? dims({ line: sum.answer }) : undefined;
  if (answer !== undefined && !['against', 'difference', 'change', 'instead', 'same'].includes(way)) {
    // so many days a week, once on each of them
    const left = Object.entries(answer).filter(([k, n]) => n !== 0 && k !== '$' && !(k === 'day' && n > 0));
    const over = left.filter(([k]) => k in CALENDAR);
    const kinds = new Set(money.map((t) => Object.keys(t.dim).find((k) => k in CALENDAR && t.dim[k]! < 0) ?? ''));
    if (asked.kind !== 'time' && asked.kind !== 'count' && asked.kind !== 'percent' && asked.kind !== 'average') {
      if (
        by !== undefined
          ? !over.some(([k, n]) => k === by && n === -1) || over.some(([, n]) => n < -1 || (n > 0 && periods.size > 0))
          : over.length > 0 && kinds.size !== 1
      )
        out.add('units');
      if (left.some(([k, n]) => k === 'hour' && !(n === -1 && /\bhour|\brate\b/i.test(ask)))) out.add('units');
    }
  } else if (by !== undefined && asked.kind === 'count' && (periods.size > 1 || (periods.size === 1 && !periods.has(by)))) out.add('units');
  // "£2.70 a dozen … 5 dozen"
  if ((text.match(/\bdozen\b/gi) ?? []).length > 1) out.add('units');
  // ---- times something nobody said it is paid for
  const visit = (e: Expr): void => {
    if (typeof e === 'number' || 'q' in e || 'line' in e || 'share' in e) return;
    if ('up' in e) return visit(e.up);
    if (e.op !== '*') {
      visit(e.a);
      visit(e.b);
      return;
    }
    const all = under(e, true, []);
    const m = all.filter((t) => t.kind === 'money');
    if (m.length !== 1) return;
    // "buy 40 plants … sell 34 of them": one or the other, and not one times the other
    if (all.some((t) => t.kind === 'number' && t.noun === undefined) && all.some((t) => isThing(t))) out.add('times');
    const stray = all.filter((t) => isThing(t) && !linked(text, m[0]!, t));
    if (stray.length > (m[0]!.per === '?' ? 1 : 0) && (money.length > 1 || stray.length > 1)) out.add('times');
  };
  for (const l of sum.lines) visit(l.expr);
  // ---- what comes in and what goes out
  const pays = (t: Term): boolean => {
    const w = THEY_PAY.exec(t.before)?.[1];
    return w !== undefined && !/^(?:we|i|to|must|and|already|have|you)$/i.test(w);
  };
  const isIn = (t: Term): boolean => (IN.test(t.before) && !/\bcosts?\s+(?:us\s+|me\s+)?$/i.test(t.before)) || pays(t);
  const isOut = (t: Term): boolean => OUT.test(t.before) && !pays(t);
  const taken = (t: Term): boolean => sum.quantities.some((x) => behind.get(x.id) === t && /^The .* pays$/.test(x.name));
  if (
    ['total', 'each', 'three', 'holds', 'split'].includes(way) &&
    money.length > 1 &&
    money.some((t) => pays(t) && !taken(t)) &&
    !money.every(pays)
  )
    out.add('sides');
  if (['total', 'each', 'three', 'holds'].includes(way) && money.length > 1 && money.some(isIn) && money.some((t) => isOut(t) && !isIn(t)))
    out.add('sides');
  if (way === 'enough' || way === 'left') {
    const comes = sum.lines.find((l) => l.name === 'Comes in');
    const goes = sum.lines.find((l) => l.name === 'Goes out');
    const [ins, outs] = [comes, goes].map((l) =>
      l === undefined
        ? []
        : under(l.expr, false, []).filter(
            (t) => t.kind === 'money' && !(l === goes && comes !== undefined && under(comes.expr, false, []).includes(t)),
          ),
    );
    const noun = asked.kind === 'count' ? asked.noun : '';
    const plain = (t: Term): boolean =>
      isIn(t) ||
      /\b(?:at|from|have|got|with|of)\s+(?:an?\s+|the\s+|my\s+|our\s+)?$/i.test(t.before) ||
      stem(t.label.split(' ').at(-1) ?? '') === noun ||
      SOLD.test(stem(t.label.split(' ').at(-1) ?? '-')) ||
      (SOLD.test(t.per ?? '-') && t.label === '');
    if (ins!.some((t) => !plain(t))) out.add('sides');
    if (outs!.some((t) => isIn(t) && !isOut(t))) out.add('sides');
    // "prints cost £6, frames £11, I sell them for £39": is the second for each of them as well?
    // "£11 of ingredients" beside cakes that are counted: it is what one takes, and stands there once
    const once = goes === undefined || goes.expr === undefined ? [] : under(goes.expr, true, []);
    if (
      way === 'left' &&
      comes !== undefined &&
      under(comes.expr, true, []).length > 1 &&
      once.length === 1 &&
      /^\s*(?:(?:of|in|for) (?:ingredients?|materials?|stock|food)|to make)\b/i.test(once[0]!.after)
    )
      out.add('sides');
    const each = new Set<Term>();
    const product = (e: Expr): void => {
      if (typeof e === 'number' || 'q' in e || 'line' in e || 'share' in e) return;
      if ('up' in e) return product(e.up);
      if (e.op === '*') for (const t of under(e, false, [])) each.add(t);
      else {
        product(e.a);
        product(e.b);
      }
    };
    if (goes !== undefined) product(goes.expr);
    if (
      outs!.some(
        (t) =>
          !each.has(t) && [...each].some((y) => y.i === t.i - 1 && y.kind === 'money' && /^[\s,]*(?:and\s+)?\p{L}+\s*$/iu.test(t.before)),
      )
    )
      out.add('sides');
  }
  if (way === 'lasts' && /\b(?:pay|pays|cover|covers)\b/i.test(ask)) out.add('asked');
  if (way === 'lasts' && money.some((t) => /(?<!\bto )\b(?:earn|income|get paid|salary)\b/i.test(t.before))) out.add('sides');
  // ---- "for each guest", and nothing is paid or counted for a guest
  const q = asked.kind === 'count' ? asked.noun : asked.kind === 'each' ? asked.per : undefined;
  const same = (x: string, y: string | undefined): boolean =>
    x === y || (y !== undefined && [x, y].every((w) => w === 'person' || PERSON.test(w) || SOLD.test(w)));
  for (const m of text.matchAll(/\b(?:(?:for|on|to|with|of)\s+(?:each|every)|per)\s+((?:\p{L}+\s+)?\p{L}+)/giu)) {
    const w = m[1]!.split(/\s+/);
    if (w.some((x) => WORK.test(x) || stem(x) in CALENDAR || measureOf(x) !== undefined)) continue;
    if (/\bkeep\b|\bleft\b/i.test(ask) && asked.kind === 'left') continue;
    if (
      w
        .map(stem)
        .some(
          (x) => same(x, q) || used.some((t) => same(x, t.per) || same(x, t.noun) || (t.per === '?' && Math.abs(t.from - m.index) < 60)),
        )
    )
      continue;
    out.add('each');
  }
  // ---- asked for one of them, and the answer is for all; or of something nobody counted
  if (asked.kind === 'each' && sum.free === undefined) {
    const divided = (x: Expr | undefined): boolean =>
      x !== undefined &&
      typeof x === 'object' &&
      (('op' in x && (x.op === '/' || divided(x.a) || divided(x.b))) ||
        ('line' in x && divided(lineOf(sum, x.line)?.expr)) ||
        ('up' in x && divided(x.up)));
    const e = lineOf(sum, sum.answer)?.expr;
    if (!divided(e) && money.length > 1 && under(e ?? 0, false, []).some((t) => isThing(t))) out.add('asked');
    if (
      q !== undefined &&
      measureOf(q) === undefined &&
      divided(e) &&
      !used.some((t) => same(q, t.per) || same(q, t.noun) || (t.dim[q] ?? 0) !== 0) &&
      used.some((t) => t.noun !== undefined && t.noun !== q)
    )
      out.add('asked');
  }
  // ---- asked for what is more, or for what is left, and the sum is of everything
  const more = /\b(?:more|extra|less|difference|differ|save|saving|cheaper|dearer|over budget|increase|rise)\b/i.test(
    ask.replace(/\bhow many more\b|\bmore than\b.*$|\bless\s+\d[^?]*|\d\s?%\s+(?:more|extra|less|cheaper)\b|\b(?:earn|make) more\b/gi, ''),
  );
  if (
    more &&
    ['total', 'become', 'left', 'three', 'percent'].includes(way) &&
    !(asked.kind === 'total' && asked.off === true) &&
    !(asked.kind === 'percent' && asked.of === 'growth')
  )
    out.add('asked');
  if (
    /\b(?:left|remain\w*|still|rest)\b/i.test(ask) &&
    !['left', 'enough', 'lasts', 'percent', 'become', 'many', 'change', 'each', 'sales'].includes(way) &&
    !/\bstill to pay\b/i.test(ask) &&
    !/already|deposit|paid/i.test(text)
  )
    out.add('asked');
  // ---- words that change a sum, where no number is held against another
  if (
    CHANGES.test(text) &&
    !['against', 'change', 'instead', 'difference', 'same', 'hands', 'split', 'one in', 'average'].includes(way) &&
    !used.some((t) => t.pair === 'old' || t.pair === 'from')
  )
    out.add('changes');
  // ---- a share that is said of one price, and taken of another that is only named after it; or one that nothing says what it does
  const shares = (e: Expr): void => {
    if (typeof e === 'number' || 'q' in e || 'line' in e || 'share' in e) return;
    if ('up' in e) return shares(e.up);
    const pct = (x: Expr): Term | undefined =>
      typeof x === 'number' || 'q' in x || 'line' in x || 'up' in x
        ? undefined
        : 'share' in x
          ? typeof x.share === 'object' && 'q' in x.share
            ? behind.get(x.share.q)
            : undefined
          : (pct(x.a) ?? pct(x.b));
    const p = e.op === '*' || e.op === '/' ? pct(e.b) : undefined;
    if (p !== undefined) {
      const of = under(e.a, false, []).filter((t) => t.kind === 'money');
      if (of.length > 1 && of.some((t) => t.from > p.to) && of.some((t) => t.from < p.from || t.sentence === p.sentence)) out.add('reach');
      if (of.length > 1 && /^\s*(?:on|of)\s+(?:each|every|an?)\s/i.test(p.after)) out.add('reach');
      // taken as a part of it, and nobody said "of"
      if (
        'share' in (e.b as object) &&
        !/^\s*(?:of|off|discount|margin|commission|deposit|on|more|less|full|buy|take|use|come|want|goes|go|is|are|service|tax|have|will|full)\b/i.test(
          p.after,
        ) &&
        !/\b(?:keep|keeps|is|are|takes?|gets?|of|by|pays?)\s*(?:about\s+|a\s+)?$/i.test(p.before)
      )
        out.add('share');
    }
    shares(e.a);
    shares(e.b);
  };
  for (const l of sum.lines) shares(l.expr);
  // ---- money that is paid anyway, and nothing says for what
  if (
    sum.free !== undefined &&
    money.length > 1 &&
    sum.quantities.some((x) => x.kind === 'money' && behind.has(x.id) && /^amount(?: \d)?$/i.test(x.name))
  )
    out.add('unnamed');
  return [...out];
}
