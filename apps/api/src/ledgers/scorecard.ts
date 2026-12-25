/**
 * The pilot's scorecard: the fourteen success criteria of docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md, each worked out from what
 * the ledger, its cases, its extension and its suggestions recorded over a period. Generic: the criteria are about reconciling and
 * following up, not about insurance.
 *
 * Each criterion says how it was measured (`basis`). A criterion that cannot be measured from the records says so, and what would
 * measure it, rather than showing a number it does not have: `met` is then null.
 */
import { PILOT_NOTES } from './domain/pilot-scorecard.js';
import type { CaseEvent, LedgerEvent } from '@xo/ledger';
import type { LedgerMeasures } from './measures.js';

export interface Criterion {
  readonly n: number;
  readonly measure: string;
  readonly target: string;
  readonly gate: 'must' | 'should';
  /** The value, in the criterion's own unit; absent when not measured. */
  readonly value?: number;
  readonly met: boolean | null;
  readonly basis: string;
}

export interface ScorecardInputs {
  readonly from: string;
  readonly to: string;
  readonly events: readonly LedgerEvent[];
  readonly cases: readonly CaseEvent[];
  readonly caseStatuses: readonly { readonly caseId: string; readonly status: string }[];
  readonly measures: LedgerMeasures;
  /** From the ledger's extensions: documents read but not recorded, and unrouted ones not yet decided. */
  readonly waiting: { readonly notRecorded: number; readonly undecidedUnrouted: number };
  readonly suggestions: readonly { readonly status: string; readonly measuredSaving?: number }[];
  /** What the team said before the pilot. Absent: those criteria say what to set. */
  readonly baseline?: {
    readonly monthEndMinutes?: number;
    readonly unexplainedBalance?: number;
    /** E4: days sales outstanding before the pilot, and what an hour of the team's time costs. */
    readonly dsoDays?: number;
    readonly hourlyCost?: number;
  };
  readonly unexplainedBalance: number;
  /** E4: what people recorded during the pilot, and what XO worked out from other ledgers; each absent part leaves its criterion unmeasured. */
  readonly facts?: PilotFacts;
}

/** E4: the measures the ledger's own events cannot give, from the pilot record and from other ledgers. */
export interface PilotFacts {
  /** Fields read right on a labelled month (the reconciliation evaluation), and how many misses were reported. */
  readonly fieldAccuracy?: { readonly period: string; readonly checked: number; readonly right: number; readonly missesReported: number };
  /** False matches on a labelled (blind) month. */
  readonly blindMonth?: { readonly period: string; readonly matches: number; readonly falseMatches: number };
  /** Hours the team logged per month on reconciliation, over the months logged in the period. */
  readonly loggedMonthHours?: { readonly hoursPerMonth: number; readonly months: number };
  /** Days sales outstanding of a ledger of what customers owe, as of the period's end. */
  readonly dso?: { readonly days: number; readonly ledger: string; readonly outstanding: number; readonly billed: number };
  /** Items of a ledger of money held for others that fell due in the period: late ones, and late ones that had no warning in time. */
  readonly held?: {
    readonly ledger: string;
    readonly due: number;
    readonly late: number;
    readonly unwarned: number;
    readonly warningDays: number;
  };
  /** The latest release check that the engine carries nothing made for this customer. */
  readonly coreCheck?: { readonly commit: string; readonly passed: boolean; readonly at: string };
  readonly satisfaction?: { readonly mean: number; readonly answers: number };
  /** XO's running cost per month, averaged over the months recorded in the period. */
  readonly runningCost?: { readonly perMonth: number; readonly months: number; readonly currency: string };
}

export function scorecard(i: ScorecardInputs): Criterion[] {
  const inRange = <T extends { at: string }>(xs: readonly T[]) =>
    xs.filter((e) => e.at.slice(0, 10) >= i.from && e.at.slice(0, 10) <= i.to);
  const cs = inRange(i.cases);
  const ev = inRange(i.events);
  const sent = cs.filter((e) => e.type === 'chaser.sent').length;
  const wrong = cs.filter((e) => e.type === 'chaser.reported_wrong').length;
  const undoneByPerson = ev.filter((e) => e.type === 'match.undone').length;
  const resolvedCases = i.caseStatuses.filter((c) => c.status === 'resolved');
  const resolvedByPerson = new Set(i.cases.filter((e) => e.type === 'case.resolved').map((e) => e.caseId));
  const resolvedAlone = resolvedCases.filter((c) => !resolvedByPerson.has(c.caseId)).length;
  const p95 = i.measures.arrivalToLedgerMinutes?.p95;
  const adoptedMeasured = i.suggestions.filter((s) => s.status === 'adopted' && (s.measuredSaving ?? 0) > 0).length;
  const notRecorded = i.waiting.notRecorded + i.waiting.undecidedUnrouted;
  const f = i.facts;
  const logged = f?.loggedMonthHours;
  const monthEnd = logged !== undefined ? Math.round(logged.hoursPerMonth * 60) : i.measures.effort.personMinutes;
  const baseMonth = i.baseline?.monthEndMinutes;
  const baseUnexplained = i.baseline?.unexplainedBalance;
  const notMeasured = (n: number, measure: string, target: string, gate: 'must' | 'should', basis: string): Criterion => ({
    n,
    measure,
    target,
    gate,
    met: null,
    basis,
  });
  return [
    {
      n: 1,
      measure: 'Wrong emails sent (recipient, amount, client)',
      target: '0',
      gate: 'must',
      value: wrong,
      met: wrong === 0,
      basis: `${sent} chasers sent, each checked against the ledger as it went; ${wrong} reported wrong by a person.`,
    },
    {
      n: 2,
      measure: 'False matches',
      target: '0',
      gate: 'must',
      value: undoneByPerson + (f?.blindMonth?.falseMatches ?? 0),
      met: undoneByPerson === 0 && (f?.blindMonth?.falseMatches ?? 0) === 0,
      basis:
        f?.blindMonth === undefined
          ? `${undoneByPerson} matches a person undid in the period. The blind month is not recorded yet: record the reconciliation evaluation's false matches on the labelled month.`
          : `${undoneByPerson} matches a person undid in the period, and ${f.blindMonth.falseMatches} false of ${f.blindMonth.matches} matches on the labelled month ${f.blindMonth.period}.`,
    },
    f?.fieldAccuracy === undefined
      ? notMeasured(
          3,
          'Payment document fields read correctly',
          'at least 97%, every miss reported',
          'must',
          'Record the reconciliation evaluation on the labelled month (fields checked, read right, misses reported). Live, every reading that misses a value or fails a check waits in Not recorded.',
        )
      : {
          n: 3,
          measure: 'Payment document fields read correctly',
          target: 'at least 97%, every miss reported',
          gate: 'must',
          value: Math.round((f.fieldAccuracy.right / f.fieldAccuracy.checked) * 1000) / 10,
          met:
            f.fieldAccuracy.right / f.fieldAccuracy.checked >= 0.97 &&
            f.fieldAccuracy.missesReported === f.fieldAccuracy.checked - f.fieldAccuracy.right,
          basis: `${f.fieldAccuracy.right} of ${f.fieldAccuracy.checked} fields read right on the labelled month ${f.fieldAccuracy.period}; ${f.fieldAccuracy.missesReported} of ${f.fieldAccuracy.checked - f.fieldAccuracy.right} misses reported.`,
        },
    {
      n: 4,
      measure: 'Exact cases closed with no person needed',
      target: 'at least 80%',
      gate: 'must',
      ...(resolvedCases.length > 0 ? { value: Math.round((resolvedAlone / resolvedCases.length) * 1000) / 10 } : {}),
      met: resolvedCases.length === 0 ? null : resolvedAlone / resolvedCases.length >= 0.8,
      basis: `${resolvedAlone} of ${resolvedCases.length} resolved cases closed by the records alone (a payment matched), without a person resolving them.`,
    },
    {
      n: 5,
      measure: 'Payment mails seen but not recorded',
      target: '0',
      gate: 'must',
      value: notRecorded,
      met: notRecorded === 0,
      basis: `${i.waiting.notRecorded} read but not recorded, ${i.waiting.undecidedUnrouted} not placed and not yet set aside by a person.`,
    },
    baseMonth === undefined
      ? notMeasured(
          6,
          'Month-end reconciliation time',
          'at least 50% shorter than baseline',
          'must',
          'Set the baseline (minutes the team spent on a month before the pilot) to measure it.',
        )
      : {
          n: 6,
          measure: 'Month-end reconciliation time',
          target: 'at least 50% shorter than baseline',
          gate: 'must',
          value: monthEnd,
          met: monthEnd <= baseMonth * 0.5,
          basis:
            logged !== undefined
              ? `${monthEnd} minutes a month logged by the team (${logged.months} ${logged.months === 1 ? 'month' : 'months'}), against a baseline of ${baseMonth}.`
              : `${monthEnd} minutes of people's decisions recorded (an estimate, at the stated minutes per decision), against a baseline of ${baseMonth}. Log the team's hours to measure it.`,
        },
    baseUnexplained === undefined
      ? notMeasured(
          7,
          'Unexplained balance at month-end',
          'at least 70% lower than baseline',
          'should',
          'Set the baseline unexplained balance to measure it.',
        )
      : {
          n: 7,
          measure: 'Unexplained balance at month-end',
          target: 'at least 70% lower than baseline',
          gate: 'should',
          value: i.unexplainedBalance,
          met: i.unexplainedBalance <= baseUnexplained * 0.3,
          basis: `Money received and not explained by a match, now ${i.unexplainedBalance}, against a baseline of ${baseUnexplained}.`,
        },
    p95 === undefined
      ? notMeasured(
          8,
          'Mail to dashboard status, 95th percentile',
          'under 15 minutes',
          'should',
          'No document reached the ledger in the period.',
        )
      : {
          n: 8,
          measure: 'Mail to dashboard status, 95th percentile',
          target: 'under 15 minutes',
          gate: 'should',
          value: p95,
          met: p95 < 15,
          basis: `From a document's arrival to its item in the ledger, over ${i.measures.arrivalToLedgerMinutes?.count ?? 0} documents.`,
        },
    f?.dso === undefined || i.baseline?.dsoDays === undefined
      ? notMeasured(
          9,
          PILOT_NOTES.dsoMeasure,
          'lower than baseline',
          'should',
          f?.dso === undefined ? PILOT_NOTES.dsoClients : 'Set the baseline days sales outstanding to measure it.',
        )
      : {
          n: 9,
          measure: PILOT_NOTES.dsoMeasure,
          target: 'lower than baseline',
          gate: 'should',
          value: f.dso.days,
          met: f.dso.days < i.baseline.dsoDays,
          basis: `${f.dso.outstanding} outstanding in “${f.dso.ledger}” against ${f.dso.billed} raised in the period, as days of the period; baseline ${i.baseline.dsoDays} days.`,
        },
    f?.held === undefined
      ? notMeasured(10, PILOT_NOTES.heldFundsMeasure, '0', 'must', PILOT_NOTES.heldFundsBasis)
      : {
          n: 10,
          measure: PILOT_NOTES.heldFundsMeasure,
          target: '0',
          gate: 'must',
          value: f.held.unwarned,
          met: f.held.unwarned === 0,
          basis: `In “${f.held.ledger}”, ${f.held.due} items fell due in the period and ${f.held.late} were not paid on by their due date; ${f.held.unwarned} of those reached the ledger too late to show as due soon ${f.held.warningDays} days ahead.`,
        },
    f?.coreCheck === undefined
      ? notMeasured(
          11,
          'Code changed for the customer in the core',
          'none',
          'must',
          'Checked on every change: the engine carries no domain words (the dress rehearsal fails otherwise). Record the release check to measure it.',
        )
      : {
          n: 11,
          measure: 'Code changed for the customer in the core',
          target: 'none',
          gate: 'must',
          value: f.coreCheck.passed ? 0 : 1,
          met: f.coreCheck.passed,
          basis: `Release check at commit ${f.coreCheck.commit.slice(0, 12)} on ${f.coreCheck.at.slice(0, 10)}: ${f.coreCheck.passed ? 'the engine carries nothing made for this customer' : 'the engine was changed for this customer'}.`,
        },
    {
      n: 12,
      measure: 'Suggestions adopted with a measured saving',
      target: '3 or more',
      gate: 'should',
      value: adoptedMeasured,
      met: adoptedMeasured >= 3,
      basis: `${i.suggestions.filter((s) => s.status === 'adopted').length} adopted; ${adoptedMeasured} measured again with a saving.`,
    },
    f?.satisfaction === undefined
      ? notMeasured(
          13,
          'Team satisfaction',
          '4 out of 5 or better',
          'should',
          'Asked of the team at the end of the pilot; nobody has answered yet.',
        )
      : {
          n: 13,
          measure: 'Team satisfaction',
          target: '4 out of 5 or better',
          gate: 'should',
          value: f.satisfaction.mean,
          met: f.satisfaction.mean >= 4,
          basis: `The mean of ${f.satisfaction.answers} ${f.satisfaction.answers === 1 ? 'answer' : 'answers'}, the latest from each person.`,
        },
    costCriterion(i, monthEnd, baseMonth, notMeasured),
  ];
}

/** Criterion 14: the running cost against the value of the hours saved (baseline hours less hours now, at the team's hourly cost). */
function costCriterion(
  i: ScorecardInputs,
  monthEndMinutes: number,
  baseMonth: number | undefined,
  notMeasured: (n: number, measure: string, target: string, gate: 'must' | 'should', basis: string) => Criterion,
): Criterion {
  const cost = i.facts?.runningCost;
  const rate = i.baseline?.hourlyCost;
  const measure = 'Monthly running cost';
  const target = 'under 25% of the hours saved';
  if (cost === undefined || rate === undefined || baseMonth === undefined)
    return notMeasured(
      14,
      measure,
      target,
      'should',
      `Needs ${[cost === undefined ? 'the running cost for a month' : '', rate === undefined ? "the baseline cost of an hour of the team's time" : '', baseMonth === undefined ? 'the baseline month-end hours' : ''].filter((x) => x !== '').join(', ')}; ${i.measures.modelCalls} model calls were recorded.`,
    );
  const savedHours = (baseMonth - monthEndMinutes) / 60;
  const value = savedHours * rate;
  const share = value > 0 ? Math.round((cost.perMonth / value) * 1000) / 10 : undefined;
  return {
    n: 14,
    measure,
    target,
    gate: 'should',
    ...(share !== undefined ? { value: share } : {}),
    met: share !== undefined && share < 25,
    basis:
      share === undefined
        ? `No hours were saved (${Math.round(savedHours * 10) / 10} a month), so a cost of ${cost.perMonth} ${cost.currency} a month is not under a quarter of them.`
        : `${cost.perMonth} ${cost.currency} a month (${cost.months} ${cost.months === 1 ? 'month' : 'months'} recorded) against ${Math.round(savedHours * 10) / 10} hours saved a month at ${rate} ${cost.currency} an hour.`,
  };
}
