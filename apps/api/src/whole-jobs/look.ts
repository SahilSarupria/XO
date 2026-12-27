/** ADR 0142 — what a person sees before a job starts, and while it goes: its line, how many are where, the letters, and what is missing. */
import { bindPlan, labelColumn, columnFacts, type PlanWorkspace } from '@xo/understanding';
import { columnsOf, condWords, proposalOf, topWords, type ColumnChoice, type Cond, type Message } from '@xo/ways';
import {
  comingOf,
  doneWords,
  ends,
  keyColumn,
  letterFor,
  nameFor,
  offersFor,
  openFrom,
  openOf,
  openWords,
  readPlan,
  startWords,
  titleOf,
  wantOf,
  whenWordsOf,
  type Account,
  type End,
  type Missed,
  type Offer,
  type Plan,
  type Stop,
} from '@xo/whole-job';
import type { Picture } from '@xo/pictures';
import { workspaceMeans } from '../capabilities/means.js';
import { daysOurWay } from '../drafts/writing.js';
import { planMembers } from '../goals/members.js';
import { isSandbox } from '../sandbox/sandbox.js';
import { workOut } from '../list-jobs/service.js';
import type { Where } from '../ways/service.js';
import { accountWith, addedBefore, allWhole, figureOf, tidied, type KeptRound, type News, type WholeJob } from './service.js';
import { besideOf } from './beside.js';
import { nowIn, reachOf, seen, seeRows } from './rows.js';

export interface StopShown {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly do: Stop['do'];
  readonly who: Stop['who'];
  /** How many it is for today: as many as that at most, where some will be done by then. */
  readonly count: number;
  readonly only?: readonly string[];
  readonly letter?: {
    readonly message: Message;
    readonly reaches: number;
    readonly noAddress: number;
    readonly first?: { readonly headers: readonly string[]; readonly row: readonly string[] };
  };
  readonly again?: { readonly days: number; readonly most: number };
  readonly ask?: string;
  /** The figures as they are today. */
  readonly picture?: Picture;
  readonly to?: readonly string[];
  readonly note?: string;
  /** Words XO did not understand, on the step they were said for. */
  readonly doubts: readonly string[];
  /** The list as it would be put right: how much changes, and what is asked first. */
  readonly tidy?: { readonly jobId: string; readonly cells: number; readonly out: number; readonly asks: number };
}
export interface WholeShown {
  readonly asked: string;
  readonly plan: Plan;
  readonly name: string;
  readonly list?: { readonly id: string; readonly name: string; readonly rows: number };
  /** Lists that fit as well, or all there are. */
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure?: true;
  readonly columns: readonly ColumnChoice[];
  readonly where: readonly string[];
  /** Who it is for, in the fewest words. */
  readonly who?: string;
  readonly start: string;
  readonly count: number;
  /** Some of them by name, so that a person sees at once whether these are the right ones. */
  readonly names: readonly string[];
  readonly open?: string;
  readonly done?: string;
  readonly stops: readonly StopShown[];
  readonly offers: readonly Omit<Offer, 'plan'>[] & readonly Offer[];
  /** People named who are not in this workspace. */
  readonly unknown: readonly string[];
  readonly writes: boolean;
  /** Nothing can be sent before a mailbox is connected. */
  readonly noMail?: true;
  readonly cannot?: string;
  readonly byModel?: true;
}
const names = (people: readonly { readonly id: string; readonly name?: string; readonly me?: boolean }[], me: string) => (id: string) =>
  id === me
    ? 'you'
    : (people.find((p) => p.id === id)?.name?.split(/\s+/)[0] ?? people.find((p) => p.id === id)?.id ?? 'somebody who left');

export async function showPlan(
  c: Where,
  by: string,
  ws: PlanWorkspace,
  p: Plan,
  o: {
    readonly asked: string;
    readonly timezone: string;
    readonly doubts?: Readonly<Record<string, readonly string[]>>;
    readonly unknown?: readonly string[];
    readonly lists?: readonly string[];
    readonly byModel?: true;
    readonly now?: Date;
  },
): Promise<WholeShown> {
  const now = o.now ?? new Date();
  const { day } = nowIn(o.timezone, now);
  const d = ws.datasets.find((x) => x.id === p.about);
  const s = await seeRows(p, ws, day);
  const people = await planMembers(c.workspace, by);
  const called = names(people, by);
  const fits = seen(s) ? [...s.rows.values()].filter((r) => r.fits) : [];
  const facts = d === undefined ? [] : columnFacts(d);
  const label = labelColumn(facts);
  const writes = p.stops.some((x) => x.do === 'write');
  let noAddress = 0;
  const stops: StopShown[] = [];
  for (const [i, x] of p.stops.entries()) {
    const mine = fits.filter((r) => !r.not.includes(x.id));
    const base = {
      id: x.id,
      title: titleOf(x, p, called),
      when: i > 0 && x.when.kind === 'then' ? 'Then' : whenWordsOf(x.when, p),
      do: x.do,
      who: x.who,
      count: p.about === undefined ? 0 : mine.length,
      ...(x.only !== undefined ? { only: x.only.map(condWords) } : {}),
      doubts: o.doubts?.[x.id] ?? [],
    };
    if (x.do === 'write' && d !== undefined) {
      const message = await daysOurWay(c, letterFor(p, x, ws, c.workspace.name)!);
      const b = await bindPlan(proposalOf({ ...wantOf(p, 'reach'), where: [...p.where, ...(x.only ?? [])] }, ws, { message }), ws, '', day);
      const batch = b.outcome === 'composed' ? b.batch : undefined;
      const none = (batch?.items ?? []).filter((it) => it.to.length === 0).length;
      if (i === p.stops.findIndex((y) => y.do === 'write')) noAddress = none;
      const at = batch?.messages[0]?.records[0];
      stops.push({
        ...base,
        letter: {
          message,
          reaches: batch?.messages.length ?? 0,
          noAddress: none,
          ...(batch !== undefined && at !== undefined
            ? { first: { headers: batch.headers, row: batch.headers.map((h) => batch.items[at]?.values[h] ?? '') } }
            : {}),
        },
        ...(x.again !== undefined ? { again: x.again } : {}),
      });
    } else if (x.do === 'tidy') {
      const l = await tidied(c, by, p, ws, now).catch(() => undefined);
      const w = l === undefined ? undefined : await workOut(c, l, now).catch(() => undefined);
      stops.push({
        ...base,
        ask: x.ask,
        ...(l !== undefined && w !== undefined
          ? {
              tidy: {
                jobId: l.jobId,
                cells: w.done.rows.reduce((k, r) => k + r.cells.filter((y) => y.was !== undefined).length, 0),
                out: w.on.rows.length - w.done.rows.length,
                asks: w.settled.questions.length,
              },
            }
          : {}),
      });
    } else if (x.do === 'figure') {
      const picture = await figureOf(c, x.ask, now);
      // figures XO cannot work out are said now, and not on the first Monday
      stops.push({ ...base, ask: x.ask, ...(picture !== undefined ? { picture } : { doubts: [...new Set([...base.doubts, x.ask])] }) });
    } else
      stops.push({
        ...base,
        ...(x.do === 'page' ? { ask: x.ask } : {}),
        ...(x.do === 'tell' ? { to: x.to.map(called), ...(x.note !== undefined ? { note: x.note } : {}) } : {}),
      });
  }
  const others = await allWhole(c);
  const alike =
    d === undefined
      ? 0
      : others.filter((j) => j.plan.about === p.about && j.name === p.name).reduce((k, j) => k + j.rounds.length + j.old.length, 0);
  const offers = offersFor(p, d, {
    me: by,
    noAddress,
    done: alike,
    ...(d !== undefined ? { before: await addedBefore(c, d.fingerprint.id) } : {}),
  }).map((x) =>
    x.id === 'every_month'
      ? {
          ...x,
          plan: { ...x.plan, start: { kind: 'every' as const, schedule: { every: 'month' as const, day: 1, timezone: o.timezone } } },
        }
      : x,
  );
  const canSend = !writes || isSandbox(c.workspace) || (await workspaceMeans(c, by)).mailSending !== undefined;
  const key = d === undefined ? undefined : keyColumn(d);
  return {
    asked: o.asked,
    plan: p,
    name: p.name,
    ...(d !== undefined ? { list: { id: d.id, name: d.label, rows: seen(s) ? s.rows.size : 0 } } : {}),
    lists: (o.lists !== undefined ? ws.datasets.filter((x) => o.lists!.includes(x.id)) : ws.datasets.slice(0, 40)).map((x) => ({
      id: x.id,
      name: x.label,
    })),
    ...(o.lists !== undefined && o.lists.length > 1 ? { unsure: true as const } : {}),
    columns: d === undefined ? [] : columnsOf(d),
    where: [...p.where.map(condWords), ...(p.top !== undefined ? [topWords(p.top)] : [])],
    ...(p.where.length > 0
      ? { who: ends(p) && JSON.stringify(p.where) === JSON.stringify(p.open) ? openWords(p) : p.where.map(condWords).join(', ') }
      : {}),
    start: startWords(p),
    count: fits.length,
    names: seen(s) && label !== undefined ? fits.slice(0, 6).map((r) => s.labels.get(r.row) ?? '') : [],
    ...(ends(p) ? { open: openWords(p), done: doneWords(p) } : {}),
    stops,
    offers,
    unknown: o.unknown ?? [],
    writes,
    ...(!canSend ? { noMail: true as const } : {}),
    ...(!seen(s)
      ? { cannot: s.blind }
      : writes && key === undefined
        ? { cannot: 'no column of the list tells one row from another; a number of its own or an email address would' }
        : {}),
    ...(o.byModel === true ? { byModel: true as const } : {}),
  };
}

/** A request with several steps as the card shows it, or nothing where it is no such request. */
export function planOf(asked: string, ws: PlanWorkspace, o: { readonly timezone: string; readonly about?: string; readonly now?: Date }) {
  const { day } = nowIn(o.timezone, o.now ?? new Date());
  return readPlan(asked, ws, { timezone: o.timezone, today: day, ...(o.about !== undefined ? { about: o.about } : {}) });
}
/** One email to everybody, seen through: who is left is reminded, and whoever asked is told who still is. */
export function seenThrough(p: Plan, ws: PlanWorkspace, by: string): Plan {
  const d = ws.datasets.find((x) => x.id === p.about);
  if (d === undefined) return p;
  const open = p.open ?? openOf(p.where, d);
  let q: Plan = { ...p, name: nameFor(p.stops, d, p.where), ...(open !== undefined ? { open } : {}) };
  for (const id of ['remind', 'tell_left'] as const) q = offersFor(q, d, { me: by }).find((o) => o.id === id)?.plan ?? q;
  return q;
}
export { openFrom, openOf };
export type { Cond };

// ---- while it goes ------------------------------------------------------------------------------------------------------------------------

export interface PersonShown {
  readonly key: string;
  readonly label: string;
  /** The step they are at or on their way to; none for those who are done with it. */
  readonly at?: string;
  readonly day?: string;
  readonly waits?: true;
  readonly end?: End;
  readonly ended?: string;
  readonly missed?: Missed;
  readonly phone?: string;
}
export interface StationShown {
  readonly id: string;
  readonly title: string;
  readonly when: string;
  readonly do: Stop['do'];
  readonly who: Stop['who'];
  /** On it or on their way to it. */
  readonly here: number;
  /** Letters waiting for a yes, to be read right there. */
  readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
  /** It waits for a person to say it is time. */
  readonly ask?: string;
  readonly day?: string;
  readonly draftId?: string;
  readonly picture?: Picture;
}
export type StateNow = 'yes' | 'asked' | 'going' | 'between' | 'finished' | 'blind' | 'held';
export interface WholeLine {
  readonly jobId: string;
  readonly name: string;
  readonly by: string;
  readonly byName: string;
  /** The gathering these letters are about: seen there, with the people who are asked. */
  readonly gather?: string;
  /** The plan these letters tell each one's part of: seen there. */
  readonly board?: string;
  readonly at: string;
  readonly start: string;
  readonly state: StateNow;
  readonly rounds: number;
  readonly list?: string;
  readonly open?: string;
  readonly done?: string;
  readonly stops: readonly StationShown[];
  readonly account?: Account;
  readonly next?: WholeJob['next'];
  readonly held?: string;
  readonly blind?: string;
  readonly news: readonly (Pick<News, 'id' | 'at' | 'kind' | 'line' | 'count' | 'stop' | 'draftId'> & { readonly seen: boolean })[];
}
export interface WholeNow extends WholeLine {
  readonly asked: string;
  readonly where: readonly string[];
  readonly people: readonly PersonShown[];
  readonly more: number;
  readonly old: WholeJob['old'];
}
const PEOPLE = 500;
export function lineShown(j: WholeJob, me: string, called: (id: string) => string, listName = j.list): WholeLine {
  const p = j.plan;
  const r: KeptRound | undefined = j.rounds.at(-1);
  const going = r !== undefined && r.ended === undefined;
  const a = r === undefined ? undefined : accountWith(p, r);
  const stops = p.stops.map((s, i): StationShown => {
    const waits = (r?.runs ?? [])
      .filter((x) => x.stop === s.id && x.over !== true)
      .map((x) => ({ workflowId: x.workflowId, runId: x.runId, count: x.emails }));
    const made = [...(r?.made ?? [])].reverse().find((m) => m.stop === s.id);
    const here = a?.at[s.id] ?? 0;
    const ask = s.when.kind === 'asked' && going && here > 0 && !(r?.said ?? []).includes(s.id) ? s.when.words : undefined;
    return {
      id: s.id,
      title: titleOf(s, p, called),
      when: i > 0 && s.when.kind === 'then' ? 'Then' : whenWordsOf(s.when, p),
      do: s.do,
      who: s.who,
      here,
      waits,
      ...(ask !== undefined ? { ask } : {}),
      ...(j.next?.stop === s.id ? { day: j.next.day } : {}),
      ...(made?.draftId !== undefined && j.by === me ? { draftId: made.draftId } : {}),
      ...(made?.picture !== undefined ? { picture: made.picture } : {}),
    };
  });
  const state: StateNow =
    j.blind !== undefined && going
      ? 'blind'
      : stops.some((s) => s.waits.length > 0)
        ? 'yes'
        : j.held !== undefined
          ? 'held'
          : stops.some((s) => s.ask !== undefined)
            ? 'asked'
            : going
              ? 'going'
              : p.start.kind === 'every'
                ? 'between'
                : 'finished';
  return {
    jobId: j.jobId,
    name: j.name,
    by: j.by,
    byName: called(j.by),
    ...(j.plan.gather !== undefined ? { gather: j.plan.gather } : {}),
    ...(j.plan.board !== undefined ? { board: j.plan.board.split('.')[0]! } : {}),
    at: j.at,
    start: startWords(p),
    state,
    rounds: j.rounds.length + j.old.length,
    ...(listName !== undefined ? { list: listName } : {}),
    ...(ends(p) ? { open: openWords(p), done: doneWords(p) } : {}),
    stops,
    ...(a !== undefined ? { account: a } : {}),
    ...(j.next !== undefined ? { next: j.next } : {}),
    ...(j.held !== undefined ? { held: j.held } : {}),
    ...(j.blind !== undefined ? { blind: j.blind } : {}),
    news: [...j.news]
      .filter((x) => x.to.includes(me))
      .reverse()
      .slice(0, 12)
      .map((x) => ({
        id: x.id,
        at: x.at,
        kind: x.kind,
        line: x.line,
        count: x.count,
        ...(x.stop !== undefined ? { stop: x.stop } : {}),
        ...(x.draftId !== undefined && j.by === me ? { draftId: x.draftId } : {}),
        seen: x.seen.includes(me),
      })),
  };
}
export const calledBy = async (c: Where, me: string) => names(await planMembers(c.workspace, me), me);

export async function showWhole(c: Where, j: WholeJob, me: string, ws: PlanWorkspace, now = new Date()): Promise<WholeNow> {
  const { day } = nowIn(j.timezone, now);
  const d = ws.datasets.find((x) => x.id === j.plan.about);
  const r = j.rounds.at(-1);
  const pages = await besideOf(c, j.plan);
  const s = await seeRows(j.plan, ws, day, pages?.settled, pages);
  const has = seen(s) ? s : undefined;
  const phone = d === undefined ? undefined : reachOf(d).phone;
  const all = j.plan.about === undefined ? [] : (r?.walkers ?? []);
  // who is still on it stands first; the others are counted, and shown as far as there is room
  const order = [...all].sort((a, b) => Number(a.end !== undefined) - Number(b.end !== undefined));
  const people = order.slice(0, PEOPLE).map((w): PersonShown => {
    const x = comingOf(j.plan, w, has?.rows.get(w.row));
    const tel = phone === undefined ? undefined : has?.items.get(w.row)?.[0]?.[phone];
    const calls = x !== undefined && j.plan.stops.find((y) => y.id === x.stop)?.do === 'call';
    return {
      key: w.key,
      label: has?.labels.get(w.row) ?? 'Not on the list any more',
      ...(x !== undefined
        ? { at: x.stop, ...(x.day !== undefined && w.waits === undefined ? { day: x.day } : {}) }
        : w.end === undefined
          ? { at: 'end' }
          : {}),
      ...(w.waits !== undefined ? { waits: true as const } : {}),
      ...(w.end !== undefined ? { end: w.end, ended: w.ended! } : {}),
      ...(w.missed !== undefined ? { missed: w.missed } : {}),
      ...(tel !== undefined && tel !== '' && (calls || w.missed !== undefined) ? { phone: tel } : {}),
    };
  });
  return {
    ...lineShown(j, me, await calledBy(c, me), d?.label),
    asked: j.asked,
    where: [...j.plan.where.map(condWords), ...(j.plan.top !== undefined ? [topWords(j.plan.top)] : [])],
    people,
    more: Math.max(0, all.length - PEOPLE),
    old: [...j.old].reverse(),
  };
}
/** What jobs have for one person: what they were told and have not seen, and steps that wait for a word from whoever started them. */
export async function tellFor(c: Where, me: string) {
  const called = await calledBy(c, me);
  return (await allWhole(c)).flatMap((j) => {
    const x = lineShown(j, me, called);
    // the newest of a job says where it stands; the rest is on its card
    const fresh = x.news.filter((y) => !y.seen).slice(0, 1);
    const asks = j.by === me ? x.stops.filter((s) => s.ask !== undefined) : [];
    return [
      ...fresh.map((y) => ({
        name: j.name,
        line: y.line,
        jobId: j.jobId,
        ...(y.draftId !== undefined ? { draftId: y.draftId } : {}),
        ...(y.kind === 'blind' ? { blind: true as const } : {}),
      })),
      ...asks.map((s) => ({
        name: j.name,
        line: `${s.ask!.charAt(0).toUpperCase()}${s.ask!.slice(1)}? Say so, and it goes on.`,
        jobId: j.jobId,
        asks: true as const,
      })),
    ];
  });
}
