/** ADR 0157 — a choice as it is after something was said or tapped. Whatever a person says holds; nothing is changed that was not named. */
import { keyOf, weighedAtFirst, aligned, type Aligned } from './align.js';
import { needsAsked } from './cost.js';
import { settled } from './duel.js';
import { nameOf, plain, type Offer } from './facts.js';
import { COST, LIMITS, type Aspect, type Choice, type Must, type Need, type NeedKey, type Option, type Part, type Value } from './model.js';
import { UNITS } from './lexicon/names.js';
import { choiceIn, type Asked } from './asks.js';
import { readChanges, type Change } from './change.js';
import type { ReadRules } from './values.js';

/** "At most 2" is what "quiet" stands for: where the options say it in words, so does what it has to be. */
const wordFor = (c: Choice, a: Aspect, v: Must['value']): { readonly as?: string } => {
  const said = a.kind !== 'number' || a.unit !== undefined ? undefined : c.options.map((o) => o.values[a.id]).find((x) => x?.v === v)?.said;
  return said !== undefined && /^\p{L}[\p{L} -]{1,23}$/u.test(said) ? { as: said.toLowerCase() } : {};
};
const nextId = (all: readonly { readonly id: string }[], letter: string): string =>
  `${letter}${Math.max(0, ...all.map((x) => Number(x.id.slice(1)) || 0)) + 1}`;
const onOption = (c: Choice, id: string, f: (o: Option) => Option): Choice => ({
  ...c,
  options: c.options.map((o) => (o.id === id ? f(o) : o)),
});
const onAspect = (c: Choice, id: string, f: (a: Aspect) => Aspect): Choice => ({
  ...c,
  aspects: c.aspects.map((a) => (a.id === id ? f(a) : a)),
});
/** The price is a respect as soon as one option has one. */
const withCost = (c: Choice): Choice =>
  c.aspects.some((a) => a.id === COST) || !c.options.some((o) => (o.parts ?? []).length > 0)
    ? c
    : { ...c, aspects: [{ id: COST, name: 'What it costs', kind: 'money', better: 'less', counts: 2 }, ...c.aspects] };

/** A number said in one unit, in another of its kind: four weeks are 0.92 months. */
function inUnit(n: number, from: string | undefined, to: string | undefined): number | undefined {
  if (from === to || n === 0) return n;
  const [a, b] = [UNITS.find((u) => u.unit === from), UNITS.find((u) => u.unit === to)];
  return a === undefined || b === undefined || a.of !== b.of ? undefined : Math.round(((n * a.times) / b.times) * 100) / 100;
}
/** One more option: what is said of it goes to the respects that are here, and the rest opens new ones. */
function added(c: Choice, name: string, offer: Offer, from?: Option['from']): Choice {
  if (c.options.length >= LIMITS.options) return c;
  const one = aligned([{ name, offer, ...(from !== undefined ? { from } : {}) }]);
  const o = one.options[0]!;
  const id = nextId(c.options, 'o');
  const aspects = [...c.aspects];
  const values: Record<string, Value> = {};
  for (const a of one.aspects) {
    if (a.id === COST) continue;
    const v = o.values[a.id];
    if (v === undefined) continue;
    const same =
      aspects.find((x) => x.id !== COST && plain(x.name) === plain(a.name)) ??
      aspects.find((x) => x.id !== COST && keyOf(x.name) === keyOf(a.name));
    if (same !== undefined) {
      // in the unit that is used here
      const n = typeof v.v === 'number' ? inUnit(v.v, a.unit, same.unit) : v.v;
      if (same.kind === a.kind && n !== undefined) values[same.id] = { ...v, v: n };
      else values[same.id] = { said: v.said, ...(same.kind === 'yes' && v.v !== undefined ? { v: Boolean(v.v) } : {}) };
    } else if (aspects.length < LIMITS.aspects) {
      const nid = nextId(
        aspects.filter((x) => x.id !== COST),
        'a',
      );
      aspects.push({ ...a, id: nid, counts: 0 });
      values[nid] = v;
    }
  }
  return withCost({ ...c, aspects, options: [...c.options, { ...o, id, values }] });
}
/** The piece of a price that somebody means who names one amount. */
function pieceOf(o: Option, per: Part['per'] | undefined): Part | undefined {
  const on = (o.parts ?? []).filter((p) => p.off !== true);
  const like = per === undefined ? on : on.filter((p) => p.per === per);
  return [...(like.length > 0 ? like : per === undefined ? on : [])].sort((a, b) => b.amount - a.amount)[0];
}
export function applied(c: Choice, x: Change): Choice {
  switch (x.kind) {
    case 'counts':
      return onAspect(c, x.aspect, (a) => ({ ...a, counts: x.level }));
    case 'order': {
      const [a, b] = [c.aspects.find((y) => y.id === x.more), c.aspects.find((y) => y.id === x.less)];
      if (a === undefined || b === undefined || a.counts > b.counts) return c;
      const up = Math.min(3, Math.max(2, b.counts + 1)) as Aspect['counts'];
      return onAspect(
        onAspect(c, a.id, (y) => ({ ...y, counts: up })),
        b.id,
        (y) => ({ ...y, counts: Math.min(y.counts, up - 1) as Aspect['counts'] }),
      );
    }
    case 'part':
      return onOption(c, x.option, (o) => ({
        ...o,
        parts: (o.parts ?? []).map(({ off, ...p }) =>
          p.id !== x.part ? { ...p, ...(off !== undefined ? { off } : {}) } : x.off ? { ...p, off: true as const } : p,
        ),
      }));
    case 'only':
      return { ...c, aspects: c.aspects.map((a) => ({ ...a, counts: x.aspects.includes(a.id) ? 3 : 0 })) };
    case 'must':
      // where there is room enough, more of it is no merit
      return onAspect(c, x.aspect, (a) => ({
        ...a,
        must: { ...x.must, ...wordFor(c, a, x.must.value) },
        ...(x.must.op === 'least' && a.counts === 2 && ['seats', 'size'].includes(keyOf(a.name)) ? { counts: 0 as const } : {}),
      }));
    case 'may':
      return onAspect(c, x.aspect, ({ must: _m, ...a }) => a);
    case 'drop':
      return {
        ...c,
        aspects: c.aspects.filter((a) => a.id !== x.aspect || a.id === COST),
        options: c.options.map((o) => ({ ...o, values: Object.fromEntries(Object.entries(o.values).filter(([k]) => k !== x.aspect)) })),
      };
    case 'better':
      return onAspect(c, x.aspect, (a) => ({ ...a, better: x.better, counts: a.counts === 0 ? 2 : a.counts }));
    case 'need': {
      // so many of a thing that has one price: each of them is paid for
      if (x.need.unit !== undefined && !c.options.some((o) => (o.parts ?? []).some((p) => p.per === 'unit' || p.also === 'unit')))
        c = {
          ...c,
          options: c.options.map((o) => {
            const main = pieceOf(o, 'once');
            return main === undefined ? o : { ...o, parts: o.parts!.map((p) => (p.id === main.id ? { ...p, per: 'unit' as const } : p)) };
          }),
        };
      // "£60,000 a year" beside 250 a month: both by the same measure
      const was = c.need.each;
      const other =
        x.need.each === undefined || was === undefined || was === x.need.each
          ? {}
          : Object.fromEntries(
              (['unit', 'sum'] as const).flatMap((k) =>
                c.need[k] === undefined || x.need[k] !== undefined ? [] : [[k, was === 'month' ? c.need[k] * 12 : c.need[k] / 12]],
              ),
            );
      const need: Need = { ...c.need, ...other, ...x.need, guess: (c.need.guess ?? []).filter((k) => x.need[k] === undefined) };
      return { ...c, need: { ...need, ...(x.need.fx !== undefined ? { fx: { ...c.need.fx, ...x.need.fx } } : {}) } };
    }
    case 'value':
      return onOption(c, x.option, (o) => {
        const { [x.aspect]: _old, ...rest } = o.values;
        return { ...o, values: x.value === null ? rest : { ...rest, [x.aspect]: x.value } };
      });
    case 'price':
      return withCost(
        onOption(c, x.option, (o) => {
          const p = pieceOf(o, x.per);
          const said = `${c.currency ?? ''}${x.amount}`;
          if (p !== undefined)
            return {
              ...o,
              parts: o.parts!.map((q) =>
                q.id === p.id ? { ...q, amount: x.amount, said, by: 'person', ...(x.tax !== undefined ? { tax: x.tax } : {}) } : q,
              ),
            };
          return {
            ...o,
            parts: [
              ...(o.parts ?? []),
              {
                id: nextId(o.parts ?? [], 'p'),
                label: 'Price',
                amount: x.amount,
                per: x.per ?? 'once',
                tax: x.tax ?? 'open',
                said,
                by: 'person',
              },
            ],
          };
        }),
      );
    case 'tax':
      return onOption(c, x.option, (o) => ({ ...o, parts: (o.parts ?? []).map((p) => ({ ...p, tax: x.tax })) }));
    case 'add':
      return added(c, x.name, x.offer);
    case 'aside':
      return { ...c, options: c.options.map((o) => (x.options.includes(o.id) ? { ...o, aside: true as const } : o)) };
    case 'back':
      return { ...c, options: c.options.map(({ aside, ...o }) => (x.options.includes(o.id) || aside === undefined ? o : { ...o, aside })) };
    case 'aspect': {
      if (c.aspects.length >= LIMITS.aspects || c.aspects.some((a) => keyOf(a.name) === keyOf(x.name))) return c;
      return {
        ...c,
        aspects: [
          ...c.aspects,
          {
            id: nextId(
              c.aspects.filter((a) => a.id !== COST),
              'a',
            ),
            name: x.name,
            kind: 'words',
            better: 'more',
            counts: x.level,
          },
        ],
      };
    }
    case 'rather': {
      const { other: _o, ...rest } = c;
      const answers = [
        ...rest.answers.filter((a) => !((a.win === x.win && a.lose === x.lose) || (a.win === x.lose && a.lose === x.win))),
        { win: x.win, lose: x.lose },
      ].slice(-LIMITS.answers);
      const next = settled({ ...rest, answers });
      return next ?? { ...rest, answers, other: true };
    }
    case 'rename':
      return { ...c, name: x.name.slice(0, LIMITS.name) };
    default:
      return c;
  }
}
/** Twelve months where things are paid by the month and nobody said for how long, or as long as the longest of them ties one in. */
export function guessed(c: Choice): Choice {
  const asks: readonly NeedKey[] = needsAsked(c);
  if (!asks.includes('month')) return c;
  return { ...c, need: { ...c.need, month: 12, guess: [...(c.need.guess ?? []), 'month'] } };
}
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const shortOf = (n: string): string => {
  const s = n
    .replace(
      /(?:[\s,]+(?:&\s*co|and\s+co|co|ltd|limited|llc|inc|plc|gmbh|services?|facilities|group|company|solutions|partners)\.?)+$/i,
      '',
    )
    .trim();
  return s.length < 3 ? n : s;
};
/** What the choice is about, in a few words. */
export function nameFor(text: string, options: readonly { readonly name: string }[]): string {
  const t = text
    .replace(/\*\*|#+|`/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+(?:of|for)\s+(?:about\s+)?\d+(?:\s+(?:people|guests|persons))?\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const head = /^([^:.?!]{4,60}):(?:\s|$)/.exec(t)?.[1];
  const forIt =
    /\b(?:for|to)\s+(?:the|our|my|a|an|this)\s+([\p{L}\d' -]{3,40}?)(?=\s+(?:on|in|at|next|this|with|of\s+\d|for|we|and|to|which|that|\()\b|[.,?!:(]|$)/iu
      .exec(t)?.[1]
      ?.trim();
  const which =
    /\bwhich\s+(?:of\s+(?:these|the|our|those)\s+)?(?:\d+\s+)?([\p{L}-]{3,24}(?:\s[\p{L}-]{3,20})?)\s+(?:should|shall|would|is|are|do|to|looks?|gives?|suits?|fits?)\b/iu.exec(
      t,
    )?.[1];
  const thing =
    which !== undefined && !/^(?:one|options?|these|them|of|quotes?|quotations?|offers?|estimates?|proposals?|bids?|deals?)$/i.test(which)
      ? which.replace(/s$/i, '')
      : undefined;
  if (thing !== undefined && forIt !== undefined && !forIt.toLowerCase().includes(thing.toLowerCase()))
    return upper(`${thing} for the ${forIt}`).slice(0, LIMITS.name);
  if (forIt !== undefined && !/^(?:one|best|lowest|cheapest|moment|money|price|same|other|next)\b/i.test(forIt))
    return upper(forIt).slice(0, LIMITS.name);
  if (thing !== undefined) return upper(thing);
  if (head !== undefined && !/\b(?:compare|help|here|these|following|options are)\b/i.test(head))
    return upper(nameOf(head)).slice(0, LIMITS.name);
  // "BrightClean Services Ltd" is BrightClean where it stands beside others
  const names = options.map((o) => shortOf(o.name));
  return (
    names.length === 0
      ? 'A choice'
      : names.length <= 3
        ? names.join(' or ').replace(/ or (?=.* or )/, ', ')
        : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
  ).slice(0, LIMITS.name);
}
export function choiceFrom(
  a: Aligned,
  text: string,
  rules: ReadRules,
  o: { readonly rest?: string; readonly people?: boolean } = {},
): Choice {
  const currency = a.currency ?? rules.currency;
  let c: Choice = {
    name: nameFor(o.rest !== undefined && o.rest.trim() !== '' ? o.rest : text, a.options),
    ...(currency !== undefined ? { currency } : {}),
    options: a.options,
    aspects: a.aspects,
    need: { tax: 'with' },
    answers: [],
    ...(o.people === true ? { people: true as const } : {}),
  };
  for (const x of readChanges(o.rest ?? text, c, rules, true).changes) c = applied(c, x);
  return guessed(c);
}
/** A choice out of what somebody wrote, or what was asked where the options are somewhere else. */
export function readChoice(text: string, rules: ReadRules): { readonly choice?: Choice; readonly asked: Asked } | undefined {
  const asked = choiceIn(text, rules);
  if (asked === undefined) return undefined;
  if (asked.found === undefined) return { asked };
  const a = aligned(asked.found.offers);
  return { asked, choice: choiceFrom(a, text, rules, { rest: asked.found.rest, people: asked.people }) };
}
export { weighedAtFirst };
