/**
 * ADR 0142, 0143 — the whole job. What somebody asked for in one go is a line of steps; everybody on the list walks it, each at their own
 * pace, and leaves it when they need nothing more. This keeps where each one is, does what is due, and says what came of all of them. What
 * leaves the workspace goes through a workflow of the one engine and a person's yes, as every email does.
 *
 *   whole-jobs/<wj_…>.json      the steps, the workflow of each letter, and each round: where each one is (as fingerprints), never a row
 *   whole-jobs-added.json       which steps were added to jobs on which layout of list, the latest 400
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Picture } from '@xo/pictures';
import { slotsSince, type PlanWorkspace } from '@xo/understanding';
import {
  accountOf,
  begin,
  checkPlan,
  comingOf,
  doneWords,
  ends,
  figureAsk,
  freeAgain,
  forEach,
  letterFor,
  openWords,
  outOfDate,
  passed,
  bringBack,
  takeOff,
  waitAt,
  walk,
  type Account,
  type OfferId,
  type Plan,
  type Round,
  type Stop,
} from '@xo/whole-job';
import { writeDraft } from '../drafts/service.js';
import { daysOurWay } from '../drafts/writing.js';
import { askJob, useHere, workOut, type ListJob } from '../list-jobs/service.js';
import { askTables, listWords, tablesHere, todayOf } from '../pictures/service.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { worldOf, type Where } from '../ways/service.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';
import { sightOf } from '../gather/hook.js';
import { answeredIn, cancelLetters, lettersOf, letterWorkflow, startLetters } from './letters.js';
import { nowIn, print, seen as wasSeen, seeRows, type Seen } from './rows.js';

export interface KeptRun {
  readonly stop: string;
  readonly workflowId: string;
  readonly runId: string;
  /** Who is in it. */
  readonly keys: readonly string[];
  readonly emails: number;
  readonly at: string;
  readonly over?: true;
}
/** What a step made that is no letter: the page or the figures, as they were then. */
export interface Made {
  readonly stop: string;
  readonly at: string;
  readonly draftId?: string;
  readonly picture?: Picture;
}
export interface KeptRound extends Round {
  readonly at: string;
  readonly runs: readonly KeptRun[];
  readonly made: readonly Made[];
  /** Steps a person said it is time for. */
  readonly said: readonly string[];
  /** Those who were done long ago in a job that never ends, counted and forgotten. */
  readonly before?: Account;
}
export interface OldRound {
  readonly id: string;
  readonly started: string;
  readonly ended: string;
  readonly account: Account;
}
export interface News {
  readonly id: string;
  readonly at: string;
  readonly round: string;
  readonly stop?: string;
  readonly kind: 'tell' | 'file' | 'call' | 'page' | 'figure' | 'finished' | 'blind';
  readonly to: readonly string[];
  readonly count: number;
  /** Who it is about, as fingerprints. */
  readonly rows: readonly string[];
  readonly line: string;
  readonly draftId?: string;
  readonly mail?: true;
  readonly seen: readonly string[];
}
export interface WholeJob {
  readonly schema: 'xo.whole-job.v1';
  readonly jobId: string;
  readonly name: string;
  readonly asked: string;
  readonly by: string;
  readonly at: string;
  readonly timezone: string;
  readonly plan: Plan;
  /** What the list is called. */
  readonly list?: string;
  /** What it was started from, so that a second tap starts nothing. */
  readonly from: string;
  /** The column its people are known by. */
  readonly key?: string;
  /** The workflow of each step that writes. */
  readonly letters: Readonly<Record<string, string>>;
  readonly rounds: readonly KeptRound[];
  readonly old: readonly OldRound[];
  readonly news: readonly News[];
  readonly lastSlot?: string;
  readonly mark?: string;
  readonly looked?: string;
  /** Why the letters could not be got ready the last time; it is tried again. */
  readonly held?: string;
  readonly blind?: string;
  /** The next thing that happens by itself. */
  readonly next?: { readonly day: string; readonly stop: string; readonly count: number };
  readonly ended?: string;
}
export const JOB_LIMITS = { jobs: 60, old: 24, news: 60, rows: 2_000, walkers: 2_000, turns: 14 } as const;

const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const keyOf = (id: string) => {
  if (!/^wj_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('no such job');
  return `whole-jobs/${id}.json`;
};
const refuse = (m: string, reason: string, context: Readonly<Record<string, unknown>> = {}): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason, ...context } });
};
const id = (p: string) => `${p}_${randomBytes(10).toString('hex')}`;
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;

export const allWhole = async (c: Where): Promise<WholeJob[]> =>
  (await listDocs<WholeJob>(store(c), 'whole-jobs')).filter((j) => j.ended === undefined).sort((a, b) => b.at.localeCompare(a.at));
export async function getWhole(c: Where, jobId: string): Promise<WholeJob> {
  const j = await readDoc<WholeJob>(store(c), keyOf(jobId));
  if (j === undefined || j.ended !== undefined) throw new NotFoundError('no such job');
  return j;
}
/** One change at a time to a job, whoever makes it: what is due is done inside of it, so nobody is written to twice. */
const change = async (c: Where, jobId: string, f: (j: WholeJob) => WholeJob | Promise<WholeJob>): Promise<WholeJob> =>
  (await updateDoc<WholeJob>(store(c), c.workspace.workspaceId, keyOf(jobId), async (cur) => {
    if (cur === undefined || cur.ended !== undefined) throw new NotFoundError('no such job');
    return f(cur);
  }))!;

// ---- what is added to jobs ---------------------------------------------------------------------------------------------------------------

interface AddedDoc {
  readonly schema: 'xo.whole-jobs-added.v1';
  readonly added: readonly { readonly offer: OfferId; readonly layout: string; readonly at: string }[];
}
const ADDED = 'whole-jobs-added.json';
export const OFFERS: readonly OfferId[] = ['remind', 'tell_left', 'call', 'thank', 'every_month'];
export async function addedBefore(c: Where, layout: string): Promise<Partial<Record<OfferId, number>>> {
  const out: Partial<Record<OfferId, number>> = {};
  for (const x of (await readDoc<AddedDoc>(store(c), ADDED))?.added ?? []) if (x.layout === layout) out[x.offer] = (out[x.offer] ?? 0) + 1;
  return out;
}

// ---- walking -----------------------------------------------------------------------------------------------------------------------------

export interface Did {
  readonly job: WholeJob;
  readonly news: readonly News[];
  /** Letters got ready for a yes, and for how many. */
  readonly letters: readonly { readonly stop: string; readonly count: number }[];
  readonly finished: readonly string[];
}
type World = () => Promise<PlanWorkspace>;
const memo = <T>(f: () => Promise<T>): (() => Promise<T>) => {
  let p: Promise<T> | undefined;
  return () => (p ??= f());
};
/** The lists and the people, and whoever asks among them, with an address or without: they are told in XO. */
export async function worldWith(c: Where, by: string): Promise<PlanWorkspace> {
  const ws = await worldOf(c, by);
  return (ws.members ?? []).some((m) => m.id === by) ? ws : { ...ws, members: [...(ws.members ?? []), { id: by, email: '', me: true }] };
}
export const worldFor = (c: Where, by: string): World => memo(() => worldWith(c, by));

const rowOf = (r: Round, key: string): string => r.walkers.find((w) => w.key === key)?.row ?? '';
/** The values of the key column of these walkers, as the list has them now. */
const valuesOf = (s: Seen, rows: readonly string[]): string[] =>
  s.key === undefined
    ? []
    : [...new Set(rows.flatMap((r) => (s.items.get(r) ?? []).map((v) => (v[s.key!] ?? '').trim()).filter((v) => v !== '')))];

/** What a page or the figures say today. */
async function make(c: Where, by: string, s: Extract<Stop, { do: 'page' | 'figure' }>, now: Date): Promise<Omit<Made, 'stop' | 'at'>> {
  if (s.do === 'page') {
    const d = await writeDraft(c, by, { asked: s.ask, now });
    return d === undefined ? {} : { draftId: d.draftId };
  }
  const picture = await figureOf(c, s.ask, now);
  return picture === undefined ? {} : { picture };
}
/** The figures a step is about, as they are at that moment; nothing where the words are no figure of a list here. */
export async function figureOf(c: Where, ask: string, now: Date): Promise<Picture | undefined> {
  const [tables, words] = await Promise.all([tablesHere(c, now), listWords(c)]);
  return askTables(figureAsk(ask), tables, words, todayOf(now)).drawn?.picture;
}
/** What somebody is told, in one line. */
function lineOf(j: WholeJob, r: KeptRound, s: Stop, count: number): string {
  if (s.do === 'tell' && s.note !== undefined) return s.note;
  const before = [...r.made].reverse()[0];
  if (s.do === 'page') return 'The page is written';
  if (s.do === 'figure') return before?.picture?.says ?? 'The figures are ready';
  if (s.do === 'file') return s.made === true ? 'The figures as an Excel file' : `An Excel file of ${n(count, 'row')}`;
  if (s.do === 'call') return `${n(count, 'person', 'people')} to call`;
  if (j.plan.about === undefined)
    return before?.picture !== undefined
      ? `${before.picture.title}${before.picture.says !== undefined ? `. ${before.picture.says}` : ''}`
      : before?.draftId !== undefined
        ? 'The page is written'
        : j.name;
  if (s.who === 'open') return count === 0 ? 'Nobody is left' : `${count.toLocaleString('en-GB')} ${openWords(j.plan)}`;
  if (s.who === 'done') return `${count.toLocaleString('en-GB')} ${doneWords(j.plan)}`;
  return `${count.toLocaleString('en-GB')} on it`;
}
/** A round as it ends: everybody counted, and nothing more waiting to be sent. */
async function close(c: Where, r: KeptRound, day: string): Promise<KeptRound> {
  for (const x of r.runs) if (x.over !== true) await cancelLetters(c, x.workflowId, x.runId, 'the job goes on without these');
  return {
    ...r,
    runs: r.runs.map((x) => ({ ...x, over: true as const })),
    walkers: r.walkers.map((w) => {
      if (w.end !== undefined) return w;
      const { waits: _w, ...x } = w;
      return { ...x, end: 'left' as const, ended: day };
    }),
    ended: day,
  };
}
export const accountWith = (p: Plan, r: KeptRound): Account => {
  const a = accountOf(p, r);
  const b = r.before;
  return b === undefined
    ? a
    : {
        ...a,
        all: a.all + b.all,
        done: a.done + b.done,
        left: a.left + b.left,
        through: a.through + b.through,
        gone: a.gone + b.gone,
        missed: a.missed + b.missed,
      };
};
/** A job for each one who comes never ends; those who were done long ago are only counted. */
function trim(p: Plan, r: KeptRound, day: string): KeptRound {
  if (r.walkers.length <= JOB_LIMITS.walkers) return r;
  const old = r.walkers.filter((w) => w.ended !== undefined && Date.parse(day) - Date.parse(w.ended) > 120 * 86_400_000);
  if (old.length === 0) return r;
  const gone = new Set(old.map((w) => w.key));
  const a = accountWith(p, { ...r, walkers: old });
  return { ...r, walkers: r.walkers.filter((w) => !gone.has(w.key)), before: { ...a, at: {}, waiting: 0 } };
}

/**
 * Everything that is due now, for one job. First what became of the letters that were waiting; then who needs nothing more; then each step
 * for those who have come to it. It stops where a person has to say yes, or a day has to pass.
 */
async function forward(
  c: Where,
  j0: WholeJob,
  world: World,
  at: Date,
  o: { readonly byItself: boolean; readonly mark?: string },
): Promise<Did> {
  let j = j0;
  const news: News[] = [];
  const letters: { stop: string; count: number }[] = [];
  const finished: string[] = [];
  const { day, hour } = nowIn(j.timezone, at);
  const say = (x: Omit<News, 'id' | 'at' | 'seen'>) => {
    // what comes of a tap is on the screen of whoever tapped
    news.push({ ...x, id: id('wn'), at: at.toISOString(), seen: o.byItself ? [] : x.to.includes(j.by) ? [j.by] : [] });
  };
  let held: string | undefined;
  let blind: string | undefined;
  let next: WholeJob['next'];
  const rounds: KeptRound[] = [];
  for (const r0 of j.rounds) {
    if (r0.ended !== undefined) {
      rounds.push(r0);
      continue;
    }
    let r = r0;
    // what became of the letters that waited
    for (const x of r.runs) {
      if (x.over === true) continue;
      const got = await lettersOf(c, x.workflowId, x.runId, j.key ?? '');
      if (got.state === 'waiting') continue;
      const reached = new Set([...got.reached].map(print));
      const missed = new Map([...got.missed].map(([k, why]) => [print(k), why]));
      const mine = x.keys.map((k) => ({ k, row: rowOf(r, k) }));
      const to = (ks: readonly string[], why?: Parameters<typeof passed>[5]) => {
        if (ks.length > 0) r = { ...r, ...passed(j.plan, r, x.stop, ks, day, why) };
      };
      to(mine.filter((m) => reached.has(m.row)).map((m) => m.k));
      for (const why of ['no_address', 'came_back', 'not_sent', 'said_no'] as const)
        to(
          mine.filter((m) => !reached.has(m.row) && (missed.get(m.row) ?? 'not_sent') === why).map((m) => m.k),
          why,
        );
      r = { ...r, runs: r.runs.map((y) => (y.runId === x.runId ? { ...y, over: true as const } : y)) };
    }
    const pages = j.plan.gather === undefined ? undefined : await sightOf(c, j.plan.gather);
    const settled =
      pages !== undefined
        ? pages.settled
        : j.plan.answer === true && j.key !== undefined
          ? new Set(
              [
                ...(await answeredIn(
                  c,
                  r.runs.filter((x) => x.over === true),
                  j.key,
                  r.at,
                )),
              ].map(print),
            )
          : undefined;
    const s = await seeRows(j.plan, await world(), day, settled, pages);
    if (!wasSeen(s)) {
      // nobody moves while the list cannot be read
      blind = s.blind;
      rounds.push(r);
      continue;
    }
    const now = { day, hour, said: new Set(r.said) };
    // letters that wait for a yes, for somebody who needs nothing more: they are taken back, and written again for the others
    const stale = new Set(outOfDate(j.plan, r, s.rows));
    for (const x of r.runs)
      if (x.over !== true && x.keys.some((k) => stale.has(k))) {
        await cancelLetters(c, x.workflowId, x.runId, 'somebody on it needs nothing more');
        r = { ...r, ...freeAgain(r, x.keys), runs: r.runs.map((y) => (y.runId === x.runId ? { ...y, over: true as const } : y)) };
      }
    for (let turn = 0; turn < JOB_LIMITS.turns; turn++) {
      const w = walk(j.plan, r, s.rows, now);
      r = { ...r, ...w.round };
      let moved = false;
      for (const due of w.due) {
        const stop = j.plan.stops.find((x) => x.id === due.stop)!;
        const rows = [...new Set(due.keys.map((k) => rowOf(r, k)))];
        if (stop.do === 'write') {
          // those who get it for the second time are apart from those who get it for the first
          const byTimes = new Map<number, string[]>();
          for (const k of due.keys) {
            const t = r.walkers.find((x) => x.key === k)?.times ?? 0;
            byTimes.set(t, [...(byTimes.get(t) ?? []), k]);
          }
          for (const [t, keys] of byTimes) {
            const values = valuesOf(
              s,
              keys.map((k) => rowOf(r, k)),
            );
            const run =
              values.length === 0
                ? { held: 'the list has nothing to know them by' }
                : await startLetters(c, j.letters[stop.id]!, {
                    by: j.by,
                    column: s.key!,
                    values,
                    because: `${j.name}: ${n(values.length, 'person', 'people')}`,
                    occasion: [j.jobId, r.id, stop.id, t, ...(keys.some((k) => k.includes('|')) ? [day] : [])].join(':'),
                    byItself: o.byItself,
                    now: at,
                    ...(j.plan.gather !== undefined ? { gather: j.plan.gather } : {}),
                  });
            if ('held' in run) {
              held = run.held;
              continue;
            }
            r = {
              ...r,
              ...waitAt(r, stop.id, keys),
              runs: [
                ...r.runs,
                { stop: stop.id, workflowId: j.letters[stop.id]!, runId: run.runId, keys, emails: run.emails, at: at.toISOString() },
              ],
            };
            letters.push({ stop: stop.id, count: keys.length });
            // nobody of them can be written to: it is over before it waited
            const got = await lettersOf(c, j.letters[stop.id]!, run.runId, s.key!);
            if (got.state !== 'waiting') {
              for (const why of ['no_address', 'not_sent', 'said_no'] as const) {
                const of = keys.filter((k) => [...got.missed].some(([v, m]) => m === why && print(v) === rowOf(r, k)));
                if (of.length > 0) r = { ...r, ...passed(j.plan, r, stop.id, of, day, why) };
              }
              r = {
                ...r,
                ...passed(
                  j.plan,
                  r,
                  stop.id,
                  r.walkers.filter((x) => x.waits === stop.id && keys.includes(x.key)).map((x) => x.key),
                  day,
                ),
              };
              r = { ...r, runs: r.runs.map((y) => (y.runId === run.runId ? { ...y, over: true as const } : y)) };
              letters.pop();
              moved = true;
            }
          }
          continue;
        }
        if ((stop.do === 'page' || stop.do === 'figure') && !r.made.some((m) => m.stop === stop.id))
          r = { ...r, made: [...r.made, { stop: stop.id, at: at.toISOString(), ...(await make(c, j.by, stop, at)) }] };
        const last = [...r.made].reverse()[0];
        // a page or figures that somebody is told about right after are not news twice
        const after = j.plan.stops[j.plan.stops.indexOf(stop) + 1];
        const alone = !(
          after !== undefined &&
          after.when.kind === 'then' &&
          (after.do === 'tell' || (after.do === 'file' && after.made === true))
        );
        if (stop.do !== 'tidy' && (forEach(stop) || alone))
          say({
            round: r.id,
            stop: stop.id,
            kind: stop.do as News['kind'],
            to: stop.do === 'tell' && stop.to.length > 0 ? stop.to : [j.by],
            count: rows.length,
            rows: j.plan.about === undefined ? [] : rows,
            line: lineOf(j, r, stop, rows.length),
            ...((stop.do === 'tell' || stop.do === 'page') && last?.draftId !== undefined ? { draftId: last.draftId } : {}),
            ...(stop.do === 'tell' && stop.mail === true ? { mail: true as const } : {}),
          });
        r = { ...r, ...passed(j.plan, r, stop.id, due.keys, day) };
        moved = true;
      }
      if (!moved) break;
    }
    r = trim(j.plan, r, day);
    if (r.ended !== undefined) {
      const a = accountWith(j.plan, r);
      finished.push(r.id);
      say({ round: r.id, kind: 'finished', to: [j.by], count: a.all, rows: [], line: finishedLine(j.plan, a) });
    } else
      for (const w of r.walkers) {
        const x = comingOf(j.plan, w, s.rows.get(w.row));
        if (x?.day === undefined || w.waits !== undefined) continue;
        const d = x.day <= day ? day : x.day;
        next =
          next === undefined || d < next.day
            ? { day: d, stop: x.stop, count: 1 }
            : d === next.day && x.stop === next.stop
              ? { ...next, count: next.count + 1 }
              : next;
      }
    rounds.push(r);
  }
  if (blind !== undefined && j.blind === undefined)
    say({ round: '', kind: 'blind', to: [j.by], count: 0, rows: [], line: `XO cannot read the list any more: ${blind}` });
  // the rounds that are over are kept as their account, but for the last
  const over = rounds.filter((x) => x.ended !== undefined);
  const old = over.slice(0, -1).map((x): OldRound => ({ id: x.id, started: x.started, ended: x.ended!, account: accountWith(j.plan, x) }));
  const keep = new Set(over.slice(0, -1).map((x) => x.id));
  const { held: _h, blind: _b, next: _n, mark: _m, ...rest } = j;
  j = {
    ...rest,
    rounds: rounds.filter((x) => !keep.has(x.id)),
    old: [...j.old, ...old].slice(-JOB_LIMITS.old),
    news: [...j.news, ...news].slice(-JOB_LIMITS.news),
    looked: at.toISOString(),
    ...(held !== undefined ? { held } : {}),
    ...(blind !== undefined ? { blind } : {}),
    ...(next !== undefined ? { next } : {}),
    // what was held is tried again the next time, whatever the files say
    ...(o.mark !== undefined && held === undefined ? { mark: o.mark } : {}),
  };
  return { job: j, news, letters, finished };
}
export function finishedLine(p: Plan, a: Account): string {
  if (p.about === undefined) return 'Finished';
  if (a.all === 0) return 'Nobody was on it this time';
  const parts = [
    ...(a.done > 0 ? [`${a.done.toLocaleString('en-GB')} ${doneWords(p)}`] : []),
    ...(a.through > 0 ? [`${a.through.toLocaleString('en-GB')} to the end`] : []),
    ...(a.left > 0 ? [`${a.left.toLocaleString('en-GB')} ${ends(p) ? openWords(p) : 'left'}`] : []),
    ...(a.gone > 0 ? [`${a.gone.toLocaleString('en-GB')} not on the list any more`] : []),
  ];
  return `All ${a.all.toLocaleString('en-GB')} accounted for: ${parts.join(', ')}`;
}
/** Goes on with a job as far as it can, now. */
export async function goOnWith(
  c: Where,
  jobId: string,
  o: { readonly now?: Date; readonly byItself?: boolean; readonly world?: World; readonly mark?: string } = {},
): Promise<Did> {
  let did: Did | undefined;
  const job = await change(c, jobId, async (j) => {
    did = await forward(c, j, o.world ?? worldFor(c, j.by), o.now ?? new Date(), {
      byItself: o.byItself === true,
      ...(o.mark !== undefined ? { mark: o.mark } : {}),
    });
    return did.job;
  });
  return { ...did!, job };
}

// ---- begun, again, ended -----------------------------------------------------------------------------------------------------------------

const slotOf = (p: Plan, now: Date): string | undefined =>
  p.start.kind === 'every' ? slotsSince(p.start.schedule, now, undefined)[0]?.key : undefined;
/** A round begins with whoever is on the list now. */
async function opened(c: Where, j: WholeJob, ws: PlanWorkspace, at: Date): Promise<WholeJob> {
  const now = nowIn(j.timezone, at);
  const pages = j.plan.gather === undefined ? undefined : await sightOf(c, j.plan.gather);
  const s = await seeRows(j.plan, ws, now.day, pages?.settled, pages);
  if (!wasSeen(s)) return refuse(`XO cannot start it: ${s.blind}`, 'blind');
  const rid = `r${j.old.length + j.rounds.length + 1}`;
  const r = begin(j.plan, rid, s.rows, now);
  if (r.walkers.length > JOB_LIMITS.rows)
    return refuse(
      `That is ${n(r.walkers.length, 'row')}. A job takes up to ${JOB_LIMITS.rows.toLocaleString('en-GB')} at a time.`,
      'too_many',
    );
  // the next time begins: the time before is over, with whoever is left
  const before = await Promise.all(j.rounds.map((x) => (x.ended === undefined ? close(c, x, now.day) : x)));
  return { ...j, rounds: [...before, { ...r, at: at.toISOString(), runs: [], made: [], said: [] }] };
}
/** The list is put right first, where that was asked for; what needs an answer is asked. */
async function tidied(c: Where, by: string, p: Plan, ws: PlanWorkspace, now: Date): Promise<ListJob | undefined> {
  const s = p.stops[0];
  if (s?.do !== 'tidy') return undefined;
  const d = ws.datasets.find((x) => x.id === p.about);
  const source = d?.documents.at(-1)?.sourceId;
  if (source === undefined) return undefined;
  return (await askJob(c, by, { text: s.ask, documents: [source], today: now })).job;
}

export interface Begin {
  readonly plan: Plan;
  readonly asked: string;
  readonly timezone: string;
  readonly added?: readonly OfferId[];
  readonly sendFrom?: string;
}
export async function beginWhole(c: Where, by: string, i: Begin, now = new Date()): Promise<Did> {
  const all = await allWhole(c);
  const from = print(JSON.stringify(i.plan));
  const same = all.find(
    (x) => x.from === from && (x.rounds.some((r) => r.ended === undefined) || (x.plan.start.kind === 'every' && x.by === by)),
  );
  if (same !== undefined) return { job: same, news: [], letters: [], finished: [] };
  if (all.length >= JOB_LIMITS.jobs) return refuse(`up to ${JOB_LIMITS.jobs} jobs are kept; end one first`, 'too_many_jobs');
  let ws = await worldWith(c, by);
  const wrong = checkPlan(i.plan, ws);
  if (wrong !== undefined) return refuse(`${wrong.charAt(0).toUpperCase()}${wrong.slice(1)}.`, 'not_here');
  const here = new Set((ws.members ?? []).map((m) => m.id));
  if (i.plan.stops.some((s) => s.do === 'tell' && s.to.some((x) => !here.has(x))))
    return refuse('Somebody who is to be told is not in this workspace.', 'not_here');
  let { plan } = i;
  if (plan.stops[0]?.do === 'tidy') {
    const l = await tidied(c, by, plan, ws, now);
    if (l !== undefined) {
      const w = await workOut(c, l, now);
      if (w.settled.questions.length > 0) return refuse('XO has a question about the list first', 'list_asks', { jobId: l.jobId });
      if (w.done.rows.length === 0) return refuse('nothing would be left of the list', 'list_empty', { jobId: l.jobId });
      await useHere(c, l, { identityId: by, kind: 'user' }, now);
      ws = await worldWith(c, by);
    }
    plan = { ...plan, stops: plan.stops.slice(1) };
    const left = plan.stops.length === 0 ? 'there is nothing left to do' : checkPlan(plan, ws);
    if (left !== undefined) return refuse(`The list is put right. ${left.charAt(0).toUpperCase()}${left.slice(1)}.`, 'only_tidy');
  }
  const writes = plan.stops.filter((s) => s.do === 'write');
  const d = ws.datasets.find((x) => x.id === plan.about);
  const { keyColumn } = await import('@xo/whole-job');
  const key = d === undefined ? undefined : keyColumn(d)?.header;
  if (writes.length > 0 && key === undefined)
    return refuse(
      'No column of the list tells one row from another: a number of its own, or an email address. Add one, and it can start.',
      'no_key',
    );
  const jobId = id('wj');
  const letters: Record<string, string> = {};
  const stops: Stop[] = [];
  for (const s of plan.stops) {
    if (s.do !== 'write') {
      stops.push(s);
      continue;
    }
    const message = s.message ?? (await daysOurWay(c, letterFor(plan, s, ws, c.workspace.name)!));
    const wf = await letterWorkflow(c, ws, plan, s, message, {
      jobId,
      by,
      timezone: i.timezone,
      now,
      ...(i.sendFrom !== undefined ? { sendFrom: i.sendFrom } : {}),
    });
    letters[s.id] = wf.workflowId;
    stops.push({ ...s, message });
  }
  plan = { ...plan, stops };
  const slot = slotOf(plan, now);
  const j: WholeJob = {
    schema: 'xo.whole-job.v1',
    jobId,
    name: plan.name,
    asked: i.asked.slice(0, 1200),
    by,
    at: now.toISOString(),
    timezone: i.timezone,
    plan,
    ...(d !== undefined ? { list: d.label } : {}),
    from,
    ...(key !== undefined ? { key } : {}),
    letters,
    rounds: [],
    old: [],
    news: [],
    ...(slot !== undefined ? { lastSlot: slot } : {}),
  };
  await updateDoc<WholeJob>(store(c), c.workspace.workspaceId, keyOf(jobId), () => j);
  if (i.added !== undefined && i.added.length > 0 && d !== undefined)
    await updateDoc<AddedDoc>(store(c), c.workspace.workspaceId, ADDED, (cur) => ({
      schema: 'xo.whole-jobs-added.v1',
      added: [...(cur?.added ?? []), ...i.added!.map((offer) => ({ offer, layout: d.fingerprint.id, at: now.toISOString() }))].slice(-400),
    }));
  if (plan.start.kind === 'every') return { job: j, news: [], letters: [], finished: [] };
  return roundNow(c, jobId, now);
}
/** From the beginning, now: the first time, or again. */
export async function roundNow(c: Where, jobId: string, now = new Date(), byItself = false): Promise<Did> {
  let did: Did | undefined;
  const job = await change(c, jobId, async (j) => {
    if (j.plan.start.kind === 'each' && j.rounds.length > 0) return refuse('It is going already, for each one who comes.', 'going');
    const ws = await worldWith(c, j.by);
    did = await forward(c, await opened(c, j, ws, now), async () => ws, now, { byItself });
    return did.job;
  });
  return { ...did!, job };
}
export async function endWhole(c: Where, jobId: string, now = new Date()): Promise<WholeJob> {
  return change(c, jobId, async (j) => {
    const { day } = nowIn(j.timezone, now);
    return {
      ...j,
      rounds: await Promise.all(j.rounds.map((r) => (r.ended === undefined ? close(c, r, day) : r))),
      ended: now.toISOString(),
    };
  });
}
export const nameWhole = (c: Where, jobId: string, name: string) => change(c, jobId, (j) => ({ ...j, name }));
export const seenWhole = (c: Where, jobId: string, by: string) =>
  change(c, jobId, (j) => ({
    ...j,
    news: j.news.map((x) => (x.to.includes(by) && !x.seen.includes(by) ? { ...x, seen: [...x.seen, by] } : x)),
  }));
/** A person says that what a step waits for has come. */
export async function timeFor(c: Where, jobId: string, stop: string, now = new Date()): Promise<Did> {
  await change(c, jobId, (j) => {
    if (j.plan.stops.find((s) => s.id === stop)?.when.kind !== 'asked')
      return refuse('That step does not wait for a word from you.', 'not_waiting');
    return { ...j, rounds: j.rounds.map((r) => (r.ended === undefined && !r.said.includes(stop) ? { ...r, said: [...r.said, stop] } : r)) };
  });
  return goOnWith(c, jobId, { now });
}
/** A person says that somebody needs nothing more, whatever the list says. */
export async function offTheLine(c: Where, jobId: string, keys: readonly string[], now = new Date()): Promise<Did> {
  await change(c, jobId, (j) => {
    const here = new Set(
      j.rounds.flatMap((r) => (r.ended === undefined ? r.walkers.filter((w) => w.end === undefined).map((w) => w.key) : [])),
    );
    if (!keys.every((k) => here.has(k))) return refuse('Somebody of those is not on it any more.', 'not_on_it');
    return { ...j, rounds: j.rounds.map((r) => (r.ended === undefined ? { ...r, ...takeOff(r, keys) } : r)) };
  });
  return goOnWith(c, jobId, { now });
}
/** Somebody of its newest round is asked for something once more, whether they were done or not. */
export const backOnTheLine = (c: Where, jobId: string, rows: readonly string[]): Promise<WholeJob> =>
  change(c, jobId, (j) => {
    const r = j.rounds.at(-1);
    if (r === undefined) return j;
    const back = bringBack(j.plan, r, rows);
    if (back === r) return j;
    const { ended: _e, ...open } = r;
    const { mark: _m, ...x } = j;
    return { ...x, rounds: [...j.rounds.slice(0, -1), { ...open, walkers: back.walkers }] };
  });
/** The next time of a job that comes round has begun. */
export function slotDue(j: WholeJob, now: Date): string | undefined {
  const s = slotOf(j.plan, now);
  return s === undefined || s === j.lastSlot ? undefined : s;
}
export const slotTaken = (c: Where, jobId: string, slot: string) => change(c, jobId, (j) => ({ ...j, lastSlot: slot }));

/** What somebody was told and has not looked at, the newest first. */
export async function wholeNewsFor(
  c: Where,
  by: string,
): Promise<{ readonly jobId: string; readonly name: string; readonly news: News }[]> {
  return (await allWhole(c))
    .flatMap((j) => j.news.filter((x) => x.to.includes(by) && !x.seen.includes(by)).map((news) => ({ jobId: j.jobId, name: j.name, news })))
    .sort((a, b) => b.news.at.localeCompare(a.news.at));
}
export { tidied };
export type { Where };
