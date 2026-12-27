/** ADR 0133 — which rows are meant: the conditions of a sentence, held against the columns a list has. */
import { columnFacts, filtersIn, singular, type ColumnFact, type Dataset, type PlanFilter } from '@xo/understanding';
import { DOING, GLUE, withNumbers } from './words.js';

/** One condition. `than` holds a column against another of the same row ("in stock" below "reorder level"). */
export interface Cond extends PlanFilter {
  readonly than?: string;
}
export const CONDITIONS = 8;

export const stemsOf = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '')
    .map(stem);
/** Forms of everyday verbs that share no beginning. */
const FORMS: Readonly<Record<string, string>> = Object.fromEntries(
  'gave given gift gifts:give|paid:pay|sent:send|bought:buy|sold:sell|left leaving:leave|came:come|went gone:go|met:meet|saw seen:see|took taken:take|spoke spoken:speak|told:tell|made:make|wrote written:write|kept:keep|lost:lose|held:hold|found:find|ran:run|began begun:begin|brought:bring|built:build|chose chosen:choose|drove driven:drive|grew grown:grow|knew known:know|spent:spend|won:win'
    .split('|')
    .flatMap((x) => {
      const [forms, base] = x.split(':') as [string, string];
      return forms.split(' ').map((f) => [f, base] as const);
    }),
);
/** Enough of a word to know it again: "repairs", "repaired" and "repair", "paid" and "pay"; "ready" stays. */
export function stem(w: string): string {
  const other = Object.hasOwn(FORMS, w) ? FORMS[w] : undefined;
  if (other !== undefined) return stem(other);
  let s = singular(w);
  for (const e of ['ing', 'ed']) if (s.length > e.length + 3 && s.endsWith(e)) s = s.slice(0, -e.length);
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  // "calibrated", "calibration"; "reserved", "reservation"
  if (s.length > 7 && s.endsWith('ion')) s = s.slice(0, -3);
  if (s.length > 6 && s.endsWith('at')) s = s.slice(0, -2);
  return /([^aeious])\1$/.test(s) && s.length > 4 ? s.slice(0, -1) : s;
}
const DOES = new Set([...DOING].map(stem));
export const has = (all: readonly string[], some: readonly string[]): number => {
  if (some.length === 0) return -1;
  for (let i = 0; i + some.length <= all.length; i++) if (some.every((x, k) => all[i + k] === x)) return i;
  return -1;
};
export const sorts = (f: ColumnFact) =>
  (f.values?.length ?? 0) > 0 && f.values!.length <= 50 && f.email < 0.3 && f.date < 0.5 && f.number < 0.6;
export const isDate = (f: ColumnFact) => f.date >= 0.6;
export const isNumber = (f: ColumnFact) => f.number >= 0.6 && f.date < 0.5;

const MEASURES: Readonly<Record<string, RegExp>> = Object.fromEntries(
  (
    [
      ['longer shorter', /\b(?:length|long|duration|hours|minutes|days)\b/i],
      ['taller higher', /\b(?:height|tall|high|level)\b/i],
      ['heavier lighter', /\b(?:weight|heavy|kilos?|kg|mass)\b/i],
      ['older younger', /\b(?:age|years?|old)\b/i],
      ['wider narrower', /\b(?:width|wide|beam)\b/i],
      ['deeper', /\b(?:depth|deep|draught|draft)\b/i],
      ['bigger larger smaller', /\b(?:size|area|amount|value|capacity|places|seats)\b/i],
      ['dearer cheaper', /\b(?:price|cost|fee|rate)\b/i],
    ] as const
  ).flatMap(([ws, re]) => ws.split(' ').map((w) => [w, re] as const)),
);
const LEVEL = /\b(?:re-?order|level|minimum|min|target|threshold|limit|needed|required|quota|capacity)\b/i;
const ROOM = /\b(?:places|seats|spaces|slots|capacity|max(?:imum)?|room|limit)\b/i;
const TAKEN = /\b(?:book(?:ed|ings?)|taken|filled|sold|enrol\w*|signed|attend\w*|guests|registered)\b/i;
const BY_THEN = /\b(?:due|promised|by|deadline|until|till|expir\w*|ends?|renew\w*|next)\b/i;
/** A column that says something was done: "Returned", "Done", "Paid on". */
const DONE = /(?:\p{L}{2}ed|\bdone|\bpaid|\bsent|\bback|\bcomplete)\b/iu;
const NOT = /^(?:not|never|without|no|isn|aren|wasn|weren|haven|hasn|hadn|didn|don|doesn|missing|lacking)$/;
const OPEN = /^\s*(?:-|—|no|n|false|none|nil|n\/a)?\s*$/i;
export const openIn = (f: ColumnFact, d: Dataset): { readonly open: number; readonly filled: number } => {
  const v = d.values[f.key] ?? [];
  const open = v.filter((x) => OPEN.test(x.value)).length;
  return { open, filled: v.length - open };
};
/** What the rows are like that have not got it yet, where a wish is for more that have: those are who can be asked. */
export function without(where: readonly Cond[], d: Dataset): readonly Cond[] | undefined {
  const facts = columnFacts(d);
  const at = where.findIndex((c) => c.test === 'not_empty' || (c.test === 'equals' && /^(?:yes|y|true)$/i.test(String(c.value).trim())));
  const f = at < 0 ? undefined : facts.find((x) => x.header === where[at]!.column);
  return f === undefined ? undefined : where.map((c, i) => (i === at ? lacks(f) : c));
}
/** A row that has not got it: nothing written, or its own word for no. */
export const lacks = (f: ColumnFact): Cond => {
  const no = f.values?.find((v) => /^(?:no|n|false)$/i.test(v.trim()));
  return no !== undefined ? { column: f.header, test: 'equals', value: no } : { column: f.header, test: 'empty' };
};
const DAYS: Readonly<Record<string, number>> = { day: 1, week: 7, month: 30 };

export interface Conditions {
  readonly where: readonly Cond[];
  /** The words they were read from. */
  readonly used: readonly string[];
  /** A "not" that could not be held against anything here. */
  readonly lost: boolean;
  /** "this month", "last week": true of today only, so nothing that goes on is kept with it. */
  readonly window?: { readonly said: string; readonly column: string };
}

/** "miles" of "Mileage", "booked" of "Bookings": the same word with another ending. */
const alikeHead = (f: ColumnFact, word: string): boolean => {
  const w = stem(word);
  return w.length > 3 && stemsOf(f.header).some((h) => h === w || (h.startsWith(w) && h.length <= w.length + 3));
};
/** The day before a week, month or year begins, and the day after it ends. */
function spanOf(back: number, unit: string, today: string): readonly [string, string] {
  const t = new Date(`${today}T00:00:00Z`);
  const [y, m] = [t.getUTCFullYear(), t.getUTCMonth()];
  const monday = Date.UTC(y, m, t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  const at = (k: number) =>
    unit === 'week' ? monday + k * 7 * 86_400_000 : unit === 'month' ? Date.UTC(y, m + k, 1) : Date.UTC(y + k, 0, 1);
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return [iso(at(-back) - 86_400_000), iso(at(1 - back))];
}
/**
 * Values of sorting columns that are said word for word, the longest first; several of one column, with "or", "and" or a comma between, are
 * any of them. What was read is taken out of the words, so that "under 12" of a team is not less than twelve of a number.
 */
export function valuesIn(
  text: string,
  facts: readonly ColumnFact[],
  which: (value: string) => boolean,
): { readonly found: readonly { readonly cond: Cond; readonly words: readonly string[] }[]; readonly rest: string } {
  const hits: { column: string; value: string; from: number; to: number; no: boolean }[] = [];
  const all = facts
    .filter(sorts)
    .flatMap((f) => f.values!.filter((v) => which(v) && /[\p{L}]/u.test(v)).map((value) => ({ column: f.header, value })));
  for (const x of all.sort((a, b) => b.value.length - a.value.length)) {
    const words = x.value
      .trim()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w !== '');
    // "AB+", "C#": the signs are what tells them apart
    if (words.length === 0 || x.value.replace(/[\p{L}\p{N}\s'’.,&/-]/gu, '') !== '') continue;
    const one =
      words.length === 1 && (words[0]!.length < 3 || GLUE.has(words[0]!.toLowerCase()) || DOES.has(stem(words[0]!.toLowerCase())));
    if (one) continue;
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${words.join('[^\\p{L}\\p{N}]+')}(?:s|'s)?(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(re)) {
      const [from, to] = [m.index, m.index + m[0].length];
      if (hits.some((h) => from < h.to && to > h.from)) continue;
      hits.push({
        ...x,
        from,
        to,
        no: /\b(?:not|never|except|but|isn't|aren't|other\s+than)\s+(?:in\s+|from\s+|a\s+|the\s+)?$/i.test(text.slice(0, from)),
      });
    }
  }
  const by = new Map<string, typeof hits>();
  for (const h of hits.sort((a, b) => a.from - b.from))
    by.set(`${h.column}${h.no ? '!' : ''}`, [...(by.get(`${h.column}${h.no ? '!' : ''}`) ?? []), h]);
  const found = [...by.values()].map((hs) => {
    const values = [...new Set(hs.map((h) => h.value))];
    return {
      cond: {
        column: hs[0]!.column,
        test: hs[0]!.no ? ('not_equals' as const) : ('equals' as const),
        value: values[0]!,
        ...(values.length > 1 ? { or: values } : {}),
      },
      words: hs.flatMap((h) => h.value.split(/\s+/)),
    };
  });
  let rest = text;
  for (const h of [...hits].sort((a, b) => b.from - a.from)) rest = `${rest.slice(0, h.from)} ${rest.slice(h.to)}`;
  return { found, rest };
}
/** The conditions of the words: those the goal reader finds, a value said by itself, a time gone by, what a row has not got. */
export function conditionsIn(text: string, d: Dataset, today = new Date().toISOString().slice(0, 10)): Conditions {
  const facts = columnFacts(d);
  const t = withNumbers(text);
  const used: string[] = [];
  const out: Cond[] = [];
  let window: Conditions['window'];
  const add = (c: Cond, said: readonly string[]) => {
    used.push(...said);
    if (out.length < CONDITIONS && !out.some((x) => x.column === c.column && (x.test === c.test || c.test === 'equals'))) out.push(c);
  };
  // "Under 12", "Main Street": a value of more than one word, or with a figure in it, is itself before it is anything else
  const named = valuesIn(t, facts, (v) => /\s/.test(v.trim()) || /\d/.test(v));
  const negated = stemsOf(t).some((w) => NOT.test(w));
  for (const x of named.found) add(x.cond, x.words);
  const all = stemsOf(named.rest);
  const nums = facts.filter(isNumber);
  const days = facts.filter(isDate).sort((a, b) => b.filled - a.filled);
  let rest = named.rest;
  let not = all.some((w) => NOT.test(w));

  // "below the reorder level": one number of a row against another
  const m =
    /\b(under|below|less\s+than|lower\s+than|short\s+of|over|above|more\s+than|higher\s+than)\s+(?:the|their|its|our)\s+([\p{L}][\p{L}\s]{2,40})/iu.exec(
      t,
    );
  const named0 =
    m === null
      ? undefined
      : nums
          .filter(
            (f) =>
              has(
                stemsOf(m[2]!),
                stemsOf(f.header).filter((w) => !/^\d+$/.test(w)),
              ) === 0,
          )
          .sort((a, b) => b.header.length - a.header.length)[0];
  // "running low", "what needs reordering": the number that has a level of its own
  const level = nums.find((f) => LEVEL.test(f.header));
  // "under the minimum", where the heading says "Min"
  const other =
    named0 ?? (m !== null && level !== undefined && /^(?:re-?order|level|minimum|min|target|limit)\b/i.test(m[2]!) ? level : undefined);
  const low =
    /\b(?:run(?:s|ning)?\s+(?:out|low|short)|(?:is|are|getting|gets?|goes|going)\s+(?:low|short)|low\s+(?:on|in)|short\s+of|what(?:'s|\s+is)\s+low|what(?:ever)?\s+(?:we\s+need|is\s+(?:needed|missing|short)|needs\s+(?:ordering|re-?ordering|buying)))\b/i.exec(
      t,
    );
  const levelSaid =
    level !== undefined && stemsOf(level.header).some((w) => w.length > 4 && (/order/.test(w) || !LEVEL.test(w)) && all.includes(w));
  const full = /\b(half|quarter|almost|nearly|not|n't|isn't|aren't)?\s*(?:yet\s+)?(?:full|fully\s+booked|sold\s+out)\b/i.exec(t);
  const room = nums.find((f) => ROOM.test(f.header));
  const taken = nums.find((f) => f !== room && TAKEN.test(f.header)) ?? nums.find((f) => f !== room);
  if (m !== null && other !== undefined) {
    const before = stemsOf(t.slice(0, m.index));
    const mine = nums.filter((f) => f !== other);
    const near = mine.find((f) => stemsOf(f.header).some((w) => before.includes(w))) ?? mine[0];
    if (near !== undefined) {
      const less = /under|below|less|lower|short/i.test(m[1]!);
      add({ column: near.header, test: less ? 'below' : 'above', than: other.header }, [m[1]!, ...m[2]!.split(/\s+/)]);
      rest = t.replace(m[0], ' ');
    }
  } else if (room !== undefined && taken !== undefined && full !== null) {
    // "full", "not full yet": as many taken as there are; half full or nearly full is not told apart, and stays said
    if (full[1] === undefined) {
      add({ column: taken.header, test: 'at_least', than: room.header }, ['full', 'fully', 'booked', 'sold']);
      rest = t.replace(full[0], ' ');
    } else if (/not|n't/i.test(full[1])) {
      add({ column: taken.header, test: 'below', than: room.header }, ['full', 'fully', 'booked', 'sold', 'not']);
      not = false;
      rest = t.replace(full[0], ' ');
    }
  } else if (level !== undefined && (low !== null || levelSaid)) {
    const near = nums.find((f) => f !== level);
    if (near !== undefined) {
      add({ column: near.header, test: 'at_most', than: level.header }, ['needs', 'need', ...(low?.[0].split(/\s+/) ?? [])]);
      if (low !== null) rest = t.replace(low[0], ' ');
    }
  }

  // "more than 10 days holiday left": the words after it name a column that holds numbers, so it is no time gone by
  const much = /\b(more\s+than|over|at\s+least|less\s+than|fewer\s+than|under|at\s+most)\s+(\d+)\s+((?:\p{L}+\s*){1,4})/iu.exec(rest);
  const of =
    much === null
      ? undefined
      : nums.find((f) => {
          const said = stemsOf(much[3]!);
          const own = stemsOf(f.header).filter((w) => !/^\d+$/.test(w));
          return (
            !(/^(?:day|week|month|year)$/.test(said[0] ?? '') && said.length === 1) && (has(said, own) >= 0 || alikeHead(f, said[0] ?? ''))
          );
        });
  if (much !== null && of !== undefined) {
    const test = { more: 'above', over: 'above', 'at l': 'at_least', less: 'below', fewe: 'below', unde: 'below', 'at m': 'at_most' }[
      much[1]!.toLowerCase().replace(/\s+/g, ' ').slice(0, 4)
    ] as Cond['test'];
    add({ column: of.header, test, value: Number(much[2]) }, [...much[1]!.split(/\s+/), ...much[3]!.split(/\s+/)]);
    rest = rest.replace(much[0], ' ');
  }

  // "longer than 12 m", "older than 60": the column that measures it
  const more =
    /\b(longer|taller|higher|heavier|older|wider|deeper|bigger|larger|dearer|shorter|lighter|younger|narrower|smaller|cheaper)\s+than\s+[$€£₹]?(\d+(?:[.,]\d+)?)\s*(\p{L}*)/iu.exec(
      rest,
    );
  const measured =
    more === null
      ? undefined
      : nums.find((f) => MEASURES[more[1]!.toLowerCase()]!.test(f.header) && !out.some((c) => c.column === f.header));
  if (more !== null && measured !== undefined) {
    const less = /^(?:shorter|lighter|younger|narrower|smaller|cheaper)$/i.test(more[1]!);
    add({ column: measured.header, test: less ? 'below' : 'above', value: Number(more[2]!.replace(',', '.')) }, [
      more[1]!,
      'than',
      more[3]!,
    ]);
    rest = rest.replace(more[0], ' ');
  }
  // "with children", "with a balance", "who owe us money": a number that is not nothing
  for (const m2 of rest.matchAll(/\bwith\s+(?:an?\s+|any\s+|some\s+)?(\p{L}+)(?!\s+(?:over|under|above|below|of|more|less|at))\b/giu)) {
    const f = nums.find((x) => !out.some((c) => c.column === x.header) && stemsOf(x.header)[0] === stem(m2[1]!.toLowerCase()));
    if (f !== undefined) {
      add({ column: f.header, test: 'above', value: 0 }, [m2[1]!]);
      rest = rest.replace(m2[0], ' ');
    }
  }
  // what the goal reader finds; "overdue" is about the day it had to be done by, not about any day there is: read below
  // "more than 80,000 miles" is no price: a number said with a thing belongs to the column of that thing, or to none
  const thing = /\b(?:than|over|under|above|below|least|most|exceeding)\s+[$€£₹]?\d[\d,.]*\s+(\p{L}{3,})/iu.exec(rest)?.[1]?.toLowerCase();
  const strange =
    thing !== undefined &&
    !GLUE.has(thing) &&
    !/^(?:thousand|million|lakhs?|crores?|pounds?|euros?|dollars?|rupees?|percent|days?|weeks?|months?|years?|hours?|minutes?)$/.test(
      thing,
    ) &&
    !stemsOf(d.label).includes(stem(thing)) &&
    !nums.some((f) => alikeHead(f, thing));
  // "hasn't ordered in three months": the last time lies further back, and not in the months to come
  const since =
    /\b(?:hasn't|haven't|has\s+not|have\s+not|didn't|did\s+not|not|never)\s+(?:been\s+)?(\p{L}{3,})\b[^,.]{0,30}?\b(?:in|for|since|within|over)\s+(?:the\s+)?(?:last\s+|past\s+)?(\d{1,3})\s+(day|week|month)s?\b/iu.exec(
      rest,
    );
  if (since !== null) {
    const w = stem(since[1]!.toLowerCase());
    const f = days.find((x) => stemsOf(x.header).includes(w)) ?? days.find((x) => /\blast\b/i.test(x.header));
    if (f !== undefined && openIn(f, d).open === 0) {
      add({ column: f.header, test: 'date_older_than', days: Number(since[2]) * DAYS[since[3]!.toLowerCase()]! }, [
        ...since[0].split(/\s+/),
        ...stemsOf(f.header),
      ]);
      not = false;
      rest = rest.replace(since[0], ' ');
    } else if (f === undefined) rest = rest.replace(since[0], ' not ');
  }
  for (const f of filtersIn(rest, facts)) {
    if (f.test === 'date_past' || (f.test === 'empty' && not)) continue;
    if (strange && typeof f.value === 'number' && nums.some((x) => x.header === f.column)) continue;
    add(f, [String(f.value ?? ''), f.column]);
  }
  // "five star", "3 stars": a number beside the name of its column
  for (const f of nums) {
    if (out.some((c) => c.column === f.header)) continue;
    const own = stemsOf(f.header).filter((w) => w.length > 3);
    const by = /\b(\d{1,6})[\s-]+(\p{L}{3,})/giu;
    for (const x of rest.matchAll(by))
      if (
        own.length === 1 &&
        own[0] === stem(x[2]!.toLowerCase()) &&
        !/\b(?:than|least|most|over|under|above|below|top|best)\s*$/i.test(rest.slice(0, x.index))
      )
        add({ column: f.header, test: 'equals', value: Number(x[1]) }, [x[2]!, f.header]);
  }
  // "who still owes", "unpaid balances": the column that holds what is owed is over nothing
  const owed = nums.find((f) => /\b(?:balance|owed|owing|outstanding|arrears|unpaid)\b/i.test(f.header));
  if (
    owed !== undefined &&
    !out.some((c) => c.column === owed.header) &&
    /\b(?:owes?|owing|owed|unpaid|outstanding|arrears|in\s+debt)\b/i.test(rest)
  ) {
    add({ column: owed.header, test: 'above', value: 0 }, [
      'owe',
      'owes',
      'owing',
      'owed',
      'unpaid',
      'outstanding',
      'arrears',
      ...stemsOf(owed.header),
    ]);
    if (/\bunpaid\b/i.test(rest)) not = false;
  }

  const back = /\b(?:for\s+|in\s+)?((?:more|longer|older)\s+than\s+|over\s+|at\s+least\s+)?(\d{1,4})\s+(day|week|month)s?\b/i.exec(rest);
  const span = back === null ? 0 : Number(back[2]) * DAYS[back[3]!.toLowerCase()]!;

  // "30 days before it expires": it lies that far ahead at most
  const ahead = /\b(\d{1,3})\s+(day|week|month)s?\s+(?:before|ahead\s+of|in\s+advance\s+of)\b(.{0,60})/i.exec(rest);
  if (ahead !== null && days.length > 0) {
    const then = stemsOf(ahead[3]!);
    const on = days.find((f) => stemsOf(f.header).some((w) => then.includes(w))) ?? days.find((f) => BY_THEN.test(f.header)) ?? days[0]!;
    add({ column: on.header, test: 'date_within', days: Number(ahead[1]) * DAYS[ahead[2]!.toLowerCase()]! }, [
      ...ahead[0].split(/\s+/).slice(0, 3),
      ...stemsOf(on.header),
    ]);
  }
  // "this month", "last week": the days it covers
  const now = /\b(this|last|next)\s+(week|month|year)\b/i.exec(rest.replace(/\bthe\s+next\b/gi, ' '));
  if (now !== null && days[0] !== undefined && !out.some((c) => c.test.startsWith('date_'))) {
    const [from, to] = spanOf({ last: 1, this: 0, next: -1 }[now[1]!.toLowerCase()]!, now[2]!.toLowerCase(), today);
    const said = stemsOf(rest.slice(0, now.index));
    const ends = /\b(?:runs?\s+out|ends?|ending|expir\w+|finish\w*|up\s+for)\b/i.test(rest);
    const on =
      (ends ? days.find((f) => BY_THEN.test(f.header)) : undefined) ??
      days.find((f) => stemsOf(f.header).some((w) => said.includes(w) && w.length > 2)) ??
      days[0];
    if (ends) used.push('runs', 'run', 'ends', 'end', 'ending', 'finish');
    // a figure for the month in a column of its own is no day
    if (!nums.some((f) => new RegExp(`\\b${now[1]}\\s+${now[2]}\\b`, 'i').test(f.header))) {
      add({ column: on.header, test: 'date_after', value: from }, [...now[0].split(/\s+/), ...stemsOf(on.header)]);
      out.push({ column: on.header, test: 'date_before', value: to });
      window = { said: now[0].toLowerCase(), column: on.header };
    }
  }

  // "have not paid", "unpaid", "not contacted for a month", "without a consent form": what a row has not got
  const un = all.findIndex((w) => w.length > 5 && w.startsWith('un') && facts.some((f) => stemsOf(f.header).includes(stem(w.slice(2)))));
  const at = all.findIndex((w, i) => NOT.test(w) && i + 1 < all.length);
  if (at >= 0 || un >= 0) {
    const after = (at >= 0 ? all.slice(at + 1, at + 8) : [stem(all[un]!.slice(2)), ...all.slice(un + 1, un + 3)]).filter(
      (w) => !GLUE.has(w),
    );
    if (un >= 0) used.push(...t.split(/[^\p{L}]+/u).filter((w) => /^un/i.test(w)));
    const hit = facts
      .filter((f) => f.email < 0.5 && !out.some((c) => c.column === f.header))
      .map((f) => {
        const s = stemsOf(f.header).filter((w) => !GLUE.has(w) && !/^(?:day|week|month|year)$/.test(w));
        return { f, s, first: after.findIndex((w) => s.includes(w)), n: s.filter((w) => after.includes(w)).length };
      })
      .filter((x) => x.first >= 0 && (isNumber(x.f) || (isDate(x.f) && span > 0) || openIn(x.f, d).open > 0))
      // "not given for a year" is about the day, not about how much
      .sort((a, b) => (span > 0 ? Number(isDate(b.f)) - Number(isDate(a.f)) : 0) || b.n - a.n || a.first - b.first)[0];
    if (hit !== undefined) {
      const { f, s } = hit;
      if (isNumber(f)) {
        // "amount paid" beside "amount due": less than it should be
        const full = nums.find((x) => x !== f && stemsOf(x.header).some((w) => s.includes(w)));
        add(
          full !== undefined ? { column: f.header, test: 'below', than: full.header } : { column: f.header, test: 'at_most', value: 0 },
          s,
        );
        not = false;
      } else if (isDate(f) && span > 0 && back!.index > rest.search(/\b(?:not|never|without|no)\b|n't\b/i)) {
        // "not fixed after 14 days": it has no day it was fixed on, and began that long ago; "not serviced for 6 months" has an old one
        const { open, filled } = openIn(f, d);
        const began = days.find((x) => x !== f && x.filled >= 0.95);
        if (DONE.test(f.header) && open > (open + filled) * 0.05 && began !== undefined) {
          add(lacks(f), s);
          add({ column: began.header, test: 'date_older_than', days: span }, back![0].split(/\s+/));
        } else add({ column: f.header, test: 'date_older_than', days: span }, [...s, ...back![0].split(/\s+/)]);
        not = false;
      } else if (openIn(f, d).open > 0) {
        add(lacks(f), [...s, 'sent', 'given', 'signed', 'returned', 'filled', 'handed']);
        not = false;
      }
    }
  }
  // "more than 7 days": a day that lies back, where nothing said which
  if (span > 0 && back![1] !== undefined && !out.some((c) => c.test === 'date_older_than') && days[0] !== undefined)
    add({ column: days[0].header, test: 'date_older_than', days: span }, back![0].split(/\s+/));
  if (
    /\b(?:tomorrow|the\s+day\s+before|1\s+day\s+before)\b/i.test(rest) &&
    !out.some((c) => c.test.startsWith('date_')) &&
    days[0] !== undefined
  )
    add({ column: days[0].header, test: 'date_within', days: 1 }, []);

  // "overdue", "due for …": the day it had to be done by is past, and it is not done
  const due =
    /\b(?:overdue|past\s+due|late|expired|lapsed|outstanding|behind)\b/i.exec(rest) ??
    /\bdue\b(?!\s+(?:in|on|by|to|within|next|this|today|tomorrow)\b)/i.exec(rest);
  if (due !== null && !out.some((c) => c.test.startsWith('date_'))) {
    const strong = (f: ColumnFact) => Number(/due|deadline/i.test(f.header));
    const by = days.filter((f) => BY_THEN.test(f.header)).sort((a, b) => strong(b) - strong(a))[0];
    if (by !== undefined) {
      add({ column: by.header, test: 'date_past' }, due[0].split(/\s+/));
      const done = facts.find((f) => {
        if (
          f === by ||
          f.number >= 0.6 ||
          f.email >= 0.5 ||
          !DONE.test(f.header) ||
          /remind|e-?mail|letter|invit|logo|form|proof|approv|consent/i.test(f.header) ||
          out.some((c) => c.column === f.header)
        )
          return false;
        const s = openIn(f, d);
        return s.open > 0 && s.filled > 0;
      });
      if (done !== undefined) add(lacks(done), []);
    }
  }

  // "have still to pay", "needs calibrating", "waiting for a result": the column that would say so is empty
  const todo =
    /\b(?:(?:still\s+)?(?:have|has|need|needs|got)\s+to\s+(?:be\s+)?|needs?\s+(?:to\s+be\s+)?|(?:yet|ready|due|left|still)\s+to\s+(?:be\s+)?|(?:still\s+)?waiting\s+(?:for|on)\s+(?:an?\s+|the\s+|their\s+|its\s+)?|awaiting\s+)(\p{L}{3,})/iu.exec(
      rest,
    );
  if (todo !== null && !out.some((c) => c.test === 'empty')) {
    const w = stem(todo[1]!.toLowerCase());
    const f = facts.find(
      (x) =>
        x.email < 0.5 &&
        !out.some((c) => c.column === x.header) &&
        stemsOf(x.header).includes(w) &&
        openIn(x, d).open > 0 &&
        openIn(x, d).filled > 0,
    );
    if (f !== undefined) add(lacks(f), [todo[1]!, 'waiting']);
  }
  // "who still owes subs", where a list says what is due and what was paid: paid below due
  const paidCol = nums.find((x) => /\b(?:paid|received|settled)\b/i.test(x.header));
  const bareOf = (x: ColumnFact) =>
    stemsOf(x.header)
      .filter((w) => !/^(?:pay|paid|receiv|settl|due|ow|owed)$/.test(w))
      .join(' ');
  const dueCol =
    nums.find((x) => x !== paidCol && /\b(?:due|owed|payable|invoiced|charged|expected)\b/i.test(x.header)) ??
    (paidCol === undefined || bareOf(paidCol) === '' ? undefined : nums.find((x) => x !== paidCol && bareOf(x) === bareOf(paidCol)));
  const paidUp = /\b(?:who|that|whoever)\s+(?:have\s+|has\s+|'ve\s+)?(?:already\s+)?paid\b|\bpaid\s+(?:up|in\s+full)\b/i.exec(rest);
  if (paidUp !== null && !negated && dueCol !== undefined && paidCol !== undefined && !out.some((c) => c.column === paidCol.header))
    add({ column: paidCol.header, test: 'at_least', than: dueCol.header }, ['paid', 'pay', ...stemsOf(paidCol.header)]);
  const owes = /\b(?:still\s+)?ow(?:e|es|ing)\b|\bunpaid\b|\bin\s+arrears\b|\b(?:n't|not)\s+(?:yet\s+|fully\s+)?paid\b/i.exec(rest);
  const notIn =
    negated &&
    /\b(?:come|came)\s+in\b|\barrived\b|\breceived\b/i.test(rest) &&
    dueCol !== undefined &&
    stemsOf(dueCol.header).some((w) => w.length > 2 && all.includes(w));
  if ((owes !== null || notIn) && dueCol !== undefined && paidCol !== undefined && !out.some((c) => c.column === paidCol.header)) {
    add({ column: paidCol.header, test: 'below', than: dueCol.header }, [
      'owe',
      'owes',
      'owing',
      'unpaid',
      'paid',
      ...stemsOf(dueCol.header),
      ...stemsOf(paidCol.header),
    ]);
    not = false;
  }
  // "who missed a lesson", "did not come": there was a day, and they were not there
  const missed = /\b(?:missed|absent|(?:didn't|did\s+not)\s+(?:come|attend|show|turn)(?:\s+up)?)\b/i.exec(rest);
  const there =
    missed === null
      ? undefined
      : facts.find((x) => /\b(?:attend\w*|present|showed|came)\b/i.test(x.header) && !out.some((c) => c.column === x.header));
  if (there !== undefined) {
    add(lacks(there), ['missed', 'absent', 'attend', 'come', 'show', 'turn', 'up']);
    not = false;
  }
  // "less than 3 stars"
  const stars = /\b(over|above|more\s+than|at\s+least|under|below|less\s+than|fewer\s+than|at\s+most)?\s*(\d(?:\.\d)?)\s+stars?\b/i.exec(
    rest,
  );
  const rating = stars === null ? undefined : nums.find((x) => /\b(?:rating|stars?|score|marks?)\b/i.test(x.header));
  if (stars !== null && rating !== undefined && !out.some((c) => c.column === rating.header)) {
    const how = (stars[1] ?? '').toLowerCase().replace(/\s+/g, ' ');
    add(
      {
        column: rating.header,
        test: /over|above|more/.test(how)
          ? 'above'
          : /at least/.test(how)
            ? 'at_least'
            : /at most/.test(how)
              ? 'at_most'
              : how === ''
                ? 'equals'
                : 'below',
        value: Number(stars[2]),
      },
      ['stars', 'star', 'gave', 'less', 'fewer'],
    );
  }
  // "who still has kit", "not back yet": given out, and no day it came back
  const outStill =
    /\bstill\s+(?:has|have|got|out|with|holds?|holding)\b|\bnot\s+(?:back|returned|handed\s+back)\b|\b(?:hasn't|haven't)\s+(?:returned|brought\s+back|handed\s+back)\b/i.exec(
      rest,
    );
  if (outStill !== null && !out.some((c) => c.test === 'empty')) {
    const back = facts.find(
      (x) => /\b(?:returned|back|handed\s+in|collected)\b/i.test(x.header) && openIn(x, d).open > 0 && openIn(x, d).filled > 0,
    );
    if (back !== undefined) {
      add(lacks(back), ['still', 'has', 'have', 'back', 'returned']);
      not = false;
    }
  }
  // "balances over 500": the number that is named before how much of it
  const over =
    /(\p{L}{3,})\s+(?:(?:is|are|of|that\s+are)\s+)?(over|above|more\s+than|under|below|less\s+than)\s+[$€£₹]?\s?(\d[\d,]*(?:\.\d+)?)\b/iu.exec(
      rest,
    );
  const named1 = over === null ? undefined : nums.find((x) => stemsOf(x.header).includes(stem(over[1]!.toLowerCase())));
  if (over !== null && named1 !== undefined && !out.some((c) => c.column === named1.header))
    add({ column: named1.header, test: /over|above|more/i.test(over[2]!) ? 'above' : 'below', value: Number(over[3]!.replace(/,/g, '')) }, [
      over[1]!,
      ...stemsOf(named1.header),
    ]);
  // "whose rent hasn't come in", "unpaid" of "Rent received", "sponsors who paid" of "Paid in": what arrived, said another way
  const came =
    /\b(?:come\s+in|came\s+in|arrived?|turned\s+up|been\s+received|got\s+here|landed|reached\s+us|been\s+paid|paid|sent)\b/i.exec(rest);
  const owe = /\bunpaid\b/i.exec(rest);
  if ((came !== null || owe !== null) && !out.some((c) => c.test === 'empty' || /^(?:no|n|yes|y)$/i.test(String(c.value ?? '')))) {
    const f = facts.find((x) => {
      if (
        x.email >= 0.5 ||
        out.some((c) => c.column === x.header) ||
        !/\b(?:received|paid|cleared|arrived|settled|in|sent|returned)\b/i.test(x.header)
      )
        return false;
      const { open, filled } = openIn(x, d);
      const own = stemsOf(x.header).filter((w) => !GLUE.has(w) && !/^(?:receiv|paid|pay|clear|arriv|settl|sent|send|return)$/.test(w));
      // at the start of a term nobody has paid: a column that is all "No" still says who has not
      if (open === 0 || (filled === 0 && !(own.length === 0 && (owe !== null || negated)))) return false;
      return own.length === 0
        ? /paid|settled|cleared/i.test(x.header) && (owe !== null || !/sent/i.test(came?.[0] ?? ''))
        : own.some((w) => all.includes(w)) ||
            (/\brent|fee|dues|due|price|amount|money\b/i.test(x.header) && (owe !== null || /paid/i.test(came?.[0] ?? '')));
    });
    if (f !== undefined) {
      const lacking = owe !== null || negated;
      const yes = f.values?.find((v) => /^(?:yes|y|true)$/i.test(v.trim()));
      add(
        lacking ? lacks(f) : yes !== undefined ? { column: f.header, test: 'equals', value: yes } : { column: f.header, test: 'not_empty' },
        [...(came?.[0] ?? 'unpaid').split(/\s+/), 'in', 'unpaid', ...stemsOf(f.header)],
      );
      if (lacking) not = false;
    }
  }
  // "the ones we haven't answered", "who hasn't replied", where the list says so under a word of its own
  const reply = /\b(?:answer(?:ed)?|repl(?:y|ied)|respond(?:ed)?|got(?:ten)?\s+back\s+to)\b/i.exec(rest);
  if (reply !== null && !out.some((c) => c.test === 'empty')) {
    const f = facts.find(
      (x) => /\b(?:repl(?:y|ied)|answer(?:ed)?|respon(?:se|ded))\b/i.test(x.header) && !out.some((c) => c.column === x.header),
    );
    const has0 = f === undefined ? undefined : openIn(f, d);
    if (f !== undefined && has0!.open > 0 && negated) {
      add(lacks(f), [...reply[0].split(/\s+/), 'we']);
      not = false;
    }
  }
  // "who has no email", "without an address": nobody can write to them, and that is what is asked
  const mailless =
    /\b(?:no|without(?:\s+an?)?|missing(?:\s+an?)?|(?:have|has|got)\s+no|lack(?:s|ing)?(?:\s+an?)?)\s+(?:e-?mail(?:\s+address(?:es)?)?|address(?:es)?)\b/i.exec(
      t,
    );
  const mail = facts.find((f) => f.email >= 0.5);
  if (mailless !== null && mail !== undefined && !out.some((c) => c.column === mail.header)) {
    add({ column: mail.header, test: 'empty' }, ['no', 'email', 'address', 'addresses', 'missing', 'without']);
    not = false;
  }
  // "with dietary needs": those that have any
  for (const m2 of rest.matchAll(/\bwith\s+(?:an?\s+|any\s+|some\s+)?((?:\p{L}+\s*){1,4})/giu)) {
    const said = stemsOf(m2[1]!);
    const f = facts.find(
      (x) => x.email < 0.5 && !out.some((c) => c.column === x.header) && has(said, stemsOf(x.header)) === 0 && openIn(x, d).open > 0,
    );
    if (f !== undefined && !(sorts(f) && f.values!.some((v) => has(all, stemsOf(v)) >= 0 && stemsOf(v).length > 0))) {
      // "with breakfast", where the column says yes and no: those that say yes
      const yes = (f.values ?? []).find((v) => /^(?:yes|y|true)$/i.test(v.trim()));
      add(
        yes !== undefined && sorts(f) ? { column: f.header, test: 'equals', value: yes } : { column: f.header, test: 'not_empty' },
        stemsOf(f.header),
      );
    }
  }
  // "who asked for a return", "orders that have shipped", "discontinued products": a column that is filled in for some, and was named
  if (!not && !negated && !out.some((c) => /empty/.test(c.test))) {
    const plain = (w: string) => w.length > 2 && !GLUE.has(w) && !DOES.has(w) && !stemsOf(d.label).includes(w);
    const f = facts.find((x) => {
      if (x === facts[0] || x.email >= 0.5 || isNumber(x) || out.some((c) => c.column === x.header)) return false;
      const { open, filled } = openIn(x, d);
      const said = stemsOf(x.header).filter(plain);
      // its other values are not said either: "Yes" of "Gift aid", never "3A" of "Class"
      const one = x.values === undefined || !sorts(x) || x.values.every((v) => OPEN.test(v) || /^(?:yes|y|true|done|x)$/i.test(v.trim()));
      return open > 0 && filled > 0 && one && said.some((w) => all.includes(w));
    });
    if (f !== undefined) {
      const yes = f.values?.find((v) => /^(?:yes|y|true)$/i.test(v.trim()));
      add(
        yes !== undefined ? { column: f.header, test: 'equals', value: yes } : { column: f.header, test: 'not_empty' },
        stemsOf(f.header),
      );
    }
  }
  // "open jobs", "still to do": where nothing says so in a word, those that have no day they were done on
  const still = /\b(?:open|unfinished|unresolved|pending|still\s+to\s+do|to\s+do)\b/i.exec(rest);
  if (
    still !== null &&
    !out.some((c) => c.test === 'empty') &&
    !facts.some((f) => sorts(f) && f.values!.some((v) => has(all, stemsOf(v)) >= 0 && /open|pending/i.test(v)))
  ) {
    const done = facts.find(
      (f) => f.number < 0.6 && f.email < 0.5 && DONE.test(f.header) && openIn(f, d).open > 0 && openIn(f, d).filled > 0,
    );
    if (done !== undefined) add(lacks(done), still[0].split(/\s+/));
  }

  // a value of a sorting column said by itself: "repairs that sit ready", "uncollected ones", "did not show" for "No show"
  const alike = all
    .map((w) => (/^(?:not|didn|never)$/.test(w) ? 'no' : w))
    .filter((w, i, a) => w !== 't' && !(w === 'no' && a[i - 1] === 'no') && !(w === 'did' && a[i + 1] === 'no'));
  // "broken or worn": several values of one column are any of them
  for (const x of valuesIn(t, facts, () => true).found) {
    if ((x.cond.or?.length ?? 0) < 2) continue;
    // one of them may have been read by itself already
    const k = out.findIndex((c) => c.column === x.cond.column);
    if (k < 0) add(x.cond, x.words);
    else if (out[k]!.test === x.cond.test && x.cond.or!.includes(String(out[k]!.value))) {
      out[k] = x.cond;
      used.push(...x.words);
    }
  }
  for (const f of facts.filter(sorts)) {
    if (out.some((c) => c.column === f.header)) continue;
    for (const v of [...f.values!].sort((a, b) => b.length - a.length)) {
      const s = stemsOf(v);
      // "table B", "room 1": a short value counts only beside its own heading
      const short = s.length === 1 && (s[0]!.length < 3 || GLUE.has(v.toLowerCase()) || /^\d+$/.test(v));
      if (
        s.length === 0 ||
        (short && !/\d\p{L}|\p{L}\d/u.test(v) && !all.some((w, i) => w === s[0] && stemsOf(f.header).includes(all[i - 1] ?? '')))
      )
        continue;
      // "holiday left" is the column that was named, not the ones who left
      if (
        s.length === 1 &&
        out.some((c) => c.column !== f.header && stemsOf(c.column).includes(s[0]!)) &&
        all.filter((w) => w === s[0]).length === 1
      )
        continue;
      const own = s[0] === 'no' && s.length > 1 ? has(alike, s) : -1;
      const k = own >= 0 ? own : has(all, s);
      if (k >= 0) {
        const no = own < 0 && NOT.test(all[k - 1] ?? '');
        if (own >= 0 || no) not = false;
        add({ column: f.header, test: no ? 'not_equals' : 'equals', value: v }, own >= 0 ? [...v.split(/\s+/), 'showed'] : v.split(/\s+/));
        break;
      }
      const un = s.length === 1 && s[0]!.length > 3 ? all.find((w) => w === `un${s[0]!}` || w === `non${s[0]!}`) : undefined;
      if (un !== undefined) {
        add({ column: f.header, test: 'not_equals', value: v }, [un]);
        break;
      }
    }
  }
  // "contracts ending within 60 days": of several days the one that is named
  for (const [k, c] of out.entries()) {
    const saidOf = (h: string) =>
      stemsOf(h).some((w) => w.length > 2 && !GLUE.has(w) && all.some((a) => a === w || (a.startsWith(w) && a.length <= w.length + 4)));
    if (!c.test.startsWith('date_') || saidOf(c.column)) continue;
    const other = days.find((f) => f.header !== c.column && !out.some((x) => x.column === f.header) && saidOf(f.header));
    if (other !== undefined) {
      out[k] = { ...c, column: other.header };
      used.push(...stemsOf(other.header), 'within', ...all.filter((a) => stemsOf(other.header).some((w) => a.startsWith(w))));
    }
  }
  // "quotes with no answer after two weeks": how long it has been, beside what is missing
  if (
    span > 0 &&
    !out.some((c) => c.test.startsWith('date_')) &&
    out.some((c) => c.test === 'empty') &&
    /\b(?:after|for|in)\s+(?:more\s+than\s+|over\s+)?\d/i.test(rest) &&
    days[0] !== undefined
  )
    add({ column: (days.find((f) => f.filled >= 0.95) ?? days[0]).header, test: 'date_older_than', days: span }, back![0].split(/\s+/));
  // "when a job is ready", of "Ready to collect": a word that is in one value of the column only
  for (const f of facts.filter(sorts)) {
    if (out.some((c) => c.column === f.header) || f.values!.length > 20) continue;
    const words = all.filter(
      (w) => w.length > 3 && !DOES.has(w) && !stemsOf(d.label).includes(w) && !facts.some((x) => stemsOf(x.header).includes(w)),
    );
    for (const w of words) {
      const with_ = f.values!.filter((v) => stemsOf(v).length > 1 && stemsOf(v).includes(w));
      if (with_.length !== 1 || (GLUE.has(w) && w !== 'ready')) continue;
      const k = all.indexOf(w);
      add({ column: f.header, test: NOT.test(all[k - 1] ?? '') ? 'not_equals' : 'equals', value: with_[0]! }, with_[0]!.split(/\s+/));
      break;
    }
  }
  if (out.some((c) => c.test === 'not_equals' || c.test === 'empty')) not = false;
  if (out.some((c) => c.test.startsWith('date_')))
    used.push(...'next last today tomorrow day days week weeks month months ago past this overdue late'.split(' '));
  if (out.some((c) => typeof c.value === 'number')) used.push('worth', 'than');
  return { where: out, used, lost: not, ...(window !== undefined ? { window } : {}) };
}
