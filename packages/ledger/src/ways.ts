/**
 * ADR 0104 — two ways of following up, tried side by side. While a test runs, a case follows the way it drew: when its first message
 * goes, how long until the next, in which words, or no message at all until the case has been measured. Which case draws which way is
 * worked out from the test's seed and the order the cases came in, so it is fixed by the log and nobody chooses.
 */
import { createHash } from 'node:crypto';
import type { CaseEvent, FollowUpPolicy } from './cases.js';
import { addDays, PROMISE_GRACE_DAYS, type LedgerState } from './ledger.js';
import { paymentsOn } from './promises.js';

export interface Way {
  /** In a few words, as a person will read it: "Remind on the first day". */
  readonly name: string;
  /** Days after the case opens before its first message (as the policy says when absent). */
  readonly firstAfterDays?: number;
  readonly rechaseAfterDays?: number;
  readonly subject?: string;
  readonly body?: string;
  /** No message until the case has been measured: what comes in when nobody follows up. */
  readonly nothing?: true;
}
export type Arm = 'a' | 'b';

export interface FollowUpTest {
  readonly testId: string;
  readonly seed: string;
  readonly startedAt: string;
  /** How many case events the log held when it started: a case joins when it was opened after them. */
  readonly afterEvents: number;
  /** Cases are taken two by two: one of each pair follows each way. */
  readonly pairs: number;
  /** How many days each case is measured for. */
  readonly windowDays: number;
  readonly a: Way;
  readonly b: Way;
  /** Cases already open when it started, largest first; later ones join in the order they open. */
  readonly enrolled: readonly string[];
}

export interface TestUnit {
  readonly caseId: string;
  /** Its place: 0 and 1 are the first pair. */
  readonly n: number;
  readonly arm: Arm;
  /** The day it is measured from. */
  readonly from: string;
}

/** Which way the n-th case follows: in every pair one of each, and chance decides which comes first. */
export const armOf = (seed: string, n: number): Arm => {
  const first =
    createHash('sha256')
      .update(`${seed}|${Math.floor(n / 2)}`)
      .digest()[0]! & 1;
  return (first === 0) === (n % 2 === 0) ? 'a' : 'b';
};

/** The cases in the test, from the whole log. */
export function unitsOf(t: FollowUpTest, events: readonly CaseEvent[]): TestUnit[] {
  const start = t.startedAt.slice(0, 10);
  const joined = events
    .slice(t.afterEvents)
    .flatMap((e) =>
      e.type === 'case.opened' && e.kind !== 'query' && !t.enrolled.includes(e.caseId)
        ? [{ caseId: e.caseId, from: e.at.slice(0, 10) }]
        : [],
    );
  return [...t.enrolled.map((caseId) => ({ caseId, from: start })), ...joined]
    .slice(0, t.pairs * 2)
    .map((u, n) => ({ ...u, n, arm: armOf(t.seed, n) }));
}

/** The policy as it applies to one case, and the day before which nothing is sent about it. */
export function policyFor(
  policy: FollowUpPolicy,
  unit: TestUnit | undefined,
): { readonly policy: FollowUpPolicy; readonly heldUntil?: string; readonly way?: Way } {
  const t = policy.test;
  if (t === undefined || unit === undefined) return { policy };
  const way = t[unit.arm];
  const wait = way.nothing === true ? t.windowDays : (way.firstAfterDays ?? 0);
  return {
    way,
    policy: {
      ...policy,
      ...(way.subject !== undefined ? { subject: way.subject } : {}),
      ...(way.body !== undefined ? { body: way.body } : {}),
      ...(way.rechaseAfterDays !== undefined ? { rechaseAfterDays: way.rechaseAfterDays } : {}),
    },
    ...(wait > 0 ? { heldUntil: addDays(unit.from, wait) } : {}),
  };
}

export interface MeasuredUnit extends TestUnit {
  readonly party: string;
  /** Owed on the case's items the day it is measured from. */
  readonly asked: number;
  /** What came of it within the days. */
  readonly got: number;
  /** The last day it is measured on. */
  readonly until: string;
  readonly finished: boolean;
  /** Somebody wrote before the way allows: it still counts in the way it drew, and the result says how many there were. */
  readonly offPlan: boolean;
}

/** What came in on each case of the test, in the days it is measured for. Only the items it had at the start count. */
export function measureUnits(t: FollowUpTest, events: readonly CaseEvent[], state: LedgerState, asOf: string): MeasuredUnit[] {
  const items = new Map(state.expected.map((x) => [x.id, x]));
  return unitsOf(t, events).flatMap((u) => {
    const mine = events.filter((e) => e.caseId === u.caseId);
    const opened = mine.find((e): e is Extract<CaseEvent, { type: 'case.opened' }> => e.type === 'case.opened');
    if (opened === undefined) return [];
    const ids = new Set(opened.expectedIds);
    for (const e of events.slice(0, t.afterEvents))
      if (e.type === 'case.items_added' && e.caseId === u.caseId) for (const id of e.expectedIds) ids.add(id);
    const until = addDays(u.from, t.windowDays);
    let asked = 0;
    let got = 0;
    for (const id of ids) {
      const x = items.get(id);
      if (x === undefined || x.mark === 'reversed') continue;
      const came = paymentsOn(x, state);
      const before = came.filter((y) => y.day <= u.from).reduce((s, y) => s + y.amount, 0);
      const owed = Math.max(0, x.amount - before);
      asked += owed;
      got += Math.min(
        owed,
        came.filter((y) => y.day > u.from && y.day <= until).reduce((s, y) => s + y.amount, 0),
      );
    }
    const held = policyFor({ test: t } as FollowUpPolicy, u).heldUntil;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return [
      {
        ...u,
        party: opened.party,
        asked: r2(asked),
        got: r2(got),
        until,
        // a payment made on the last day is given two to show in the records
        finished: asOf > addDays(until, PROMISE_GRACE_DAYS),
        offPlan: held !== undefined && mine.some((e) => e.type === 'chaser.sent' && e.at.slice(0, 10) < held),
      },
    ];
  });
}
