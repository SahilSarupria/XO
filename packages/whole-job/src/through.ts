/**
 * ADR 0142 — the step that is missing. A line that writes to people and stops there leaves the goal to chance; XO offers the one or two steps
 * that would see it through, says what each is for, and adds none by itself. What this business added before comes first.
 */
import type { Dataset } from '@xo/understanding';
import { columnFacts } from '@xo/understanding';
import { ends, openOf, type Plan, type Stop } from './plan.js';
import { doneWords } from './words.js';

export type OfferId = 'remind' | 'tell_left' | 'call' | 'thank' | 'every_month';
export interface Offer {
  readonly id: OfferId;
  readonly title: string;
  readonly why: string;
  /** The plan with it. */
  readonly plan: Plan;
}
const idFor = (p: Plan) => {
  let k = p.stops.length + 1;
  while (p.stops.some((s) => s.id === `s${k}`)) k++;
  return `s${k}`;
};
const with_ = (p: Plan, s: Omit<Stop, 'id'>, at = p.stops.length): Plan => ({
  ...p,
  stops: [...p.stops.slice(0, at), { ...s, id: idFor(p) } as Stop, ...p.stops.slice(at)],
});

export function offersFor(
  p: Plan,
  d: Dataset | undefined,
  o: {
    /** The person asking. */ readonly me?: string;
    /** Rows on it with no address to write to. */ readonly noAddress?: number;
    /** What was added to lines on lists like this one before. */ readonly before?: Readonly<Partial<Record<OfferId, number>>>;
    /** How often this one was done by hand. */ readonly done?: number;
  } = {},
): Offer[] {
  if (d === undefined) return [];
  const out: Offer[] = [];
  const wrote = p.stops.findIndex((s) => s.do === 'write' && s.who !== 'done');
  const guess = ends(p) ? undefined : openOf(p.where, d);
  const seen: Plan = guess !== undefined ? { ...p, open: guess } : p;
  const known = ends(seen);
  const letter = wrote < 0 ? undefined : p.stops[wrote]!;
  const lastMain = p.stops.reduce((k, s, i) => (s.who !== 'done' ? i : k), -1) + 1;
  if (
    letter?.do === 'write' &&
    known &&
    letter.again === undefined &&
    !p.stops.some((s, i) => i > wrote && s.do === 'write' && s.who === 'open')
  )
    out.push({
      id: 'remind',
      title: 'Remind who is left after a week',
      why: `Only those ${doneWords(seen) === 'done' ? 'who still need it' : `who are not “${doneWords(seen)}” by then`}`,
      plan: with_(seen, { when: { kind: 'after', days: 7 }, who: 'open', do: 'write', letter: 'remind' } as Omit<Stop, 'id'>, wrote + 1),
    });
  if (wrote >= 0 && known && o.me !== undefined && !p.stops.some((s, i) => i > wrote && s.do === 'tell' && s.who === 'open'))
    out.push({
      id: 'tell_left',
      title: 'Tell me who is left at the end',
      why: 'So that nobody is forgotten',
      plan: with_(seen, { when: { kind: 'after', days: 7 }, who: 'open', do: 'tell', to: [o.me] } as Omit<Stop, 'id'>, lastMain),
    });
  const facts = columnFacts(d);
  const mail = facts.find((f) => f.email >= 0.5)?.header;
  const phone = facts.some((f) => /\b(?:phone|mobile|tel|telephone|cell)\b/i.test(f.header) && f.filled > 0);
  if (letter?.do === 'write' && (o.noAddress ?? 0) > 0 && mail !== undefined && !p.stops.some((s) => s.do === 'call'))
    out.push({
      id: 'call',
      title: `${phone ? 'A list to call' : 'A list'} for the ${o.noAddress} with no address`,
      why: 'An email cannot reach them',
      plan: with_(
        p,
        { when: { kind: 'then' }, who: 'all', only: [{ column: mail, test: 'empty' }], do: 'call' } as Omit<Stop, 'id'>,
        wrote + 1,
      ),
    });
  if (letter?.do === 'write' && letter.letter !== 'order' && known && !p.stops.some((s) => s.who === 'done'))
    out.push({
      id: 'thank',
      title: `Thank them once ${doneWords(seen)}`,
      why: 'A short word when it is done',
      plan: with_(seen, { when: { kind: 'done' }, who: 'done', do: 'write', letter: 'thank' } as Omit<Stop, 'id'>),
    });
  if (p.start.kind === 'now' && (o.done ?? 0) >= 2)
    out.push({
      id: 'every_month',
      title: 'Do this every month',
      why: `You did it ${o.done} times by hand`,
      plan: { ...p, start: { kind: 'every', schedule: { every: 'month', day: 1, timezone: 'UTC' } } },
    });
  const before = o.before ?? {};
  return out
    .map((x, i) => ({ x, k: (before[x.id] ?? 0) * 10 - i }))
    .sort((a, b) => b.k - a.k)
    .map(({ x }) => x)
    .slice(0, 3);
}
