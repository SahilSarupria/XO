/**
 * ADR 0131 — a question in a person's words, read as a view of one of their tables. It is read by what the words name: a column, a
 * thing a column says, a time, a way to add up. A word that names nothing is not guessed at: the person is asked what it means, and
 * the business's own words are kept, so the next one who says it is understood.
 */
import { figuresIn, isoOf } from '@xo/made-from';
import { adds, type Column, type Table } from './table.js';
import { checkView, dayNumber, startOf, type Op, type Period, type Step, type Test, type Unit, type View } from './view.js';
import { MONTH, monthOf, saidIn, stemOf, stemsOf, type Said } from './words.js';

/** What a word means here, once a person has said so. */
export type Means =
  | { readonly kind: 'column'; readonly source: string; readonly column: string }
  /** "Big orders": rows like this. */
  | { readonly kind: 'rows'; readonly source: string; readonly test: Test }
  /** It adds nothing to a question about these rows. */
  | { readonly kind: 'nothing'; readonly source: string };
export interface OurWord {
  /** Empty for what "how much" means in this file, where several columns could be meant. */
  readonly word: string;
  readonly means: Means;
}
export interface Choice {
  readonly label: string;
  readonly means?: Means;
  /** For "which table": the question as it is meant. */
  readonly view?: View;
}
export type Read =
  | { readonly ok: true; readonly view: View }
  | {
      readonly ok: false;
      /** What could not be told. */
      readonly why: 'word' | 'which' | 'nothing_called';
      readonly word: string;
      readonly choices: readonly Choice[];
      /** Everything else in the question was understood, so it is a question about these rows. */
      readonly sure: boolean;
    };

// ---- the parts that are no names -----------------------------------------------------------------------------------------------------

const UNIT = '(days?|weeks?|months?|quarters?|years?)';
const unitOfWord = (w: string): Unit => w.toLowerCase().replace(/s$/, '').replace(/^dai$/, 'day') as Unit;
const COUNT: Readonly<Record<string, number>> = {
  a: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  couple: 2,
  few: 3,
};
interface Found<T> {
  readonly value: T;
  readonly from: number;
  readonly to: number;
}
class Text {
  left: string;
  constructor(readonly all: string) {
    this.left = all;
  }
  /** Finds it, and takes it out, so that nothing reads the same words twice. */
  take(re: RegExp): RegExpExecArray | null {
    const m = new RegExp(re.source, re.flags.includes('i') ? re.flags : `${re.flags}i`).exec(this.left);
    if (m !== null) this.left = this.left.slice(0, m.index) + ' '.repeat(m[0].length) + this.left.slice(m.index + m[0].length);
    return m;
  }
}
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const monthSpan = (y: number, m: number): Period => ({ kind: 'span', from: iso(y, m, 1), to: iso(y, m + 1, 0) });
const BEFORE =
  '(?:\\b(?:in|during|for|of|over|from|within|on)\\s+)?(?:the\\s+)?(?:whole\\s+of\\s+|all\\s+of\\s+|month\\s+of\\s+|end\\s+of\\s+)?';
/** A month with no year is the last one there was: in December, "in November" is this year's, and in January last year's. */
function periodIn(x: Text, today: number): Found<Period> | undefined {
  const now = new Date(today * 86_400_000);
  const recent = (m: number) => (m > now.getUTCMonth() ? now.getUTCFullYear() - 1 : now.getUTCFullYear());
  const yearOf = (s: string | undefined, m: number) => (s === undefined ? recent(m) : Number(s.length === 2 ? `20${s}` : s));
  const at = (m: RegExpExecArray, value: Period): Found<Period> => ({ value, from: m.index, to: m.index + m[0].length });
  const YEAR = `(?:,?\\s+(\\d{4})|\\s*['’](\\d{2}))?`;
  let m = x.take(new RegExp(`\\b(?:between|from)\\s+(${MONTH})${YEAR}\\s+(?:and|to|until|till|through)\\s+(${MONTH})${YEAR}\\b`));
  if (m !== null) {
    const [a, b] = [monthOf(m[1]!), monthOf(m[4]!)];
    const yb = yearOf(m[5] ?? m[6], b);
    const ya = (m[2] ?? m[3]) ? yearOf(m[2] ?? m[3], a) : a > b ? yb - 1 : yb;
    return at(m, { kind: 'span', from: iso(ya, a, 1), to: iso(yb, b + 1, 0) });
  }
  // two days, or one
  const days = figuresIn(x.left).filter((f) => f.kind === 'date');
  if (days.length > 0) {
    const [a, b] = days;
    const lead = /\b(since|from|after|before|until|till|up to|between|on|by)\s+(?:the\s+)?$/i.exec(x.left.slice(0, a!.from));
    const w = lead?.[1]?.toLowerCase();
    const [from, to] = [lead?.index ?? a!.from, b !== undefined ? b.to : a!.to];
    const took = { index: from, 0: x.left.slice(from, to) } as unknown as RegExpExecArray;
    x.left = x.left.slice(0, from) + ' '.repeat(to - from) + x.left.slice(to);
    if (b !== undefined) return at(took, { kind: 'span', from: isoOf(Math.min(a!.n, b.n)), to: isoOf(Math.max(a!.n, b.n)) });
    if (w === 'since' || w === 'from') return at(took, { kind: 'span', from: isoOf(a!.n) });
    if (w === 'after') return at(took, { kind: 'span', from: isoOf(a!.n + 1) });
    if (w === 'before') return at(took, { kind: 'span', to: isoOf(a!.n - 1) });
    if (w === 'until' || w === 'till' || w === 'up to' || w === 'by') return at(took, { kind: 'span', to: isoOf(a!.n) });
    return at(took, { kind: 'span', from: isoOf(a!.n), to: isoOf(a!.n) });
  }
  m = x.take(new RegExp(`\\b(since|after|before|until|till|up to)\\s+(?:the\\s+(?:start|beginning|end)\\s+of\\s+)?(${MONTH})${YEAR}\\b`));
  if (m !== null) {
    const mo = monthOf(m[2]!);
    const y = yearOf(m[3] ?? m[4], mo);
    const w = m[1]!.toLowerCase();
    return at(
      m,
      w === 'since'
        ? { kind: 'span', from: iso(y, mo, 1) }
        : w === 'after'
          ? { kind: 'span', from: iso(y, mo + 1, 1) }
          : w === 'before'
            ? { kind: 'span', to: iso(y, mo, 0) }
            : { kind: 'span', to: iso(y, mo + 1, 0) },
    );
  }
  m = x.take(new RegExp(`${BEFORE}\\blast\\s+(${MONTH})\\b`));
  if (m !== null) return at(m, monthSpan(recent(monthOf(m[1]!)) - (monthOf(m[1]!) === now.getUTCMonth() ? 1 : 0), monthOf(m[1]!)));
  m = x.take(new RegExp(`${BEFORE}\\b(?!may\\s+(?:i|we|you)\\b)(${MONTH})${YEAR}\\b`));
  if (m !== null && !(m[1]!.toLowerCase() === 'may' && !/\b(?:in|during|for|of|last)\s/i.test(m[0]) && m[2] === undefined))
    return at(m, monthSpan(yearOf(m[2] ?? m[3], monthOf(m[1]!)), monthOf(m[1]!)));
  m = x.take(new RegExp(`${BEFORE}\\b(?:q([1-4])|(first|second|third|fourth|last)\\s+quarter(?:\\s+of)?)(?:\\s+(\\d{4}))?\\b`));
  if (m !== null && !(m[2]?.toLowerCase() === 'last' && m[3] === undefined)) {
    const q = m[1] !== undefined ? +m[1] - 1 : ['first', 'second', 'third', 'fourth'].indexOf(m[2]!.toLowerCase());
    const at0 = q < 0 ? 3 : q;
    const y = m[3] !== undefined ? +m[3] : at0 * 3 > now.getUTCMonth() ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
    return at(m, { kind: 'span', from: iso(y, at0 * 3, 1), to: iso(y, at0 * 3 + 3, 0) });
  }
  if (m !== null) return at(m, { kind: 'whole', unit: 'quarter', back: 1 });
  m = x.take(new RegExp(`${BEFORE}\\b(?:last|past|previous)\\s+(\\d{1,3}|${Object.keys(COUNT).join('|')})\\s+(?:of\\s+)?${UNIT}\\b`));
  if (m !== null)
    return at(m, { kind: 'past', unit: unitOfWord(m[2]!), n: Math.max(1, /^\d/.test(m[1]!) ? +m[1]! : COUNT[m[1]!.toLowerCase()]!) });
  m = x.take(
    /\b(?:so\s+far\s+this|this)\s+(year|quarter|month|week)\s+(?:so\s+far|to\s+date)\b|\b(year|month|quarter|week)\s+to\s+date\b|\bso\s+far\s+this\s+(year|quarter|month|week)\b/,
  );
  if (m !== null) return at(m, { kind: 'whole', unit: unitOfWord((m[1] ?? m[2] ?? m[3])!), back: 0 });
  m = x.take(new RegExp(`${BEFORE}\\b(this|current|last|previous|past)\\s+(week|month|quarter|year)(?:['’]s)?\\b`));
  if (m !== null) return at(m, { kind: 'whole', unit: unitOfWord(m[2]!), back: /this|current/i.test(m[1]!) ? 0 : 1 });
  m = x.take(new RegExp(`${BEFORE}\\b(today|yesterday)(?:['’]s)?\\b`));
  if (m !== null) return at(m, { kind: 'whole', unit: 'day', back: m[1]!.toLowerCase() === 'today' ? 0 : 1 });
  m = x.take(/\b(since|in|during|for|of|from|before|after|until)\s+(?:the\s+year\s+)?((?:19|20)\d\d)\b/);
  if (m !== null) {
    const [w, y] = [m[1]!.toLowerCase(), +m[2]!];
    return at(
      m,
      w === 'since'
        ? { kind: 'span', from: iso(y, 0, 1) }
        : w === 'before'
          ? { kind: 'span', to: iso(y - 1, 11, 31) }
          : w === 'after'
            ? { kind: 'span', from: iso(y + 1, 0, 1) }
            : w === 'until'
              ? { kind: 'span', to: iso(y, 11, 31) }
              : { kind: 'span', from: iso(y, 0, 1), to: iso(y, 11, 31) },
    );
  }
  m = x.take(/\b((?:19|20)\d\d)\b/);
  return m === null ? undefined : at(m, { kind: 'span', from: iso(+m[1]!, 0, 1), to: iso(+m[1]!, 11, 31) });
}
/** The time a sentence names, and what is left of the sentence without it. */
export function timeIn(text: string, today: number): { readonly period: Period; readonly rest: string } | undefined {
  const x = new Text(text);
  const p = periodIn(x, today);
  return p === undefined ? undefined : { period: p.value, rest: x.left.replace(/\s+/g, ' ').trim() };
}
interface Parts {
  readonly days?: Period;
  readonly against?: View['against'];
  readonly step?: Step | 'some';
  /** "Average a day": what a usual one is. */
  readonly mean?: true;
  /** "Cheapest", "most expensive": by what it costs. */
  readonly costs?: true;
  /** "Busiest": by how many rows. */
  readonly busy?: true;
  /** "Why is it down", "what changed": where the difference is. */
  readonly moved?: true;
  readonly op?: Op;
  /** "How much", "how many": what is asked is a figure. */
  readonly asks: boolean;
  readonly as?: As2;
  readonly top?: number;
  readonly order?: 'most' | 'least';
  readonly share?: true;
  readonly pie?: true;
  readonly limits: readonly { readonly than: 'over' | 'under' | 'least' | 'most' | 'exactly'; readonly n: number; readonly at: number }[];
  readonly empties: readonly { readonly empty: boolean; readonly at: number }[];
  readonly list: boolean;
  /** What is left to name something. */
  readonly rest: string;
}
type As2 = 'bars' | 'line' | 'table' | 'number';
function partsOf(text: string, today: number): Parts {
  const x = new Text(text);
  let against: View['against'];
  // "compared with last month" before the period itself, or its month would be taken for the one asked about
  const AGAINST =
    '\\b(?:(?:as\\s+)?compared?\\s+(?:it\\s+|that\\s+|this\\s+)?(?:with|to|against)|compared|versus|vs\\.?|against|next\\s+to|than|and\\s+compare\\s+(?:it\\s+)?(?:with|to))\\s+';
  let m =
    x.take(
      new RegExp(
        `${AGAINST}(?:the\\s+)?(?:same\\s+(?:month|time|period|week|quarter|days?)\\s+(?:last|the\\s+previous|the)\\s+year(?:\\s+before)?|(?:the\\s+)?(?:year\\s+before|previous\\s+year|a\\s+year\\s+(?:ago|earlier)))\\b`,
      ),
    ) ?? x.take(/\byear[\s-]on[\s-]year\b|\bon last year\b/);
  if (m !== null) against = 'year_before';
  else if (
    (m =
      x.take(
        new RegExp(
          `${AGAINST}(?:the\\s+)?(?:(?:month|week|quarter|period|time|day)\\s+before(?:\\s+(?:that|it))?|(?:previous|prior)\\s+(?:month|week|quarter|period|day)|before)\\b`,
        ),
      ) ?? x.take(/\b(?:month|week|quarter)[\s-]on[\s-](?:month|week|quarter)\b/)) !== null
  )
    against = 'before';
  else {
    const start = new RegExp(AGAINST, 'i').exec(x.left);
    if (start !== null) {
      const tail = new Text(x.left.slice(start.index + start[0].length));
      const lead = tail.all.slice(0, 24);
      const p = periodIn(tail, today);
      if (p !== undefined && p.from <= 4 && lead.trim() !== '') {
        against = p.value;
        x.left = `${x.left.slice(0, start.index)}${' '.repeat(start[0].length)}${tail.left}`;
      }
    }
  }
  const first = periodIn(x, today);
  let days = first?.value;
  // "November vs October": the second is what it is held against
  if (first !== undefined && against === undefined) {
    const next = x.left.slice(first.to);
    if (/^\s*(?:vs\.?|versus|against|and|or|to)\s+/i.test(next)) {
      const tail = new Text(next);
      const p = periodIn(tail, today);
      if (p !== undefined && p.from < 12) {
        against = p.value;
        x.left = `${x.left.slice(0, first.to)}${tail.left}`;
      }
    }
    // "compare takings with last month": this month next to it
    if (
      against === undefined &&
      first.value.kind === 'whole' &&
      first.value.back > 0 &&
      /\bcompare\b.*\b(?:with|to|against)\s+(?:the\s+)?$/i.test(`${text.slice(0, first.from).trimEnd()} `)
    ) {
      against = first.value;
      days = { ...first.value, back: first.value.back - 1 };
    }
  }
  const moved =
    x.take(
      /^\s*(?:so\s+)?(?:why|how\s+come)\b(?:\s+(?:did|do|does|is|are|was|were|has|have))?|\bwhat(?:\s+has|['’]s|\s+is)?\s+(?:changed|different|behind)\b|\bwhat\s+(?:caused|drove|explains?)\b|\bwhere\s+(?:did|does|is)\s+the\s+(?:change|drop|fall|rise|increase|decrease|difference)\b/,
    ) !== null;
  if (moved)
    x.take(
      /\b(?:down|up|lower|higher|less|more|drop(?:ped|ping|s)?|fall(?:en|ing|s)?|fell|rise[ns]?|rising|rose|increased?|decreased?|declin(?:e|ed|ing)|grow(?:n|ing)?|grew|chang(?:e|ed|ing)|come\s+from|coming\s+from)\b/,
    );
  let step: Parts['step'];
  let mean: true | undefined;
  let order: Parts['order'];
  let busy: true | undefined;
  let which = false;
  m =
    x.take(
      /\b(?:(?:by|per|each|which|what|every|a|the)\s+)*(?:(busiest|quietest|best|worst)\s+)?(?:weekdays?|days?\s+of\s+the\s+week)\b/,
    ) ?? x.take(/\b(?:on\s+)?(?:which|what)\s+(busiest|quietest|best|worst)?\s*weekdays?\b/);
  if (m !== null) {
    step = 'weekday';
    if (m[1] !== undefined) order = /quiet|worst/i.test(m[1]) ? 'least' : 'most';
    if (/busi|quiet/i.test(m[1] ?? '')) busy = true;
  } else if (
    (m = x.take(
      /\b(?:the\s+|our\s+)?(busiest|quietest|best|worst|biggest|highest|lowest|strongest|weakest)\s+(day|week|month|quarter|year)s?\b/,
    )) !== null
  ) {
    step = unitOfWord(m[2]!);
    order = /quiet|worst|lowest|weak/i.test(m[1]!) ? 'least' : 'most';
    if (/busi|quiet/i.test(m[1]!)) busy = true;
  } else {
    m =
      x.take(/\b(?:on\s+)?average\s+(?:per\s+|a\s+|each\s+|every\s+)?(day|week|month|quarter|year)\b/) ??
      x.take(/\b(dai|week|month|quarter|year)ly\s+average\b/) ??
      (/\baverage|\bavg\b|\busual(?:ly)?\b|\btypical(?:ly)?\b/i.test(x.left)
        ? x.take(/\b(?:per|a|each|every|in\s+a)\s+(?:usual\s+|typical\s+)?(day|week|month|quarter|year)\b/)
        : null);
    if (m !== null) {
      step = unitOfWord(m[1]!);
      mean = true;
      x.take(/\b(?:on\s+)?(?:the\s+)?average\b|\bavg\b|\busual(?:ly)?\b|\btypical(?:ly)?\b/);
    } else {
      m =
        x.take(/\b(?:by|per|each|every|for\s+each|for\s+every|a|across)\s+(day|week|month|quarter|year)s?\b/) ??
        x.take(/\b(dai|week|month|quarter|year)ly\b/) ??
        x.take(/\b(day|week|month|quarter|year)\s+(?:by|after|over)\s+(?:day|week|month|quarter|year)\b/) ??
        x.take(/\bwhich\s+(day|week|month|quarter|year)s?\b/);
      which = m !== null && /^which/i.test(m[0]);
      if (m !== null) step = unitOfWord(m[1]!);
      else if (
        x.take(
          /\bover\s+(?:the\s+)?time\b|\btrends?\b|\bhow\s+(?:has|have|did|is|are)\s+(?=.*\b(?:chang|develop|evolv|go(?:ing|ne)?|grow|grew|mov))|\b(?:chang(?:ed|ing|es)?|developed|evolved|grown|growth|growing|history|timeline|going)\b/,
        ) !== null
      )
        step = 'some';
      if (which) order = 'most';
    }
  }
  if (x.take(/\b(?:busiest|quietest|busy|quiet)\b/) !== null) busy = true;
  let costs: true | undefined;
  if (x.take(/\b(?:the\s+)?(?:most\s+expensive|priciest|costliest|dearest)\b/) !== null) [costs, order] = [true, 'most'];
  else if (x.take(/\b(?:the\s+)?(?:cheapest|least\s+expensive)\b/) !== null) [costs, order] = [true, 'least'];
  // "did it go up in November": next to the month before
  if (
    against === undefined &&
    x.take(
      /^\s*(?:did|does|do|is|are|was|were|has|have)\b(?=.*\b(?:up|down|rise|risen|fall|fallen|drop|dropped|increase[d]?|decrease[d]?|better|worse|more|less|higher|lower|grow|grown|improve[d]?)\b)/,
    ) !== null
  ) {
    against = 'before';
    x.take(
      /\b(?:go(?:ne|ing)?\s+)?(?:up|down)\b|\b(?:rise|risen|fall|fallen|drop|dropped|increase[d]?|decrease[d]?|better|worse|more|less|higher|lower|grow|grown|improve[d]?)\b/,
    );
  }
  if (step === 'some')
    x.take(/\b(?:chang(?:ed|ing|es)?|developed|evolved|grown|growth|growing|going|doing|performing|performed|faring|fared)\b/);
  const pie = /\b(?:pie|donut)\b/i.test(x.left);
  const as = ((): As2 | undefined => {
    if (x.take(/\b(?:as\s+|in\s+|into\s+)?(?:an?\s+|the\s+)?(?:line|line\s+(?:chart|graph)|curve)\b(?!\s+(?:manager|item))/)) return 'line';
    if (
      x.take(
        /\b(?:as\s+|in\s+|into\s+)?(?:an?\s+|the\s+)?(?:bars?|bar\s+(?:chart|graph)s?|columns?\s+chart|pie(?:\s+chart)?|donut|chart|graph|plot|picture|visuali[sz]e|visual|diagram)\b/,
      )
    )
      return 'bars';
    if (x.take(/\b(?:as|in|into)\s+an?\s+(?:table|list|spreadsheet)\b/)) return 'table';
    if (x.take(/\bas\s+an?\s+(?:number|figure|total)\b/)) return 'number';
    return undefined;
  })();
  x.take(/\b(?:chart|graph|plot)\b/);
  let top: number | undefined;
  m = x.take(
    new RegExp(
      `\\b(?:the\\s+)?(top|best|biggest|largest|highest|bottom|worst|smallest|lowest|first)\\s+(\\d{1,2}|${Object.keys(COUNT)
        .filter((k) => k !== 'a' && k !== 'one')
        .join('|')})\\b`,
    ),
  );
  if (m !== null) {
    top = /^\d/.test(m[2]!) ? +m[2]! : COUNT[m[2]!.toLowerCase()]!;
    order = /bottom|worst|smallest|lowest/i.test(m[1]!) ? 'least' : 'most';
  }
  const limits: { than: 'over' | 'under' | 'least' | 'most' | 'exactly'; n: number; at: number }[] = [];
  for (const [re, than] of [
    [/\b(?:over|above|more\s+than|greater\s+than|bigger\s+than|larger\s+than|higher\s+than|exceeding|beyond)\s+(?=[₹$€£¥\d]|rs)/i, 'over'],
    [/\b(?:under|below|less\s+than|fewer\s+than|smaller\s+than|lower\s+than)\s+(?=[₹$€£¥\d]|rs)/i, 'under'],
    [/\b(?:at\s+least|no\s+less\s+than|minimum\s+(?:of\s+)?)\s*(?=[₹$€£¥\d]|rs)/i, 'least'],
    [/\b(?:at\s+most|no\s+more\s+than|up\s+to|maximum\s+(?:of\s+)?)\s*(?=[₹$€£¥\d]|rs)/i, 'most'],
    [/\b(?:exactly|equal\s+to|equals)\s+(?=[₹$€£¥\d]|rs)/i, 'exactly'],
  ] as const) {
    const at = re.exec(x.left);
    if (at === null) continue;
    const f = figuresIn(x.left).find(
      (g) => g.from >= at.index && g.from <= at.index + at[0].length + 1 && g.kind !== 'date' && g.kind !== 'time',
    );
    if (f === undefined) continue;
    limits.push({ than, n: f.n, at: at.index });
    // "over 45 minutes": what it is counted in is part of it
    const unit =
      /^\s*(?:minutes?|mins?|hours?|hrs?|days?|kgs?|kilos?|grams?|km|miles?|metres?|meters?|litres?|liters?|units?|pieces?|rows?|per\s?cent)\b/i.exec(
        x.left.slice(f.to),
      )?.[0].length ?? 0;
    x.left = x.left.slice(0, at.index) + ' '.repeat(f.to + unit - at.index) + x.left.slice(f.to + unit);
  }
  let op: Op | undefined;
  let share: true | undefined;
  let asks = false;
  if (x.take(/\bhow\s+many\b|\b(?:the\s+)?(?:number|count)\s+of\b/) !== null) [op, asks] = ['count', true];
  else if (x.take(/\b(?:on\s+)?(?:the\s+)?average\b|\bavg\b|\bmean\b|\btypical(?:ly)?\b/) !== null) [op, asks] = ['average', true];
  if (x.take(/\bhow\s+much(?:\s+(?:money|of))?\b/) !== null) asks = true;
  if (
    x.take(/\b(?:what(?:'s|\s+is|\s+was|\s+were|\s+are)?\s+)?(?:the\s+|our\s+|my\s+)?(?:grand\s+)?(?:totals?|sum(?:\s+of)?|overall)\b/) !==
    null
  )
    [op, asks] = [op ?? 'sum', true];
  if (
    x.take(
      /\b(?:what\s+|which\s+)?(?:share|percentage|percent|proportion|part)\s+(?:of|did|does|do|comes?|came)\b|\bbreakdown\b|\bsplit\b/,
    ) !== null
  )
    [share, asks] = [true, true];
  if (x.take(/\b(?:the\s+)?(?:most|highest|largest|biggest|best|greatest|top|maximum|max)\b/) !== null) order ??= 'most';
  else if (x.take(/\b(?:the\s+)?(?:least|fewest|lowest|smallest|worst|minimum|min)\b/) !== null)
    order = order === undefined || which ? 'least' : order;
  x.take(/\b(?:sorted?|ordered?|ranked?)\s+by\b/);
  const empties: { empty: boolean; at: number }[] = [];
  const none = x.take(
    /\b(?:without|with\s+no|with\s+an?\s+empty|missing|have\s+no|has\s+no|having\s+no|don'?t\s+have|lacking|no)\s+(?:an?\s+|any\s+|the\s+)?/,
  );
  if (none !== null) empties.push({ empty: true, at: none.index + none[0].length });
  const list =
    x.take(
      /^\s*(?:please\s+)?(?:list|find|show(?:\s+me)?(?:\s+all)?|give\s+me\s+(?:a\s+)?list\s+of|which\s+(?:of\s+)?(?:the\s+|our\s+)?(?=\S+\s+(?:have|has|are|were|is|was)\s))\b/,
    ) !== null;
  return {
    ...(days !== undefined ? { days } : {}),
    ...(mean !== undefined ? { mean } : {}),
    ...(busy !== undefined ? { busy } : {}),
    ...(costs !== undefined ? { costs } : {}),
    ...(moved ? { moved: true as const } : {}),
    ...(pie ? { pie: true as const } : {}),
    ...(against !== undefined ? { against } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(op !== undefined ? { op } : {}),
    asks,
    ...(as !== undefined ? { as } : {}),
    ...(top !== undefined ? { top } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(share !== undefined ? { share } : {}),
    limits,
    empties,
    list,
    rest: x.left,
  };
}

// ---- the parts that are names --------------------------------------------------------------------------------------------------------

/** What holds a sentence together: never a name of anything. */
const GLUE = new Set(
  (
    'a an the of in on at to for from by per each every is are was were be been being do does did done has have had having and or but with as it its that this these those there here ' +
    'i me my we us our you your they them their he she his her what which whom whose where when how can could would should will shall may might must please show give tell see look view get got draw make made display present let lets want need like know find out ' +
    'much many some any all both across between among over under up down so far just only also now then than not if about into really actually hi hello hey thanks thank xo ' +
    'come comes came go goes went take takes took taken bring brings brought happen happens happened gets gives looking currently current one ones same again compare compared comparison different difference versus vs still yet other put into split break'
  ).split(' '),
);
/** What only stands for "what you have": a name where a heading says it, and nothing where none does. */
const LOOSE = new Set(
  'data records record rows row entries entry figures figure numbers number amount value values things thing stuff list table people person everybody everyone somebody anybody anyone'.split(
    ' ',
  ),
);
/** What people do with a figure that is named beside it: "who gave the most hours". Beside no named figure they say which one is meant. */
const VERBS = new Set(
  'give gives gave given hold holds held work works worked log logs logged record records recorded claim claims claimed spend spends spent pay pays paid earn earns earned sell sells sold book books booked cost costs contribute contributed do did done use used need needs drive drives drove'.split(
    ' ',
  ),
);
/** Headings under which people stand, in any trade. */
const PEOPLE = new Set(
  'name person people staff employee member customer client patient donor supplier vendor buyer seller agent rep teacher student pupil tenant author owner assignee user contact guest driver volunteer clinician doctor manager'
    .split(' ')
    .map(stemOf),
);
interface Named {
  readonly at: Said;
  readonly to: number;
  readonly what:
    | { readonly kind: 'column'; readonly column: Column }
    | { readonly kind: 'value'; readonly column: Column; readonly value: string }
    | { readonly kind: 'table' }
    | { readonly kind: 'rows'; readonly test: Test };
  /** The words did not say all of its name. */
  readonly part: boolean;
  /** Said by a word that usually only holds a sentence together: "take" for "Takings". */
  readonly weak?: true;
}
interface Naming {
  readonly table: Table;
  readonly named: readonly Named[];
  readonly unknown: readonly Said[];
  /** One word, several columns it could be. */
  readonly torn?: { readonly word: string; readonly columns: readonly Column[] };
  /** What "how much" means in this file, once a person has said. */
  readonly usual?: Column;
}
const sameStems = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
function namesIn(t: Table, rest: string, words: readonly OurWord[], quoted: readonly string[], asksFigure = false): Naming {
  const all = saidIn(rest);
  const used = new Set<number>();
  const named: Named[] = [];
  let torn: Naming['torn'];
  const run = (i: number, n: number): Said[] | undefined => {
    const s = all.slice(i, i + n);
    return s.length === n && s.every((_, k) => !used.has(i + k)) ? s : undefined;
  };
  const take = (i: number, n: number, what: Named['what'] | undefined, part = false) => {
    for (let k = 0; k < n; k++) used.add(i + k);
    if (what !== undefined)
      named.push({
        at: all[i]!,
        to: all[i + n - 1]!.to,
        what,
        part,
        ...(n === 1 && GLUE.has(all[i]!.word) ? { weak: true as const } : {}),
      });
  };
  const exact = (f: (s: readonly string[], at: Said) => Named['what'] | 'nothing' | undefined) => {
    for (const n of [6, 5, 4, 3, 2, 1])
      for (let i = 0; i + n <= all.length; i++) {
        const s = run(i, n);
        const what =
          s === undefined
            ? undefined
            : f(
                s.map((x) => x.stem),
                all[i]!,
              );
        if (what !== undefined) take(i, n, what === 'nothing' ? undefined : what);
      }
  };
  // the business's own words come first: they were said by a person
  const ours = words.filter((w) => w.means.source === t.source);
  exact((s) => {
    const w = ours.find((x) => x.word !== '' && sameStems(stemsOf(x.word), s));
    if (w === undefined) return undefined;
    if (w.means.kind === 'nothing') return 'nothing';
    if (w.means.kind === 'rows') return { kind: 'rows', test: w.means.test };
    const { column } = w.means;
    const c = t.columns.find((x) => x.name === column);
    return c === undefined ? undefined : { kind: 'column', column: c };
  });
  exact((s) => {
    const c = t.columns.find((x) => x.stems.length > 0 && sameStems(x.stems, s));
    return c === undefined ? undefined : { kind: 'column', column: c };
  });
  // a value said whole; a word that only fills a sentence is no value unless it stands in quotes
  const values = new Map<string, { column: Column; value: string }>();
  for (const kind of ['words', 'name'] as const)
    for (const c of t.columns)
      if (c.kind === kind)
        for (const [k, v] of c.says)
          if (v.stems.length > 0 && v.stems.length <= 6 && !values.has(v.stems.join(' ')))
            values.set(v.stems.join(' '), { column: c, value: k });
  exact((s, at) => {
    const v = values.get(s.join(' '));
    return v === undefined || (s.length === 1 && ((GLUE.has(at.word) && !quoted.includes(v.value)) || s[0]!.length < 2))
      ? undefined
      : { kind: 'value', ...v };
  });
  // two words of one heading: "bikes ... sell" is "Bikes sold"
  for (const c of t.columns) {
    if (c.stems.length < 2 || named.some((n) => n.what.kind === 'column' && n.what.column === c)) continue;
    const at = all.flatMap((w, i) => (!used.has(i) && !GLUE.has(w.word) && c.stems.includes(w.stem) ? [i] : []));
    if (new Set(at.map((i) => all[i]!.stem)).size < 2) continue;
    take(at[0]!, 1, { kind: 'column', column: c }, new Set(at.map((i) => all[i]!.stem)).size < c.stems.length);
    for (const i of at) used.add(i);
  }
  exact((s) => (t.stems.length > 0 && sameStems(t.stems, s) ? { kind: 'table' } : undefined));
  // part of a heading ("price" for "Unit price"), of a value ("Leith" for "Leith Walk"), or of the file's name
  for (let i = 0; i < all.length; i++) {
    if (used.has(i) || GLUE.has(all[i]!.word)) continue;
    const { stem, word } = all[i]!;
    const heads = t.columns.filter((c) => c.stems.includes(stem));
    // "invoices" is the file before it is the number of one
    const only =
      heads.length > 0 &&
      t.stems.includes(stem) &&
      (heads.every((c) => c.kind === 'name' || c.kind === 'day') || heads.some((c) => c.kind === 'name'));
    if (heads.length > 0 && !only) {
      const least = Math.min(...heads.map((c) => c.stems.length));
      const near = heads.filter((c) => c.stems.length === least);
      const pick = near.length === 1 ? near : near.filter(adds).length === 1 ? near.filter(adds) : near;
      if (pick.length === 1) take(i, 1, { kind: 'column', column: pick[0]! }, true);
      else {
        used.add(i);
        const usual = ours.find((w) => w.word === '')?.means;
        const known = usual?.kind === 'column' ? pick.find((c) => c.name === usual.column) : undefined;
        if (known !== undefined) named.push({ at: all[i]!, to: all[i]!.to, what: { kind: 'column', column: known }, part: true });
        else torn ??= { word, columns: pick };
      }
      continue;
    }
    if (stem.length >= 3) {
      const some = [...values].filter(([k, v]) => v.column.kind === 'words' && k.split(' ').includes(stem));
      const cols = new Set(some.map(([, v]) => v.column));
      if (cols.size === 1 && some.length <= 20) {
        for (const [, v] of some) named.push({ at: all[i]!, to: all[i]!.to, what: { kind: 'value', ...v }, part: true });
        used.add(i);
        continue;
      }
    }
    if (t.stems.includes(stem)) take(i, 1, { kind: 'table' }, true);
  }
  // "paid the most": a figure is asked for, so it is the amount paid and not the day it was paid on
  if (asksFigure)
    for (const [i, n] of named.entries()) {
      if (n.what.kind !== 'column' || n.what.column.kind !== 'day' || n.at.to !== n.to) continue;
      const amounts = t.columns.filter((c) => adds(c) && c.stems.includes(n.at.stem));
      if (amounts.length === 1 && !named.some((x) => x.what.kind === 'column' && adds(x.what.column)))
        named[i] = { ...n, what: { kind: 'column', column: amounts[0]! }, part: true };
    }
  // "high priority": the kind of thing "high" is, said with it
  for (let i = named.length - 1; i >= 0; i--) {
    const n = named[i]!;
    if (n.what.kind !== 'column' || adds(n.what.column) || n.what.column.kind === 'day') continue;
    const { column } = n.what;
    if (
      named.some(
        (v) => v.what.kind === 'value' && v.what.column === column && (Math.abs(v.to - n.at.from) <= 1 || Math.abs(n.to - v.at.from) <= 1),
      )
    )
      named.splice(i, 1);
  }
  // "who": the people of these rows
  const who = all.findIndex((w, i) => !used.has(i) && (w.word === 'who' || w.word === 'whom'));
  // "who leads the most jobs": the column "Lead" says who
  const says = who < 0 ? undefined : named.find((n) => n.what.kind === 'column' && n.what.column.kind === 'words' && n.at === all[who + 1]);
  if (says !== undefined) used.add(who);
  else if (who >= 0) {
    const people = t.columns.filter(
      (c) =>
        (c.kind === 'words' || c.kind === 'name') &&
        // "picked by", under which somebody's name stands
        (c.stems.some((x) => PEOPLE.has(x)) || /\S\s+by$/i.test(c.name)) &&
        !c.stems.includes('email') &&
        !c.stems.includes('phon'),
    );
    if (people.length === 1) take(who, 1, { kind: 'column', column: people[0]! }, true);
  }
  const figureNamed = named.some((n) => n.what.kind === 'column' && adds(n.what.column) && n.weak !== true);
  const unknown = all.filter(
    (w, i) => !used.has(i) && !GLUE.has(w.word) && !LOOSE.has(w.word) && !(figureNamed && VERBS.has(w.word)) && !/^\d+$/.test(w.word),
  );
  const u = ours.find((w) => w.word === '')?.means;
  const usual = u?.kind === 'column' ? t.columns.find((c) => c.name === u.column && adds(c)) : undefined;
  return { table: t, named, unknown, ...(torn !== undefined ? { torn } : {}), ...(usual !== undefined ? { usual } : {}) };
}
const GROUPS =
  /\b(?:by|per|each|every|for\s+each|for\s+every|which|what|across|between|of\s+each|who)\s+(?:of\s+)?(?:the\s+|our\s+|my\s+)?$/i;
const groupLead = (text: string, at: number) => GROUPS.exec(text.slice(0, at))?.[0].trim().toLowerCase().split(/\s/)[0];
/** The day a row is about: the one that is named, else the first column of days that is filled in. */
const daysOf = (t: Table, named: readonly Named[]): Column | undefined => {
  const said = named.find((n) => n.what.kind === 'column' && (n.what.column.kind === 'day' || n.what.column.kind === 'month'));
  if (said?.what.kind === 'column') return said.what.column;
  const filled = (c: Column) => c.values.filter((v) => v !== undefined).length;
  return t.columns.filter((c) => c.kind === 'day').sort((a, b) => filled(b) - filled(a))[0] ?? t.columns.find((c) => c.kind === 'month');
};
const HOW_MANY = 'How many rows';
const spread = (c: Column): number => {
  const v = c.values.filter((n): n is number => n !== undefined);
  return v.length === 0 ? 0 : v.reduce((a, b) => Math.max(a, b)) - v.reduce((a, b) => Math.min(a, b));
};
/** Few enough points to see, enough to say something. */
export const stepFor = (days: number): Unit => (days <= 45 ? 'day' : days <= 200 ? 'week' : days <= 1500 ? 'month' : 'year');

const means = (t: Table, c: Column): Means => ({ kind: 'column', source: t.source, column: c.name });
const chooseFrom = (t: Table, cs: readonly Column[]): Choice[] => cs.slice(0, 6).map((c) => ({ label: c.name, means: means(t, c) }));
/** Beside its parts (before tax, tax), a column that is called the total is the whole of them. */
const WHOLE = /^\s*(?:grand\s+)?totals?(?:\s+(?:due|amount|price|cost|paid|payable|to\s+pay))?\s*(?:\(.*\))?\s*$/i;
/** The column "how much" is about when none is named: the only one, the only one of money, or the one that is the total of the others. */
function impliedBy(t: Table, usual: Column | undefined): Column | undefined {
  if (usual !== undefined) return usual;
  const n = t.columns.filter(adds);
  const money = n.filter((c) => c.kind === 'money');
  const whole = n.filter((c) => WHOLE.test(c.name));
  return n.length === 1 ? n[0] : money.length === 1 ? money[0] : whole.length === 1 ? whole[0] : undefined;
}
const cannot = (why: 'word' | 'which' | 'nothing_called', word: string, choices: readonly Choice[], sure: boolean): Read => ({
  ok: false,
  why,
  word,
  choices,
  sure,
});

/** What a word that says how rows are could mean here: something is not filled in yet, or one of the few things a column says. */
function statesOf(t: Table): Choice[] {
  const out: Choice[] = [];
  for (const [at, c] of t.columns.entries()) {
    const none = t.cells.filter((r) => /^\s*-?\s*$/.test(r[at]!)).length;
    if (none >= 1 && none <= t.rows * 0.95 && out.length < 4)
      for (const empty of [true, false])
        out.push({
          label: `“${c.name}” is ${empty ? 'empty' : 'filled in'}`,
          means: { kind: 'rows', source: t.source, test: { column: c.name, empty } },
        });
  }
  const few = t.columns.find(
    (c) =>
      c.kind === 'words' && c.says.size >= 2 && c.says.size <= 6 && /\b(?:status|state|stage|outcome|result|priority|type)\b/i.test(c.name),
  );
  if (few !== undefined)
    for (const [k, v] of few.says)
      out.push({ label: v.as, means: { kind: 'rows', source: t.source, test: { column: few.name, is: [k] } } });
  return out.slice(0, 6);
}
/** "Is still open", "unpaid", "closed": says how a row is, not how much of it there is. */
const SAYS_HOW = (before: string, word: string): boolean =>
  /\b(?:is|are|was|were|still|not|been|currently|yet)\s+$/i.test(before) || /^un\p{L}{3}|\p{L}{2}ed$/iu.test(word);

function viewOf(naming: Naming, p: Parts, text: string, today: number): Read {
  const { table: t, named } = naming;
  const columns = named.flatMap((n) => (n.what.kind === 'column' ? [{ at: n.at, to: n.to, column: n.what.column }] : []));
  const numeric = t.columns.filter(adds);
  const implied = impliedBy(t, naming.usual);
  const where: Test[] = named.flatMap((n) => (n.what.kind === 'rows' ? [n.what.test] : []));
  // several values of one column are any of them; "not" before one leaves it out
  const said = new Map<string, { column: string; is: string[]; not: boolean }>();
  for (const n of named)
    if (n.what.kind === 'value') {
      const not = /\b(?:not|except|excluding|without|other\s+than|apart\s+from|isn'?t|aren'?t)\s+(?:in\s+|for\s+|the\s+)?$/i.test(
        text.slice(0, n.at.from),
      );
      const key = `${n.what.column.name}|${not}`;
      const have = said.get(key) ?? { column: n.what.column.name, is: [], not };
      if (!have.is.includes(n.what.value)) have.is.push(n.what.value);
      said.set(key, have);
    }
  const values = [...said.values()];
  const several = values.find((v) => v.is.length > 1 && !v.not);
  const emptied = p.empties.flatMap((e) =>
    columns
      .filter((c) => c.at.from >= e.at - 1 && c.at.from <= e.at + 2)
      .slice(0, 1)
      .map((c) => ({ c, empty: e.empty })),
  );
  const left = columns.filter((c) => !emptied.some((e) => e.c === c));
  const kinds = left.filter((c) => c.column.kind === 'words' || c.column.kind === 'name');
  const lead = (c: (typeof columns)[number]) => groupLead(text, c.at.from);
  const isWho = (c: (typeof columns)[number]) => /^whom?$/.test(c.at.word);
  const measured = left.find((c) => adds(c.column))?.column ?? (p.costs === true && implied?.kind === 'money' ? implied : undefined);
  // "items from Verdi", where each row is an item: the rows
  const asked = kinds.some((c) => lead(c) !== undefined || isWho(c));
  const noun =
    ((p.top === undefined && p.order === undefined) || (asked && p.costs !== true)) &&
    kinds.some((c) => c.column.kind === 'name' && lead(c) === undefined && !isWho(c));
  // "the harvest by month", "attendance by class": one word for all of it, and not so many of a thing
  const mass = !noun && named.some((n) => n.what.kind === 'table' && !/s$/i.test(n.at.word));
  const rowsNamed = noun || named.some((n) => n.what.kind === 'table') || p.busy === true;
  const day = daysOf(t, named);
  const counted = p.op === 'count' || (p.busy === true && measured === undefined);
  const shares = p.share === true || p.pie === true;
  let groupBy =
    kinds.find((c) => lead(c) !== undefined || isWho(c)) ??
    (p.order !== undefined || p.top !== undefined || p.asks || p.moved === true || shares
      ? kinds.find((c) => !noun || c.column.kind !== 'name')
      : undefined);
  // "list the clients in Leith": the rows, not a sum for each
  if (
    p.list &&
    !p.asks &&
    measured === undefined &&
    p.order === undefined &&
    p.top === undefined &&
    groupBy !== undefined &&
    lead(groupBy) === undefined
  )
    groupBy = undefined;
  // "who left last month": those rows, and no figure of theirs
  const whoOnly =
    groupBy !== undefined &&
    isWho(groupBy) &&
    groupBy.column.kind === 'name' &&
    measured === undefined &&
    !p.asks &&
    p.order === undefined &&
    p.step === undefined;
  if (whoOnly) groupBy = undefined;
  let of: Op;
  let column: string | undefined;
  let by: View['by'];
  let mark: string[] | undefined;
  // "which project has the most volunteers": how many different ones each has
  const second = kinds.find((c) => c !== groupBy && c.column.kind === 'words');
  if (
    !counted &&
    measured === undefined &&
    p.order !== undefined &&
    p.step === undefined &&
    groupBy !== undefined &&
    second !== undefined
  ) {
    [of, column] = ['kinds', second.column.name];
    by = { column: groupBy.column.name };
  } else if (counted) {
    // "how many shops": the different ones; "how many orders by shop": the rows
    const things = kinds.find((c) => lead(c) === undefined || lead(c) === 'which');
    const grouped = kinds.find((c) => c !== things && lead(c) !== undefined) ?? (things === undefined || rowsNamed ? groupBy : undefined);
    if (measured !== undefined && things === undefined && !rowsNamed) [of, column] = ['sum', measured.name];
    else if (things !== undefined && !rowsNamed)
      [of, column] =
        things.column.kind === 'words' || things.column.says.size < t.rows ? ['kinds', things.column.name] : ['count', undefined];
    else of = 'count';
    if (grouped !== undefined && grouped.column.name !== column) by = { column: grouped.column.name };
  } else {
    // a figure nobody named is only taken for granted where it is money, or where one was asked for
    const money = implied?.kind === 'money' ? implied : undefined;
    const pick =
      measured ??
      (whoOnly
        ? undefined
        : p.asks && !shares
          ? implied
          : rowsNamed && (noun || kinds.length === 0) && (p.step === undefined || shares)
            ? undefined
            : money);
    const wantsRows = measured === undefined && p.list && !p.asks && p.step === undefined && p.order === undefined;
    if (p.asks && !wantsRows && pick === undefined && !shares)
      return numeric.length > 1
        ? cannot('which', '', chooseFrom(t, numeric), true)
        : cannot('word', naming.unknown[0]?.word ?? '', [], false);
    // the largest, by what?
    if (pick === undefined && (p.order !== undefined || p.top !== undefined) && kinds.length === 0 && p.step === undefined && !p.busy) {
      const by = measured ?? implied;
      if (by === undefined) return numeric.length > 1 ? cannot('which', '', chooseFrom(t, numeric), true) : cannot('word', '', [], false);
      [of, column] = ['sum', by.name];
    } else if (
      (pick === undefined || (measured === undefined && naming.usual === undefined && numeric.length > 1)) &&
      p.order !== undefined &&
      !shares &&
      !noun &&
      !named.some((n) => n.what.kind === 'table') &&
      p.busy !== true &&
      numeric.length > 0 &&
      implied?.kind !== 'money'
    )
      return cannot('which', '', chooseFrom(t, numeric), true);
    else if (pick === undefined || wantsRows) of = 'count';
    else [of, column] = [p.op ?? (pick.kind === 'percent' ? 'average' : 'sum'), pick.name];
    if (groupBy !== undefined) by = { column: groupBy.column.name };
  }
  // "what part does Leith bring in": Leith, among all of them
  if (shares && by === undefined && p.step === undefined) {
    const v = values.find((x) => !x.not);
    const few = v?.column ?? t.columns.find((c) => c.kind === 'words' && c.says.size >= 2 && c.says.size <= 12)?.name;
    if (few !== undefined) by = { column: few };
    if (v !== undefined) {
      mark = v.is;
      values.splice(values.indexOf(v), 1);
    }
  }
  if (p.moved === true && by === undefined && p.step === undefined) {
    const few = t.columns.filter(
      (c) => c.kind === 'words' && c.says.size >= 2 && c.says.size <= 25 && !values.some((v) => v.column === c.name),
    )[0];
    if (few !== undefined) by = { column: few.name };
  }
  for (const v of values) where.push({ column: v.column, is: v.is, ...(v.not ? { not: true as const } : {}) });
  for (const e of emptied) where.push({ column: e.c.column.name, empty: e.empty });
  // "Leith and Cowgate": next to each other
  if (by === undefined && several !== undefined && !p.list && p.step === undefined) by = { column: several.column };
  // "what was the highest sale": one row's figure, where no kind of thing is asked for
  const rowsTop =
    by === undefined &&
    p.step === undefined &&
    column !== undefined &&
    (p.top !== undefined || (p.order !== undefined && measured === undefined));
  if (by === undefined && p.order !== undefined && p.step === undefined && !rowsTop && column !== undefined && of === 'sum')
    of = p.order === 'most' ? 'highest' : 'lowest';

  let days: View['days'];
  if (p.days !== undefined) {
    if (day === undefined) return cannot('nothing_called', 'days', [], false);
    const one = p.days.kind === 'span' && p.days.from !== undefined && p.days.from.slice(0, 7) === p.days.to?.slice(0, 7);
    if (day.kind === 'month' && !one) return cannot('nothing_called', 'years', [], false);
    days = {
      column: day.name,
      period: day.kind === 'month' && p.days.kind === 'span' ? { kind: 'named', month: Number(p.days.from!.slice(5, 7)) - 1 } : p.days,
    };
  }
  const long = () => (days !== undefined && days.period.kind !== 'named' ? spanDays(days.period, day!, today) : spread(day!));
  // "chart takings": over time, where there is a time
  const step =
    p.step ??
    (p.as !== undefined && p.as !== 'table' && p.as !== 'number' && by === undefined && day !== undefined && several === undefined
      ? 'some'
      : undefined);
  if (step !== undefined && by === undefined) {
    if (day === undefined) return cannot('nothing_called', 'days', [], false);
    if (day.kind === 'month') by = { column: day.name };
    else by = { column: day.name, step: step === 'some' ? stepFor(long()) : step };
  }
  // "a day, by site": a picture has one way of dividing it, and the other is not passed over
  if (p.step !== undefined && by !== undefined && by.step === undefined && day?.name !== by.column)
    return cannot('nothing_called', 'both', [], false);
  // a limit after a kind of thing is on its total ("shops under 5,000"); otherwise it is on the rows
  let having: View['having'];
  let limited = false;
  for (const l of p.limits) {
    const near = columns.filter((c) => adds(c.column) && c.to <= l.at + 1).at(-1)?.column ?? measured ?? implied;
    if (by !== undefined && by.step === undefined && (l.than === 'over' || l.than === 'under')) having = { than: l.than, n: l.n };
    else if (near !== undefined) {
      where.push({ column: near.name, than: l.than, n: l.n });
      limited = true;
    } else return cannot('which', '', chooseFrom(t, numeric), numeric.length > 0);
  }
  const plain = by === undefined && !p.asks && p.as !== 'number';
  const rows = rowsTop || (plain && (of === 'count' ? !counted : limited && p.op === undefined && p.order === undefined));
  const timed = by !== undefined && (by.step !== undefined || day?.name === by.column);
  const as: As2 = rows
    ? 'table'
    : by === undefined
      ? 'number'
      : p.as === 'table'
        ? 'table'
        : by.step === 'weekday'
          ? 'bars'
          : timed
            ? (p.as ?? (p.order !== undefined ? 'bars' : 'line'))
            : 'bars';
  const against = p.against ?? (p.moved === true ? 'before' : undefined);
  // held against another time, with no time of its own: the month before is last month's, a year before is this year's
  if (against !== undefined && days === undefined && p.moved !== true) {
    if (day?.kind !== 'day') return cannot('nothing_called', 'days', [], false);
    days = {
      column: day.name,
      period: { kind: 'whole', unit: against === 'year_before' ? 'year' : 'month', back: against === 'before' ? 1 : 0 },
    };
  }
  const view: View = {
    table: t.id,
    as,
    of: rowsTop ? 'sum' : rows ? 'count' : of,
    ...(column !== undefined && (!rows || rowsTop) ? { column } : {}),
    ...(by !== undefined ? { by } : {}),
    where,
    ...(days !== undefined
      ? { days }
      : p.moved === true && day?.kind === 'day'
        ? { days: { column: day.name, period: { kind: 'whole' as const, unit: 'month' as const, back: 1 } } }
        : {}),
    ...(against !== undefined &&
    as !== 'table' &&
    (days !== undefined ? days.period.kind !== 'named' : p.moved === true && day?.kind === 'day')
      ? { against }
      : {}),
    ...(p.top !== undefined ? { top: p.top } : {}),
    ...(p.moved === true && !timed
      ? { order: 'change' as const }
      : p.order !== undefined && (by !== undefined || rowsTop)
        ? { order: p.order }
        : {}),
    ...(p.mean === true && by?.step !== undefined && by.step !== 'weekday' ? { mean: true as const } : {}),
    ...(mark !== undefined ? { mark } : {}),
    ...(having !== undefined ? { having } : {}),
    ...(shares ? { share: true as const } : {}),
  };
  // a "not" that belongs to nothing here would turn the answer round
  if (
    /\b(?:not|never|nobody|none)\b|n['’]t\b/i.test(text) &&
    !where.some((w) => ('not' in w && w.not === true) || ('empty' in w && w.empty))
  )
    return cannot('nothing_called', 'not', [], false);
  // what was said and has no part in the picture is not passed over: it would be a different question that is answered
  const part = new Set([view.column, view.by?.column, view.days?.column, ...view.where.map((w) => w.column)]);
  for (const n of naming.named) {
    if (n.what.kind !== 'column' || part.has(n.what.column.name) || n.weak === true) continue;
    const { column: c } = n.what;
    // "days where …": the rows themselves
    const plain = c.name.toLowerCase();
    if (c.kind === 'day' && (n.at.word === plain || n.at.word === `${plain}s`)) continue;
    if (c.kind === 'name' && (noun || whoOnly)) continue;
    // "tickets closed": those that have such a day
    if (c.kind === 'day' && /ed$/i.test(n.at.word) && n.at.word === c.name.toLowerCase().split(/\s/)[0]) {
      (view.where as Test[]).push({ column: c.name, empty: false });
      continue;
    }
    const states = c.kind === 'day' ? statesOf(t) : [];
    return states.length > 0 ? cannot('word', n.at.word, states, true) : cannot('nothing_called', n.at.word, [], false);
  }
  // "apples this month vs last month": of what?
  if (rows && against !== undefined && !p.list && numeric.length > 0) return cannot('which', '', chooseFrom(t, numeric), true);
  // so many rows for every day and no more to it: it is what they say that was meant
  if (view.of === 'count' && p.op !== 'count' && p.busy !== true && !rows && mass && !shares && numeric.length > 0)
    return cannot('which', '', [...chooseFrom(t, numeric), { label: HOW_MANY, view }], true);
  if (view.of === 'count' && view.by?.step !== undefined && p.op !== 'count' && p.busy === undefined && numeric.length > 0) {
    const per = new Map<number, number>();
    for (const d of day!.values) if (d !== undefined) per.set(d, (per.get(d) ?? 0) + 1);
    if (per.size >= 5 && new Set(per.values()).size === 1)
      return cannot('which', '', [...chooseFrom(t, numeric), { label: HOW_MANY, view }], true);
  }
  return checkView(view, t).length === 0 ? { ok: true, view } : cannot('word', naming.unknown[0]?.word ?? '', [], false);
}
function spanDays(p: Period, day: Column, today: number): number {
  if (p.kind === 'span')
    return (p.to !== undefined ? dayNumber(p.to) : today) - (p.from !== undefined ? dayNumber(p.from) : today - spread(day));
  if (p.kind === 'named') return 31;
  const one = { day: 1, week: 7, month: 31, quarter: 92, year: 366 }[p.unit];
  return p.kind === 'past' ? one * p.n : one;
}
/** Asks for work to be done, or for a thing to be written: no picture, whatever it names. */
const OTHER_WORK =
  /^\s*(?:please\s+|can\s+you\s+|could\s+you\s+)*(?:write|draft|e-?mail|send|remind|notify|create|build|set\s*up|automate|design|delete|remove|change|update|add|upload|import|connect|explain|translate|summari[sz]e|rewrite|reply|approve|start|run|stop|pause|schedule|should|is\s+it|are\s+we\s+allowed|may\s+(?:i|we))\b/i;
/** Asks for a figure or a picture in so many words. */
const ASKS_FIGURE =
  /\bhow\s+(?:much|many)\b|\b(?:total|sum|average|highest|lowest|most|least|best|worst|top|bottom|biggest|largest|smallest|busiest|quietest|trend|chart|graph|plot|breakdown|compare|compared|versus|vs|daily|weekly|monthly|yearly|number\s+of)\b|\bover\s+time\b|\b(?:by|per)\s+\p{L}/iu;
/** "What was our turnover last month", "show me turnover this year". */
const SHOWS = /^\s*(?:what(?:['’]s|\s+(?:is|was|were|are))|show)\b/i;
const quotesIn = (s: string) => [...s.matchAll(/[“"']([^”"'\n]{1,80})[”"']/g)].map((m) => m[1]!.toLowerCase());

/** What a question asks of these tables. Nothing where it is not about them. */
export function readQuestion(text: string, tables: readonly Table[], words: readonly OurWord[], today: number): Read | undefined {
  const q = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (tables.length === 0 || q === '' || q.length > 400 || OTHER_WORK.test(q)) return undefined;
  const p = partsOf(q, today);
  const quoted = quotesIn(q);
  const tried = tables.map((table) => {
    const naming = namesIn(
      table,
      p.rest,
      words,
      quoted,
      (p.order !== undefined || /\bhow\s+much\b/i.test(q)) && p.days === undefined && p.step === undefined,
    );
    const read = viewOf(naming, p, q, today);
    const timed = p.days !== undefined || p.step !== undefined;
    const score =
      naming.named.reduce((a, n) => a + (n.part ? 2 : 3), 0) +
      (read.ok ? 1 : 0) +
      (timed && table.columns.some((c) => c.kind === 'day' || c.kind === 'month') ? 0.5 : 0) -
      naming.unknown.length * 3 -
      (naming.torn !== undefined ? 1 : 0);
    return { naming, read, score };
  });
  const byAge = (a: Table, b: Table) => (b.asOf ?? '').localeCompare(a.asOf ?? '') || b.rows - a.rows;
  tried.sort((a, b) => b.score - a.score || byAge(a.naming.table, b.naming.table));
  const best = tried[0]!;
  const { table: t, named, unknown, torn } = best.naming;
  const asks = ASKS_FIGURE.test(q) || p.moved === true;
  const timed = p.days !== undefined || p.step !== undefined;
  const nothing = (word: string): Choice => ({ label: `Leave out “${word}”`, means: { kind: 'nothing', source: t.source } });

  if (named.length === 0) {
    // "show me the last 7 days", where there is one file
    if (unknown.length === 0 && timed && tables.length === 1 && best.read.ok) return best.read;
    // "which day is busiest", where there are several files: of what?
    if (unknown.length === 0 && (p.busy === true || p.step === 'weekday') && tables.length > 1) {
      const some = tried.filter((x) => x.read.ok).sort((a, b) => byAge(a.naming.table, b.naming.table));
      if (some.length > 1)
        return cannot(
          'which',
          '',
          some.slice(0, 6).map((x) => ({ label: x.naming.table.name, view: (x.read as { view: View }).view })),
          true,
        );
      if (some[0]?.read.ok) return some[0].read;
    }
    // "what was our turnover last month": one word nobody here knows, and a time
    if (unknown.length !== 1 || !(asks || (timed && SHOWS.test(q)))) {
      return unknown.length === 0 && asks && tables.length === 1 && best.read.ok
        ? best.read
        : unknown.length === 0 && asks && !best.read.ok && tables.length === 1 && best.read.why === 'which'
          ? best.read
          : undefined;
    }
    const some = [...tables]
      .sort(byAge)
      .flatMap((x) => (timed && !x.columns.some((c) => c.kind === 'day') ? [] : x.columns.filter(adds).map((c) => ({ x, c }))));
    const money = some.filter((y) => y.c.kind === 'money');
    const offer = (money.length > 0 ? money : some).slice(0, 6);
    if (offer.length === 0) return undefined;
    const sheets = new Set(offer.map((y) => y.x.id)).size;
    return cannot(
      'word',
      unknown[0]!.word,
      offer.map(({ x, c }) => ({ label: sheets > 1 ? `${c.name} in ${x.name}` : c.name, means: means(x, c) })),
      false,
    );
  }
  if (unknown.length > 1) return undefined;
  if (torn !== undefined && unknown.length === 0) return cannot('which', torn.word, chooseFrom(t, torn.columns), true);
  const parts = named.length + (timed ? 1 : 0) + (p.top !== undefined ? 1 : 0) + (p.as !== undefined ? 1 : 0);
  if (unknown.length === 1) {
    const w = unknown[0]!;
    const word = q.slice(w.from, w.to);
    const rowsAsked = named.some((n) => n.what.kind === 'table');
    // "who closed ...": whose name stands in which column
    if (/^whom?$/i.test(word)) {
      const kinds = t.columns.filter((c) => c.kind === 'words' && c.says.size > 1);
      return kinds.length === 0 ? undefined : cannot('word', word, chooseFrom(t, kinds), asks);
    }
    const before = q.slice(0, w.from);
    const lead = groupLead(q, w.from);
    const measured = named.some((n) => n.what.kind === 'column' && adds(n.what.column) && n.weak !== true);
    // a word nobody here knows is only asked about where a figure is asked for
    if (!asks && !measured && !(timed && SHOWS.test(q))) return undefined;
    const sure = asks;
    // "by branch": a kind of thing
    if (lead !== undefined && lead !== 'what' && lead !== 'between' && lead !== 'who') {
      const kinds = t.columns.filter((c) => c.kind === 'words' && c.says.size > 1);
      return kinds.length === 0 ? undefined : cannot('word', word, chooseFrom(t, kinds), sure);
    }
    // "in Dundee": a thing no row says
    if (/\b(?:in|at|for|from|with|of|to)\s+(?:the\s+)?$/i.test(before) && (measured || p.asks)) {
      const among = named.find((n) => n.what.kind === 'column' && n.what.column.kind === 'words');
      const c = among?.what.kind === 'column' ? among.what.column : t.columns.filter((x) => x.kind === 'words' && x.says.size > 1)[0];
      if (c === undefined) return undefined;
      return cannot(
        'nothing_called',
        word,
        [...c.says]
          .slice(0, 6)
          .map(([k, v]) => ({ label: v.as, means: { kind: 'rows' as const, source: t.source, test: { column: c.name, is: [k] } } })),
        sure,
      );
    }
    // "unpaid", "still open": how a row is
    if (SAYS_HOW(before, word) && (p.asks || p.list || p.op === 'count' || rowsAsked)) {
      const states = statesOf(t);
      if (states.length > 0) return cannot('word', word, states, sure);
    }
    // otherwise it is what is added up, or it adds nothing
    const nums = t.columns.filter(adds);
    if (p.op === 'count' || measured) return parts >= 2 && asks ? cannot('word', word, [nothing(word)], false) : undefined;
    return nums.length === 0 ? undefined : cannot('word', word, chooseFrom(t, nums), sure);
  }
  if (!best.read.ok) return best.read.why === 'nothing_called' ? undefined : best.read;
  // a name alone is not a question
  const measure = named.some((n) => n.what.kind === 'column' && adds(n.what.column) && n.weak !== true);
  if (!(asks || p.list || measure || timed || parts >= 2 || p.empties.length > 0 || p.limits.length > 0)) return undefined;
  // two tables that say it as well as each other: the person says which
  const equal = tried.filter((x) => x.read.ok && x.score === best.score);
  if (new Set(equal.map((x) => x.naming.table.source)).size > 1) {
    const names = equal.map((x) => x.naming.table.name);
    return cannot(
      'which',
      '',
      equal.slice(0, 5).map((x) => ({
        label: names.filter((n) => n === x.naming.table.name).length > 1 ? x.naming.table.source : x.naming.table.name,
        view: (x.read as { view: View }).view,
      })),
      true,
    );
  }
  return best.read;
}

const FOLLOWS =
  /^\s*(?:and|only|just|what\s+about|how\s+about|now|same|the\s+same|but|by|per|as|make\s+(?:it|that|this)|compare|split|for|in|with|without|top|bottom|sort|show\s+(?:it|that|this|me\s+(?:it|that|this))|draw\s+(?:it|that|this)|each|every|over|under|not|except|excluding|vs|versus|daily|weekly|monthly|yearly|this|last)\b/i;
/** The picture that is there, changed as asked: another month, only one shop, by week, next to last year. */
export function changeView(text: string, v: View, t: Table, words: readonly OurWord[], today: number): View | undefined {
  const q = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (q.length > 160 || (!FOLLOWS.test(q) && saidIn(q).length > 4)) return undefined;
  const p = partsOf(q, today);
  const naming = namesIn(t, p.rest, words, quotesIn(q));
  // "takings by month" says all of it, so it is a new question and not a change to this one
  if (
    !FOLLOWS.test(q) &&
    naming.named.some((n) => n.what.kind === 'column' && adds(n.what.column)) &&
    (p.step !== undefined || p.days !== undefined || naming.named.length > 1)
  )
    return undefined;
  if (naming.unknown.length > 0 || naming.torn !== undefined) return undefined;
  const { named } = naming;
  let next: View = v;
  let did = false;
  const put = (x: Partial<{ -readonly [K in keyof View]: View[K] | undefined }>) => {
    did = true;
    next = Object.fromEntries(Object.entries({ ...next, ...x }).filter(([, y]) => y !== undefined)) as unknown as View;
  };
  const day = daysOf(t, []);
  const measure = named.find((n) => n.what.kind === 'column' && adds(n.what.column));
  if (measure?.what.kind === 'column')
    put({
      column: measure.what.column.name,
      of: p.op ?? (measure.what.column.kind === 'percent' ? 'average' : v.of === 'count' || v.of === 'kinds' ? 'sum' : v.of),
      columns: undefined,
    });
  else if (p.op !== undefined && (p.op === 'count' || (v.column !== undefined && v.of !== 'kinds')))
    put({ of: p.op, ...(p.op === 'count' ? { column: undefined } : {}) });
  const kind = named.find(
    (n) => n.what.kind === 'column' && !adds(n.what.column) && n.what.column.kind !== 'day' && n.what.column.kind !== 'month',
  );
  if (kind?.what.kind === 'column') {
    const column = kind.what.column.name;
    // "by shop" after "only Leith": all of them again
    put({
      by: { column },
      as: v.as === 'number' || v.as === 'line' ? 'bars' : v.as,
      having: undefined,
      where: v.where.filter((w) => w.column !== column || !('is' in w)),
    });
  }
  const values = new Map<string, string[]>();
  let not = false;
  for (const n of named)
    if (n.what.kind === 'value') {
      not = /\b(?:not|except|excluding|without)\s+(?:in\s+|for\s+|the\s+)?$/i.test(q.slice(0, n.at.from));
      values.set(n.what.column.name, [...(values.get(n.what.column.name) ?? []), n.what.value]);
    } else if (n.what.kind === 'rows') put({ where: [...next.where, n.what.test] });
  for (const [column, is] of values)
    put({
      where: [
        ...next.where.filter((w) => w.column !== column || (not && !('is' in w && w.not !== true))),
        { column, is, ...(not ? { not: true as const } : {}) },
      ],
    });
  if (p.days !== undefined && day !== undefined) {
    const about = /\bcompare|\bvs\b|\bversus\b|\bagainst\b/i.test(q) && v.days !== undefined && p.against === undefined;
    if (about) put({ against: p.days });
    else if (day.kind === 'day')
      put({
        days: { column: v.days?.column ?? day.name, period: p.days },
        ...(typeof v.against === 'object' ? { against: undefined } : {}),
      });
  }
  if (p.against !== undefined && next.days !== undefined) put({ against: p.against });
  if (p.step !== undefined && day !== undefined) {
    const long = next.days !== undefined ? spanDays(next.days.period, day, today) : spread(day);
    put({
      by:
        day.kind === 'month'
          ? { column: day.name }
          : { column: v.days?.column ?? day.name, step: p.step === 'some' ? stepFor(long) : p.step },
      as: p.as ?? 'line',
      order: undefined,
      top: undefined,
      having: undefined,
    });
  }
  if (p.top !== undefined) put({ top: p.top, order: p.order });
  else if (p.order !== undefined && next.by !== undefined) put({ order: p.order });
  if (p.share === true) put({ share: true });
  for (const l of p.limits) {
    if (next.by !== undefined && next.by.step === undefined && (l.than === 'over' || l.than === 'under'))
      put({ having: { than: l.than, n: l.n } });
    else if (next.column !== undefined) put({ where: [...next.where, { column: next.column, than: l.than, n: l.n }] });
  }
  if (p.as !== undefined && p.step === undefined) {
    // a line needs time along the bottom, and bars need something to stand next to each other
    if (p.as === 'line' && next.by?.step === undefined && day?.kind === 'day')
      put({
        by: {
          column: v.days?.column ?? day.name,
          step: stepFor(next.days !== undefined ? spanDays(next.days.period, day, today) : spread(day)),
        },
        as: 'line',
        order: undefined,
        top: undefined,
      });
    else if (p.as === 'number') put({ as: 'number', by: undefined, top: undefined, order: undefined, having: undefined, share: undefined });
    else if (next.by !== undefined || p.as === 'table') put({ as: p.as });
  }
  if (!did || checkView(next, t).length > 0 || JSON.stringify(next) === JSON.stringify(v)) return undefined;
  return next;
}
export { startOf };
