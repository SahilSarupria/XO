import { test } from 'node:test';
import assert from 'node:assert/strict';
import { amountOf, AnswerError, digestOf, parseReply, partyRecords, prepareAnswers, standingOf, type Request } from '../src/index.js';

const request: Request = {
  schema: 'xo.both-sides.v1',
  requestId: 'bs_1',
  from: 'Northside Joinery',
  to: 'Kettle & Co',
  about: 'What our records show open with you',
  currency: 'INR',
  asOf: '2026-12-01',
  lines: [
    { id: 'l1', reference: 'NJ-1001', amount: 12000, date: '2026-10-01' },
    { id: 'l2', reference: 'NJ-1002', amount: 8500.5 },
    { id: 'l3', reference: 'NJ-1003', amount: 4000 },
    { id: 'l4', reference: 'NJ-1004', amount: 990 },
  ],
};
const who = { name: 'Asha', email: 'asha@kettle.example' };
const at = '2026-12-03T10:00:00.000Z';

test('amounts as people type them', () => {
  for (const [s, n] of [
    ['₹ 1,20,000.50', 120000.5],
    ['Rs. 500/-', 500],
    ['(200)', -200],
    ['12,000', 12000],
    ['12000', 12000],
  ] as const)
    assert.equal(amountOf(s), n, s);
  for (const s of ['12 March', 'ab12', '1,2,3', '(5', '', '1e9']) assert.equal(amountOf(s), undefined, s);
});

test('a reply answers only the lines asked, each once, and says enough to act on', () => {
  const bad = (answers: unknown, m: RegExp, by: unknown = who) =>
    assert.throws(
      () => parseReply(request, { by, answers }, 'link', at),
      (e: unknown) => e instanceof AnswerError && m.test(e.message),
    );
  bad([{ line: 'l9', says: 'agree' }], /not asked about/);
  bad(
    [
      { line: 'l1', says: 'agree' },
      { line: 'l1', says: 'paid' },
    ],
    /twice/,
  );
  bad([{ line: 'l1', says: 'different' }], /give the amount/);
  bad([{ line: 'l1', says: 'dispute' }], /say why/);
  bad([{ line: 'l1', says: 'paid', date: '3 Dec' }], /YYYY-MM-DD/);
  bad([{ line: 'l1', says: 'sure' }], /choose one/);
  bad([], /at least one/);
  bad([{ line: 'l1', says: 'agree' }], /who is answering/, { name: '  ' });
  const r = parseReply(
    request,
    {
      by: who,
      answers: [
        { line: 'l1', says: 'agree', amount: '5', note: 'ok\u202E' },
        { line: 'l2', says: 'paid', date: '2026-11-30', reference: 'UTR 9', amount: '8,500.50' },
      ],
    },
    'link',
    at,
  );
  assert.deepEqual(r.answers, [
    { line: 'l1', says: 'agree', note: 'ok' },
    { line: 'l2', says: 'paid', amount: 8500.5, date: '2026-11-30', reference: 'UTR 9' },
  ]);
});

test('standing: the latest answer to each line; an answer changed after it was taken is open again', () => {
  const r1 = parseReply(
    request,
    {
      by: who,
      answers: [
        { line: 'l1', says: 'agree' },
        { line: 'l3', says: 'dispute', note: 'returned' },
      ],
    },
    'link',
    at,
  );
  const r2 = parseReply(
    request,
    { by: who, answers: [{ line: 'l3', says: 'different', amount: '3000' }] },
    'link',
    '2026-12-05T10:00:00.000Z',
  );
  const taken = { l1: '2026-12-04T00:00:00.000Z', l3: '2026-12-04T00:00:00.000Z' };
  const s = standingOf(request, [r2, r1], taken);
  assert.deepEqual(s.counts, { agree: 1, different: 1, paid: 0, dispute: 0, no_record: 0, waiting: 2 });
  assert.equal(s.amounts.agree, 12000);
  assert.equal(s.amounts.waiting, 9490.5);
  assert.equal(s.firstReplyAt, at);
  assert.deepEqual(
    s.lines.map((l) => l.taken),
    [true, false, false, false],
  );
});

test('the same content has the same digest on both sides, whatever the order of its fields', () => {
  assert.equal(digestOf({ a: 1, b: [{ y: 2, x: 1 }] }), digestOf({ b: [{ x: 1, y: 2 }], a: 1 }));
  assert.notEqual(digestOf(request), digestOf({ ...request, lines: request.lines.slice(1) }));
});

const row = (o: Record<string, string>) => o;
test('the other side’s XO: agrees where its own list says the same, gives its own figure where not, and leaves the rest to a person', () => {
  const lists = [
    { id: 'staff', name: 'Staff', rows: [row({ Name: 'Asha', Phone: '1001' })] },
    {
      id: 'bills',
      name: 'Bills to pay',
      rows: [
        row({ 'Bill no': 'nj 1001', Qty: '4', 'GST rate': '18%', 'Net payable': '12,000.00', Supplier: 'Northside' }),
        row({ 'Bill no': 'NJ/1002', Qty: '1', 'GST rate': '18%', 'Net payable': '8,000', Supplier: 'Northside' }),
        row({ 'Bill no': 'NJ-1004', Qty: '1', 'GST rate': '18%', 'Net payable': '500', Supplier: 'Northside' }),
        row({ 'Bill no': 'NJ-1004', Qty: '1', 'GST rate': '18%', 'Net payable': '490', Supplier: 'Northside' }),
      ],
    },
  ];
  const p = prepareAnswers(request.lines, lists);
  assert.deepEqual(p.list, { id: 'bills', name: 'Bills to pay', referenceColumn: 'Bill no', amountColumn: 'Net payable' });
  assert.deepEqual(
    p.lines.map((l) => l.answer ?? null),
    [{ line: 'l1', says: 'agree' }, { line: 'l2', says: 'different', amount: 8000 }, { line: 'l3', says: 'no_record' }, null],
  );
  assert.match(p.lines[3]!.why, /2 times/);
});

test('it does not guess: two amount columns that disagree, a list that knows few of the lines, or no list at all', () => {
  const two = prepareAnswers(request.lines.slice(0, 2), [
    { id: 'b', name: 'B', rows: [row({ Ref: 'NJ-1001', Total: '1', Balance: '2' }), row({ Ref: 'NJ-1002', Total: '3', Balance: '4' })] },
  ]);
  assert.equal(two.list?.amountColumn, undefined);
  assert.ok(two.lines.every((l) => l.answer === undefined));
  const few = prepareAnswers(request.lines, [{ id: 'b', name: 'B', rows: [row({ Ref: 'NJ-1001', Total: '12000' })] }]);
  assert.deepEqual(few.lines[0]!.answer, { line: 'l1', says: 'agree' });
  assert.ok(few.lines.slice(1).every((l) => l.answer === undefined));
  assert.ok(prepareAnswers(request.lines, []).lines.every((l) => l.answer === undefined));
});

test('how a company answers: from this business’s own requests only', () => {
  const r = (d: string) => [
    parseReply(
      request,
      {
        by: who,
        answers: [
          { line: 'l1', says: 'agree' },
          { line: 'l2', says: 'dispute', note: 'x' },
        ],
      },
      'link',
      d,
    ),
  ];
  const [p] = partyRecords([
    { request, askedAt: '2026-12-01T10:00:00.000Z', replies: r('2026-12-03T10:00:00.000Z') },
    { request: { ...request, to: 'KETTLE & CO' }, askedAt: '2026-12-10T10:00:00.000Z', replies: r('2026-12-14T10:00:00.000Z') },
    { request, askedAt: '2026-12-20T10:00:00.000Z', replies: [] },
  ]);
  assert.deepEqual(p, { party: 'Kettle & Co', asked: 3, answered: 2, usualDays: 3, lines: 12, agreedShare: 0.5, disputed: 2 });
});
