/** ADR 0150, 0151 — the letters start as a whole job, and people are asked when they can on the pages of ADR 0146. */
import type { Ask } from '@xo/gather';
import { dayNo, daysOf, dayWords, isoOf, weekday, type PlanSpec } from '@xo/placing';
import type { Message } from '@xo/ways';
import type { Stop } from '@xo/whole-job';

import type { GatherPlan } from '../gather/service.js';
import type { Where } from '../ways/service.js';
import { beginWhole } from '../whole-jobs/service.js';
import { boardId, letterFor } from './letters.js';
import { refuse } from './service.js';
import { changePlacing, getPlacing, PLANS, type Placing, type Sent } from './store.js';

export async function sendPlacing(
  c: Where,
  by: string,
  id: string,
  o: { readonly sendFrom?: string; readonly message?: Message; readonly now?: Date } = {},
): Promise<Placing> {
  const now = o.now ?? new Date();
  const p = await getPlacing(c, id);
  const about = p.spec.kind === 'share' ? p.spec.places?.about : p.spec.who.about;
  if (about === undefined)
    return refuse(
      'These people are on no list here, so XO has no address for them. Copy each one’s part, or put them on a list with their email addresses.',
      'no_address',
    );
  if (p.sends.length >= PLANS.sends) return refuse('This plan was sent very often. Make a new one from it.', 'too_many');
  const changed = p.sends.length > 0;
  const l = await letterFor(c, p, by, changed, o.message);
  if (l.to.length === 0)
    return refuse(
      changed ? 'Nothing is new for anybody who can be written to.' : 'Nobody in this plan has an email address on the list.',
      changed ? 'nothing_new' : 'no_address',
    );
  if (!l.message.body.includes('{Their part}')) return refuse('The letter has to hold {Their part}: that is what it is for.', 'letter');
  const no = (p.sends.at(-1)?.no ?? 0) + 1;
  const sent: Sent = {
    no,
    at: now.toISOString(),
    by,
    to: l.to.map((r) => r.id),
    parts: l.parts,
    told: l.told,
    ...(changed ? { changed: true as const, news: l.news } : {}),
  };
  // what each is told is kept first: the letters are written from it, and say what was seen here
  await changePlacing(c, id, (x) => ({ ...x, used: x.used ?? { at: sent.at, by }, sends: [...x.sends, sent] }));
  const stops: Stop[] = [{ id: 's1', when: { kind: 'then' }, who: 'all', do: 'write', letter: 'first', message: l.message }];
  try {
    const did = await beginWhole(
      c,
      by,
      {
        plan: {
          name: p.spec.name,
          about,
          where: p.spec.kind === 'share' ? (p.spec.places?.where ?? []) : p.spec.who.where,
          start: { kind: 'now' },
          board: boardId(id, no),
          stops,
        },
        asked: p.asked,
        timezone: p.timezone,
        ...(o.sendFrom !== undefined ? { sendFrom: o.sendFrom } : {}),
      },
      now,
    );
    return await changePlacing(c, id, (x) => ({ ...x, sends: x.sends.map((y) => (y.no === no ? { ...y, jobId: did.job.jobId } : y)) }));
  } catch (e) {
    // nobody was told anything: nothing is left behind that says otherwise
    await changePlacing(c, id, (x) => {
      const sends = x.sends.filter((y) => y.no !== no);
      const { used: _u, ...rest } = x;
      return p.used === undefined && sends.length === 0 ? { ...rest, sends } : { ...x, sends };
    });
    throw e;
  }
}

const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** What people are asked, to know when they can: the days of the plan, as many as suit them. */
export function whenAsk(s: PlanSpec, today: string): { readonly plan: GatherPlan; readonly column: string } | undefined {
  if (s.who.about === undefined || s.from === undefined) return undefined;
  const days = s.kind === 'turns' ? undefined : daysOf(s);
  const week = [1, 2, 3, 4, 5, 6, 0].filter((d) => days === undefined || days.some((x) => weekday(x) === d));
  if (week.length < 2) return undefined;
  const span =
    s.to === undefined || s.kind === 'turns'
      ? `from ${dayWords(s.from)}`
      : s.from === s.to
        ? dayWords(s.from)
        : `${dayWords(s.from).split(' ').slice(1).join(' ')} to ${dayWords(s.to).split(' ').slice(1).join(' ')}`;
  const column = `Can ${span}`.slice(0, 60);
  const ask: Ask = {
    id: 'a1',
    title: column,
    question: `Which days can you come, ${span}?`,
    kind: 'choice',
    choices: week.map((d) => NAMES[d]!),
    many: true,
    none: true,
  };
  // the answers are wanted before it begins; where it has begun, while it goes on
  const eve = isoOf(dayNo(s.from) - 1);
  const until = eve > today ? eve : s.to !== undefined && s.to > today ? s.to : undefined;
  return {
    plan: {
      mode: 'list',
      name: `When they can: ${s.name}`.slice(0, 80),
      about: s.who.about,
      where: s.who.where,
      asks: [ask],
      purpose: s.name.slice(0, 120),
      ...(until !== undefined && dayNo(until) - dayNo(today) <= 90 ? { until } : {}),
    },
    column,
  };
}
/** Whoever has not answered yet can when the list said so before. */
function before(s: PlanSpec, column: string): { readonly else?: string } {
  const old = s.free.find((f) => f.how === 'can' && f.off !== true);
  const name = old?.column === column ? old.else : (old?.else ?? old?.column);
  return name !== undefined ? { else: name } : {};
}
/** From now on the plan looks at what they say there, and no longer at a column of the list that says it in general. */
export const lookAtColumn = (s: PlanSpec, column: string): PlanSpec => ({
  ...s,
  free: [...s.free.filter((f) => f.how !== 'can' && f.column !== column), { column, how: 'can', ...before(s, column) }],
});
