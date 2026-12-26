/**
 * ADR 0111 — what XO can show it brought in, a month at a time, for the customer to accept or strike out.
 *
 *   results/<YYYY-MM>.json   what people said about each line, and once the month is closed, its lines as they were, sealed
 *
 * While a month is open its lines are worked out from the ledgers, the case log and the fair tests every time they are asked for. The
 * terms of a fee, if there is one, are the plan's (`results` in the plans configuration). XO takes no payment here: it says what the
 * accepted results come to.
 */
import { randomBytes } from 'node:crypto';
import { partyKey } from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { ledgerState, paymentsOn, type CaseEvent, type LedgerState } from '@xo/ledger';
import {
  fee,
  monthIsOver,
  recovered,
  sinceClosed,
  totals,
  type AskedFor,
  type FeeTerms,
  type NotCounted,
  type ResultLine,
  type Said,
  type Say,
  type Totals,
} from '@xo/results';
import { digestOf, seal, type Sealed } from '@xo/sealed-files';
import { listTests, type FairTest } from '../fair-tests/service.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { organizationStoreFor } from '../organizations/organization.js';
import { loadPlans, planIdOf } from '../plans/plans.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);

export interface CurrencyTotals extends Totals {
  readonly currency: string;
}
export interface Fee {
  readonly terms: FeeTerms;
  readonly amount: number;
  readonly capped: boolean;
  /** Below nothing: money given back beyond what the month brought, taken off the next one. */
  readonly carry: number;
}
export interface ClosedMonth {
  readonly statementId: string;
  readonly workspaceId: string;
  readonly month: string;
  readonly closedAt: string;
  readonly closedBy: string;
  readonly lines: readonly (ResultLine & { readonly said: Say['say']; readonly why?: string })[];
  readonly totals: readonly CurrencyTotals[];
  readonly fee?: Fee;
}
interface MonthDoc {
  readonly schema: 'xo.results-month.v1';
  readonly month: string;
  readonly said: Readonly<Record<string, Said>>;
  readonly closed?: Sealed<ClosedMonth>;
  /** When the daily brief was told this month waits to be accepted (or that there was nothing in it). */
  readonly told?: string;
}
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const keyOf = (month: string) => {
  if (!MONTH.test(month)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"month" is YYYY-MM');
  return `results/${month}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

// ---- what was found, asked for, and came in -------------------------------------------------------------------------------------

/** Every line asked about because it was short of the agreement, by the day it was first asked: a letter that went, or a person's word. */
export function askedFor(events: readonly CaseEvent[]): AskedFor[] {
  const party = new Map<string, string>();
  const drafts = new Map<string, Extract<CaseEvent, { type: 'chaser.drafted' }>>();
  const agreed = new Set<string>();
  const out = new Map<string, AskedFor>();
  const add = (caseId: string, at: string, lines: readonly { reference: string; expected?: number; short?: number; itemId?: string }[]) => {
    for (const l of lines)
      if (l.itemId !== undefined && l.expected !== undefined && l.short !== undefined && !out.has(l.itemId))
        out.set(l.itemId, {
          id: l.itemId,
          reference: l.reference,
          party: party.get(caseId) ?? '',
          askedOn: at.slice(0, 10),
          agreed: l.expected,
          missing: l.short,
          why: '',
        });
  };
  for (const e of events) {
    if (e.type === 'case.opened') {
      party.set(e.caseId, e.party);
      if (e.about === 'agreed') agreed.add(e.caseId);
    } else if (!agreed.has(e.caseId)) continue;
    else if (e.type === 'chaser.drafted') drafts.set(e.draftId, e);
    else if (e.type === 'chaser.sent') add(e.caseId, e.at, drafts.get(e.draftId)?.lines ?? []);
    else if (e.type === 'case.told') add(e.caseId, e.at, e.lines);
  }
  return [...out.values()];
}

interface LedgerNow {
  readonly d: LedgerDefinition;
  readonly state: LedgerState;
  readonly cases: readonly CaseEvent[];
  readonly asked: readonly AskedFor[];
}
async function ledgersNow(c: Where, today: string): Promise<LedgerNow[]> {
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const out: LedgerNow[] = [];
  for (const d of await ledgers.list()) {
    const cases = await ledgers.caseEvents(d.ledgerId);
    if (cases.length === 0) continue;
    out.push({ d, state: ledgerState(await ledgers.events(d.ledgerId), d.policy, today), cases, asked: askedFor(cases) });
  }
  return out;
}
const monthsOf = (day: string) => day.slice(0, 7);

/** The money found and come in, by ledger, company and month: one line each, so a person can judge it by the company it came from. */
function foundLines(all: readonly LedgerNow[], tested: ReadonlySet<string>): ReadonlyMap<string, readonly ResultLine[]> {
  const by = new Map<string, ResultLine[]>();
  for (const { d, state, asked } of all) {
    const items = new Map(state.expected.map((x) => [x.id, x]));
    const groups = new Map<string, { a: AskedFor; amount: number }[]>();
    for (const a of asked) {
      const x = items.get(a.id);
      // money a fair test counts already is not counted a second time
      if (x === undefined || tested.has(a.id) || x.mark === 'reversed') continue;
      for (const p of recovered(a, paymentsOn(x, state))) {
        const k = `${partyKey(a.party)}|${monthsOf(p.day)}`;
        groups.set(k, [...(groups.get(k) ?? []), { a, amount: p.amount }]);
      }
    }
    for (const [k, xs] of groups) {
      const month = k.slice(k.lastIndexOf('|') + 1);
      const refs = [...new Set(xs.map((x) => x.a.reference))];
      const first = xs.map((x) => x.a.askedOn).sort()[0]!;
      by.set(month, [
        ...(by.get(month) ?? []),
        {
          id: `found:${d.ledgerId}:${digestOf(k).slice(0, 16)}`,
          kind: 'found',
          label: xs[0]!.a.party,
          amount: r2(xs.reduce((n, x) => n + x.amount, 0)),
          currency: d.policy.currency,
          how: `${plural(refs.length, 'line')} below the agreed rate, first asked about on ${first}, then paid: ${refs.slice(0, 5).join(', ')}${refs.length > 5 ? ` and ${refs.length - 5} more` : ''}`,
          ref: `ledger:${d.ledgerId}`,
        },
      ]);
    }
  }
  return by;
}

/** What a finished test shows XO caused: the low end of the range, and only where sending something beat the other way. */
function causedLines(tests: readonly FairTest[], month: string): ResultLine[] {
  return tests.flatMap((t): ResultLine[] => {
    const x = t.result?.comparison;
    if (t.status !== 'finished' || x === undefined || x.verdict === 'cannot_tell' || t.endedAt?.slice(0, 7) !== month) return [];
    const won = t.test[x.verdict];
    const lost = t.test[x.verdict === 'a' ? 'b' : 'a'];
    if (won.nothing === true || !(x.extra.low > 0)) return [];
    return [
      {
        id: `caused:${t.testId}`,
        kind: 'caused',
        label: `“${won.name}” against “${lost.name}”`,
        amount: r2(x.extra.low),
        currency: t.currency,
        how: `on ${x.pairs * 2} cases shared out by chance, between ${Math.round(x.extra.low).toLocaleString('en-IN')} and ${Math.round(x.extra.high).toLocaleString('en-IN')} more came in; the lower figure is counted`,
        ref: `test:${t.testId}`,
      },
    ];
  });
}
/** The ledger's items in the cases a finished test counted. */
function testedItems(all: readonly LedgerNow[], tests: readonly FairTest[]): Set<string> {
  const cases = new Set(tests.filter((t) => t.status === 'finished').flatMap((t) => (t.result?.cases ?? []).map((x) => x.caseId)));
  return new Set(
    all.flatMap(({ cases: es }) =>
      es.flatMap((e) => ((e.type === 'case.opened' || e.type === 'case.items_added') && cases.has(e.caseId) ? e.expectedIds : [])),
    ),
  );
}

/** Days after a reminder in which money that comes is often credited to it, by those who credit it. */
const AFTER_REMINDER = 14;

/** What came in that month soon after a reminder. It may have come anyway. */
function coincidence(all: readonly LedgerNow[], month: string): NotCounted[] {
  const by = new Map<string, number>();
  for (const { d, state, cases } of all) {
    const items = new Map(state.expected.map((x) => [x.id, x]));
    const drafts = new Map(cases.flatMap((e) => (e.type === 'chaser.drafted' ? [[e.draftId, e] as const] : [])));
    const sent = new Map<string, string[]>();
    for (const e of cases)
      if (e.type === 'chaser.sent')
        for (const i of drafts.get(e.draftId)?.items ?? []) sent.set(i.expectedId, [...(sent.get(i.expectedId) ?? []), e.at.slice(0, 10)]);
    for (const [id, days] of sent) {
      const x = items.get(id);
      if (x === undefined) continue;
      for (const p of paymentsOn(x, state))
        if (monthsOf(p.day) === month && days.some((s) => p.day >= s && Date.parse(p.day) - Date.parse(s) <= AFTER_REMINDER * 86_400_000))
          by.set(d.policy.currency, (by.get(d.policy.currency) ?? 0) + p.amount);
    }
  }
  return [...by].map(([currency, amount]) => ({
    label: `Paid within ${AFTER_REMINDER} days of a reminder`,
    amount: r2(amount),
    currency,
    why: 'Some of it would have come anyway. A fair test shows how much would not.',
  }));
}

// ---- a month --------------------------------------------------------------------------------------------------------------------

export interface MonthView {
  readonly month: string;
  /** `open`: not over yet. `to_accept`: over, and waiting for a person. */
  readonly state: 'open' | 'to_accept' | 'closed';
  readonly lines: readonly (ResultLine & { readonly said: Said | null })[];
  readonly totals: readonly CurrencyTotals[];
  readonly notCounted: readonly NotCounted[];
  readonly fee: Fee | null;
  readonly closed: { readonly at: string; readonly by: string; readonly statementId: string } | null;
}
const byCurrency = (lines: readonly ResultLine[], said: Readonly<Record<string, Say>>): CurrencyTotals[] =>
  [...new Set(lines.map((l) => l.currency))].sort().map((currency) => ({
    currency,
    ...totals(
      lines.filter((l) => l.currency === currency),
      said,
    ),
  }));

/** The fee terms of the organization's plan; undefined when the plan charges nothing for results. */
export async function feeTerms(c: Where): Promise<FeeTerms | undefined> {
  if (c.workspace.orgId === undefined) return undefined;
  const org = await organizationStoreFor(c.dataConfig.dataRootDir).get(c.workspace.orgId);
  if (org === undefined) return undefined;
  const plans = await loadPlans(c.dataConfig);
  return plans.plans[planIdOf(org, plans)]?.results;
}

interface Everything {
  readonly found: ReadonlyMap<string, readonly ResultLine[]>;
  readonly tests: readonly FairTest[];
  readonly all: readonly LedgerNow[];
  readonly docs: readonly MonthDoc[];
  readonly terms: FeeTerms | undefined;
  readonly today: string;
}
async function gather(c: Where, now: Date): Promise<Everything> {
  const today = now.toISOString().slice(0, 10);
  const [all, tests, docs, terms] = await Promise.all([
    ledgersNow(c, today),
    listTests(c),
    listDocs<MonthDoc>(store(c), 'results'),
    feeTerms(c),
  ]);
  return { found: foundLines(all, testedItems(all, tests)), tests, all, docs, terms, today };
}

/** The first month after the closed ones carries what changed about them since. */
function changedSince(e: Everything, month: string): ResultLine[] {
  const closed = e.docs.filter((d) => d.closed !== undefined);
  const last = closed
    .map((d) => d.month)
    .sort()
    .at(-1);
  if (last === undefined || month !== [...months(e)].filter((m) => m > last).sort()[0]) return [];
  return sinceClosed(
    closed.flatMap((d) =>
      d.closed!.body.lines.map(({ said, why: _w, ...line }) => ({ month: d.month, line, accepted: said === 'accepted' })),
    ),
    [...e.found].flatMap(([m, ls]) => ls.map((line) => ({ month: m, line }))),
  );
}
/** Every month with something to show, and the one before this. */
function months(e: Pick<Everything, 'found' | 'tests' | 'docs' | 'today'>): Set<string> {
  const prev = new Date(Date.UTC(Number(e.today.slice(0, 4)), Number(e.today.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
  return new Set([
    e.today.slice(0, 7),
    prev,
    ...e.found.keys(),
    ...e.docs.map((d) => d.month),
    ...e.tests.flatMap((t) => (t.status === 'finished' && t.endedAt !== undefined ? [t.endedAt.slice(0, 7)] : [])),
  ]);
}

function feeOf(e: Everything, month: string, lines: readonly ResultLine[], said: Readonly<Record<string, Say>>): Fee | null {
  if (e.terms === undefined) return null;
  const mine = byCurrency(lines, said).find((t) => t.currency === e.terms!.currency);
  const before = e.docs
    .filter((d) => d.closed !== undefined && d.month < month)
    .sort((a, b) => a.month.localeCompare(b.month))
    .at(-1)?.closed?.body.fee;
  return { terms: e.terms, ...fee(e.terms, mine?.accepted ?? 0, before?.carry ?? 0) };
}

function viewOf(e: Everything, month: string): MonthView {
  const doc = e.docs.find((d) => d.month === month);
  const notCounted = coincidence(e.all, month);
  if (doc?.closed !== undefined) {
    const b = doc.closed.body;
    return {
      month,
      state: 'closed',
      lines: b.lines.map(({ said: _s, why: _w, ...l }) => ({ ...l, said: doc.said[l.id] ?? null })),
      totals: b.totals,
      notCounted,
      fee: b.fee ?? null,
      closed: { at: b.closedAt, by: b.closedBy, statementId: b.statementId },
    };
  }
  const said = doc?.said ?? {};
  const lines = [...(e.found.get(month) ?? []), ...causedLines(e.tests, month), ...changedSince(e, month)].sort(
    (a, b) => b.amount - a.amount,
  );
  return {
    month,
    state: monthIsOver(month, e.today) ? 'to_accept' : 'open',
    lines: lines.map((l) => ({ ...l, said: said[l.id] ?? null })),
    totals: byCurrency(lines, said),
    notCounted,
    fee: feeOf(e, month, lines, said),
    closed: null,
  };
}

export interface ResultsView {
  readonly months: readonly MonthView[];
  /** Found and asked for, and not in yet. */
  readonly waiting: readonly { readonly currency: string; readonly amount: number; readonly lines: number }[];
  readonly fee: FeeTerms | null;
}
export async function results(c: Where, now = new Date()): Promise<ResultsView> {
  const e = await gather(c, now);
  const waiting = new Map<string, { amount: number; lines: number }>();
  for (const { d, state, asked } of e.all) {
    const items = new Map(state.expected.map((x) => [x.id, x]));
    for (const a of asked) {
      const x = items.get(a.id);
      if (x === undefined || x.mark !== undefined) continue;
      const left = r2(a.agreed - x.received - (x.deducted ?? 0));
      const short = Math.min(left, a.missing);
      if (short <= (d.policy.tolerance ?? 1)) continue;
      const w = waiting.get(d.policy.currency) ?? { amount: 0, lines: 0 };
      waiting.set(d.policy.currency, { amount: r2(w.amount + short), lines: w.lines + 1 });
    }
  }
  return {
    months: [...months(e)]
      .sort((a, b) => b.localeCompare(a))
      .slice(0, 24)
      .map((m) => viewOf(e, m)),
    waiting: [...waiting].map(([currency, w]) => ({ currency, ...w })),
    fee: e.terms ?? null,
  };
}
export async function month(c: Where, m: string, now = new Date()): Promise<MonthView> {
  keyOf(m);
  return viewOf(await gather(c, now), m);
}

/** A person's word on one line, or on every line nobody has spoken on. */
export async function sayAbout(
  c: Where,
  m: string,
  i: { readonly lineId?: string; readonly say: Say },
  by: string,
  now = new Date(),
): Promise<MonthView> {
  const view = await month(c, m, now);
  if (view.state === 'closed') return refuse('this month is closed', 'closed');
  const which = i.lineId === undefined ? view.lines.filter((l) => l.said === null) : view.lines.filter((l) => l.id === i.lineId);
  if (i.lineId !== undefined && which.length === 0) throw new NotFoundError('no such line in this month');
  await updateDoc<MonthDoc>(store(c), c.workspace.workspaceId, keyOf(m), (cur) => ({
    ...(cur ?? {}),
    schema: 'xo.results-month.v1',
    month: m,
    said: { ...(cur?.said ?? {}), ...Object.fromEntries(which.map((l) => [l.id, { ...i.say, by, at: now.toISOString() }])) },
  }));
  return month(c, m, now);
}

/** Once a month: whether the month that just ended has something to accept, for the daily brief. Undefined when that was said already. */
export async function monthToAccept(c: Where, now = new Date()): Promise<{ readonly month: string; readonly lines: number } | undefined> {
  const m = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  if ((await readDoc<MonthDoc>(store(c), keyOf(m)))?.told !== undefined) return undefined;
  const view = await month(c, m, now);
  await updateDoc<MonthDoc>(store(c), c.workspace.workspaceId, keyOf(m), (cur) => ({
    ...(cur ?? { schema: 'xo.results-month.v1', month: m, said: {} }),
    told: now.toISOString(),
  }));
  return view.state === 'to_accept' && view.lines.length > 0 ? { month: m, lines: view.lines.length } : undefined;
}

/** Closes a month: its lines, what was said about each and what they come to are fixed and sealed. */
export async function closeMonth(c: Where, m: string, by: string, now = new Date()): Promise<MonthView> {
  const e = await gather(c, now);
  const view = viewOf(e, m);
  if (view.state === 'closed') return view;
  if (view.state === 'open') return refuse('this month is not over yet: more can still come in', 'not_over');
  if (view.lines.length === 0) return refuse('there is nothing in this month to close', 'empty');
  if (view.lines.some((l) => l.said === null)) return refuse('accept or strike out every line first', 'undecided');
  const earlier = [...months(e)].filter((x) => x < m && monthIsOver(x, e.today));
  if (earlier.some((x) => viewOf(e, x).state === 'to_accept' && viewOf(e, x).lines.length > 0))
    return refuse('close the months before it first', 'earlier_open');
  const keys = await approvalKeyring(c.dataConfig.dataRootDir, c.env);
  await updateDoc<MonthDoc>(store(c), c.workspace.workspaceId, keyOf(m), (cur) => {
    if (cur === undefined || cur.closed !== undefined) return undefined;
    const body: ClosedMonth = {
      statementId: `rs_${randomBytes(10).toString('hex')}`,
      workspaceId: c.workspace.workspaceId,
      month: m,
      closedAt: now.toISOString(),
      closedBy: by,
      lines: view.lines.map(({ said, ...l }) => ({ ...l, said: said!.say, ...(said!.say === 'struck_out' ? { why: said!.why } : {}) })),
      totals: view.totals,
      ...(view.fee !== null ? { fee: view.fee } : {}),
    };
    return { ...cur, closed: seal(body, keys.active) };
  });
  return month(c, m, now);
}
export const statementFile = async (c: Where, m: string): Promise<Sealed<ClosedMonth> | undefined> =>
  (await readDoc<MonthDoc>(store(c), keyOf(m)))?.closed;
