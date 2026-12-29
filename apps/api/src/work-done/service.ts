/**
 * ADR 0135 — what XO did, counted in finished pieces of work: an email that went and did not come back, a change made in another system, a
 * row that reached the place it was for, a list made, a reminder sent, something somebody asked to be told, a page somebody used. Counted afterwards, from the
 * records each of these leaves; a run, a question, a model call or anything that failed, was undone or is in doubt is no piece of work.
 *
 * It is what a customer sees for their money, and the unit a plan may charge by (`work` in the plans file). XO ships no price.
 */
import { asPipeline } from '@xo/understanding';
import { capabilityLedger } from '../capabilities/operations.js';
import { MINUTES } from '../goals/estimate.js';
import { messageEvents } from '../goals/operations.js';
import { recentRuns } from '../goals/runs.js';
import { goalOutcome } from '../goals/outcome.js';
import type { WorkTerms } from '../plans/plans.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { usedDrafts } from '../drafts/service.js';
import { usedJobs } from '../list-jobs/service.js';
import { usedPapers } from '../papers/service.js';
import { gatheredFrom } from '../gather/service.js';
import { allGatherings } from '../gather/store.js';
import { plannedIn } from '../placings/service.js';
import { allPlacings } from '../placings/store.js';
import { roadsIn } from '../roads/service.js';
import { allRoads } from '../roads/store.js';
import { decisionsIn } from '../choices/service.js';
import { allChoices } from '../choices/store.js';
import { sumsIn } from '../sums/service.js';
import { meetingsIn } from '../meetings/service.js';
import { allMeetings } from '../meetings/store.js';
import { monthsUsed } from '../routines/store.js';
import { printsKept } from '../small-print/store.js';
import { monthsHeard } from '../voices/store.js';
import { monthsTracked } from '../tracks/store.js';
import { allWatches } from '../watches/service.js';
import type { Where } from '../ways/service.js';

export const PIECES = [
  'email',
  'change',
  'row',
  'list',
  'reminder',
  'told',
  'page',
  'paper',
  'person',
  'plan',
  'decision',
  'calculator',
  'enquiry',
  'meeting',
  'routine',
  'track',
  'print',
  'voices',
] as const;
export type Piece = (typeof PIECES)[number];
export interface WorkDone {
  readonly month: string;
  readonly total: number;
  readonly by: readonly { readonly kind: Piece; readonly count: number }[];
  readonly days: readonly { readonly day: string; readonly count: number }[];
  /** What did it, the most first: a workflow, a ledger, or what was watched for. */
  readonly from: readonly { readonly name: string; readonly count: number; readonly workflowId?: string }[];
  /** An estimate, at the minutes every design states: 3 for an email, 2 for a change, 1 for a row, 3 for a reminder or a paper, 10 for a page, 6 for somebody asked, reminded and their answers typed in, 30 for a plan of who goes where and when, 30 for a decision with its options put side by side, 20 for a calculator, 5 for a price worked out for somebody who asked, 15 for the notes of a meeting gone through, everybody's part taken out and followed, 20 for a month in which a list was gone through, filed and looked over, 20 for a month in which something was kept track of. */
  readonly minutes: number;
}
const MINUTES_OF: Readonly<Record<Piece, number>> = {
  email: MINUTES.email,
  change: MINUTES.change,
  row: MINUTES.destinationRow,
  list: 5,
  reminder: MINUTES.email,
  told: 1,
  // a page written with the figures looked up
  page: 10,
  // a paper found, read and typed into a row
  paper: 3,
  // somebody written to, reminded, and what they said typed into the list
  person: 6,
  // a plan worked out by hand, looked over, and everybody told
  plan: 30,
  // offers read, brought to the same terms, summed, and the reasons written down
  decision: 30,
  // the formulas of a sum built, checked and kept for the team
  calculator: 20,
  // what a customer wants written down, and a price worked out for it
  enquiry: 5,
  // the notes gone through, everybody's part taken out of them, and held against the time before
  meeting: 15,
  // a month of paper lists handed out, filed and looked through for what was odd
  routine: 20,
  // a month of a list typed up to date, looked through for what is late, and people told where theirs stands
  track: 20,
  // a letter or a contract read through, its days worked out and written into a calendar
  print: 20,
  // a month of comments read one by one, sorted, counted and held against the month before
  voices: 30,
};

export async function workDone(c: Where, month: string): Promise<WorkDone> {
  const by = new Map<Piece, number>();
  const days = new Map<string, number>();
  const from: { name: string; count: number; workflowId?: string }[] = [];
  const add = (kind: Piece, at: string): number => {
    if (at.slice(0, 7) !== month) return 0;
    by.set(kind, (by.get(kind) ?? 0) + 1);
    days.set(at.slice(0, 10), (days.get(at.slice(0, 10)) ?? 0) + 1);
    return 1;
  };
  const ctx = { ...c, by: 'work-done' };
  // ADR 0147: letters that ask somebody for something are part of getting it, and no piece of work beside it
  const asking = new Set((await allGatherings(c)).flatMap((g) => (g.jobId !== undefined ? [g.jobId] : [])));
  // ADR 0150: so are the letters that tell people their part of a plan
  const telling = new Set([
    ...(await allPlacings(c)).flatMap((p) => p.sends.flatMap((x) => (x.jobId !== undefined ? [x.jobId] : []))),
    // ADR 0154: and those that ask people how far their steps are
    ...(await allRoads(c)).flatMap((r) => r.rounds.flatMap((x) => (x.jobId !== undefined ? [x.jobId] : []))),
    // ADR 0159: and those that ask colleagues what counts for them
    ...(await allChoices(c)).flatMap((r) => r.rounds.flatMap((x) => (x.jobId !== undefined ? [x.jobId] : []))),
    // ADR 0166: and those that tell people what they said they would do
    ...(await allMeetings(c)).flatMap((r) => r.rounds.flatMap((x) => (x.jobId !== undefined ? [x.jobId] : []))),
  ]);
  for (const wf of (await constructedWorkflowsStore(c.workspace, c.dataConfig).list()).slice(0, 500)) {
    if (wf.part !== undefined && (asking.has(wf.part.jobId) || telling.has(wf.part.jobId))) continue;
    let n = 0;
    const plan = wf.trace.plan === undefined ? undefined : asPipeline(wf.trace.plan);
    const events = await messageEvents(ctx, wf.workflowId);
    const back = new Set(events.filter((e) => e.type === 'bounced').map((e) => e.draftId));
    const counted = new Set<string>();
    for (const e of events)
      if (e.type === 'sent' && !back.has(e.draftId) && !counted.has(e.draftId)) {
        counted.add(e.draftId);
        n += add(plan?.message !== undefined ? 'email' : 'row', e.at);
      }
    const ledger = await capabilityLedger(ctx, wf.workflowId);
    const undone = new Set(ledger.filter((e) => e.type === 'undone').map((e) => e.effectId));
    for (const e of ledger)
      if (e.type === 'done' && !undone.has(e.effectId) && !counted.has(e.effectId)) {
        counted.add(e.effectId);
        n += add('change', e.at);
      }
    // a list is a piece of work where the list is what the workflow is for
    if (plan !== undefined && plan.message === undefined && plan.destination === undefined && ledger.length === 0)
      for (const r of (await recentRuns(ctx, wf.workflowId, 200)).filter((x) => x.at.slice(0, 7) === month)) {
        const o = await goalOutcome(ctx, wf, r.runId).catch(() => undefined);
        if (o !== undefined && o.measure.kind === 'report' && o.measure.reached > 0) n += add('list', r.at);
      }
    if (n > 0) from.push({ name: wf.name, count: n, workflowId: wf.workflowId });
  }
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  for (const d of (await ledgers.list()).slice(0, 50)) {
    let n = 0;
    for (const e of await ledgers.caseEvents(d.ledgerId)) if (e.type === 'chaser.sent') n += add('reminder', e.at);
    if (n > 0) from.push({ name: d.name, count: n });
  }
  let told = 0;
  for (const w of await allWatches(c)) for (const t of w.told) if (t.blind !== true) told += add('told', t.at);
  if (told > 0) from.push({ name: 'What you asked to be told', count: told });
  // ADR 0137: a page somebody used; one that XO sent is an email already
  let pages = 0;
  for (const d of await usedDrafts(c)) if (d.how !== 'sent' && d.how !== 'many') pages += add('page', d.at);
  if (pages > 0) from.push({ name: 'Pages written for you', count: pages });
  // ADR 0139: a list somebody took or kept once it was put right
  let lists = 0;
  for (const j of await usedJobs(c)) lists += add('list', j.at);
  if (lists > 0) from.push({ name: 'Lists put right', count: lists });
  // ADR 0144: a paper read into a table that somebody took or kept, each once
  let papers = 0;
  for (const p of await usedPapers(c)) papers += add('paper', p.at);
  if (papers > 0) from.push({ name: 'Papers read', count: papers });
  // ADR 0147: somebody who gave everything they were asked for, each once
  let people = 0;
  for (const p of await gatheredFrom(c)) people += add('person', p.at);
  if (people > 0) from.push({ name: 'People who gave what was missing', count: people });
  // ADR 0148: a plan somebody took up, once, however often it was changed
  let plans = 0;
  for (const p of [...(await plannedIn(c)), ...(await roadsIn(c))]) plans += add('plan', p.at);
  if (plans > 0) from.push({ name: 'Plans made', count: plans });
  // ADR 0158: something somebody decided, once, with its reasons kept
  let decisions = 0;
  for (const d of await decisionsIn(c)) decisions += add('decision', d.at);
  if (decisions > 0) from.push({ name: 'Decisions made', count: decisions });
  // ADR 0162, 0163: a calculator the team keeps, once, and each price somebody asked for on its page; trying numbers is no piece of work
  const sums = { calculator: 0, enquiry: 0 };
  for (const x of await sumsIn(c)) sums[x.what] += add(x.what, x.at);
  // ADR 0164: the notes of a meeting a person kept, and each time the next ones were put behind them
  let meetings = 0;
  for (const x of await meetingsIn(c)) meetings += add('meeting', x.at);
  if (meetings > 0) from.push({ name: 'Meetings kept', count: meetings });
  // ADR 0170: a month in which a list was gone through to its end, once for each list, however often it was
  let routines = 0;
  for (const x of await monthsUsed(c)) routines += add('routine', x.at);
  if (routines > 0) from.push({ name: 'Lists people go through', count: routines });
  // ADR 0174: a month in which something came to a tracker or got somewhere on it, once for each, however often it was
  let tracks = 0;
  for (const x of await monthsTracked(c)) tracks += add('track', x.at);
  if (tracks > 0) from.push({ name: 'Things kept track of', count: tracks });
  // ADR 0176: a letter or a contract somebody kept, once, whatever is asked of it later
  let prints = 0;
  for (const x of await printsKept(c)) prints += add('print', x.at);
  if (prints > 0) from.push({ name: 'Letters and contracts kept', count: prints });
  // ADR 0181: a month in which words were added to a pile, once for each, however many people spoke
  let heard = 0;
  for (const x of await monthsHeard(c)) heard += add('voices', x.at);
  if (heard > 0) from.push({ name: 'What people told you, read and sorted', count: heard });
  if (sums.calculator > 0) from.push({ name: 'Calculators kept', count: sums.calculator });
  if (sums.enquiry > 0) from.push({ name: 'Prices asked for on your page', count: sums.enquiry });
  return {
    month,
    total: [...by.values()].reduce((a, x) => a + x, 0),
    by: PIECES.flatMap((kind) => (by.has(kind) ? [{ kind, count: by.get(kind)! }] : [])).sort((a, b) => b.count - a.count),
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, count]) => ({ day, count })),
    from: from.sort((a, b) => b.count - a.count).slice(0, 20),
    minutes: [...by].reduce((a, [k, v]) => a + MINUTES_OF[k] * v, 0),
  };
}

/** What a month's pieces come to under a plan that charges by them: those past the ones included, never more than the cap. */
export function comesTo(pieces: number, t: WorkTerms): number {
  const over = Math.max(0, pieces - t.included);
  return Math.min(t.capAMonth, Math.round(over * t.each * 100) / 100);
}
