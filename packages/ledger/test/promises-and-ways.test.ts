import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  armOf,
  caseViews,
  chaseable,
  draftStillTrue,
  ledgerState,
  measureUnits,
  promiseBook,
  promisesIn,
  snapshotOf,
  unitsOf,
  type CaseEvent,
  type FollowUpPolicy,
  type FollowUpTest,
  type LedgerEvent,
} from '../src/index.js';

const P = { currency: 'INR' };
const at = (day: string) => `${day}T10:00:00.000Z`;
const owed = (ref: string, party: string, amount: number, due: string, on = '2026-09-01'): LedgerEvent => ({
  type: 'expected.recorded',
  at: at(on),
  item: { id: `exp:${ref}`, reference: ref, party, amount, dueDate: due, evidence: [{ sourceId: 's' }] },
});
const paid = (ref: string, amount: number, on: string, seen = on): LedgerEvent[] => [
  {
    type: 'received.recorded',
    at: at(seen),
    item: { id: `rcv:${ref}:${on}`, date: on, amount, references: [ref], evidence: [{ sourceId: 'b' }] },
  },
  {
    type: 'match.made',
    at: at(seen),
    matchId: `m_${ref}_${on}`,
    receivedId: `rcv:${ref}:${on}`,
    allocations: [{ expectedId: `exp:${ref}`, amount }],
    by: { kind: 'rule', rule: 'single_reference' },
    explanation: '',
  },
];
const said = (ref: string, on: string, payBy: string): LedgerEvent => ({
  type: 'expected.promised',
  at: at(on),
  expectedId: `exp:${ref}`,
  payBy,
  via: 'person',
  by: 'x',
});
const book = (events: LedgerEvent[], asOf: string) => {
  const st = ledgerState(events, P, asOf);
  return promiseBook(promisesIn(events, [], st), st);
};

test('a promised line is not chased until its day and two more have passed, then it is', () => {
  const events = [owed('A', 'Alder', 100, '2026-09-20'), said('A', '2026-10-01', '2026-10-10')];
  const on = (day: string) => ledgerState(events, P, day).expected[0]!;
  assert.deepEqual([chaseable(on('2026-09-30')), chaseable(on('2026-10-12')), chaseable(on('2026-10-13'))], [true, false, true]);
  assert.deepEqual(on('2026-10-12').promise, { payBy: '2026-10-10', saidAt: '2026-10-01', live: true });
  const draft = {
    type: 'chaser.drafted' as const,
    at: '',
    caseId: 'c',
    draftId: 'd',
    to: [],
    subject: '',
    body: '',
    items: [{ expectedId: 'exp:A', amount: 100 }],
  };
  assert.deepEqual(draftStillTrue(draft, ledgerState(events, P, '2026-10-05')), { ok: false, why: 'A is promised for 2026-10-10' });
});

test('a snapshot carries the promises it covers', () => {
  const events = [
    owed('A', 'Alder', 100, '2026-09-20'),
    said('A', '2026-10-01', '2026-10-10'),
    owed('B', 'Birch', 5, '2026-10-20', '2026-10-15'),
  ];
  const snap = snapshotOf(events, '2026-10-05')!;
  assert.equal(snap.count, 2);
  assert.deepEqual(ledgerState(events, P, '2026-10-16', JSON.parse(JSON.stringify(snap))), ledgerState(events, P, '2026-10-16'));
});

test('kept, late, moved, broken and waiting; part of the money is part of the promise', () => {
  const events = [
    owed('K', 'Alder', 100, '2026-09-20'),
    owed('L', 'Alder', 100, '2026-09-20'),
    owed('M', 'Alder', 100, '2026-09-20'),
    owed('B', 'Alder', 100, '2026-09-20'),
    said('K', '2026-10-01', '2026-10-05'),
    ...paid('K', 100, '2026-10-07', '2026-10-09'),
    said('L', '2026-10-01', '2026-10-06'),
    ...paid('L', 60, '2026-10-06'),
    ...paid('L', 40, '2026-10-16'),
    said('M', '2026-10-01', '2026-10-07'),
    said('M', '2026-10-08', '2026-10-30'),
    said('B', '2026-10-01', '2026-10-08'),
  ];
  const b = book(events, '2026-10-20');
  assert.deepEqual(
    b.promises.map((p) => [p.payBy, p.state, p.paid, p.daysLate ?? null]),
    [
      ['2026-10-05', 'kept', 100, null],
      ['2026-10-06', 'late', 100, 10],
      ['2026-10-07', 'moved', 0, null],
      ['2026-10-08', 'broken', 0, null],
      ['2026-10-30', 'waiting', 0, null],
    ],
  );
  assert.deepEqual(b.companies[0]!.inWords, 'kept 1 of 4 promises, and when late, usually by 10 days');
  assert.deepEqual(b.ahead, { total: 100, keeps: 0, oftenLate: 100, tooNew: 0 });
  // on an earlier day the same log says what was known then
  assert.equal(book(events, '2026-10-06').promises.find((p) => p.payBy === '2026-10-05')!.state, 'waiting');
});

test('a promise on what is disputed or written off since is not held against anyone', () => {
  const events: LedgerEvent[] = [
    owed('A', 'Alder', 100, '2026-09-20'),
    said('A', '2026-10-01', '2026-10-05'),
    { type: 'expected.marked', at: at('2026-10-03'), expectedId: 'exp:A', mark: 'disputed', by: 'x' },
  ];
  assert.deepEqual(book(events, '2026-10-20').promises, []);
});

test('two in three kept is a word to plan on; fewer than three finished is too few to say', () => {
  const kept = (n: number) =>
    Array.from({ length: n }, (_, i) => [
      owed(`K${i}`, 'Birch', 10, '2026-09-20'),
      said(`K${i}`, `2026-10-0${i + 1}`, `2026-10-0${i + 2}`),
      ...paid(`K${i}`, 10, `2026-10-0${i + 2}`),
    ]).flat();
  assert.equal(book(kept(2), '2026-10-20').companies[0]!.standing, 'too_new');
  assert.equal(book(kept(3), '2026-10-20').companies[0]!.inWords, 'kept 3 of 3 promises');
  assert.equal(book(kept(3), '2026-10-20').companies[0]!.standing, 'keeps');
});

test('one of each pair goes each way, chance decides which, and the log alone says it', () => {
  const arms = Array.from({ length: 400 }, (_, n) => armOf('seed', n));
  for (let i = 0; i < 400; i += 2) assert.notEqual(arms[i], arms[i + 1]);
  const first = arms.filter((x, i) => i % 2 === 0 && x === 'a').length;
  assert.ok(first > 70 && first < 130, `${first} of 200 pairs began with a`);
  assert.deepEqual(
    arms,
    Array.from({ length: 400 }, (_, n) => armOf('seed', n)),
  );
});

const open = (caseId: string, party: string, ids: string[], day: string): CaseEvent => ({
  type: 'case.opened',
  at: at(day),
  caseId,
  party,
  expectedIds: ids,
  reason: '',
});
test('cases join in the order they were opened after the start; one opened before it and not enrolled never does', () => {
  const events = [
    open('c1', 'A', [], '2026-10-01'),
    open('c2', 'B', [], '2026-10-01'),
    open('c3', 'C', [], '2026-10-01'),
    open('c4', 'D', [], '2026-10-02'),
  ];
  const t: FollowUpTest = {
    testId: 'ft',
    seed: 's',
    startedAt: at('2026-10-01'),
    afterEvents: 2,
    pairs: 1,
    windowDays: 7,
    a: { name: 'a' },
    b: { name: 'b' },
    enrolled: ['c2'],
  };
  assert.deepEqual(
    unitsOf(t, events).map((u) => [u.caseId, u.n, u.from]),
    [
      ['c2', 0, '2026-10-01'],
      ['c3', 1, '2026-10-01'],
    ],
  );
});

test('only money that came in the days it is measured for counts, on the items the case had', () => {
  const ledger = [
    owed('A', 'Alder', 100, '2026-09-20'),
    owed('B', 'Birch', 200, '2026-09-20'),
    ...paid('A', 30, '2026-10-01'),
    ...paid('A', 50, '2026-10-05', '2026-10-20'),
    ...paid('B', 200, '2026-10-12'),
  ];
  const events = [open('c1', 'Alder', ['exp:A'], '2026-10-01'), open('c2', 'Birch', ['exp:B'], '2026-10-01')];
  const t: FollowUpTest = {
    testId: 'ft',
    seed: 's',
    startedAt: at('2026-10-01'),
    afterEvents: 2,
    pairs: 1,
    windowDays: 7,
    a: { name: 'Nothing', nothing: true },
    b: { name: 'Now' },
    enrolled: ['c1', 'c2'],
  };
  const units = measureUnits(t, events, ledgerState(ledger, P, '2026-10-30'), '2026-10-30');
  assert.deepEqual(
    units.map((u) => [u.asked, u.got, u.finished]),
    [
      [70, 50, true],
      [200, 0, true],
    ],
    'paid by the day the money came, not the day it was matched',
  );
  assert.deepEqual(
    measureUnits(t, events, ledgerState(ledger, P, '2026-10-10'), '2026-10-10').map((u) => u.finished),
    [false, false],
  );
  const policy: FollowUpPolicy = { contacts: { Alder: ['a@x.example'], Birch: ['b@x.example'] }, subject: 's', body: 'b', test: t };
  const st = ledgerState([owed('A', 'Alder', 100, '2026-09-20'), owed('B', 'Birch', 200, '2026-09-20')], P, '2026-10-03');
  const now = caseViews(events, st, policy, '2026-10-03')
    .map((c) => c.status)
    .sort();
  assert.deepEqual(now, ['held', 'needs_chaser']);
});
