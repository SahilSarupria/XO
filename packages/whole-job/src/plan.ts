/**
 * ADR 0142 — the whole job: what somebody asked for in one go, as a line of stops. It says which list it is about, who starts on it, when
 * somebody on it needs nothing more, and what is done at each stop, when and for whom. Every part is one XO already has.
 */
import { columnFacts, scheduleProblem, type ColumnFact, type Dataset, type PlanWorkspace, type Schedule } from '@xo/understanding';
import { checkWant, conditionsIn, isDate, isNumber, lacks, openIn, sorts, stemsOf, type Cond, type Message, type Want } from '@xo/ways';

/** Everybody who is on the line; those who still need it; those who need nothing more. */
export type Who = 'all' | 'open' | 'done';
export type StopWhen =
  /** Right after the stop before. */
  | { readonly kind: 'then' }
  /** So many days after the stop before, for each on their own. */
  | { readonly kind: 'after'; readonly days: number }
  /** The next such day of the week after the stop before (0 Sunday). */
  | { readonly kind: 'on'; readonly weekday: number }
  /** The next such day of a month after the stop before. */
  | { readonly kind: 'of_month'; readonly day: number }
  | { readonly kind: 'date'; readonly day: string }
  /** Something no list shows ("when the water is back"): the line waits here until a person says so. */
  | { readonly kind: 'asked'; readonly words: string }
  /** A day of their own row, or so many days before (negative) or after it. */
  | { readonly kind: 'day'; readonly column: string; readonly days: number }
  /** As soon as somebody needs nothing more. */
  | { readonly kind: 'done' };
export type LetterKind = 'first' | 'remind' | 'thank' | 'welcome' | 'order' | 'sorry';
interface Base {
  readonly id: string;
  readonly when: StopWhen;
  readonly who: Who;
  /** Only those of them the line is about: "the yearly ones about the new price". */
  readonly only?: readonly Cond[];
}
export type Does =
  | {
      /** An email to each, read and approved by a person before it goes. */
      readonly do: 'write';
      readonly letter: LetterKind;
      readonly say?: string;
      readonly message?: Message;
      /** Again every so many days while they still need it, so many times at most. */
      readonly again?: { readonly days: number; readonly most: number };
    }
  /** Somebody here is told who is at this stop: on Home, and by email as well where that is wanted. */
  | { readonly do: 'tell'; readonly to: readonly string[]; readonly mail?: true; readonly note?: string }
  | {
      readonly do: 'file';
      readonly sort?: { readonly column: string; readonly down?: true };
      /** A sheet for each value of this column. */
      readonly each?: string;
      /** What was worked out just before, and not the rows. */
      readonly made?: true;
    }
  | { readonly do: 'call' }
  | { readonly do: 'page'; readonly ask: string }
  | { readonly do: 'figure'; readonly ask: string }
  | { readonly do: 'tidy'; readonly ask: string };
export type Stop = Base & Does;
export type Start =
  | { readonly kind: 'now' }
  /** From the beginning again at each of these times. */
  | { readonly kind: 'every'; readonly schedule: Schedule }
  /** Each one who comes on the list, from the day they come. */
  | { readonly kind: 'each' };
export interface Plan {
  readonly name: string;
  /** The list; none where nothing in it is done for each row. */
  readonly about?: string;
  readonly where: readonly Cond[];
  readonly top?: Want['top'];
  readonly start: Start;
  /** Somebody still needs it while this is true of their row; none where nothing in the list says so. */
  readonly open?: readonly Cond[];
  /** Or until they have answered an email of this line. */
  readonly answer?: true;
  /** ADR 0146: or until they have given everything they are asked for on a page of their own. */
  readonly gather?: string;
  /** ADR 0150: the plan of who goes where that these letters tell each one's own part of, and which sending of it. */
  readonly board?: string;
  readonly stops: readonly Stop[];
}
/** Whether anything shows that somebody needs nothing more. */
export const ends = (p: Pick<Plan, 'open' | 'answer' | 'gather'>): boolean =>
  p.open !== undefined || p.answer === true || p.gather !== undefined;
export const PLAN_LIMITS = { stops: 12, name: 80, ask: 400, note: 200, days: 370, again: 12, rows: 2_000 } as const;

export const forEach = (s: Stop): boolean => s.do === 'write' || s.do === 'tell' || s.do === 'file' || s.do === 'call';
/** The rows as a want, for what counts and shows them. */
export const wantOf = (p: Plan, act: Want['act'] = 'list'): Want => ({
  about: p.about!,
  where: p.where,
  act,
  when: { kind: 'now' },
  ...(p.top !== undefined ? { top: p.top } : {}),
});

/** What tells one row from another and stays with it: its own number, or the address it is written to. */
export function keyColumn(d: Dataset): ColumnFact | undefined {
  const facts = columnFacts(d);
  const only = (f: ColumnFact) => f.distinct >= 0.95 && f.filled >= 0.95;
  return (
    facts.find((f) => (f.dominant === 'identifier' || f.dominant === 'code') && only(f) && !isDate(f)) ??
    facts.find((f) => f.email >= 0.5 && f.filled >= 0.95) ??
    facts.find((f) => only(f) && !isDate(f) && !isNumber(f)) ??
    facts.find((f) => f.email >= 0.5)
  );
}

const HEAD_DONE =
  /(?:\p{L}{2}ed|\bdone|\bpaid|\bsent|\bback|\bcomplete|\bstatus|\bstate|\bstage|\bresult|\boutcome|\brepl(?:y|ied)|\banswer)\b/iu;
/**
 * Which of the conditions is one that changes when the thing is done: a gap that gets filled, a "No" that becomes "Yes", a number that has
 * to pass another. "Yearly" of a plan is not one.
 */
export function openOf(where: readonly Cond[], d: Dataset): readonly Cond[] | undefined {
  const facts = columnFacts(d);
  const of = (c: Cond) => facts.find((f) => f.header === c.column);
  const rank = (c: Cond): number => {
    const f = of(c);
    if (f === undefined || c.test.startsWith('date_')) return 0;
    if (c.test === 'empty') return 5;
    const v = String(c.value ?? '').trim();
    const yes = /^(?:yes|y|true|done|x)$/i.test(v);
    // "overdue: yes" is open; "sent: yes" is done, and nothing to wait for
    if (c.test === 'not_empty' || (c.test === 'equals' && yes) || (c.test === 'not_equals' && /^(?:no|n|false|none)$/i.test(v)))
      return /\b(?:overdue|outstanding|open|pending|unpaid|late|missing)\b/i.test(f.header) ? 5 : 0;
    if (c.test === 'equals' && /^(?:no|n|false|none|pending|open|outstanding|unpaid|waiting|due|overdue|not .+)$/i.test(v)) return 5;
    if (c.test === 'not_equals' && /^(?:yes|y|true|done|paid|closed|complete[d]?|sent|received)$/i.test(v)) return 5;
    if (c.than !== undefined) return 4;
    if (HEAD_DONE.test(f.header) && (c.test === 'equals' || c.test === 'not_equals')) return 3;
    if (/\b(?:balance|owed|owing|outstanding|arrears|left)\b/i.test(f.header) && /^(?:above|at_least)$/.test(c.test)) return 3;
    return 0;
  };
  const best = [...where].sort((a, b) => rank(b) - rank(a))[0];
  return best === undefined || rank(best) === 0 ? undefined : [best];
}
/** The other side of a condition: what is true once it is not. */
export function opposite(c: Cond, d: Dataset): Cond | undefined {
  const { or: _o, ...one } = c;
  switch (c.test) {
    case 'equals':
      return { ...c, test: 'not_equals' };
    case 'not_equals':
      return { ...c, test: 'equals' };
    case 'empty':
      return { column: c.column, test: 'not_empty' };
    case 'not_empty': {
      const no = columnFacts(d)
        .find((f) => f.header === c.column)
        ?.values?.find((v) => /^(?:no|n|false)$/i.test(v.trim()));
      return no !== undefined ? { column: c.column, test: 'equals', value: no } : { column: c.column, test: 'empty' };
    }
    case 'above':
      return { ...one, test: 'at_most' };
    case 'below':
      return { ...one, test: 'at_least' };
    case 'at_least':
      return { ...one, test: 'below' };
    case 'at_most':
      return { ...one, test: 'above' };
    default:
      return undefined;
  }
}
/** "they have paid", "it is back above the reorder level": what is true once somebody is done, turned round into who still needs it. */
export function openFrom(text: string, d: Dataset, today: string): readonly Cond[] | undefined {
  const done = conditionsIn(text, d, today).where.filter((c) => !c.test.startsWith('date_'));
  const turned = done.map((c) => opposite(c, d)).filter((c): c is Cond => c !== undefined);
  if (turned.length > 0) return turned.slice(0, 1);
  // nobody has yet: the column stands there, and is all "No" or empty
  const said = new Set(stemsOf(text));
  const f = columnFacts(d).find((x) => {
    const { open, filled } = openIn(x, d);
    return (
      x.email < 0.5 &&
      !isNumber(x) &&
      open > 0 &&
      filled === 0 &&
      HEAD_DONE.test(x.header) &&
      stemsOf(x.header).some((w) => w.length > 2 && said.has(w))
    );
  });
  if (f !== undefined) return [lacks(f)];
  // "once it is paid", where the list holds what is owed
  const owed = /\b(?:paid|pays?|settled?|cleared?)\b/i.test(text)
    ? columnFacts(d).find((x) => isNumber(x) && /\b(?:balance|owed|owes|owing|outstanding|arrears|due)\b/i.test(x.header))
    : undefined;
  return owed === undefined ? undefined : [{ column: owed.header, test: 'above', value: 0 }];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** What is wrong with a plan as it comes from outside, or nothing. */
export function checkPlan(p: Plan, ws: PlanWorkspace): string | undefined {
  if (p.name.trim() === '' || p.name.length > PLAN_LIMITS.name) return `a name of up to ${PLAN_LIMITS.name} characters`;
  if (p.stops.length === 0) return 'at least one step';
  if (p.stops.length > PLAN_LIMITS.stops) return `up to ${PLAN_LIMITS.stops} steps`;
  if (new Set(p.stops.map((s) => s.id)).size !== p.stops.length) return 'each step once';
  const d = p.about === undefined ? undefined : ws.datasets.find((x) => x.id === p.about);
  if (p.about !== undefined && d === undefined) return 'the list it is about is not here any more';
  if (p.about === undefined && (p.where.length > 0 || ends(p) || p.top !== undefined)) return 'which list it is about';
  const cond = (where: readonly Cond[]) => checkWant({ about: p.about!, where, act: 'list', when: { kind: 'now' } }, ws);
  if (d !== undefined) {
    const wrong = checkWant(wantOf(p), ws) ?? cond(p.open ?? []);
    if (wrong !== undefined) return wrong;
  }
  if (p.start.kind === 'every') {
    const wrong = scheduleProblem(p.start.schedule);
    if (wrong !== undefined) return wrong;
  }
  if (p.start.kind === 'each' && d === undefined) return 'which list they come on';
  const facts = d === undefined ? [] : columnFacts(d);
  for (const [i, s] of p.stops.entries()) {
    if (d === undefined && (s.do === 'write' || (s.do === 'file' && s.made !== true) || s.do === 'call')) return 'which list it is about';
    if (s.only !== undefined && (d === undefined || cond(s.only) !== undefined)) return cond(s.only ?? []) ?? 'which list it is about';
    if ((s.who !== 'all' || s.when.kind === 'done') && !ends(p)) return 'what shows that somebody needs nothing more';
    if (s.when.kind === 'done' && s.who !== 'done') return 'a step for those who are done';
    if (s.when.kind === 'after' && !(Number.isInteger(s.when.days) && s.when.days > 0 && s.when.days <= PLAN_LIMITS.days))
      return `1 to ${PLAN_LIMITS.days} days`;
    if (s.when.kind === 'on' && !(Number.isInteger(s.when.weekday) && s.when.weekday >= 0 && s.when.weekday <= 6))
      return 'a day of the week';
    if (s.when.kind === 'of_month' && !(Number.isInteger(s.when.day) && s.when.day >= 1 && s.when.day <= 28)) return 'the 1st to the 28th';
    if (s.when.kind === 'asked' && (s.when.words.trim() === '' || s.when.words.length > PLAN_LIMITS.note))
      return `up to ${PLAN_LIMITS.note} characters for what it waits for`;
    if (s.when.kind === 'date' && !(DAY.test(s.when.day) && !Number.isNaN(Date.parse(s.when.day)))) return 'a day';
    if (s.when.kind === 'day') {
      const on = s.when.column;
      const f = facts.find((x) => x.header === on);
      if (f === undefined || !isDate(f)) return `“${on}” does not hold days`;
      if (!(Number.isInteger(s.when.days) && Math.abs(s.when.days) <= PLAN_LIMITS.days)) return `up to ${PLAN_LIMITS.days} days`;
    }
    if (s.do === 'write') {
      if (s.again !== undefined) {
        if (!ends(p)) return 'what shows that somebody needs nothing more';
        if (!(Number.isInteger(s.again.days) && s.again.days > 0 && s.again.days <= PLAN_LIMITS.days))
          return `every 1 to ${PLAN_LIMITS.days} days`;
        if (!(Number.isInteger(s.again.most) && s.again.most > 0 && s.again.most <= PLAN_LIMITS.again))
          return `up to ${PLAN_LIMITS.again} times`;
      }
    }
    if (s.do === 'tidy' && i !== 0) return 'the list is put right before anything else';
    if (s.do === 'file' && s.each !== undefined && !facts.some((f) => f.header === s.each)) return `there is no column “${s.each}”`;
    if (s.do === 'file' && s.sort !== undefined && !facts.some((f) => f.header === s.sort!.column))
      return `there is no column “${s.sort.column}”`;
  }
  return undefined;
}
export { isDate, isNumber, sorts, stemsOf };
