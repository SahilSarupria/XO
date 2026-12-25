/**
 * E4 — the pilot report: the pilot's outcome measured against the team's manual baseline. It puts the four numbers the team
 * knows from before XO next to what XO recorded (hours a month-end takes, errors caught, errors made, days to close a month, and
 * the unexplained balance and days sales outstanding when there is a baseline for them), gives every success criterion of the
 * scorecard (now including those only people or another ledger can supply), and says which exit the pilot's rules point to.
 *
 * Every number says what it was worked out from; a number without its baseline, or a measure nobody recorded, is shown as not
 * measured rather than guessed. Generic: nothing here names a business.
 */
import { ledgerState, type CaseEvent, type LedgerEvent, type LedgerPolicy } from '@xo/ledger';
import type { Criterion, PilotFacts } from './scorecard.js';
import { currentBaseline, type PilotBaseline, type PilotRecord } from './pilot.js';

const DAY = 86_400_000;
const MONTH_DAYS = 30.4;
const round1 = (n: number) => Math.round(n * 10) / 10;
export const daysIn = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;

/** The months (`YYYY-MM`) a period touches. */
export function monthsIn(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const end = to.slice(0, 7);
  for (let guard = 0; guard < 240; guard++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    out.push(k);
    if (k >= end) break;
    m++;
    if (m === 13) [y, m] = [y + 1, 1];
  }
  return out;
}

const lastDayOf = (month: string): string => {
  const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

const median = (xs: readonly number[]): number | undefined => {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

const latest = <T extends { at: string }>(xs: readonly T[]): T | undefined => [...xs].sort((a, b) => a.at.localeCompare(b.at)).at(-1);

/** What the pilot record supplies to the scorecard for a period. */
export function recordFacts(r: PilotRecord, from: string, to: string, currency: string): PilotFacts {
  const months = new Set(monthsIn(from, to));
  // what is recorded now: a month's hours, its close and its cost are often recorded after it ends, so entries are chosen by the
  // month they are about, not by when they were recorded (a recorded report keeps what its gates were at the time)
  const entries = r.entries;
  const evalField = latest(entries.filter((e) => e.kind === 'evaluation' && e.measure === 'field_accuracy'));
  const evalMatch = latest(entries.filter((e) => e.kind === 'evaluation' && e.measure === 'false_matches'));
  const sumBy = (kind: 'time' | 'running_cost') => {
    const per = new Map<string, number>();
    for (const e of entries)
      if (e.kind === kind && months.has(e.period))
        per.set(e.period, (per.get(e.period) ?? 0) + (e.kind === 'time' ? e.hours : e.kind === 'running_cost' ? e.amount : 0));
    return per;
  };
  const hours = sumBy('time');
  const cost = sumBy('running_cost');
  const core = latest(entries.filter((e) => e.kind === 'core_check'));
  const answers = Object.values(r.satisfaction);
  const mean = (m: ReadonlyMap<string, number>) => [...m.values()].reduce((s, x) => s + x, 0) / m.size;
  return {
    ...(evalField?.kind === 'evaluation' && evalField.measure === 'field_accuracy'
      ? {
          fieldAccuracy: {
            period: evalField.period,
            checked: evalField.checked,
            right: evalField.right,
            missesReported: evalField.missesReported,
          },
        }
      : {}),
    ...(evalMatch?.kind === 'evaluation' && evalMatch.measure === 'false_matches'
      ? { blindMonth: { period: evalMatch.period, matches: evalMatch.matches, falseMatches: evalMatch.falseMatches } }
      : {}),
    ...(hours.size > 0 ? { loggedMonthHours: { hoursPerMonth: round1(mean(hours)), months: hours.size } } : {}),
    ...(core?.kind === 'core_check' ? { coreCheck: { commit: core.commit, passed: core.passed, at: core.at } } : {}),
    ...(answers.length > 0
      ? { satisfaction: { mean: round1(answers.reduce((s, a) => s + a.score, 0) / answers.length), answers: answers.length } }
      : {}),
    ...(cost.size > 0 ? { runningCost: { perMonth: Math.round(mean(cost) * 100) / 100, months: cost.size, currency } } : {}),
  };
}

const firstRecorded = (events: readonly LedgerEvent[]): Map<string, string> => {
  const at = new Map<string, string>();
  for (const e of events) {
    if ((e.type === 'expected.recorded' || e.type === 'received.recorded') && !at.has(e.item.id)) at.set(e.item.id, e.at.slice(0, 10));
  }
  return at;
};

/** Days sales outstanding of a ledger of what others owe: what is outstanding at the period's end, as days of what was raised in it. */
export function dsoFacts(
  events: readonly LedgerEvent[],
  policy: LedgerPolicy,
  from: string,
  to: string,
  ledger: string,
): PilotFacts['dso'] {
  const recorded = firstRecorded(events);
  const st = ledgerState(events, policy, to);
  const billed = st.expected
    .filter((e) => {
      const at = recorded.get(e.id);
      return at !== undefined && at >= from && at <= to;
    })
    .reduce((s, e) => s + e.amount, 0);
  if (billed <= 0) return undefined;
  const outstanding = Math.round(st.summary.outstanding * 100) / 100;
  return { days: round1((outstanding / billed) * daysIn(from, to)), ledger, outstanding, billed: Math.round(billed * 100) / 100 };
}

/**
 * A ledger of money held for others: the items that fell due in the period, those not paid on by their due date (by the dates of
 * the payments matched to them), and those of the late ones that reached the ledger too late to show as due soon in time.
 */
export function heldFacts(
  events: readonly LedgerEvent[],
  policy: LedgerPolicy,
  from: string,
  to: string,
  ledger: string,
): PilotFacts['held'] {
  const st = ledgerState(events, policy, to);
  const recorded = firstRecorded(events);
  const paidOn = new Map(st.received.map((r) => [r.id, r.date] as const));
  const tolerance = policy.tolerance ?? 1;
  const warningDays = policy.dueSoonDays ?? 3;
  const closed = new Set(['written_off', 'reversed', 'disputed']);
  const due = st.expected.filter((e) => e.dueDate !== undefined && e.dueDate >= from && e.dueDate <= to && !closed.has(e.status));
  let late = 0;
  let unwarned = 0;
  for (const e of due) {
    if (e.dueDate! >= to) continue; // due on the last day: not late yet
    const paidByDue = e.matches.filter((m) => (paidOn.get(m.receivedId) ?? '9999-12-31') <= e.dueDate!).reduce((s, m) => s + m.amount, 0);
    if (paidByDue >= e.amount - tolerance) continue;
    late++;
    const warnFrom = new Date(Date.parse(`${e.dueDate!}T00:00:00Z`) - warningDays * DAY).toISOString().slice(0, 10);
    if ((recorded.get(e.id) ?? e.dueDate!) > warnFrom) unwarned++;
  }
  return { ledger, due: due.length, late, unwarned, warningDays };
}

const EXPECTED_DIFFERENCES = new Set(['part_paid', 'overpaid', 'rate_difference']);
const RECEIVED_DIFFERENCES = new Set(['unmatched', 'duplicate']);

/**
 * Differences XO found in the period: items that, on any day of it, were short or over paid, at a different rate, or receipts
 * nobody could place or paid twice, counted once each, and the lines of formal queries raised in it.
 */
export function differencesFound(
  events: readonly LedgerEvent[],
  cases: readonly CaseEvent[],
  policy: LedgerPolicy,
  from: string,
  to: string,
): number {
  const dates = [...new Set(events.map((e) => e.at.slice(0, 10)).filter((d) => d >= from && d <= to)), to].sort();
  const found = new Set<string>();
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  for (const d of dates.slice(-400)) {
    const st = ledgerState(
      sorted.filter((e) => e.at.slice(0, 10) <= d),
      policy,
      d,
    );
    for (const e of st.expected) if (EXPECTED_DIFFERENCES.has(e.status)) found.add(`e:${e.id}`);
    for (const r of st.received) if (RECEIVED_DIFFERENCES.has(r.status) && r.date >= from) found.add(`r:${r.id}`);
  }
  for (const c of cases)
    if (c.type === 'case.query_lines' && c.at.slice(0, 10) >= from && c.at.slice(0, 10) <= to)
      for (const l of c.lines) found.add(`q:${c.caseId}:${l.reference}`);
  return found.size;
}

export interface Comparison {
  readonly measure: string;
  readonly unit: string;
  readonly baseline?: number;
  readonly measured?: number;
  /** Measured against baseline, in percent (negative: lower). */
  readonly change?: number;
  /** Whether the pilot did better than the baseline; null when either side is missing or they are equal. */
  readonly better: boolean | null;
  readonly basis: string;
}

function compare(
  measure: string,
  unit: string,
  lowerIsBetter: boolean,
  baseline: number | undefined,
  measured: number | undefined,
  basis: string,
): Comparison {
  const both = baseline !== undefined && measured !== undefined;
  return {
    measure,
    unit,
    ...(baseline !== undefined ? { baseline } : {}),
    ...(measured !== undefined ? { measured } : {}),
    ...(both && baseline !== 0 ? { change: Math.round(((measured - baseline) / baseline) * 1000) / 10 } : {}),
    better: !both || measured === baseline ? null : lowerIsBetter ? measured < baseline : measured > baseline,
    basis,
  };
}

export interface ReportInputs {
  readonly from: string;
  readonly to: string;
  readonly record: PilotRecord;
  readonly criteria: readonly Criterion[];
  readonly events: readonly LedgerEvent[];
  readonly cases: readonly CaseEvent[];
  readonly policy: LedgerPolicy;
  readonly unexplainedBalance: number;
  readonly facts: PilotFacts;
}

export type Exit = 'convert' | 'extend' | 'stop' | 'not_decided';

export interface PilotReport {
  readonly from: string;
  readonly to: string;
  readonly baseline: (PilotBaseline & { readonly by: string; readonly at: string }) | null;
  readonly comparison: readonly Comparison[];
  readonly criteria: readonly Criterion[];
  readonly summary: {
    readonly mustMet: number;
    readonly mustFailed: number;
    readonly mustNotMeasured: number;
    readonly shouldMissed: number;
  };
  readonly exit: { readonly decision: Exit; readonly why: string; readonly rule: string };
  /** What is still to record before every criterion can be measured. */
  readonly toRecord: readonly string[];
}

export const EXIT_RULE =
  'Stop when a must-pass gate fails in two reports for different period ends; convert when every must-pass and every should-pass gate is met; extend four weeks when every must-pass gate is met and one or two should-pass gates miss. A should-pass gate not measured counts as missed. This reading of the pilot definition is for the pilot owner to confirm.';

export function pilotReport(i: ReportInputs): PilotReport {
  const b = currentBaseline(i.record);
  const days = daysIn(i.from, i.to);
  const perMonth = (n: number) => round1((n * MONTH_DAYS) / days);
  const c6 = i.criteria.find((c) => c.n === 6);
  const minutesNow = i.facts.loggedMonthHours !== undefined ? i.facts.loggedMonthHours.hoursPerMonth * 60 : undefined;
  const wrong = i.cases.filter(
    (e) => e.type === 'chaser.reported_wrong' && e.at.slice(0, 10) >= i.from && e.at.slice(0, 10) <= i.to,
  ).length;
  const undone = i.events.filter((e) => e.type === 'match.undone' && e.at.slice(0, 10) >= i.from && e.at.slice(0, 10) <= i.to).length;
  const caught = differencesFound(i.events, i.cases, i.policy, i.from, i.to);
  const closes = i.record.entries.filter((e) => e.kind === 'month_closed' && monthsIn(i.from, i.to).includes(e.period));
  const latestClose = new Map<string, string>();
  for (const e of [...closes].sort((x, y) => x.at.localeCompare(y.at)))
    if (e.kind === 'month_closed') latestClose.set(e.period, e.closedOn);
  const closeDays = [...latestClose].map(([m, on]) => Math.max(0, daysIn(lastDayOf(m), on) - 1));
  const medianClose = median(closeDays);
  const hoursMeasured = minutesNow !== undefined ? round1(minutesNow / 60) : c6?.value !== undefined ? round1(c6.value / 60) : undefined;
  const comparison: Comparison[] = [
    compare(
      'Hours a month-end takes',
      'hours a month',
      true,
      b?.monthEndHours,
      hoursMeasured,
      i.facts.loggedMonthHours !== undefined
        ? `Logged by the team over ${i.facts.loggedMonthHours.months} ${i.facts.loggedMonthHours.months === 1 ? 'month' : 'months'}.`
        : 'Estimated from the decisions people made, at the stated minutes per decision: log the team’s hours to measure it.',
    ),
    compare(
      'Errors caught',
      'a month',
      false,
      b?.errorsCaught,
      perMonth(caught),
      `${caught} differences found in ${days} days (short or over payments, rate differences, receipts nobody could place or paid twice, query lines), as a month.`,
    ),
    compare(
      'Errors made',
      'a month',
      true,
      b?.errorsMade,
      perMonth(wrong + undone),
      `${wrong} follow-ups reported wrong and ${undone} matches a person undid in ${days} days, as a month.`,
    ),
    compare(
      'Days to close a month',
      'calendar days',
      true,
      b?.daysToClose,
      medianClose,
      closeDays.length === 0
        ? 'No month in the period has been recorded as closed.'
        : `The middle of ${closeDays.length} ${closeDays.length === 1 ? 'month' : 'months'} recorded as closed, from the month’s last day.`,
    ),
    compare(
      'Unexplained balance',
      'at the period’s end',
      true,
      b?.unexplainedBalance,
      i.unexplainedBalance,
      'Money received and not explained by a match.',
    ),
    compare(
      'Days sales outstanding',
      'days',
      true,
      b?.dsoDays,
      i.facts.dso?.days,
      i.facts.dso === undefined ? 'Name the ledger of what customers owe to measure it.' : `Of “${i.facts.dso.ledger}”.`,
    ),
  ];

  const must = i.criteria.filter((c) => c.gate === 'must');
  const should = i.criteria.filter((c) => c.gate === 'should');
  const shouldMissed = should.filter((c) => c.met !== true);
  // each recorded report counts once per period end, and one recorded for this report's own end is this report
  const byEnd = new Map<string, Extract<PilotRecord['entries'][number], { kind: 'report' }>>();
  for (const e of i.record.entries) if (e.kind === 'report' && e.to !== i.to) byEnd.set(e.to, e);
  const failedBefore = new Map<number, number>();
  for (const e of byEnd.values())
    for (const g of e.gates) if (g.gate === 'must' && g.met === false) failedBefore.set(g.n, (failedBefore.get(g.n) ?? 0) + 1);
  const twice = must.filter((c) => (failedBefore.get(c.n) ?? 0) + (c.met === false ? 1 : 0) >= 2);
  const failed = must.filter((c) => c.met === false);
  const unknown = must.filter((c) => c.met === null);
  const list = (cs: readonly Criterion[]) => cs.map((c) => `${c.n} (${c.measure.toLowerCase()})`).join(', ');
  const exit: PilotReport['exit'] =
    twice.length > 0
      ? { decision: 'stop', why: `Must-pass gate ${list(twice)} failed in two reports.`, rule: EXIT_RULE }
      : unknown.length > 0
        ? { decision: 'not_decided', why: `Must-pass gate ${list(unknown)} is not measured yet.`, rule: EXIT_RULE }
        : failed.length > 0
          ? {
              decision: 'not_decided',
              why: `Must-pass gate ${list(failed)} failed once: fix it and record the next report.`,
              rule: EXIT_RULE,
            }
          : shouldMissed.length === 0
            ? { decision: 'convert', why: 'Every must-pass and should-pass gate is met.', rule: EXIT_RULE }
            : shouldMissed.length <= 2
              ? { decision: 'extend', why: `Every must-pass gate is met; should-pass ${list(shouldMissed)} missed.`, rule: EXIT_RULE }
              : {
                  decision: 'not_decided',
                  why: `Every must-pass gate is met, but ${shouldMissed.length} should-pass gates missed (more than two).`,
                  rule: EXIT_RULE,
                };

  const toRecord = [
    ...(b === undefined ? ['the team’s baseline from before XO'] : []),
    ...(b !== undefined && b.unexplainedBalance === undefined ? ['the baseline unexplained balance'] : []),
    ...(b !== undefined && b.dsoDays === undefined ? ['the baseline days sales outstanding'] : []),
    ...(b !== undefined && b.hourlyCost === undefined ? ['the cost of an hour of the team’s time'] : []),
    ...(i.facts.loggedMonthHours === undefined ? ['the hours the team spends on a month'] : []),
    ...(closeDays.length === 0 ? ['the day each month is closed'] : []),
    ...(i.facts.fieldAccuracy === undefined ? ['the labelled month’s field accuracy'] : []),
    ...(i.facts.blindMonth === undefined ? ['the labelled month’s false matches'] : []),
    ...(i.facts.coreCheck === undefined ? ['the release check of the core'] : []),
    ...(i.facts.runningCost === undefined ? ['the running cost for a month'] : []),
    ...(i.facts.satisfaction === undefined ? ['the team’s satisfaction'] : []),
    ...(i.facts.dso === undefined ? ['which ledger holds what customers owe, for days sales outstanding'] : []),
    ...(i.facts.held === undefined ? ['which ledger holds money for others'] : []),
  ];
  return {
    from: i.from,
    to: i.to,
    baseline: b ?? null,
    comparison,
    criteria: i.criteria,
    summary: {
      mustMet: must.filter((c) => c.met === true).length,
      mustFailed: failed.length,
      mustNotMeasured: unknown.length,
      shouldMissed: shouldMissed.length,
    },
    exit,
    toRecord,
  };
}
