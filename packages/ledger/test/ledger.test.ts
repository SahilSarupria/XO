import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ledgerState,
  matchEvents,
  proposeMatches,
  type ExpectedItem,
  type LedgerEvent,
  type LedgerPolicy,
  type ReceivedItem,
} from '../src/index.js';

const policy: LedgerPolicy = { currency: 'INR', tolerance: 1, deductions: [{ id: 'withholding', label: 'withholding tax', rate: 0.1 }] };
const ev = { sourceId: 'src_1' };
const exp = (reference: string, party: string, amount: number, dueDate?: string, extra: Partial<ExpectedItem> = {}): LedgerEvent => ({
  type: 'expected.recorded',
  at: '2026-10-01T00:00:00Z',
  item: { id: `exp:${reference}`, reference, party, amount, ...(dueDate !== undefined ? { dueDate } : {}), evidence: [ev], ...extra },
});
const rcv = (id: string, date: string, amount: number, extra: Partial<ReceivedItem> = {}): LedgerEvent => ({
  type: 'received.recorded',
  at: `${date}T00:00:00Z`,
  item: { id, date, amount, references: [], evidence: [ev], ...extra },
});

/** Record the matcher's own matches, as the service does, and return the state. */
function settle(events: LedgerEvent[], asOf = '2026-11-30') {
  const proposed = proposeMatches(events, policy, asOf);
  const all = [...events, ...matchEvents(proposed.matches, `${asOf}T00:00:00Z`)];
  return { state: ledgerState(all, policy, asOf), proposed, all };
}

describe('the ledger (Phase 1.3)', () => {
  it('a receipt broken into lines pays each item its reference names; many items, one receipt', () => {
    const { state, proposed } = settle([
      exp('P-1001', 'Alpha Assurance', 750, '2026-11-15'),
      exp('P-1002', 'Alpha Assurance', 600, '2026-11-15'),
      rcv('rcv:a', '2026-11-10', 1350, {
        party: 'Alpha Assurance',
        lines: [
          { reference: 'P1001', amount: 750 },
          { reference: 'p-1002', amount: 600 },
        ],
      }),
    ]);
    assert.deepEqual(proposed.exceptions, []);
    assert.equal(proposed.matches[0]?.rule, 'line_reference');
    assert.deepEqual(
      state.expected.map((x) => x.status),
      ['paid', 'paid'],
    );
    assert.equal(state.received[0]?.status, 'matched');
  });

  it('one payment read from two documents matches the same whichever arrives first (found by the reconciliation evaluation)', () => {
    const statement = rcv('rcv:ref:UTR9', '2026-11-02', 1350, {
      paymentReference: 'UTR9',
      lines: [
        { reference: 'P-1', amount: 750 },
        { reference: 'P-2', amount: 600 },
      ],
      evidence: [{ sourceId: 'statement' }],
    });
    const advice = rcv('rcv:ref:UTR9', '2026-11-02', 1350, { paymentReference: 'UTR9', evidence: [{ sourceId: 'advice' }] });
    for (const order of [
      [statement, advice],
      [advice, statement],
    ]) {
      const { state } = settle([exp('P-1', 'Alpha', 750), exp('P-2', 'Alpha', 600), ...order]);
      assert.deepEqual(
        state.expected.map((x) => x.status),
        ['paid', 'paid'],
      );
      assert.deepEqual(state.received[0]!.evidence.map((e) => e.sourceId).sort(), ['advice', 'statement']);
    }
  });

  it('several receipts pay one item: part paid, then paid; nothing is matched twice on a re-run', () => {
    const first = settle([exp('INV-77', 'Beta Ltd', 1000, '2026-11-01'), rcv('rcv:1', '2026-11-02', 400, { references: ['INV-77'] })]);
    assert.equal(first.state.expected[0]?.status, 'part_paid');
    const second = settle([...first.all, rcv('rcv:2', '2026-11-20', 600, { text: 'Balance for inv-77, thanks' })]);
    assert.equal(second.state.expected[0]?.status, 'paid');
    assert.equal(second.proposed.matches.length, 1, 'the first receipt is not matched again');
    assert.equal(proposeMatches(second.all, policy, '2026-11-30').matches.length, 0);
  });

  it('a short payment a deduction explains is named, not left as part paid', () => {
    const { state } = settle([exp('P-9', 'Gamma', 1000), rcv('rcv:g', '2026-11-05', 900, { references: ['P-9'] })]);
    assert.equal(state.expected[0]?.status, 'short_by_deduction');
    assert.equal(state.expected[0]?.deduction, 'withholding');
    const two = settle([
      exp('P-1', 'Gamma', 1000),
      exp('P-2', 'Gamma', 500),
      rcv('rcv:h', '2026-11-05', 1350, { references: ['P-1', 'P-2'] }),
    ]);
    assert.equal(two.proposed.matches[0]?.rule, 'references_sum_net');
    assert.deepEqual(
      two.state.expected.map((x) => x.status),
      ['short_by_deduction', 'short_by_deduction'],
    );
  });

  it('a rate difference is explained by the receipt’s own line', () => {
    const { state } = settle([
      exp('P-5', 'Delta', 1000, undefined, { base: 20000, rate: 5 }),
      rcv('rcv:d', '2026-11-05', 800, { lines: [{ reference: 'P-5', amount: 800, rate: 4 }] }),
    ]);
    assert.equal(state.expected[0]?.status, 'rate_difference');
    assert.match(state.expected[0]!.because, /4%/);
  });

  it('never guesses: unknown and shared references, and receipts that quote nothing, go to a person', () => {
    const { state, proposed } = settle([
      exp('A-100', 'North Co', 500),
      {
        ...exp('A-200', 'North Co', 300),
        item: { ...(exp('A-200', 'North Co', 300) as { item: ExpectedItem }).item, id: 'exp:A-200:north' },
      },
      {
        ...exp('A-200', 'South Co', 300),
        item: { ...(exp('A-200', 'South Co', 300) as { item: ExpectedItem }).item, id: 'exp:A-200:south' },
      },
      rcv('rcv:x', '2026-11-05', 300, { references: ['A-200'] }),
      rcv('rcv:y', '2026-11-06', 999, { references: ['Z-999'] }),
      rcv('rcv:z', '2026-11-07', 500, { party: 'North Co' }),
    ]);
    assert.equal(proposed.matches.length, 0);
    assert.deepEqual(proposed.exceptions.map((e) => e.kind).sort(), ['ambiguous_reference', 'no_reference', 'unknown_reference']);
    const noRef = proposed.exceptions.find((e) => e.kind === 'no_reference');
    assert.deepEqual(
      noRef?.suggestions?.[0]?.allocations,
      [{ expectedId: 'exp:A-100', amount: 500 }],
      'one exact combination is suggested, not applied',
    );
    assert.ok(state.received.every((r) => r.status === 'unmatched'));
  });

  it('the payer named on the receipt tells two items with one reference apart', () => {
    const north = (exp('A-200', 'North Co', 300) as { item: ExpectedItem }).item;
    const { proposed } = settle([
      { type: 'expected.recorded', at: '2026-10-01T00:00:00Z', item: { ...north, id: 'exp:A-200:north' } },
      { type: 'expected.recorded', at: '2026-10-01T00:00:00Z', item: { ...north, id: 'exp:A-200:south', party: 'South Co' } },
      rcv('rcv:x', '2026-11-05', 300, { references: ['A-200'], party: 'South Co' }),
    ]);
    assert.deepEqual(proposed.matches[0]?.allocations, [{ expectedId: 'exp:A-200:south', amount: 300 }]);
  });

  it('lines that do not add up, or would pay more than is owed, are exceptions', () => {
    const { proposed } = settle([
      exp('Q-1', 'Eps', 100),
      rcv('rcv:l', '2026-11-05', 150, { lines: [{ reference: 'Q-1', amount: 100 }] }),
      rcv('rcv:m', '2026-11-06', 400, { lines: [{ reference: 'Q-1', amount: 400 }] }),
    ]);
    assert.deepEqual(
      proposed.exceptions.map((e) => e.kind),
      ['lines_do_not_add_up', 'over_allocation'],
    );
  });

  it('statuses on a date: not due, due soon, overdue with ageing; one payment read twice counts once', () => {
    const events = [
      exp('R-1', 'Zeta', 100, '2026-12-02'),
      exp('R-2', 'Zeta', 200, '2026-11-25'),
      exp('R-3', 'Zeta', 300, '2026-08-01'),
      rcv('rcv:bank', '2026-11-29', 50, { paymentReference: 'UTR123' }),
      rcv('rcv:mail', '2026-11-29', 50, { paymentReference: 'utr-123' }),
    ];
    const s = ledgerState(events, policy, '2026-11-30');
    const by = (r: string) => s.expected.find((x) => x.reference === r)!;
    assert.deepEqual([by('R-1').status, by('R-1').dueSoon], ['unpaid_not_due', true]);
    assert.deepEqual([by('R-2').status, by('R-2').daysOverdue, by('R-2').ageingBucket], ['overdue', 5, '1-30']);
    assert.deepEqual([by('R-3').status, by('R-3').ageingBucket], ['overdue', '90+']);
    assert.deepEqual(
      s.received.map((r) => r.status),
      ['unmatched', 'duplicate'],
    );
    assert.equal(s.summary.receivedTotal, 50);
    assert.deepEqual(
      s.summary.ageing.find((a) => a.bucket === '1-30'),
      { bucket: '1-30', count: 1, amount: 200 },
    );
    // the same ledger seen on an earlier day
    assert.equal(ledgerState(events, policy, '2026-11-20').expected.find((x) => x.reference === 'R-2')?.status, 'unpaid_not_due');
  });

  it('a person’s marks and undone matches change the state; a changed document after a match is flagged', () => {
    const { all } = settle([exp('S-1', 'Eta', 100), rcv('rcv:s', '2026-11-05', 100, { references: ['S-1'] })]);
    const m = all.find((e) => e.type === 'match.made') as Extract<LedgerEvent, { type: 'match.made' }>;
    const undone = ledgerState(
      [...all, { type: 'match.undone', at: '2026-11-29T00:00:00Z', matchId: m.matchId, by: 'p1', reason: 'wrong' }],
      policy,
      '2026-11-30',
    );
    assert.equal(undone.expected[0]?.status, 'unpaid_not_due');
    const disputed = ledgerState(
      [...all, { type: 'expected.marked', at: '2026-11-29T00:00:00Z', expectedId: 'exp:S-1', mark: 'disputed', by: 'p1' }],
      policy,
      '2026-11-30',
    );
    assert.equal(disputed.expected[0]?.status, 'disputed');
    const changed = [...all, exp('S-1', 'Eta', 120)];
    changed[changed.length - 1] = {
      ...(changed.at(-1) as Extract<LedgerEvent, { type: 'expected.recorded' }>),
      at: '2026-11-29T00:00:00Z',
    };
    const p = proposeMatches(changed, policy, '2026-11-30');
    assert.ok(p.exceptions.some((e) => e.kind === 'evidence_changed'));
  });
});
