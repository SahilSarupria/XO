/**
 * ADR 0133 — the ways to get to what a person wants, each tried on today's rows before it is shown: how many it reaches, what it
 * takes from the person, what is missing. They are put in order by what was asked for, by what is ready, by how many they reach, and by
 * what this business chose and how that went. Nobody pays for a place, and nothing is said about an effect XO cannot know.
 */
import { bindPlan, columnFacts, type PlanBatch, type PlanWorkspace } from '@xo/understanding';
import { proposalOf, rowSteps, whenWords } from './plan.js';
import { without, type Cond } from './conditions.js';
import type { ReadWant, Want } from './want.js';
import type { Act } from './words.js';

export interface MeansHere {
  /** An account workflows may send through is connected. */
  readonly sending: boolean;
  readonly destinations: readonly { readonly id: string; readonly name: string }[];
  readonly model: boolean;
}
/** What this business chose before for the same list, and how that went. */
export interface Past {
  readonly chosen: Readonly<Partial<Record<Act, number>>>;
  readonly went: readonly { readonly act: Act; readonly reached: number; readonly target: number }[];
}
export type WayIcon = 'list' | 'filter' | 'mail' | 'check' | 'eye' | 'bell' | 'goal' | 'out' | 'clock' | 'table' | 'pen';
export interface Way {
  readonly id: string;
  readonly act: Act;
  readonly destination?: string;
  /** The rows this way is for, where they are not the ones asked about: those who have not got it yet. */
  readonly where?: readonly Cond[];
  readonly title: string;
  readonly does: string;
  readonly strip: readonly { readonly icon: WayIcon; readonly label: string }[];
  readonly reaches: number;
  /** The row the first email is about: somebody who gets one, so that its wording is shown as it would go. */
  readonly first?: { readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly left: readonly { readonly count: number; readonly why: string }[];
  /** Minutes a person gives each time, and those they would give doing it by hand. */
  readonly yours: number;
  readonly byHand?: number;
  readonly needs: readonly { readonly what: string; readonly where: 'mail' | 'model' | 'list' }[];
  readonly because: readonly string[];
  readonly best?: true;
}
export interface Rows {
  readonly of: number;
  readonly count: number;
  readonly headers: readonly string[];
  readonly sample: readonly (readonly string[])[];
}
export interface WaysFound {
  readonly rows: Rows;
  readonly ways: readonly Way[];
}
const MINUTES = { email: 3, row: 1, look: 10 / 60, once: 1 } as const;
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;
const minutes = (x: number) => Math.max(1, Math.round(x));

const run = async (w: Want, ws: PlanWorkspace, today: string, o?: Parameters<typeof proposalOf>[2]): Promise<PlanBatch | undefined> => {
  const b = await bindPlan(proposalOf({ ...w, when: { kind: 'now' } }, ws, o), ws, '', today);
  return b.outcome === 'composed' ? b.batch : undefined;
};
/** Today's rows of a want. */
export async function rowsOfWant(w: Want, ws: PlanWorkspace, today: string): Promise<PlanBatch | undefined> {
  return run({ ...w, act: 'list' }, ws, today);
}

export async function waysFor(
  w: Want,
  ws: PlanWorkspace,
  means: MeansHere,
  today: string,
  o: { readonly past?: Past; readonly asked?: Pick<ReadWant, 'acts' | 'channel' | 'lost' | 'noAddress'>; readonly sample?: number } = {},
): Promise<WaysFound> {
  const listed = await rowsOfWant(w, ws, today);
  const headers = listed?.headers ?? [];
  const count = listed?.items.length ?? 0;
  const rows: Rows = {
    of: listed?.read ?? 0,
    count,
    headers: headers.slice(0, 8),
    sample: (listed?.items ?? []).slice(0, o.sample ?? 5).map((it) => headers.slice(0, 8).map((h) => (it.values[h] ?? '').slice(0, 120))),
  };
  const label = ws.datasets.find((d) => d.id === w.about)?.label ?? 'the list';
  const start: Way['strip'] = [
    { icon: 'list', label },
    ...(w.where.length > 0 ? [{ icon: 'filter' as const, label: n(count, 'fits', 'fit') }] : []),
  ];
  const often = w.when.kind !== 'now';
  const clock: Way['strip'] = often
    ? [{ icon: 'clock', label: w.when.kind === 'new' ? 'on change' : `every ${w.when.schedule.every}` }]
    : [];
  const found: (Omit<Way, 'because' | 'best'> & { readonly fit: number })[] = [];

  // an email to each
  // "more donors with gift aid": those to write to are the ones who have not
  const other =
    w.act === 'aim' && w.direction === 'up'
      ? without(
          w.where,
          ws.datasets.find((d) => d.id === w.about)!,
        )
      : undefined;
  const letters = await run({ ...w, act: 'reach', ...(other !== undefined ? { where: other } : {}) }, ws, today);
  const reaches = letters?.messages.length ?? 0;
  const { from, email } = rowSteps({ ...w, act: 'reach' }, ws);
  const to = letters?.messages[0]?.to[0]?.toLowerCase();
  const one = to === undefined ? undefined : letters!.items.find((it) => (it.values[email ?? ''] ?? '').trim().toLowerCase() === to);
  const heads = (letters?.headers ?? []).slice(0, 40);
  const why = new Map<string, number>();
  for (const x of letters?.notDrafted ?? []) why.set(x.why, (why.get(x.why) ?? 0) + 1);
  if (
    letters !== undefined &&
    o.asked?.noAddress === undefined &&
    (reaches > 0 || (count === 0 && letters.messages.length + letters.notDrafted.length === 0 && mailIn(w, ws)))
  )
    found.push({
      id: 'reach',
      act: 'reach',
      title: other !== undefined ? 'Email the others' : 'Email them',
      does: `${reaches === 1 ? 'One email' : `${n(reaches, 'email')}, each about their own`}${from !== undefined ? `, to the address in ${from}` : ''}`,
      ...(other !== undefined ? { where: other } : {}),
      strip: [
        ...clock,
        ...(other !== undefined ? [start[0]!, { icon: 'filter' as const, label: 'the others' }] : start),
        { icon: 'mail', label: n(reaches, 'email') },
        { icon: 'check', label: 'you approve' },
      ],
      reaches,
      ...(one !== undefined ? { first: { headers: heads, row: heads.map((h) => (one.values[h] ?? '').slice(0, 200)) } } : {}),
      left: [...why].map(([k, v]) => ({ count: v, why: k })),
      yours: minutes(MINUTES.once + reaches * MINUTES.look),
      byHand: minutes(reaches * MINUTES.email),
      needs: means.sending ? [] : [{ what: 'a mailbox to send from', where: 'mail' }],
      fit: 0,
    });
  for (const d of means.destinations.slice(0, 3))
    found.push({
      id: `hand:${d.id}`,
      act: 'hand',
      destination: d.id,
      title: `Send them to ${d.name}`,
      does: `${n(count, 'row')} to ${d.name}`,
      strip: [...clock, ...start, { icon: 'check', label: 'you approve' }, { icon: 'out', label: d.name }],
      reaches: count,
      left: [],
      yours: minutes(MINUTES.once + count * MINUTES.look),
      byHand: minutes(count * MINUTES.row),
      needs: [],
      fit: 0,
    });
  const phone = columnFacts(ws.datasets.find((d) => d.id === w.about)!).find((f) =>
    /\b(?:phone|mobile|tel|telephone|cell)\b/i.test(f.header),
  )?.header;
  found.push({
    id: 'list',
    act: 'list',
    title: o.asked?.channel === 'call' ? 'See who to call' : 'See the list',
    does:
      count === 0
        ? 'No row is like that today'
        : `${n(count, 'row')} to look at or download${phone !== undefined ? `, with ${phone.toLowerCase()}` : ''}`,
    strip: [...start, { icon: 'table', label: 'a list' }],
    reaches: count,
    left: [],
    yours: 0,
    needs: [],
    fit: 0,
  });
  found.push({
    id: 'watch',
    act: 'watch',
    title:
      w.when.kind === 'every'
        ? `Tell me ${whenWords(w.when).replace(/ at .*$/, '')}`
        : count === 0
          ? 'Tell me when there is one'
          : 'Tell me when there is another',
    does: w.when.kind === 'every' ? 'Who is on it, at the time you say' : 'XO looks each time the list changes, and says so once',
    strip: [...start, { icon: 'eye', label: 'XO looks' }, { icon: 'bell', label: 'you hear' }],
    reaches: count,
    left: [],
    yours: 0,
    needs: [],
    fit: 0,
  });
  found.push({
    id: 'aim',
    act: 'aim',
    title: w.direction === 'up' ? 'Aim for more' : w.direction === 'down' ? 'Aim for fewer' : 'Make it a goal',
    does: `${n(count, 'row')} now, counted every day until it is where you want it`,
    strip: [...start, { icon: 'goal', label: 'your number' }, { icon: 'clock', label: 'every day' }],
    reaches: count,
    left: [],
    yours: 0,
    needs: [],
    fit: 0,
  });

  const acts = o.asked?.acts ?? [w.act];
  const chosen = o.past?.chosen ?? {};
  const most = Math.max(0, ...Object.values(chosen).map((x) => x ?? 0));
  // once is no habit: what was chosen counts in full from the third time on
  const habit = Math.min(1, Object.values(chosen).reduce<number>((a, x) => a + (x ?? 0), 0) / 3);
  const scored = found.map((f) => {
    const because: string[] = [];
    const at = acts.indexOf(f.act);
    const wanted = f.act === w.act ? 6 : at >= 0 ? 4 - at : 0;
    if (f.act === w.act) because.push('What you asked for');
    // more or fewer of something: the way that does something about it comes with the number
    const moves = w.act === 'aim' && f.act === 'reach' && f.reaches > 0;
    if (moves) because.push('Does something about it');
    const ready = f.needs.length === 0 ? 1.5 : 0;
    const share = count === 0 ? 0 : Math.min(1, f.reaches / count) * 1.5;
    if (f.act === 'reach' && f.reaches > 0 && f.left.length === 0 && f.where === undefined) because.push('Reaches everybody');
    const before = most > 0 ? ((chosen[f.act] ?? 0) / most) * 2.5 * habit : 0;
    if ((chosen[f.act] ?? 0) > 0) because.push(chosen[f.act]! === 1 ? 'You chose this before' : `You chose this ${chosen[f.act]} times`);
    const w1 = o.past?.went.filter((x) => x.act === f.act && x.target > 0) ?? [];
    const [reached, target] = [w1.reduce((a, x) => a + x.reached, 0), w1.reduce((a, x) => a + x.target, 0)];
    const went = target > 0 ? (reached / target - 0.5) * 2 * habit : 0;
    if (target > 0) because.push(`Reached ${reached.toLocaleString('en-GB')} of ${target.toLocaleString('en-GB')} here so far`);
    if (f.yours === 0 && f.act !== w.act) because.push('Takes none of your time');
    // a "not" that was not understood: the rows are to be looked at before anybody is written to
    const nothing = f.act === 'reach' && f.reaches === 0 ? -3 : (f.act === 'reach' || f.act === 'hand') && o.asked?.lost === true ? -8 : 0;
    return {
      ...f,
      because: because.slice(0, 3),
      fit: wanted + (moves ? 5 : 0) + ready + share + before + went + nothing - Math.min(1, f.yours / 60),
    };
  });
  scored.sort((a, b) => b.fit - a.fit);
  return { rows, ways: scored.map(({ fit: _f, ...x }, i): Way => (i === 0 ? { ...x, best: true } : x)) };
}
function mailIn(w: Want, ws: PlanWorkspace): boolean {
  return columnFacts(ws.datasets.find((d) => d.id === w.about)!).some((f) => f.email >= 0.5);
}
