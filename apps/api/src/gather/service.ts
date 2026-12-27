/**
 * ADR 0146, 0147 — getting what is missing from people. What is asked is seen before anybody is asked: who lacks what, the page as they will
 * see it, and the letter. Letters and reminders are a whole job of the one engine and leave after a person's yes; whoever has given everything
 * leaves the line. Answers go into the list; what is odd, or would change what stands there, waits for somebody here.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  checkAnswer,
  checkAsks,
  complete,
  countOf,
  daysBetween,
  dayWords,
  GATHER_LIMITS,
  isGap,
  leftWords,
  letterTo,
  nameOf,
  offersFor,
  orderOf,
  LEFT_COLUMN,
  PAGE_COLUMN,
  peopleOf,
  plusDays,
  restsOn,
  standing,
  stateOf,
  tallyOf,
  toLook,
  twiceIn,
  type Ask,
  type Count,
  type Person,
  type PieceState,
  type RowHere,
  type Standing,
  type Tally,
} from '@xo/gather';
import { columnFacts, emailColumn, numberIn, type PlanWorkspace } from '@xo/understanding';
import { columnsOf, condWords, personColumn, topWords, type ColumnChoice, type Cond, type Message, type Want } from '@xo/ways';
import { keyColumn, type Plan, type Stop } from '@xo/whole-job';
import { workspaceMeans } from '../capabilities/means.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { backOnTheLine, beginWhole, endWhole, getWhole, goOnWith, worldWith } from '../whole-jobs/service.js';
import { lineShown } from '../whole-jobs/look.js';
import { nowIn, print, seen, seeRows } from '../whole-jobs/rows.js';
import { newcomer, put } from './answer.js';
import { fillIn } from './fill.js';
import { documentOf, endPage, stepPage } from './page.js';
import {
  allGatherings,
  ANYBODY,
  changeGathering,
  changePerson,
  gatherKey,
  getGathering,
  KEPT,
  newGatherId,
  newSecret,
  pathFor,
  publicApi,
  state,
  type Gathering,
} from './store.js';

const refuse = (m: string, reason: string, context: Readonly<Record<string, unknown>> = {}): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason, ...context } });
};
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

/** What is asked, as it is said, changed on the card, and started. */
export interface GatherPlan {
  readonly mode: 'list' | 'open';
  readonly name: string;
  readonly about?: string;
  readonly where: readonly Cond[];
  readonly top?: Want['top'];
  readonly asks: readonly Ask[];
  readonly until?: string;
  readonly again?: number;
  readonly purpose?: string;
  readonly check?: true;
}
export interface GatherDraft {
  readonly asked: string;
  readonly plan: GatherPlan;
  readonly list?: { readonly id: string; readonly name: string; readonly rows: number };
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure?: true;
  readonly columns: readonly ColumnChoice[];
  readonly who: string;
  /** How many the words mean, how many of them lack something, and how many of those have an address. */
  readonly meant: number;
  readonly people: readonly { readonly id: string; readonly label: string; readonly missing: number; readonly mail: boolean }[];
  readonly count: number;
  readonly more: number;
  /** For each thing: how many lack it. */
  readonly lack: Readonly<Record<string, number>>;
  readonly offers: readonly Ask[];
  readonly refused: readonly string[];
  readonly doubts: readonly string[];
  /** The page of the first of them, a document for each thing and one for the end. */
  readonly pages: readonly string[];
  /** The letters with their fields, and the row of the first of them to fill these from. */
  readonly letters?: {
    readonly first: Message;
    readonly remind?: Message;
    readonly headers: readonly string[];
    readonly row: readonly string[];
    readonly like: string;
  };
  readonly remind?: { readonly days: number; readonly most: number };
  readonly canMail: boolean;
  /** Nobody said where this instance stands on the internet: a letter cannot name the page. */
  readonly noPlace?: true;
  readonly cannot?: string;
}
const EMPTY_PLAN = (p: GatherPlan): Plan => ({
  name: p.name,
  about: p.about!,
  where: p.where,
  ...(p.top !== undefined ? { top: p.top } : {}),
  start: { kind: 'now' },
  stops: [{ id: 's1', when: { kind: 'then' }, who: 'all', do: 'tell', to: [] }],
});
interface Of {
  readonly rows: readonly RowHere[];
  readonly people: readonly Person[];
  readonly mail?: string;
  readonly key?: string;
  readonly total: number;
}
async function peopleFor(p: GatherPlan, ws: PlanWorkspace, day: string): Promise<Of | { readonly cannot: string }> {
  const d = ws.datasets.find((x) => x.id === p.about);
  if (d === undefined) return { cannot: 'the list is not here any more' };
  const facts = columnFacts(d);
  const s = await seeRows(EMPTY_PLAN(p), ws, day);
  if (!seen(s)) return { cannot: s.blind };
  const mail = emailColumn(facts)?.header;
  const rows = [...s.rows.values()]
    .filter((r) => r.fits)
    .map((r): RowHere => ({ row: r.row, label: s.labels.get(r.row) ?? '', values: s.items.get(r.row)?.[0] ?? {} }));
  const people = peopleOf(rows, p.asks, { today: day, ...(mail !== undefined ? { email: mail } : {}), idOf: (r) => `p${print(r[0]!)}` });
  return {
    rows,
    people,
    total: s.rows.size,
    ...(mail !== undefined ? { mail } : {}),
    ...(keyColumn(d) !== undefined ? { key: keyColumn(d)!.header } : {}),
  };
}
/** When somebody is reminded: halfway to the day at the latest, a week at most, and three times. */
export function remindPlan(
  p: Pick<GatherPlan, 'until' | 'again'>,
  today: string,
): { readonly days: number; readonly most: number } | undefined {
  const left = p.until === undefined ? undefined : daysBetween(today, p.until);
  if (left !== undefined && left < 2) return undefined;
  const days = Math.max(
    1,
    Math.min(p.again ?? (left === undefined ? 4 : Math.min(7, Math.round(left / 2))), left === undefined ? 60 : left - 1),
  );
  const most = left === undefined ? 3 : Math.max(1, Math.min(3, Math.floor((left - 1) / days)));
  return { days, most };
}
const senderOf = (c: Where): string => (c.workspace.name ?? '').trim() || 'We';
function lettersFor(c: Where, p: GatherPlan, ws: PlanWorkspace): { first: Message; remind: Message } {
  const d = ws.datasets.find((x) => x.id === p.about);
  const name = d === undefined ? undefined : personColumn(columnFacts(d));
  const base = {
    asks: p.asks,
    sender: senderOf(c),
    ...(name !== undefined ? { hello: `Hello {${name}|there},` } : {}),
    ...(p.until !== undefined ? { until: p.until } : {}),
    ...(p.purpose !== undefined ? { purpose: p.purpose } : {}),
    ...(p.asks.every((a) => a.check === true) ? { check: true } : {}),
  };
  return { first: letterTo(base), remind: letterTo({ ...base, again: true }) };
}
const shell = (c: Where, p: GatherPlan, day: string, people: readonly Person[]): Gathering => ({
  schema: 'xo.gathering.v1',
  gatherId: 'ga_00000000000000000000',
  name: p.name,
  asked: '',
  by: '',
  at: `${day}T00:00:00.000Z`,
  timezone: 'UTC',
  mode: p.mode,
  where: [],
  asks: p.asks,
  ...(p.until !== undefined ? { until: p.until } : {}),
  ...(p.purpose !== undefined ? { purpose: p.purpose } : {}),
  sender: senderOf(c),
  usual: {},
  order: {},
  secret: '',
  people,
  how: 'mail',
  closes: closesOn(p, day),
  fill: true,
});
const closesOn = (p: Pick<GatherPlan, 'until'>, day: string): string =>
  plusDays(p.until !== undefined && p.until > day ? p.until : plusDays(day, 30), KEPT.daysAfter);
/** Made-up answers for the page as it is shown before it goes: they say what kind of thing goes there. */
const LIKE: Readonly<Record<string, string>> = {
  number: '4',
  date: '2027-03-14',
  time: '14:30',
  yes_no: 'Yes',
  email: 'name@example.com',
  phone: '07700 900123',
};
/** The page of one of them, each thing in turn, with the ring closing. */
function pagesOf(g: Gathering, p: Person): string[] {
  let q: Person = p;
  const out: string[] = [];
  for (const [i, x] of p.pieces.slice(0, 8).entries()) {
    const a = g.asks.find((y) => y.id === x.ask)!;
    const s = stepPage({
      g,
      // whoever comes by the open link is nobody yet on the first page
      ...(g.mode === 'open' && i === 0 ? {} : { person: q }),
      piece: x,
      pieces: p.pieces,
      ...(g.mode === 'list' ? { later: true } : {}),
    });
    out.push(documentOf(s.title, s.body));
    q = {
      ...q,
      answers: {
        ...q.answers,
        [x.id]:
          a.kind === 'file'
            ? { at: '', files: [{ sourceId: '', name: 'photo.jpg' }] }
            : { at: '', value: x.had ?? a.choices?.[0] ?? LIKE[a.kind] ?? 'Their answer' },
      },
    };
  }
  const e = endPage(g, q, 'done');
  return [...out, documentOf(e.title, e.body)];
}

export async function lookAt(
  c: Where,
  by: string,
  ws: PlanWorkspace,
  p: GatherPlan,
  o: {
    readonly asked: string;
    readonly timezone: string;
    readonly refused?: readonly string[];
    readonly doubts?: readonly string[];
    readonly lists?: readonly string[];
    readonly now?: Date;
  },
): Promise<GatherDraft> {
  const { day } = nowIn(o.timezone, o.now ?? new Date());
  const base = {
    asked: o.asked,
    plan: p,
    refused: o.refused ?? [],
    doubts: o.doubts ?? [],
    ...(publicApi(c.env) === undefined && !isSandbox(c.workspace) ? { noPlace: true as const } : {}),
  };
  const canMail = isSandbox(c.workspace) || (await workspaceMeans(c, by)).mailSending !== undefined;
  if (p.mode === 'open') {
    const g = shell(c, p, day, []);
    const some = { ...newcomer(g, 'p00000000'), label: '' };
    return {
      ...base,
      lists: [],
      columns: [],
      who: 'anybody with the link',
      meant: 0,
      people: [],
      count: 0,
      more: 0,
      lack: {},
      offers: offersFor(p.asks),
      pages: p.asks.length === 0 ? [] : pagesOf(g, some),
      canMail,
    };
  }
  const d = ws.datasets.find((x) => x.id === p.about);
  const lists = (
    o.lists !== undefined && o.lists.length > 0 ? ws.datasets.filter((x) => o.lists!.includes(x.id)) : ws.datasets.slice(0, 40)
  ).map((x) => ({ id: x.id, name: x.label }));
  const unsure = o.lists !== undefined && o.lists.length > 1 ? { unsure: true as const } : {};
  const of = await peopleFor(p, ws, day);
  const none = {
    ...base,
    lists,
    ...unsure,
    ...(d !== undefined ? { list: { id: d.id, name: d.label, rows: 0 } } : {}),
    columns: d === undefined ? [] : columnsOf(d),
    who: 'everybody',
    meant: 0,
    people: [],
    count: 0,
    more: 0,
    lack: {},
    offers: [],
    pages: [],
    canMail,
  };
  if ('cannot' in of) return { ...none, cannot: of.cannot };
  const lack = Object.fromEntries(p.asks.map((a) => [a.id, of.people.filter((x) => x.pieces.some((y) => y.ask === a.id)).length]));
  // the one whose page says the most stands for all of them
  const like = [...of.people].sort(
    (a, b) => b.pieces.length - a.pieces.length || Number(b.email !== undefined) - Number(a.email !== undefined),
  )[0];
  const letters = lettersFor(c, p, ws);
  const remind = remindPlan(p, day);
  const values = like === undefined ? undefined : of.rows.find((r) => r.row === like.rows[0])?.values;
  const headers = [...Object.keys(values ?? {}), PAGE_COLUMN, LEFT_COLUMN];
  const row = [
    ...Object.values(values ?? {}),
    `${(publicApi(c.env) ?? '').replace(/^https?:\/\//, '')}/asked/…`,
    like === undefined ? '' : leftWords(like, p.asks, { named: p.check === true }),
  ];
  return {
    ...none,
    ...(d !== undefined ? { list: { id: d.id, name: d.label, rows: of.total } } : {}),
    who: [...p.where.map(condWords), ...(p.top !== undefined ? [topWords(p.top)] : [])].join(', ') || 'everybody on it',
    meant: of.rows.length,
    people: of.people.slice(0, 200).map((x) => ({ id: x.id, label: x.label, missing: x.pieces.length, mail: x.email !== undefined })),
    count: of.people.length,
    more: Math.max(0, of.people.length - 200),
    lack,
    offers: offersFor(p.asks, d),
    pages: like === undefined ? [] : pagesOf(shell(c, p, day, of.people), like),
    ...(like !== undefined
      ? { letters: { first: letters.first, ...(remind !== undefined ? { remind: letters.remind } : {}), headers, row, like: like.label } }
      : {}),
    ...(remind !== undefined ? { remind } : {}),
    ...(of.key === undefined
      ? { cannot: 'no column of the list tells one row from another; a number of its own or an email address would' }
      : {}),
  };
}

export interface BeginGather {
  readonly plan: GatherPlan;
  readonly asked: string;
  readonly timezone: string;
  readonly how: 'mail' | 'links';
  readonly sendFrom?: string;
  /** The letters as a person changed them on the card. */
  readonly letters?: { readonly first?: Message; readonly remind?: Message };
}
export async function beginGathering(c: Where, by: string, i: BeginGather, now = new Date()): Promise<Gathering> {
  const { plan: p } = i;
  const wrong = checkAsks(p.asks);
  if (wrong !== undefined) return refuse(`This needs ${wrong}.`, 'asks');
  if ((await allGatherings(c)).filter((g) => g.ended === undefined).length >= KEPT.gatherings)
    return refuse(`Up to ${KEPT.gatherings} of these go at once; end one first.`, 'too_many');
  const { day } = nowIn(i.timezone, now);
  if (p.until !== undefined && (p.until < day || daysBetween(day, p.until) > GATHER_LIMITS.days))
    return refuse(`The day is from today to ${GATHER_LIMITS.days} days from now.`, 'until');
  const gatherId = newGatherId();
  const base = {
    schema: 'xo.gathering.v1' as const,
    gatherId,
    name: p.name.slice(0, 80),
    asked: i.asked.slice(0, 1200),
    by,
    at: now.toISOString(),
    timezone: i.timezone,
    mode: p.mode,
    where: p.where,
    ...(p.top !== undefined ? { top: p.top } : {}),
    asks: p.asks,
    ...(p.until !== undefined ? { until: p.until } : {}),
    ...(p.again !== undefined ? { again: p.again } : {}),
    ...(p.purpose !== undefined ? { purpose: p.purpose } : {}),
    ...(p.check === true ? { check: true as const } : {}),
    sender: senderOf(c),
    secret: newSecret(),
    closes: closesOn(p, day),
    fill: true,
  };
  const save = async (g: Gathering) => {
    await updateDoc<Gathering>(state(c), c.workspace.workspaceId, gatherKey(g.gatherId), () => g);
    return g;
  };
  if (p.mode === 'open') return save({ ...base, usual: {}, order: {}, people: [], how: 'links' });
  const ws = await worldWith(c, by);
  const d = ws.datasets.find((x) => x.id === p.about);
  const of = await peopleFor(p, ws, day);
  if ('cannot' in of || d === undefined)
    return refuse(`XO cannot start it: ${'cannot' in of ? of.cannot : 'the list is not here any more'}.`, 'not_here');
  if (of.key === undefined)
    return refuse(
      'No column of the list tells one row from another: a number of its own, or an email address. Add one, and it can start.',
      'no_key',
    );
  if (of.people.length === 0) return refuse('Nobody lacks any of this: the list has it for everybody you mean.', 'nobody');
  if (of.people.length > GATHER_LIMITS.people)
    return refuse(`That is ${n(of.people.length, 'person', 'people')}. Up to ${GATHER_LIMITS.people} can be asked at once.`, 'too_many');
  for (const m of [i.letters?.first, i.letters?.remind])
    if (m !== undefined && !m.body.includes(`{${PAGE_COLUMN}}`))
      return refuse(`The letter has to hold {${PAGE_COLUMN}}: that is how they get to it.`, 'letter');
  if (i.how === 'mail') {
    if (publicApi(c.env) === undefined && !isSandbox(c.workspace))
      return refuse(
        'A letter has to name the page, and nobody has said where this XO stands on the internet. Take the links and send them yourself, or ask whoever runs it to set its public address.',
        'no_place',
      );
    if (!of.people.some((x) => x.email !== undefined))
      return refuse('Nobody of them has an email address in the list. Take the links and send them yourself.', 'no_address');
  }
  const facts = columnFacts(d);
  const column = (a: Ask) =>
    a.column === undefined ? [] : (d.values[facts.find((f) => f.header === a.column)?.key ?? ''] ?? []).map((v) => v.value);
  const usual: Record<string, readonly number[]> = {};
  const order: Record<string, 'dmy' | 'mdy'> = {};
  for (const a of p.asks) {
    if (a.kind === 'number') {
      const all = column(a)
        .map(numberIn)
        .filter((x): x is number => x !== undefined)
        .sort((x, y) => x - y);
      if (all.length >= 5)
        usual[a.id] = Array.from(
          { length: Math.min(all.length, 21) },
          (_x, k, m = Math.min(all.length, 21)) => all[Math.round((k * (all.length - 1)) / (m - 1))]!,
        );
    }
    if (a.kind === 'date') order[a.id] = orderOf(column(a));
  }
  const g = await save({
    ...base,
    about: d.id,
    list: d.label,
    key: of.key,
    ...(of.mail !== undefined ? { mail: of.mail } : {}),
    usual,
    order,
    people: of.people,
    how: i.how,
  });
  if (i.how === 'links') return g;
  const letters = lettersFor(c, p, ws);
  const remind = remindPlan(p, day);
  const stops: Stop[] = [
    { id: 's1', when: { kind: 'then' }, who: 'open', do: 'write', letter: 'first', message: i.letters?.first ?? letters.first },
    ...(remind !== undefined
      ? [
          {
            id: 's2',
            when: { kind: 'after' as const, days: remind.days },
            who: 'open' as const,
            do: 'write' as const,
            letter: 'remind' as const,
            message: i.letters?.remind ?? letters.remind,
            ...(remind.most > 1 ? { again: { days: remind.days, most: remind.most } } : {}),
          },
        ]
      : []),
    {
      id: 's3',
      when: p.until !== undefined && p.until > day ? { kind: 'date', day: p.until } : { kind: 'after', days: remind?.days ?? 3 },
      who: 'open',
      do: 'tell',
      to: [by],
    },
  ];
  try {
    const did = await beginWhole(
      c,
      by,
      {
        plan: {
          name: g.name,
          about: d.id,
          where: p.where,
          ...(p.top !== undefined ? { top: p.top } : {}),
          start: { kind: 'now' },
          gather: gatherId,
          stops,
        },
        asked: g.asked,
        timezone: i.timezone,
        ...(i.sendFrom !== undefined ? { sendFrom: i.sendFrom } : {}),
      },
      now,
    );
    return await changeGathering(c, gatherId, (x) => ({ ...x, jobId: did.job.jobId }));
  } catch (e) {
    // nobody was asked: nothing is left behind that says otherwise
    await state(c).delete(gatherKey(gatherId));
    throw e;
  }
}

// ---- while it goes ---------------------------------------------------------------------------------------------------------------------

export interface PieceShown {
  readonly id: string;
  readonly ask: string;
  readonly of?: string;
  readonly state: PieceState;
  readonly value?: string;
  readonly files?: readonly { readonly sourceId: string; readonly name: string }[];
  readonly had?: string;
  readonly look?: string;
  readonly cannot?: string;
  /** Somebody here has yet to look at it. */
  readonly check?: true;
  readonly read?: true;
  readonly at?: string;
}
export interface PersonNow {
  readonly id: string;
  readonly label: string;
  readonly mail: boolean;
  readonly standing: Standing;
  readonly pieces: readonly PieceShown[];
  readonly later?: string;
  readonly off?: { readonly at: string; readonly note?: string; readonly here: boolean };
  /** The way to their page, for whoever may ask people. */
  readonly path?: string;
}
export interface GatherLine {
  readonly gatherId: string;
  readonly name: string;
  readonly at: string;
  readonly by: string;
  readonly mode: 'list' | 'open';
  readonly count: Count;
  readonly until?: string;
  readonly closes: string;
  readonly over: boolean;
  /** Done since whoever asked last looked. */
  readonly fresh: number;
  /** Letters that wait for a yes. */
  readonly waits: number;
}
export interface GatherNow extends GatherLine {
  readonly asked: string;
  readonly asks: readonly Ask[];
  readonly people: readonly PersonNow[];
  readonly more: number;
  /** What they said, taken together. */
  readonly tally: readonly Tally[];
  /** On the open page: how many came more than once, by their address or number. */
  readonly twice?: number;
  readonly how: 'mail' | 'links';
  readonly list?: string;
  readonly fills: boolean;
  readonly filled?: { readonly at: string; readonly cells: number };
  readonly place: string | null;
  /** The page anybody may open. */
  readonly path?: string;
  readonly job?: {
    readonly jobId: string;
    readonly letters: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly next?: { readonly day: string; readonly count: number };
    readonly held?: string;
    readonly over: boolean;
  };
}
const lookCount = (g: Gathering): number => g.people.filter((p) => p.off !== undefined && p.off.by === undefined).length;
export function lineOf(g: Gathering, waits: number, today: string): GatherLine {
  const count = countOf(g.people, g.asks);
  const done = count.done + count.off;
  return {
    gatherId: g.gatherId,
    name: g.name,
    at: g.at,
    by: g.by,
    mode: g.mode,
    count: { ...count, look: count.look + lookCount(g) },
    ...(g.until !== undefined ? { until: g.until } : {}),
    closes: g.closes,
    over: g.ended !== undefined || g.closes < today,
    fresh: Math.max(0, (g.mode === 'open' ? done : count.done) - (g.seen?.done ?? 0)),
    waits,
  };
}
const jobOf = async (c: Where, g: Gathering, me: string) => {
  if (g.jobId === undefined) return undefined;
  const j = await getWhole(c, g.jobId).catch(() => undefined);
  return j === undefined ? undefined : lineShown(j, me, (x) => x);
};
export async function listGatherings(c: Where, me: string, now = new Date()): Promise<GatherLine[]> {
  const today = now.toISOString().slice(0, 10);
  return Promise.all(
    (await allGatherings(c)).map(async (g) => {
      const l = g.ended !== undefined ? undefined : await jobOf(c, g, me);
      return lineOf(
        g,
        (l?.stops ?? []).reduce((k, s) => k + s.waits.reduce((a, w) => a + w.count, 0), 0),
        today,
      );
    }),
  );
}
export async function showGathering(
  c: Where,
  g: Gathering,
  me: string,
  o: { readonly links: boolean; readonly now?: Date },
): Promise<GatherNow> {
  const today = (o.now ?? new Date()).toISOString().slice(0, 10);
  const l = await jobOf(c, g, me);
  const letters = (l?.stops ?? []).flatMap((s) => s.waits);
  const line = lineOf(
    g,
    letters.reduce((k, w) => k + w.count, 0),
    today,
  );
  const all = g.mode === 'open' ? [...g.people].filter((p) => Object.keys(p.answers).length > 0).reverse() : g.people;
  const links = o.links && !line.over;
  const twice = g.mode === 'open' ? twiceIn(all, g.asks) : 0;
  return {
    ...line,
    asked: g.asked,
    asks: g.asks,
    people: all.slice(0, GATHER_LIMITS.people).map((p): PersonNow => ({
      id: p.id,
      label: p.label === '' ? 'Somebody' : p.label,
      mail: p.email !== undefined,
      standing: standing(p),
      pieces: p.pieces.map((x): PieceShown => {
        const y = p.answers[x.id];
        return {
          id: x.id,
          ask: x.ask,
          ...(x.of !== undefined ? { of: x.of } : {}),
          state: stateOf(p, x.id),
          ...(y?.value !== undefined
            ? {
                value:
                  g.asks.find((a) => a.id === x.ask)?.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(y.value) ? dayWords(y.value) : y.value,
              }
            : {}),
          ...(y?.files !== undefined ? { files: y.files } : {}),
          ...(x.had !== undefined && !isGap(x.had) ? { had: x.had } : {}),
          ...(y?.look !== undefined && y.by === undefined ? { look: y.look } : {}),
          ...(y?.cannot !== undefined ? { cannot: y.cannot } : {}),
          ...(toLook(p, x.id, g.asks) ? { check: true as const } : {}),
          ...(y?.read === true ? { read: true as const } : {}),
          ...(y !== undefined ? { at: y.at } : {}),
        };
      }),
      ...(p.later !== undefined ? { later: p.later } : {}),
      ...(p.off !== undefined
        ? { off: { at: p.off.at, ...(p.off.note !== undefined ? { note: p.off.note } : {}), here: p.off.by !== undefined } }
        : {}),
      ...(links ? { path: pathFor(c, g, p.id) } : {}),
    })),
    more: Math.max(0, all.length - GATHER_LIMITS.people),
    tally: tallyOf(g.people, g.asks),
    ...(twice > 0 ? { twice } : {}),
    how: g.how,
    ...(g.list !== undefined ? { list: g.list } : {}),
    fills: g.fill,
    ...(g.filled !== undefined ? { filled: { at: g.filled.at, cells: g.filled.cells } } : {}),
    place: publicApi(c.env) ?? null,
    ...(g.mode === 'open' && links ? { path: pathFor(c, g, ANYBODY) } : {}),
    ...(l !== undefined
      ? {
          job: {
            jobId: l.jobId,
            letters,
            ...(l.next !== undefined && l.next.stop !== 's3' ? { next: { day: l.next.day, count: l.next.count } } : {}),
            ...(l.held !== undefined ? { held: l.held } : {}),
            over: l.state === 'finished',
          },
        }
      : {}),
  };
}

const theirs = (g: Gathering, person: string): Person => {
  const p = g.people.find((x) => x.id === person);
  if (p === undefined) throw new NotFoundError('nobody like that is asked');
  return p;
};
const isPiece = (p: Person, piece: string) => {
  if (!p.pieces.some((x) => x.id === piece)) throw new NotFoundError('nothing like that is asked of them');
};
/** Somebody here has looked at it, and it is right. */
export async function sayRight(c: Where, id: string, by: string, person: string, piece: string | undefined): Promise<Gathering> {
  const g = await getGathering(c, id);
  const p = theirs(g, person);
  if (piece !== undefined) isPiece(p, piece);
  const mine =
    piece === undefined
      ? []
      : [
          piece,
          ...restsOn(p, piece, g.asks)
            .filter((y) => p.answers[y.id]?.cannot !== undefined)
            .map((y) => y.id),
        ];
  return changeGathering(c, id, (x) =>
    changePerson(x, person, (q) => ({
      ...q,
      answers: Object.fromEntries(
        Object.entries(q.answers).map(([k, y]) => [
          k,
          (piece === undefined || mine.includes(k)) && (y.look !== undefined || y.cannot !== undefined) && y.by === undefined
            ? { ...y, by }
            : y,
        ]),
      ),
      ...(q.off !== undefined && piece === undefined ? { off: { ...q.off, by } } : {}),
    })),
  );
}
/** Why something is asked for once more, said to the one who gave it, where XO itself had found something odd. */
function whyAgain(look: string | undefined): string {
  if (look === undefined) return '';
  const over = /^(?:Over since|It seems to have ended on) (.+)$/.exec(look);
  if (over !== null) return `The one you sent ended on ${/^\d{4}-/.test(over[1]!) ? dayWords(over[1]!) : over[1]!}.`;
  return / does not stand on it$/.test(look) ? 'Your name does not stand on the one you sent.' : '';
}
/**
 * It is asked for once more: the answer is gone, and they see why. The last day of a paper that has run out is not asked for by itself: what
 * is wanted then is a newer paper. Whoever was done comes back, and may be written to from the next day on.
 */
export async function askAgain(c: Where, id: string, person: string, piece: string, why: string, now = new Date()): Promise<Gathering> {
  const g = await getGathering(c, id);
  const p = theirs(g, person);
  isPiece(p, piece);
  const said = why.replace(/\s+/g, ' ').trim().slice(0, 200) || whyAgain(p.answers[piece]?.look);
  const paper = p.pieces.find((y) => p.answers[y.id]?.files !== undefined && restsOn(p, y.id, g.asks).some((z) => z.id === piece));
  const what = paper !== undefined && p.answers[piece]?.look !== undefined ? paper.id : piece;
  const next = await changeGathering(c, id, (x) =>
    changePerson(x, person, (q) => {
      const gone = q.answers[what];
      if (gone === undefined) return q;
      // with the paper goes what was said about it: the next one has its own
      const on = [what, ...restsOn(q, what, g.asks).map((y) => y.id)];
      const { done: _d, ...rest } = q;
      const was = Object.fromEntries(
        on.flatMap((k) => {
          const a = q.answers[k];
          return a === undefined ? [] : [[k, [...(a.before ?? []), ...(a.value !== undefined ? [a.value] : [])].slice(-6)]];
        }),
      );
      return {
        ...rest,
        answers: Object.fromEntries(Object.entries(q.answers).filter(([k]) => !on.includes(k))),
        reads: Object.fromEntries(Object.entries(q.reads ?? {}).filter(([k]) => !on.includes(k))),
        was: { ...q.was, ...was },
        again: { ...q.again, [what]: said },
        nudge: plusDays(now.toISOString().slice(0, 10), 1),
      };
    }),
  );
  if (g.jobId !== undefined) await backOnTheLine(c, g.jobId, p.rows).catch(() => undefined);
  return next;
}
/** They said it on the phone: somebody here types it in. */
export async function typeIn(
  c: Where,
  id: string,
  by: string,
  person: string,
  piece: string,
  value: string,
  now = new Date(),
): Promise<Gathering> {
  const g = await getGathering(c, id);
  const p = theirs(g, person);
  isPiece(p, piece);
  const a = g.asks.find((x) => x.id === p.pieces.find((y) => y.id === piece)!.ask)!;
  if (a.kind === 'file') return refuse('A file is sent on their page: open it with their link, and add it there.', 'file');
  const x = checkAnswer(a, value, {
    today: now.toISOString().slice(0, 10),
    sure: true,
    ...(g.order[a.id] !== undefined ? { order: g.order[a.id]! } : {}),
  });
  if (!x.ok) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'problem' in x ? x.problem : 'that cannot be taken');
  await put(c, g, person, piece, { value: x.value, by }, { now });
  return getGathering(c, id);
}
/** They need nothing more from us, or they do after all. */
export async function takeOffLine(c: Where, id: string, by: string, person: string, off: boolean, now = new Date()): Promise<Gathering> {
  const g = await getGathering(c, id);
  const p = theirs(g, person);
  const next = await changeGathering(c, id, (x) =>
    changePerson(x, person, (q) => {
      const { off: _o, nudge: _n, ...rest } = q;
      return off
        ? { ...rest, off: { at: now.toISOString(), by } }
        : { ...rest, ...(complete(rest) ? {} : { nudge: plusDays(now.toISOString().slice(0, 10), 1) }) };
    }),
  );
  if (!off && g.jobId !== undefined) await backOnTheLine(c, g.jobId, p.rows).catch(() => undefined);
  return next;
}
export const newLinks = (c: Where, id: string): Promise<Gathering> => changeGathering(c, id, (x) => ({ ...x, secret: newSecret() }));
export const setFill = (c: Where, id: string, on: boolean): Promise<Gathering> => changeGathering(c, id, (x) => ({ ...x, fill: on }));
export async function endGathering(c: Where, id: string, now = new Date()): Promise<Gathering> {
  const g = await getGathering(c, id);
  if (g.jobId !== undefined) await endWhole(c, g.jobId, now).catch(() => undefined);
  return changeGathering(c, id, (x) => ({ ...x, ended: x.ended ?? now.toISOString() }));
}
export const lookedAt = (c: Where, id: string, now = new Date()): Promise<Gathering> =>
  changeGathering(c, id, (x) => {
    const count = countOf(x.people, x.asks);
    return { ...x, seen: { at: now.toISOString(), done: count.done } };
  });
/** Answers into the list, and the line goes on: now, and not at the next round of the clock. */
export async function settle(c: Where, id: string, now = new Date()): Promise<Gathering> {
  const g = await getGathering(c, id);
  const next = await fillIn(c, g, () => worldWith(c, g.by), now);
  if (g.jobId !== undefined && g.ended === undefined) await goOnWith(c, g.jobId, { now }).catch(() => undefined);
  return next;
}
/** What somebody who asked has not seen: odd answers, and that everybody is done. */
export async function gatheredFor(c: Where, me: string, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  return (await allGatherings(c)).flatMap((g) => {
    if (g.by !== me) return [];
    const l = lineOf(g, 0, today);
    const all = l.count.people > 0 && l.count.done + l.count.off === l.count.people;
    // a page anybody may open is never done: what is new on it is news
    const news = l.count.look > 0 || (l.fresh > 0 && (all || g.mode === 'open'));
    return news
      ? [
          {
            gatherId: g.gatherId,
            name: g.name,
            look: l.count.look,
            done: l.count.done,
            of: l.count.people - l.count.off,
            fresh: l.fresh,
            ...(g.mode === 'open' ? { open: true as const } : {}),
          },
        ]
      : [];
  });
}
/** People who gave everything, each once: a finished piece of work. */
export const gatheredFrom = async (c: Where): Promise<readonly { readonly at: string }[]> =>
  (await allGatherings(c)).flatMap((g) =>
    g.people.flatMap((p) =>
      p.off === undefined && complete(p) && p.done !== undefined && Object.values(p.answers).some((a) => a.cannot === undefined)
        ? [{ at: p.done }]
        : [],
    ),
  );
export { nameOf };
