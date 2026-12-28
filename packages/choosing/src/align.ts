/**
 * ADR 0157 — offers that say the same thing in their own words, put side by side: "Minimum contract" and "minimum term" are one line, four weeks and a month
 * are held against each other, and what only one of them says is open for the others.
 */
import { stem } from '@xo/papers';
import { BAD_YES, PRICE } from './lexicon/names.js';
import { COST, LIMITS, type Aspect, type Kind, type Level, type Option, type Part, type Value } from './model.js';
import { knownAs, nameOf, plain, type Fact, type Offer } from './facts.js';

export interface OfferIn {
  readonly name: string;
  readonly offer: Offer;
  readonly from?: Option['from'];
}
export interface Aligned {
  readonly options: readonly Option[];
  readonly aspects: readonly Aspect[];
  readonly currency?: string;
}
const SMALL = new Set('a an the of for to in at on by with and or per our your its is are free own any all each'.split(' '));
export const keyOf = (label: string): string => {
  const k = knownAs(label);
  if (k !== undefined && k.each !== true) return k.id;
  return ownKey(label);
};
/** The words of a name themselves, whatever family they belong to. */
const ownKey = (label: string): string => {
  const words = plain(label.replace(/\([^)]*\)/g, ' '))
    .split(' ')
    .filter((w) => w !== '' && !SMALL.has(w))
    .map(stem);
  return [...new Set(words)].sort().join(' ');
};
const SOON = /\b(?:start|begin|ready|deliver\w*|available|free|open|move|finish|done|complet\w*|arriv\w*)\b/i;
/** What counts little unless somebody says otherwise. */
const SMALLER = new Set(['cover', 'deposit', 'pay', 'notice']);

/** "31k" beside "34k salary" is a salary too, and no price. */
const paidOut = (list: readonly OfferIn[]): readonly OfferIn[] => {
  if (!list.some((o) => o.offer.facts.some((f) => knownAs(f.label)?.id === 'salary'))) return list;
  return list.map((o) => {
    const [p, ...more] = o.offer.parts;
    if (p === undefined || more.length > 0 || p.label !== 'Price' || o.offer.facts.some((f) => knownAs(f.label)?.id === 'salary')) return o;
    const fact: Fact = {
      label: 'Pay',
      said: p.said ?? '',
      value: { kind: 'money', v: p.amount, rest: '' },
      ...(p.at !== undefined ? { at: p.at } : {}),
    };
    return { ...o, offer: { ...o.offer, parts: [], facts: [fact, ...o.offer.facts] } };
  });
};
/** "4 weeks" with no word beside it is what the others say in weeks with a word. */
const timed = (list: readonly OfferIn[]): readonly OfferIn[] => {
  const BARE = /^(?:Min|Hours|Days|Weeks|Months|Years)$/;
  const named = new Set(
    list.flatMap((o) =>
      o.offer.facts.flatMap((f) => (f.value?.of === 'time' && !BARE.test(f.label) ? [knownAs(f.label)?.name ?? f.label] : [])),
    ),
  );
  return list.map((o) => {
    const bare = o.offer.facts.filter((f) => BARE.test(f.label) && f.value?.of === 'time');
    const open = [...named].filter((n) => !o.offer.facts.some((f) => (knownAs(f.label)?.name ?? f.label) === n));
    if (bare.length !== 1 || open.length !== 1) return o;
    return { ...o, offer: { ...o.offer, facts: o.offer.facts.map((f) => (f === bare[0] ? { ...f, label: open[0]! } : f)) } };
  });
};
/**
 * "Download speed" and "Upload speed" are one family, and two things where one offer says both. The name most of them use stands for the family; whatever
 * is said beside it stands for itself, so that nothing said is ever lost to a name that sounds alike.
 */
const splitOf = (list: readonly OfferIn[]): ((label: string) => string) => {
  const own = new Set<string>();
  const byId = new Map<string, string[][]>();
  for (const o of list) {
    const here = new Map<string, Map<string, unknown>>();
    for (const f of o.offer.facts) {
      const k = knownAs(f.label);
      if (k === undefined || k.each === true) continue;
      const row = here.get(k.id) ?? new Map<string, unknown>();
      // the same thing said twice is no second thing
      if (![...row.values()].some((v) => v !== undefined && v === f.value?.v)) row.set(plain(f.label), f.value?.v);
      here.set(k.id, row);
    }
    here.forEach((row, id) => byId.set(id, [...(byId.get(id) ?? []), [...row.keys()]]));
  }
  byId.forEach((rows) => {
    const beside = rows.filter((r) => r.length > 1);
    if (beside.length === 0) return;
    const uses = (l: string) => rows.filter((r) => r.includes(l)).length;
    const main = beside.flat().reduce((a, b) => (uses(b) > uses(a) ? b : a));
    for (const l of beside.filter((r) => r.includes(main)).flat()) if (l !== main) own.add(l);
  });
  return (label) => (own.has(plain(label)) ? `~${ownKey(label)}` : keyOf(label));
};
export function aligned(offers: readonly OfferIn[]): Aligned {
  const list = timed(paidOut(offers));
  const keyed = splitOf(list);
  const alone = (label: string): boolean => {
    const k = knownAs(label);
    return (
      k === undefined ||
      k.each === true ||
      keyed(label).startsWith('~') ||
      list.some((o) => o.offer.facts.some((f) => keyed(f.label) === `~${ownKey(f.label)}` && knownAs(f.label)?.id === k.id))
    );
  };
  const keys: string[] = [];
  const by = new Map<string, { label: string; facts: Map<number, Fact> }>();
  list.forEach((o, i) => {
    for (const f of o.offer.facts) {
      const key = keyed(f.label);
      if (key === '' || key === '~' || key === COST) continue;
      if (!by.has(key)) {
        keys.push(key);
        by.set(key, { label: alone(f.label) ? nameOf(f.label) : knownAs(f.label)!.name, facts: new Map() });
      }
      const row = by.get(key)!;
      // said twice, the first that holds a value counts
      if (row.facts.get(i)?.value === undefined) row.facts.set(i, f);
    }
  });
  // "native reviewer" of one and "no reviewer" of another speak of the same
  const yes = (k: string) => [...by.get(k)!.facts.values()].every((f) => f.value?.kind === 'yes');
  for (const short of [...keys])
    for (const long of [...keys]) {
      const [a, b] = [by.get(short), by.get(long)];
      if (a === undefined || b === undefined || short === long || !yes(short) || !yes(long)) continue;
      const own = new Set(long.split(' '));
      if (own.size <= short.split(' ').length || !short.split(' ').every((w) => own.has(w))) continue;
      if ([...b.facts.keys()].some((i) => a.facts.has(i))) continue;
      b.facts.forEach((f, i) => a.facts.set(i, f));
      by.delete(long);
      keys.splice(keys.indexOf(long), 1);
    }
  const values: Record<string, Value>[] = list.map(() => ({}));
  const aspects: Aspect[] = [];
  let no = 0;
  for (const key of keys) {
    const row = by.get(key)!;
    // a piece of the price that others give as something they do: "windows, £45 a month" beside "windows included"
    list.forEach((o, i) => {
      if (row.facts.has(i)) return;
      const p = o.offer.parts.find((x) => x.off !== true && !PRICE.test(row.label) && keyOf(x.label) === key);
      if (p !== undefined)
        row.facts.set(i, {
          label: row.label,
          said: p.said ?? p.label,
          value: { kind: 'yes', v: true, rest: '' },
          ...(p.at !== undefined ? { at: p.at } : {}),
        });
    });
    const known = [...row.facts.values()].flatMap((f) => (f.value === undefined ? [] : [f.value]));
    if (known.length === 0) continue;
    const count = (k: Kind) => known.filter((v) => v.kind === k).length;
    const kind: Kind =
      count('number') > 0
        ? 'number'
        : count('money') > 0
          ? 'money'
          : count('date') > 0
            ? 'date'
            : count('yes') >= Math.max(1, count('words'))
              ? 'yes'
              : 'words';
    // the family most of them measure in, in the unit most of them use
    const measured = known.filter((v) => v.kind === 'number');
    const often = <T>(l: readonly T[]): T | undefined =>
      [...l].sort((a, b) => l.filter((x) => x === b).length - l.filter((x) => x === a).length)[0];
    const family = often(measured.filter((v) => v.v !== 0).map((v) => v.of)) ?? often(measured.map((v) => v.of));
    const units = measured.filter((v) => v.of === family && (v.v !== 0 || measured.length === 1));
    const unit = often((units.length > 0 ? units : measured).map((v) => v.unit));
    const times = measured.find((v) => v.unit === unit && v.of === family)?.times ?? 1;
    const id = `a${++no}`;
    row.facts.forEach((f, i) => {
      const v = f.value;
      let out: number | string | boolean | undefined;
      if (v !== undefined && v.kind === kind) {
        out =
          kind !== 'number'
            ? v.v
            : v.of === family || v.v === 0
              ? Math.round((((v.v as number) * (v.times ?? 1)) / times) * 100) / 100
              : v.of === undefined
                ? v.v
                : undefined;
      } else if (v?.kind === 'yes' && v.v === false && (kind === 'number' || kind === 'money')) out = 0;
      else if (v !== undefined && kind === 'yes' && (v.kind === 'number' || v.kind === 'money')) out = v.v !== 0;
      if (v === undefined && f.said.trim() === '') return;
      if (v === undefined) return;
      values[i]![id] = {
        ...(out !== undefined ? { v: out } : {}),
        said: f.said.slice(0, LIMITS.said),
        ...(f.at !== undefined ? { at: f.at } : {}),
      };
    });
    const k = knownAs(row.label);
    const name = row.label;
    const grade = known.some((v) => v.grade === true);
    const better: Aspect['better'] =
      k !== undefined
        ? k.better
        : kind === 'yes'
          ? BAD_YES.test(name)
            ? 'less'
            : 'more'
          : grade || family === 'stars'
            ? 'more'
            : kind === 'date' && SOON.test(name)
              ? 'less'
              : kind === 'money' && /\b(?:fee|cost|price|charge|excess|penalty|deposit)s?\b/i.test(name)
                ? 'less'
                : 'open';
    const shown = unit === undefined || unit === 'grade' || unit === '' ? undefined : unit;
    aspects.push({ id, name, kind, ...(kind === 'number' && shown !== undefined ? { unit: shown } : {}), better, counts: 0 });
  }
  const signs = list.flatMap((o) => (o.offer.currency !== undefined ? [o.offer.currency] : []));
  const currency = [...signs].sort((a, b) => signs.filter((x) => x === b).length - signs.filter((x) => x === a).length)[0];
  const inOne = (o: OfferIn): readonly Part[] =>
    o.offer.parts.slice(0, LIMITS.parts).map(({ currency: own, ...p }) => {
      const its = own ?? o.offer.currency;
      return its === undefined || its === currency ? p : { ...p, currency: its };
    });
  const options = list.map((o, i): Option => ({
    id: `o${i + 1}`,
    name: o.name.slice(0, LIMITS.name),
    values: values[i]!,
    ...(o.offer.parts.length > 0 ? { parts: inOne(o) } : {}),
    ...(o.from !== undefined ? { from: o.from } : {}),
  }));
  const priced = options.some((o) => (o.parts ?? []).length > 0);
  const all: Aspect[] = [
    ...(priced ? [{ id: COST, name: 'What it costs', kind: 'money', better: 'less', counts: 2 } as Aspect] : []),
    ...aspects,
  ];
  return { options, aspects: weighedAtFirst(all, options), ...(currency !== undefined ? { currency } : {}) };
}
/** What counts until somebody says: what tells the options apart and can be held against each other, at most eight of them. */
export function weighedAtFirst(aspects: readonly Aspect[], options: readonly Option[]): Aspect[] {
  const tells = (a: Aspect): number => {
    if (a.id === COST) return 9;
    const seen = options.flatMap((o) => (o.values[a.id]?.v !== undefined ? [o.values[a.id]!.v] : []));
    if (a.better === 'open' || a.kind === 'words' || seen.length === 0) return 0;
    const apart = new Set(seen).size > 1;
    // something only one of them has a word on: whether the others have it is open
    if (!apart && seen.length === options.length) return 0;
    return (seen.length / options.length) * (apart ? 2 : 0.6) + (knownAs(a.name) !== undefined ? 0.5 : 0);
  };
  const best = new Set(
    [...aspects]
      .map((a) => ({ a, n: tells(a) }))
      .filter((x) => x.n > 0)
      .sort((x, y) => y.n - x.n || (x.a.name < y.a.name ? -1 : 1))
      .slice(0, 8)
      .map((x) => x.a.id),
  );
  return aspects.map((a) => ({ ...a, counts: (best.has(a.id) ? (SMALLER.has(knownAs(a.name)?.id ?? '') ? 1 : 2) : 0) as Level }));
}
