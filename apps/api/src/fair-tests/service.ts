/**
 * ADR 0104 — fair tests on how a ledger's overdue money is followed up. A person picks two ways; XO gives one to each case of every
 * pair, by chance, measures what came in on each for the same number of days, and says at the end which works better here, how sure
 * that is, or that it cannot tell. Setting "no message at all" against the usual way shows what following up itself brings in.
 *
 *   fair-tests/<testId>.json     the test, who started it, and its result once every case is measured
 *   the ledger's follow-up       carries the running test, so every draft and every case's next step obeys it
 *
 * What holds: the ways and the number of cases are fixed before it starts; the result is not shown before the end, because looking
 * early and stopping when it looks good makes chance look like an answer; a test stopped early has no result; and the winning way
 * is put to use only when a person says so.
 */
import { randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { canSpot, compare, FAIR_TEST_LIMITS, pairsToSpot, resultInWords, spreadOf, type Comparison } from '@xo/fair-tests';
import {
  addDays,
  caseViews,
  ledgerState,
  measureUnits,
  paymentsOn,
  type Arm,
  type CaseEvent,
  type FollowUpTest,
  type LedgerState,
  type MeasuredUnit,
  type Way,
} from '@xo/ledger';
import type { LedgerDefinition } from '../ledgers/store.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface FairTest {
  readonly schema: 'xo.fair-test.v1';
  readonly testId: string;
  readonly ledgerId: string;
  readonly ledgerName: string;
  readonly currency: string;
  readonly test: FollowUpTest;
  /** The smallest difference (a share, 0 to 1) it can find four times in five, said before it started. */
  readonly canSpot: number;
  readonly startedBy: string;
  readonly status: 'running' | 'finished' | 'stopped';
  readonly endedAt?: string;
  readonly stoppedWhy?: string;
  readonly result?: {
    readonly comparison: Comparison;
    readonly inWords: string;
    /** Cases somebody wrote about before their way allowed. */
    readonly offPlan: number;
    readonly cases: readonly { readonly caseId: string; readonly arm: Arm; readonly asked: number; readonly got: number }[];
  };
  readonly adopted?: { readonly arm: Arm; readonly at: string; readonly by: string };
}

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const ledgersOf = (c: Where) => ledgerStore(c.workspace, c.dataConfig);
const TEST_ID = /^ft_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!TEST_ID.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a test id');
  return `fair-tests/${id}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

export const listTests = async (c: Where): Promise<FairTest[]> =>
  (await listDocs<FairTest>(store(c), 'fair-tests')).sort((a, b) => b.test.startedAt.localeCompare(a.test.startedAt));
export const readTest = (c: Where, id: string) => readDoc<FairTest>(store(c), keyOf(id));
async function change(c: Where, id: string, compute: (t: FairTest) => FairTest): Promise<FairTest> {
  const next = await updateDoc<FairTest>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such test');
    return compute(cur);
  });
  return next!;
}
async function ledgerFor(c: Where, ledgerId: string): Promise<LedgerDefinition> {
  const d = await ledgersOf(c).get(ledgerId);
  if (d === undefined) throw new NotFoundError('no such ledger');
  return d;
}

// ---- before it starts -----------------------------------------------------------------------------------------------------------

/** What each finished case of the past brought in within `days` of opening: how much one case differs from the next. */
function pastShares(events: readonly CaseEvent[], state: LedgerState, days: number, today: string): number[] {
  const items = new Map(state.expected.map((x) => [x.id, x]));
  return events.flatMap((e) => {
    if (e.type !== 'case.opened' || e.kind === 'query') return [];
    const from = e.at.slice(0, 10);
    const until = addDays(from, days);
    if (until >= today) return [];
    let asked = 0;
    let got = 0;
    for (const id of e.expectedIds) {
      const x = items.get(id);
      if (x === undefined || x.mark === 'reversed') continue;
      const came = paymentsOn(x, state);
      const owed = Math.max(0, x.amount - came.filter((y) => y.day <= from).reduce((s, y) => s + y.amount, 0));
      asked += owed;
      got += Math.min(
        owed,
        came.filter((y) => y.day > from && y.day <= until).reduce((s, y) => s + y.amount, 0),
      );
    }
    return asked > 0 ? [got / asked] : [];
  });
}

/** Cases nobody has written about yet: they can still follow either way. Largest first, so pairs are alike. */
function free(d: LedgerDefinition, cases: readonly CaseEvent[], st: LedgerState, today: string) {
  return caseViews(cases, st, d.followUp!, today)
    .filter((x) => x.status === 'needs_chaser' && x.kind !== 'query' && x.chasersSent === 0 && x.drafts.length === 0)
    .sort((a, b) => b.outstanding - a.outstanding || a.caseId.localeCompare(b.caseId));
}

export interface Outlook {
  readonly ledgerId: string;
  readonly name: string;
  readonly ready: number;
  /** Cases opened a month, over the last three. */
  readonly aMonth: number;
  /** What tests of a few sizes could find, and about how long until the last case joins. */
  readonly sizes: readonly { readonly pairs: number; readonly canSpot: number; readonly monthsToFill: number | null }[];
  readonly usual: Way;
  readonly running?: string;
}

export async function outlook(c: Where, ledgerId: string, windowDays = 14, now = new Date()): Promise<Outlook> {
  const d = await ledgerFor(c, ledgerId);
  if (d.followUp === undefined) return refuse('say how this ledger follows up first: a test compares another way with it', 'no_follow_up');
  const today = now.toISOString().slice(0, 10);
  const cases = await ledgersOf(c).caseEvents(ledgerId);
  const st = ledgerState(await ledgersOf(c).events(ledgerId), d.policy, today);
  const spread = spreadOf(pastShares(cases, st, windowDays, today));
  const ready = free(d, cases, st, today).length;
  const since = addDays(today, -90);
  const aMonth = Math.round(cases.filter((e) => e.type === 'case.opened' && e.kind !== 'query' && e.at.slice(0, 10) > since).length / 3);
  return {
    ledgerId,
    name: d.name,
    ready,
    aMonth,
    sizes: [...new Set([FAIR_TEST_LIMITS.minPairs, 12, 25, 50, Math.min(100, pairsToSpot(0.25, spread))])]
      .sort((a, b) => a - b)
      .map((pairs) => {
        const missing = Math.max(0, pairs * 2 - ready);
        return {
          pairs,
          canSpot: canSpot(pairs, spread),
          monthsToFill: missing === 0 ? 0 : aMonth === 0 ? null : Math.ceil(missing / aMonth),
        };
      }),
    usual: usualWay(d),
    ...(d.followUp.test !== undefined ? { running: d.followUp.test.testId } : {}),
  };
}
const usualWay = (d: LedgerDefinition): Way => ({
  name: 'The way it is done now',
  ...(d.followUp?.rechaseAfterDays !== undefined ? { rechaseAfterDays: d.followUp.rechaseAfterDays } : {}),
});

export interface StartInput {
  readonly ledgerId: string;
  readonly pairs: number;
  readonly windowDays: number;
  readonly a: Way;
  readonly b: Way;
}
const same = (x: Way, y: Way) => {
  const of = ({ name: _n, ...rest }: Way) => JSON.stringify(Object.entries(rest).sort(([p], [q]) => p.localeCompare(q)));
  return of(x) === of(y);
};

export async function startTest(c: Where, i: StartInput, by: string, now = new Date()): Promise<FairTest> {
  const d = await ledgerFor(c, i.ledgerId);
  const followUp = d.followUp;
  if (followUp === undefined) return refuse('say how this ledger follows up first: a test compares another way with it', 'no_follow_up');
  if (followUp.test !== undefined)
    return refuse('a test is already running on this ledger: one at a time, so each has a clean answer', 'test_running');
  if (same(i.a, i.b)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the two ways are the same: change what the second one does');
  const ledgers = ledgersOf(c);
  const today = now.toISOString().slice(0, 10);
  const cases = await ledgers.caseEvents(i.ledgerId);
  const st = ledgerState(await ledgers.events(i.ledgerId), d.policy, today);
  const testId = `ft_${randomBytes(10).toString('hex')}`;
  const test: FollowUpTest = {
    testId,
    // drawn after the ways and the cases are fixed, so neither could be chosen to suit it
    seed: randomBytes(16).toString('hex'),
    startedAt: now.toISOString(),
    afterEvents: cases.length,
    pairs: i.pairs,
    windowDays: i.windowDays,
    a: i.a,
    b: i.b,
    enrolled: free(d, cases, st, today)
      .slice(0, i.pairs * 2)
      .map((x) => x.caseId),
  };
  const kept: FairTest = {
    schema: 'xo.fair-test.v1',
    testId,
    ledgerId: d.ledgerId,
    ledgerName: d.name,
    currency: d.policy.currency,
    test,
    canSpot: canSpot(i.pairs, spreadOf(pastShares(cases, st, i.windowDays, today))),
    startedBy: by,
    status: 'running',
  };
  await updateDoc<FairTest>(store(c), c.workspace.workspaceId, keyOf(testId), () => kept);
  await ledgers.update({ ...d, followUp: { ...followUp, test } });
  return kept;
}

// ---- while it runs, and when it ends --------------------------------------------------------------------------------------------

async function measured(c: Where, t: FairTest, asOf: string): Promise<MeasuredUnit[]> {
  const ledgers = ledgersOf(c);
  const d = await ledgerFor(c, t.ledgerId);
  return measureUnits(t.test, await ledgers.caseEvents(t.ledgerId), await ledgers.stateAt(t.ledgerId, d.policy, asOf), asOf);
}

async function release(c: Where, t: FairTest): Promise<void> {
  const d = await ledgersOf(c).get(t.ledgerId);
  if (d?.followUp?.test?.testId !== t.testId) return;
  const { test: _t, ...followUp } = d.followUp;
  await ledgersOf(c).update({ ...d, followUp });
}

export async function stopTest(c: Where, id: string, why: string, now = new Date()): Promise<FairTest> {
  const t = await change(c, id, (cur) => {
    if (cur.status !== 'running') return refuse('this test has ended', 'ended');
    return { ...cur, status: 'stopped', endedAt: now.toISOString(), stoppedWhy: why };
  });
  await release(c, t);
  return t;
}

/** Ends every test whose cases are all measured. Returns those that ended now. */
export async function settleTests(c: Where, now = new Date()): Promise<FairTest[]> {
  const out: FairTest[] = [];
  const asOf = now.toISOString().slice(0, 10);
  for (const t of await listTests(c)) {
    if (t.status !== 'running') continue;
    const d = await ledgersOf(c).get(t.ledgerId);
    if (d?.followUp?.test?.testId !== t.testId) {
      out.push(await stopTest(c, t.testId, 'how this ledger follows up was changed while it ran', now));
      continue;
    }
    const units = await measured(c, t, asOf);
    if (units.length < t.test.pairs * 2 || !units.every((u) => u.finished)) continue;
    const counted = units.filter((u) => u.asked > 0);
    const comparison = compare(
      counted.map((u) => ({ n: u.n, arm: u.arm, value: Math.min(1, u.got / u.asked), asked: u.asked, got: u.got })),
      t.test.seed,
    );
    const ended = await change(c, t.testId, (cur) => ({
      ...cur,
      status: 'finished',
      endedAt: now.toISOString(),
      result: {
        comparison,
        inWords: resultInWords(comparison, { a: cur.test.a.name, b: cur.test.b.name }, cur.test.windowDays),
        offPlan: counted.filter((u) => u.offPlan).length,
        cases: counted.map(({ caseId, arm, asked, got }) => ({ caseId, arm, asked, got })),
      },
    }));
    await release(c, ended);
    out.push(ended);
  }
  return out;
}

/** Puts the way that won to use for every case from now on. */
export async function adopt(c: Where, id: string, by: string, now = new Date()): Promise<FairTest> {
  const t = await readTest(c, id);
  if (t === undefined) throw new NotFoundError('no such test');
  const won = t.result?.comparison.verdict;
  if (won === undefined || won === 'cannot_tell') return refuse('this test did not show one way to be better', 'no_winner');
  if (t.adopted !== undefined) return refuse('it is in use already', 'adopted');
  const way = t.test[won];
  if (way.nothing === true)
    return refuse(
      'the better way was to send nothing: switch follow-up off for this ledger yourself if that is what you want',
      'nothing_won',
    );
  const d = await ledgerFor(c, t.ledgerId);
  if (d.followUp === undefined) return refuse('this ledger no longer follows up', 'no_follow_up');
  if (d.followUp.test !== undefined) return refuse('another test is running on this ledger: let it end first', 'test_running');
  await ledgersOf(c).update({
    ...d,
    followUp: {
      ...d.followUp,
      ...(way.firstAfterDays !== undefined ? { chaseAfterDaysOverdue: (d.followUp.chaseAfterDaysOverdue ?? 0) + way.firstAfterDays } : {}),
      ...(way.rechaseAfterDays !== undefined ? { rechaseAfterDays: way.rechaseAfterDays } : {}),
      ...(way.subject !== undefined ? { subject: way.subject } : {}),
      ...(way.body !== undefined ? { body: way.body } : {}),
    },
  });
  return change(c, id, (cur) => ({ ...cur, adopted: { arm: won, at: now.toISOString(), by } }));
}

export interface TestView {
  readonly testId: string;
  readonly ledgerId: string;
  readonly ledgerName: string;
  readonly currency: string;
  readonly status: FairTest['status'];
  readonly startedAt: string;
  readonly ways: { readonly a: Way; readonly b: Way };
  readonly of: number;
  readonly windowDays: number;
  readonly canSpot: number;
  /** While it runs: how many cases have joined and been measured. Never which way is ahead. */
  readonly progress?: { readonly joined: number; readonly measured: number; readonly lastDay: string | null };
  readonly endedAt?: string;
  readonly stoppedWhy?: string;
  readonly result?: Omit<NonNullable<FairTest['result']>, 'cases'>;
  readonly adopted?: FairTest['adopted'];
}
export async function viewOf(c: Where, t: FairTest, now = new Date()): Promise<TestView> {
  const units = t.status === 'running' ? await measured(c, t, now.toISOString().slice(0, 10)).catch(() => []) : [];
  const of = t.test.pairs * 2;
  return {
    testId: t.testId,
    ledgerId: t.ledgerId,
    ledgerName: t.ledgerName,
    currency: t.currency,
    status: t.status,
    startedAt: t.test.startedAt,
    ways: { a: t.test.a, b: t.test.b },
    of,
    windowDays: t.test.windowDays,
    canSpot: t.canSpot,
    ...(t.status === 'running'
      ? {
          progress: {
            joined: units.length,
            measured: units.filter((u) => u.finished).length,
            lastDay:
              units.length >= of
                ? units
                    .map((u) => u.until)
                    .sort()
                    .at(-1)!
                : null,
          },
        }
      : {}),
    ...(t.endedAt !== undefined ? { endedAt: t.endedAt } : {}),
    ...(t.stoppedWhy !== undefined ? { stoppedWhy: t.stoppedWhy } : {}),
    ...(t.result !== undefined
      ? { result: { comparison: t.result.comparison, inWords: t.result.inWords, offPlan: t.result.offPlan } }
      : {}),
    ...(t.adopted !== undefined ? { adopted: t.adopted } : {}),
  };
}
