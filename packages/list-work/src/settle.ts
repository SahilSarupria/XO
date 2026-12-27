/**
 * ADR 0139 — what is still to be asked about a piece of work on a list, and the steps once it is answered. ADR 0140 — the same steps for the
 * next file of that shape: written as they were written last time, asking only about what that file has that no file before it had.
 */
import type { Job } from './ask.js';
import { columnsOf, type List } from './list.js';
import { look, orderQuestion, plainKey, stepsFor, type Looked, type Question } from './look.js';
import { TIDY, type Differ, type Step } from './steps.js';
import { readDay, type Order } from './values.js';

/** By the id of a question: "dmy", "mdy"; "yes", "no"; "newest", "first", "last", "keep"; "one", "keep". */
export type Answers = Readonly<Record<string, string>>;
export interface Settled {
  readonly steps: readonly Step[];
  readonly orders: ReadonlyMap<string, Order>;
  /** Not answered yet. */
  readonly questions: readonly Question[];
}
const DIFFER: ReadonlySet<string> = new Set(['newest', 'first', 'last', 'keep']);
/** The columns whose days these steps read. */
const daysRead = (steps: readonly Step[]): string[] =>
  steps.flatMap((s) =>
    s.do === 'days'
      ? [s.column]
      : s.do === 'keep' || s.do === 'leave'
        ? s.where.filter((c) => c.test.startsWith('date_')).map((c) => c.column)
        : s.do === 'order'
          ? s.by.map((b) => b.column)
          : s.do === 'work_out' && (s.op === 'days' || s.op === 'late')
            ? [s.a, ...(typeof s.b === 'string' ? [s.b] : [])]
            : [],
  );

export function settle(
  l: List,
  job: Pick<Job, 'tidy' | 'steps'>,
  o: { readonly answers?: Answers; readonly looked?: Looked; readonly kept?: readonly Step[] } = {},
): Settled {
  const looked = o.looked ?? look(l);
  const answers = o.answers ?? {};
  let steps = stepsFor(l, job, looked);
  if (o.kept !== undefined) steps = asBefore(steps, o.kept, l);
  const everything = job.tidy.some((t) => t.about === undefined);
  const cols = columnsOf(l);

  // which way round days go matters only where something is done with them
  const read = new Set(daysRead(steps));
  const orders = new Map<string, Order>();
  const asked: Question[] = [];
  for (const c of cols) {
    if (c.is !== 'day' || !read.has(c.name) || (c.order !== 'unknown' && c.order !== 'both')) continue;
    const open = l.rows.filter((r) => r.no === undefined && readDay(r.cells[c.k] ?? '')?.or !== undefined).map((r) => r.cells[c.k]!);
    if (open.length > 0) asked.push(orderQuestion(c, open));
  }
  const spelled = new Set(steps.flatMap((s) => (s.do === 'one_way' ? [s.column] : [])));
  const joined = steps.some((s) => s.do === 'doubles');
  for (const q of looked.questions)
    if (
      (q.ask === 'alike' &&
        spelled.has(q.column) &&
        !steps.some((s) => s.do === 'one_way' && s.column === q.column && settledIn(s, q.from))) ||
      (q.ask === 'differ' && joined) ||
      (q.ask === 'same' && (everything || joined))
    )
      asked.push(q);

  for (const q of asked) {
    const a = answers[q.id];
    if (a === undefined) continue;
    if (q.ask === 'order' && (a === 'dmy' || a === 'mdy')) {
      orders.set(q.column, a);
      steps = steps.map((s) => (s.do === 'days' && s.column === q.column ? { ...s, order: a } : s));
    } else if (q.ask === 'alike')
      steps = steps.map((s) =>
        s.do !== 'one_way' || s.column !== q.column
          ? s
          : a === 'yes'
            ? { ...s, known: s.known.filter((k) => k !== q.from), map: [...s.map, { from: q.from, to: q.to }] }
            : { ...s, not: [...(s.not ?? []), { from: q.from, to: q.to }] },
      );
    else if (q.ask === 'differ' && DIFFER.has(a)) steps = steps.map((s) => (s.do === 'doubles' ? { ...s, differ: a as Differ } : s));
    else if (q.ask === 'same' && a === 'one' && !joined) steps = [...steps, { do: 'doubles', by: [], differ: 'keep' }];
  }
  return { steps, orders, questions: asked.filter((q) => answers[q.id] === undefined) };
}
const settledIn = (s: Extract<Step, { do: 'one_way' }>, from: string): boolean =>
  s.map.some((p) => plainKey(p.from) === plainKey(from)) || (s.not ?? []).some((p) => plainKey(p.from) === plainKey(from));

/** The steps of a new file with the ways of writing of the one before: days as they were written, words as they were spelled. */
function asBefore(now: readonly Step[], kept: readonly Step[], l: List): Step[] {
  const cols = columnsOf(l);
  const key = (s: Step) => `${s.do}:${'column' in s && s.column !== undefined ? s.column.toLowerCase() : ''}`;
  const old = new Map(kept.filter((s) => TIDY.has(s.do)).map((s) => [key(s), s]));
  const has = (s: Step) => !('column' in s) || s.column === undefined || l.head.some((h) => h.toLowerCase() === s.column!.toLowerCase());
  const like = (s: Step): Step => {
    const o = old.get(key(s));
    if (o === undefined) return s;
    if (o.do === 'one_way' && s.do === 'one_way') {
      const knows = new Set([...o.known, ...o.map.map((p) => p.from), ...(o.not ?? []).map((p) => p.from)].map(plainKey));
      return {
        ...o,
        known: [...o.known, ...s.known.filter((k) => !knows.has(plainKey(k)))],
        map: [...o.map, ...s.map.filter((p) => !knows.has(plainKey(p.from)))],
      };
    }
    if (o.do === 'days' && s.do === 'days') {
      const c = cols.find((x) => x.name === s.column)?.order;
      const { order: _was, ...rest } = o;
      return { ...rest, ...(c === 'dmy' || c === 'mdy' ? { order: c } : o.order !== undefined ? { order: o.order } : {}) };
    }
    return o;
  };
  const out = now.map(like);
  const there = new Set(out.map(key));
  const first = out.findIndex((s) => !TIDY.has(s.do));
  const more = [...old.values()].filter((s) => !there.has(key(s)) && has(s));
  return first < 0 ? [...out, ...more] : [...out.slice(0, first), ...more, ...out.slice(first)];
}
