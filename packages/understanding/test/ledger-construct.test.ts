import { test } from 'node:test';
import assert from 'node:assert/strict';
import { asksToTrack, constructLedger, dateOrderOf, dayNumber, ledgerConstructionId, termsIn, type ConstructionDoc } from '../src/index.js';

// A made-up club with no pack: it bills members' fees, gets money in, and keeps a list of members' addresses.
const fees: ConstructionDoc = {
  sourceId: 'f1',
  filename: 'member_fees_2026.xlsx',
  rows: [
    ['Fee Ref', 'Member', 'Amount', 'Billed On', 'Due Date'],
    ['FR-1001', 'Avery Club', '120.00', '01/04/2026', '15/04/2026'],
    ['FR-1002', 'Avery Club', '80.00', '02/04/2026', '16/04/2026'],
    ['FR-1003', 'Birch Hall', '200.00', '03/04/2026', '17/04/2026'],
    ['FR-1004', 'Cedar Court', '55.50', '04/04/2026', '18/04/2026'],
    ['FR-1005', 'Cedar Court', '60.00', '05/04/2026', '19/04/2026'],
  ],
};
const receipts: ConstructionDoc = {
  sourceId: 'r1',
  filename: 'money_in_april.xlsx',
  rows: [
    ['Date Paid', 'Paid For', 'Received', 'From'],
    ['14/04/2026', 'FR-1001', '120.00', 'Avery Club'],
    ['20/04/2026', 'FR-1003', '200.00', 'Birch Hall'],
    ['21/04/2026', 'FR-1004', '55.50', 'Cedar Court'],
  ],
};
const members: ConstructionDoc = {
  sourceId: 'c1',
  filename: 'member_contacts.xlsx',
  rows: [
    ['Member', 'Email', 'Phone'],
    ['Avery Club', 'accounts@avery.example', '0100'],
    ['Birch Hall', 'office@birch.example', '0101'],
  ],
};

test('words: what asks for a ledger, payment terms, how dates are written', () => {
  assert.ok(asksToTrack('Keep track of what members owe and chase what is overdue'));
  assert.ok(asksToTrack('follow up unpaid fees'));
  assert.ok(!asksToTrack('Check the carrier bills against the manifest'));
  assert.deepEqual(termsIn('fees are due 30 days after billing', 'the goal'), { days: 30, evidence: 'the goal' });
  assert.equal(termsIn('net 45', 'k')?.days, 45);
  assert.equal(termsIn('we chase late payers', 'k'), undefined);
  assert.deepEqual(dateOrderOf(['15/04/2026', '01/04/2026']), { order: 'DMY', settled: true });
  assert.deepEqual(dateOrderOf(['04/15/2026']), { order: 'MDY', settled: true });
  assert.deepEqual(dateOrderOf(['01/04/2026', '02/04/2026']), { order: 'DMY', settled: false });
  assert.deepEqual(dateOrderOf(['2026-04-15']), { order: 'YMD', settled: true });
  assert.equal(dayNumber('15/04/2026', 'DMY'), dayNumber('2026-04-15', 'YMD'));
  assert.equal(dayNumber('15-Apr-2026', 'DMY'), dayNumber('04/15/2026', 'MDY'));
});

test('ledger: what is owed, what came in, the due date, the parties and their addresses, each from the data', () => {
  const r = constructLedger([fees, receipts, members]);
  assert.equal(r.outcome, 'composed');
  if (r.outcome !== 'composed') return;
  const p = r.plans[0]!;
  assert.equal(p.expected.label, 'Member fees');
  assert.equal(p.received.label, 'Money');
  assert.deepEqual(p.key, { expected: 'fee ref', received: 'paid for' });
  assert.deepEqual(p.amount, { expected: 'amount', received: 'received', verified: true });
  assert.deepEqual(p.due, { column: 'due date', how: 'named' });
  assert.equal(p.receivedDate, 'date paid');
  assert.equal(p.party, 'member');
  assert.equal(p.receivedParty, 'from');
  assert.deepEqual(
    p.contacts.map((c) => [c.party, c.addresses]),
    [
      ['Avery Club', ['accounts@avery.example']],
      ['Birch Hall', ['office@birch.example']],
    ],
  );
  // Cedar Court has no address: its overdue items ask a person; that is the only point to check
  assert.deepEqual(p.warnings, [
    '1 of 3 parties have no address in the documents (Cedar Court): their overdue items open cases that ask a person to chase',
  ]);
  assert.ok(p.evidence.some((e) => e.includes('lists what is owed')));
  const again = constructLedger([fees, receipts, members]);
  assert.equal(ledgerConstructionId(p), again.outcome === 'composed' ? ledgerConstructionId(again.plans[0]!) : '');
});

test('ledger: no due date is never guessed; a stated term is counted from the date column, and the later of two dates is a reading to check', () => {
  const noDue: ConstructionDoc = { ...fees, rows: fees.rows.map((r) => r.slice(0, 4)) };
  const a = constructLedger([noDue, receipts, members]);
  assert.equal(a.outcome, 'composed');
  if (a.outcome !== 'composed') return;
  assert.equal(a.plans[0]!.due, undefined);
  assert.ok(a.plans[0]!.warnings.some((w) => w.includes('no item will ever be called overdue')));
  const b = constructLedger([noDue, receipts, members], [], { days: 30, evidence: 'the goal says “due 30 days after billing”' });
  if (b.outcome !== 'composed') return assert.fail();
  assert.deepEqual(b.plans[0]!.due, { from: 'billed on', days: 30, evidence: 'the goal says “due 30 days after billing”' });
  assert.ok(!b.plans[0]!.warnings.some((w) => w.includes('never be called overdue')));
  // two dates, neither named as due: the later one is read as the due date, with a warning
  const renamed: ConstructionDoc = { ...fees, rows: [['Fee Ref', 'Member', 'Amount', 'Billed On', 'Settle Date'], ...fees.rows.slice(1)] };
  const c = constructLedger([renamed, receipts, members]);
  if (c.outcome !== 'composed') return assert.fail();
  assert.deepEqual(c.plans[0]!.due, { column: 'settle date', how: 'later' });
  assert.ok(c.plans[0]!.warnings.some((w) => w.startsWith('“Settle Date” is taken as the due date only because')));
});

test('ledger: no party column means one party and nothing chased by party; dates that read either way are a point to check', () => {
  const noParty: ConstructionDoc = {
    ...fees,
    rows: fees.rows.map((r) => [r[0]!, r[2]!, r[3]!.replace(/^(\d\d)\/(\d\d)/, '$2/$1').replace(/^(\d)/, '$1'), r[4]!]),
  };
  const ambiguousReceipts: ConstructionDoc = {
    ...receipts,
    rows: [
      ['Date Paid', 'Paid For', 'Received'],
      ['01/04/2026', 'FR-1001', '120.00'],
      ['02/04/2026', 'FR-1003', '200.00'],
      ['03/04/2026', 'FR-1004', '55.50'],
    ],
  };
  const r = constructLedger([noParty, ambiguousReceipts]);
  if (r.outcome !== 'composed') return assert.fail(JSON.stringify(r));
  const p = r.plans[0]!;
  assert.equal(p.party, undefined);
  assert.deepEqual(p.contacts, []);
  assert.ok(p.warnings.some((w) => w.startsWith('no column in Member fees says whose each item is')));
  assert.ok(p.warnings.some((w) => w.startsWith('the dates in Money could be read day-first or month-first')));
});

test('ledger: receipts with no date cannot be booked, and XO says so', () => {
  const undated: ConstructionDoc = { ...receipts, rows: receipts.rows.map((r) => r.slice(1)) };
  const r = constructLedger([fees, undated]);
  assert.equal(r.outcome, 'gap');
  if (r.outcome === 'composed') return;
  assert.match(r.why, /has no date column, so its rows cannot be booked as receipts/);
});

test('ledger: amounts that do not agree are a point to check, not a verified mapping', () => {
  const off: ConstructionDoc = {
    ...receipts,
    rows: receipts.rows.map((r, i) => (i === 0 ? r : [r[0]!, r[1]!, String(Number(r[2]) + 7), r[3]!])),
  };
  const r = constructLedger([fees, off, members]);
  if (r.outcome !== 'composed') return assert.fail();
  assert.equal(r.plans[0]!.amount.verified, false);
  assert.ok(r.plans[0]!.warnings.some((w) => w.startsWith('the amount columns were chosen by their names only')));
});

test('"collect" means money only when it says so: a collection of folders is not a ledger', () => {
  assert.equal(asksToTrack('send each client their certificate from a collection of certificate folders'), false);
  assert.equal(asksToTrack('we collect documents from branches'), false);
  assert.ok(asksToTrack('collect payments from members each month'));
  assert.ok(asksToTrack('collect what customers owe'));
});
