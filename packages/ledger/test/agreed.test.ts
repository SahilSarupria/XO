import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  agreedCase,
  caseViews,
  draftLetter,
  ledgerState,
  letterStillTrue,
  openQueryCases,
  type CaseEvent,
  type FollowUpPolicy,
  type LedgerEvent,
  type QueryLine,
} from '../src/index.js';

const policy: FollowUpPolicy = { contacts: { Alder: ['pay@alder.example'] }, subject: 's', body: 'b', rechaseAfterDays: 7 };
const at = (d: string) => `${d}T10:00:00.000Z`;
const events: LedgerEvent[] = [
  {
    type: 'expected.recorded',
    at: at('2026-10-01'),
    item: { id: 'exp:A-1', reference: 'A-1', party: 'Alder', amount: 1250, evidence: [] },
  },
];
const more: LedgerEvent[] = [
  ...events,
  {
    type: 'received.recorded',
    at: at('2026-10-06'),
    item: { id: 'r', date: '2026-10-06', amount: 1250, references: ['A-1'], evidence: [] },
  },
  {
    type: 'match.made',
    at: at('2026-10-06'),
    matchId: 'm',
    receivedId: 'r',
    allocations: [{ expectedId: 'exp:A-1', amount: 1250 }],
    by: { kind: 'rule', rule: 'single_reference' },
    explanation: '',
  },
];
const line: QueryLine = { reference: 'A-1', kind: 'short', expected: 1500, stated: 1250, short: 250, why: 'w', itemId: 'exp:A-1', got: 0 };
const st = (e: LedgerEvent[], day: string) => ledgerState(e, { currency: 'INR' }, day);

test('a question about a rate is one case per company; a reconciliation does not end it, and money that came sets its letter aside', () => {
  const day = '2026-10-05';
  const opened = agreedCase([], st(events, day), policy, 'ALDER', [line], 'b', at(day));
  let log: CaseEvent[] = opened.events;
  const view = () => caseViews(log, st(events, day), policy, day).find((c) => c.caseId === opened.caseId)!;
  assert.deepEqual([view().status, view().about, view().outstanding], ['needs_chaser', 'agreed', 250]);
  assert.deepEqual(agreedCase(log, st(events, day), policy, 'Alder', [line], 'b', at(day)).events, [], 'the same lines change nothing');
  assert.deepEqual(
    openQueryCases(log, st(events, day), policy, [], 'b', at(day)),
    [],
    'a reconciliation with no differences leaves it alone',
  );

  const letter = draftLetter(view(), policy, 'INR', at(day));
  assert.ok(!('problem' in letter));
  log = [...log, letter];
  assert.deepEqual(letterStillTrue(letter, view(), st(events, day)), { ok: true });
  assert.deepEqual(letterStillTrue(letter, view(), st(more, '2026-10-06')), { ok: false, why: 'A-1 has changed since it was drafted' });

  // a person says they rang them: the letter is not sent on top of that
  log = [...log, { type: 'case.told', at: at('2026-10-06'), caseId: opened.caseId!, by: 'asha', lines: [line] }];
  const later = (d: string) => caseViews(log, st(more, d), policy, d)[0]!;
  assert.deepEqual([later('2026-10-07').status, later('2026-10-07').awaitingApproval], ['awaiting_reply', []]);
  assert.equal(later('2026-10-20').status, 'chase_again');
  // nothing is short any more
  log = [...log, ...agreedCase(log, st(more, '2026-10-20'), policy, 'Alder', [], 'c', at('2026-10-20')).events];
  assert.deepEqual([later('2026-10-20').status, later('2026-10-20').next], ['resolved', 'nothing is short of the agreed rate any more']);
  // and a new question later is a new case
  assert.notEqual(agreedCase(log, st(more, '2026-10-21'), policy, 'Alder', [line], 'd', at('2026-10-21')).caseId, opened.caseId);
});
