/**
 * RT14 — a ledger with three years of events: a snapshot of its log, carried on with the events after it, gives the same state as
 * the whole log, for any day on or after it; and drawing the state stays fast at that size.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ledgerState, snapshotOf, type LedgerEvent, type LedgerPolicy } from '../src/index.js';

const policy: LedgerPolicy = { currency: 'INR', tolerance: 1 };
const ev = { sourceId: 'src_1' };
const day = (d: number) => new Date(Date.UTC(2024, 0, 1) + d * 86_400_000).toISOString().slice(0, 10);

/** Three years: 40 items a day, most paid within a month, some amended after their match, some marked, some matches undone. */
function threeYears(): LedgerEvent[] {
  const out: LedgerEvent[] = [];
  for (let d = 0; d < 3 * 365; d++) {
    const at = `${day(d)}T09:00:00Z`;
    for (let i = 0; i < 40; i++) {
      const id = `exp:${d}-${i}`;
      out.push({
        type: 'expected.recorded',
        at,
        item: { id, reference: `R-${d}-${i}`, party: `Party ${i % 7}`, amount: 1000 + i, dueDate: day(d + 30), evidence: [ev] },
      });
    }
    if (d >= 20)
      for (let i = 0; i < 36; i++) {
        const src = d - 20;
        const rid = `rcv:${src}-${i}`;
        out.push({
          type: 'received.recorded',
          at,
          item: { id: rid, date: day(d), amount: 1000 + i, references: [`R-${src}-${i}`], evidence: [ev] },
        });
        out.push({
          type: 'match.made',
          at,
          matchId: `m:${src}-${i}`,
          receivedId: rid,
          allocations: [{ expectedId: `exp:${src}-${i}`, amount: 1000 + i }],
          rule: 'reference',
          by: 'xo',
        } as LedgerEvent);
      }
    if (d % 30 === 29) {
      out.push({ type: 'match.undone', at, matchId: `m:${d - 25}-1`, by: 'person', reason: 'wrong party' } as LedgerEvent);
      out.push({
        type: 'expected.recorded',
        at,
        item: { id: `exp:${d - 25}-2`, reference: `R-${d - 25}-2`, party: 'Party 2', amount: 999, dueDate: day(d), evidence: [ev] },
      });
      out.push({ type: 'expected.marked', at, expectedId: `exp:${d - 2}-3`, mark: 'disputed', by: 'person' } as LedgerEvent);
    }
  }
  return out;
}

describe('ledger snapshots (RT14)', () => {
  const events = threeYears();
  it('three years of events: a snapshot carried on gives the same state as the whole log, for days after it; before it, the log', () => {
    assert.ok(events.length > 100_000, `${events.length} events`);
    const through = day(2 * 365);
    const snap = snapshotOf(events, through);
    assert.ok(snap !== undefined && snap.count > 0 && snap.count < events.length);
    for (const asOf of [through, day(2 * 365 + 100), day(3 * 365)]) {
      const whole = ledgerState(events, policy, asOf);
      const fromSnap = ledgerState(events, policy, asOf, snap);
      assert.deepEqual(fromSnap.summary, whole.summary, asOf);
      assert.deepEqual(fromSnap.expected, whole.expected, asOf);
      assert.deepEqual(fromSnap.received, whole.received, asOf);
    }
    // a day before the snapshot is drawn from the log (the snapshot is not used), so any past day can still be shown
    const early = day(400);
    assert.deepEqual(ledgerState(events, policy, early, snap).summary, ledgerState(events, policy, early).summary);
    // a snapshot survives being written and read back
    const kept = JSON.parse(JSON.stringify(snap)) as typeof snap;
    assert.deepEqual(ledgerState(events, policy, day(3 * 365), kept).summary, ledgerState(events, policy, day(3 * 365)).summary);
  });

  it('draws the state of three years in well under ten seconds, from the whole log or from a snapshot', () => {
    const snap = snapshotOf(events, day(3 * 365 - 30))!;
    let t = performance.now();
    ledgerState(events, policy, day(3 * 365));
    const whole = performance.now() - t;
    t = performance.now();
    ledgerState(events, policy, day(3 * 365), snap);
    const carried = performance.now() - t;
    assert.ok(whole < 10_000, `whole log: ${Math.round(whole)} ms`);
    assert.ok(carried < 10_000, `from a snapshot: ${Math.round(carried)} ms`);
  });
});
