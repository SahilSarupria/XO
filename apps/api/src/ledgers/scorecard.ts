/**
 * The pilot's scorecard: the fourteen success criteria of docs/pilot/AASTHA_BROKERAGE_RECONCILIATION.md, each worked out from what
 * the ledger, its cases, its extension and its suggestions recorded over a period. Generic: the criteria are about reconciling and
 * following up, not about insurance.
 *
 * Each criterion says how it was measured (`basis`). A criterion that cannot be measured from the records says so, and what would
 * measure it, rather than showing a number it does not have: `met` is then null.
 */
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
  readonly baseline?: { readonly monthEndMinutes?: number; readonly unexplainedBalance?: number };
  readonly unexplainedBalance: number;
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
  const monthEnd = i.measures.effort.personMinutes;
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
      value: undoneByPerson,
      met: undoneByPerson === 0,
      basis:
        'Matches a person undid in the period. The blind month is measured by the reconciliation evaluation on the labelled set (`npm run eval -- --set reconciliation=<dir>`).',
    },
    notMeasured(
      3,
      'Payment document fields read correctly',
      'at least 97%, every miss reported',
      'must',
      'Measured on the labelled month by the reconciliation evaluation (field accuracy). Live, every reading that misses a value or fails a check waits in Not recorded.',
    ),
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
          basis: `${monthEnd} minutes of people's decisions recorded (at the stated minutes per decision), against a baseline of ${baseMonth}.`,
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
    notMeasured(
      9,
      'Days sales outstanding, clients',
      'lower than baseline',
      'should',
      'Needs the client receivable ledger and its baseline; this ledger is what insurers owe.',
    ),
    notMeasured(
      10,
      'Premium held past 15 days without a 3-day warning',
      '0',
      'must',
      'Needs a ledger of premium held for insurers; not part of brokerage receivable.',
    ),
    notMeasured(
      11,
      'Code changed for the customer in the core',
      'none',
      'must',
      'Checked on every change: the engine carries no domain words (the dress rehearsal fails otherwise).',
    ),
    {
      n: 12,
      measure: 'Suggestions adopted with a measured saving',
      target: '3 or more',
      gate: 'should',
      value: adoptedMeasured,
      met: adoptedMeasured >= 3,
      basis: `${i.suggestions.filter((s) => s.status === 'adopted').length} adopted; ${adoptedMeasured} measured again with a saving.`,
    },
    notMeasured(13, 'Team satisfaction', '4 out of 5 or better', 'should', 'Asked of the team at the end of the pilot.'),
    notMeasured(
      14,
      'Monthly running cost',
      'under 25% of the hours saved',
      'should',
      `Needs the instance's monthly cost; ${i.measures.modelCalls} model calls and ${i.measures.effort.manualMinutes - i.measures.effort.personMinutes} minutes saved were recorded.`,
    ),
  ];
}
