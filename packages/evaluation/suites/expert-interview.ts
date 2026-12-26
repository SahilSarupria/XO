/**
 * K11 — how well an expert interview becomes a decision: simulated experts (each a hidden rule XO never sees) answer XO's questions
 * for about 30 minutes (45 cases), XO builds its tree, and the tree is checked on 50 fresh cases the expert answers without seeing
 * XO's answer. The register's gate: the tree matches the expert on at least 90% of them.
 *
 * The same interview code the API runs (apps/api/src/authoring/interview.ts). The simulated experts name the values that make a
 * difference exactly; a real expert may not, which is why the real gate is an interview with a real expert.
 */
import { createHash } from 'node:crypto';
import {
  answer,
  parseSetup,
  startCheck,
  viewOf,
  withNextQuestion,
  type CaseFacts,
  type InterviewState,
} from '../../../apps/api/src/authoring/interview.js';
import { contentHash, type Measure, type Suite, type SuiteResult } from '../src/index.js';

interface SimulatedExpert {
  readonly id: string;
  readonly setup: unknown;
  readonly decide: (c: CaseFacts) => string;
}

const n = (c: CaseFacts, k: string) => c[k] as number;
export const EXPERTS: readonly SimulatedExpert[] = [
  {
    id: 'refund',
    setup: {
      question: 'Is this refund paid now, looked at by a person, or refused?',
      outcomes: ['pay now', 'needs a person', 'refused'],
      facts: [
        { name: 'days', label: 'days since the purchase', kind: 'number', points: [30] },
        { name: 'amount', label: 'the refund asked for', kind: 'number', points: [5000] },
        { name: 'receipt', label: 'there is a receipt', kind: 'boolean' },
      ],
    },
    decide: (c) => (n(c, 'days') > 30 ? 'refused' : c['receipt'] !== true || n(c, 'amount') > 5000 ? 'needs a person' : 'pay now'),
  },
  {
    id: 'motor-renewal',
    setup: {
      question: 'Is this motor policy ready to renew?',
      outcomes: ['ready', 'not due', 'not ready', 'needs a person'],
      facts: [
        { name: 'days_to_expiry', label: 'days to expiry', kind: 'number', points: [0, 45] },
        { name: 'kyc', label: 'KYC is complete', kind: 'boolean' },
        { name: 'idv_change', label: 'the insured value’s change, in percent', kind: 'number', points: [-20, 20] },
      ],
    },
    decide: (c) =>
      c['kyc'] !== true
        ? 'not ready'
        : n(c, 'days_to_expiry') > 45
          ? 'not due'
          : n(c, 'days_to_expiry') < 0 || Math.abs(n(c, 'idv_change')) > 20
            ? 'needs a person'
            : 'ready',
  },
  {
    id: 'loan',
    setup: {
      question: 'Is this small loan approved, referred or declined?',
      outcomes: ['approve', 'refer', 'decline'],
      facts: [
        { name: 'score', label: 'the credit score', kind: 'number', points: [650, 750] },
        { name: 'income', label: 'monthly income', kind: 'number', points: [25000, 60000] },
        { name: 'segment', label: 'the applicant is', kind: 'choice', values: ['salaried', 'self-employed', 'student'] },
        { name: 'existing', label: 'already a customer', kind: 'boolean' },
      ],
    },
    decide: (c) =>
      c['segment'] === 'student'
        ? 'refer'
        : n(c, 'score') < 650
          ? 'decline'
          : n(c, 'score') >= 750 && n(c, 'income') >= 25000
            ? 'approve'
            : c['existing'] === true && n(c, 'income') >= 60000
              ? 'approve'
              : 'refer',
  },
  {
    id: 'claim-triage',
    setup: {
      question: 'Which team handles this claim?',
      outcomes: ['fast track', 'assessor', 'investigation'],
      facts: [
        { name: 'kind', label: 'the claim is for', kind: 'choice', values: ['windscreen', 'theft', 'accident', 'fire'] },
        { name: 'amount', label: 'the amount claimed', kind: 'number', points: [20000, 200000] },
        { name: 'police_report', label: 'there is a police report', kind: 'boolean' },
      ],
    },
    decide: (c) =>
      c['kind'] === 'theft' && c['police_report'] !== true
        ? 'investigation'
        : n(c, 'amount') > 200000
          ? 'investigation'
          : c['kind'] === 'windscreen' || n(c, 'amount') <= 20000
            ? 'fast track'
            : 'assessor',
  },
  {
    id: 'dispatch',
    setup: {
      question: 'How is this order sent?',
      outcomes: ['same day', 'standard', 'hold'],
      facts: [
        { name: 'paid', label: 'it is paid', kind: 'boolean' },
        { name: 'weight', label: 'its weight in kg', kind: 'number', points: [5, 30] },
        { name: 'distance', label: 'the distance in km', kind: 'number', points: [20] },
        { name: 'fragile', label: 'it is fragile', kind: 'boolean' },
      ],
    },
    decide: (c) =>
      c['paid'] !== true
        ? 'hold'
        : n(c, 'weight') > 30
          ? 'standard'
          : n(c, 'distance') <= 20 && !(c['fragile'] === true && n(c, 'weight') > 5)
            ? 'same day'
            : 'standard',
  },
];

const BUDGET = 45;
const CHECK = 50;

/** A deterministic slip: about one answer in `every` given as another outcome. */
const slips = (id: string, every: number) => (k: number, outcomes: readonly string[], right: string) => {
  if (every === 0) return right;
  const h = createHash('sha256').update(`${id}:${k}`).digest().readUInt32BE(0);
  if (h % every !== 0) return right;
  return outcomes[(outcomes.indexOf(right) + 1) % outcomes.length]!;
};

/** One interview: `BUDGET` learning answers (with slips, when asked for), then `CHECK` fresh cases answered by the expert's rule. */
export function interview(e: SimulatedExpert, slipEvery = 0): { agreement: number | null; asked: number; checks: number } {
  const setup = parseSetup(e.setup);
  const slip = slips(e.id, slipEvery);
  let s: InterviewState = {
    draftId: `drf_${createHash('sha256').update(e.id).digest('hex').slice(0, 24)}`,
    revision: 1,
    startedAt: '2026-12-26T00:00:00.000Z',
    startedBy: 'simulated',
    ...setup,
    cases: [],
    answeringSeconds: 0,
  };
  for (let k = 0; k < BUDGET; k++) {
    s = withNextQuestion(s);
    const q = s.cases.find((c) => c.answer === undefined);
    if (q === undefined) break;
    s = answer(s, q.caseId, slip(k, setup.outcomes, e.decide(q.facts)), new Date('2026-12-26T00:00:00Z'));
  }
  s = startCheck(s, CHECK);
  for (const q of s.cases.filter((c) => c.phase === 'check')) s = answer(s, q.caseId, e.decide(q.facts), new Date('2026-12-26T00:00:00Z'));
  const v = viewOf(s);
  return { agreement: v.check?.agreement ?? null, asked: v.progress.asked, checks: v.tree?.checks ?? 0 };
}

export const expertInterviewSuite: Suite = {
  id: 'expert-interview',
  title: 'An expert interview, compiled into a decision and checked on fresh cases',
  async run(): Promise<SuiteResult> {
    const measures: Measure[] = [];
    const notes: string[] = [];
    let min = 1;
    let minSlips = 1;
    for (const e of EXPERTS) {
      const r = interview(e);
      const slipped = interview(e, 20);
      min = Math.min(min, r.agreement ?? 0);
      minSlips = Math.min(minSlips, slipped.agreement ?? 0);
      measures.push({
        id: `expert-interview/${e.id}/agreement`,
        title: `Fresh cases where the decision matches the expert: ${e.id}`,
        unit: 'ratio',
        better: 'higher',
        value: r.agreement,
        numerator: Math.round((r.agreement ?? 0) * CHECK),
        denominator: CHECK,
      });
      notes.push(
        `${e.id}: ${r.asked} cases asked, ${r.checks} checks in the tree; ${Math.round((r.agreement ?? 0) * CHECK)} of ${CHECK} fresh cases agree; with one slip in twenty answers, ${Math.round((slipped.agreement ?? 0) * CHECK)}`,
      );
    }
    measures.push(
      {
        id: 'expert-interview/min-agreement',
        title: 'The lowest agreement on fresh cases, over the simulated experts (the gate: at least 90%)',
        unit: 'ratio',
        better: 'higher',
        value: min,
      },
      {
        id: 'expert-interview/min-agreement-with-slips',
        title: 'The same when the expert slips on one answer in twenty',
        unit: 'ratio',
        better: 'higher',
        value: minSlips,
      },
    );
    return {
      suite: 'expert-interview',
      title: 'An expert interview, compiled into a decision and checked on fresh cases',
      uac: ['UAC-19'],
      mode: 'deterministic',
      sets: [
        {
          id: 'expert-interview-simulated',
          version: '1',
          provenance: 'synthetic',
          cases: EXPERTS.length,
          contentHash: contentHash(EXPERTS.map((e) => [e.id, e.setup, e.decide.toString()])),
          description: `${EXPERTS.length} simulated experts, each a hidden rule over 3 or 4 facts; ${BUDGET} learning cases each (about 30 minutes at 40 seconds a case), then ${CHECK} fresh cases drawn over each fact's whole range.`,
        },
      ],
      measures,
      notes,
      limits: [
        'Simulated experts name exactly the values their rule turns on; a real expert may name a different one, and the tree then cannot learn the boundary between the points.',
        'A real expert may answer by something they did not list as a fact; XO cannot see it, and their answers then look inconsistent.',
        'The gate is an interview with a real expert, checked on 50 fresh cases they answer blind (the interview’s own check step).',
        'Thresholds are proposals until the owner ratifies them (UAC-19).',
      ],
    };
  },
};
