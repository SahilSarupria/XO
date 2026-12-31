/**
 * X5 — the settlement ledger: shares in whole minor units that always sum to what was paid, a chain that finds any edit, refunds
 * that reverse a sale exactly, and payouts that never exceed what is owed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SettlementLedger, apportion, balances, checkSplit, saleLines } from '../src/registry-hosting/settlement.js';
import { withTempDir } from './test-helpers.js';

test('X5: apportioning is exact for every amount, by largest remainder', () => {
  const splits = [[10_000], [5000, 5000], [7000, 3000], [3333, 3333, 3334], [1, 9999], [2500, 2500, 2500, 2500], [6000, 2500, 1000, 500]];
  for (const bps of splits)
    for (let amount = 0; amount <= 2000; amount++) {
      const parts = apportion(amount, bps);
      assert.equal(
        parts.reduce((a, b) => a + b, 0),
        amount,
        `${amount} by ${bps.join('/')}`,
      );
      parts.forEach((p, i) =>
        assert.ok(Math.abs(p - (amount * bps[i]!) / 10_000) < 1, `share ${i} of ${amount} is within a unit of exact`),
      );
    }
  assert.deepEqual(apportion(1, [5000, 5000]), [1, 0], 'a tie goes to the earlier share');
  assert.deepEqual(apportion(100, [3333, 3333, 3334]), [33, 33, 34]);
  // the platform fee comes first, the lines balance
  const lines = saleLines(
    10_001,
    'INR',
    checkSplit([
      { role: 'primary_author', recipient: 'a', bps: 5000 },
      { role: 'co_author', recipient: 'b', bps: 5000 },
    ]),
    250,
  );
  assert.equal(
    lines.reduce((s, l) => s + l.debit - l.credit, 0),
    0,
  );
  assert.deepEqual(
    lines.find((l) => l.account === 'platform'),
    { account: 'platform', debit: 0, credit: 250 },
  );
});

test('X5: a royalty split is checked', () => {
  assert.throws(() => checkSplit([]), /one to twenty recipients/);
  assert.throws(() => checkSplit([{ role: 'author', recipient: 'a', bps: 10_000 }]), /role is one of/);
  assert.throws(() => checkSplit([{ role: 'primary_author', recipient: 'a', bps: 9999 }]), /sums to 9999/);
  assert.throws(
    () =>
      checkSplit([
        { role: 'primary_author', recipient: 'a', bps: 5000 },
        { role: 'reviewer', recipient: 'a', bps: 5000 },
      ]),
    /each recipient appears once/,
  );
  assert.throws(() => checkSplit([{ role: 'primary_author', recipient: 'a', bps: 10_000.5 }]), /whole number of basis points/);
});

test('X5: the ledger records each sale once, reverses refunds exactly, caps payouts, and finds an edit', async () => {
  await withTempDir('xo-x5-ledger-', async (dir) => {
    const ledger = new SettlementLedger(dir);
    const split = checkSplit([
      { role: 'primary_author', recipient: 'did:xo:asha', bps: 7000 },
      { role: 'dataset_contributor', recipient: 'Ravi Kumar', bps: 3000 },
    ]);
    // ten sales at the same moment: each is recorded once, in a single chain
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        ledger.recordSale({ orderId: `ord_${i}`, amount: 1001, currency: 'INR', split, platformBps: 0 }),
      ),
    );
    assert.equal(await ledger.recordSale({ orderId: 'ord_0', amount: 1001, currency: 'INR', split, platformBps: 0 }), undefined);
    let entries = await ledger.entries();
    assert.equal(entries.length, 10);
    assert.deepEqual(
      entries.map((e) => e.seq),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    );
    let b = balances(entries);
    assert.equal(b.find((x) => x.recipient === 'did:xo:asha')!.earned, 7010, 'ten times 700.7, rounded each time to 701');
    assert.equal(b.find((x) => x.recipient === 'Ravi Kumar')!.earned, 3000);

    await ledger.recordPayout({ recipient: 'Ravi Kumar', amount: 3000, currency: 'INR', reference: 'UTR 1' });
    await assert.rejects(ledger.recordPayout({ recipient: 'Ravi Kumar', amount: 1, currency: 'INR', reference: 'UTR 2' }), /is owed 0 INR/);
    await assert.rejects(ledger.recordPayout({ recipient: 'did:xo:asha', amount: 1, currency: 'USD', reference: 'w' }), /is owed 0 USD/);

    const refund = await ledger.recordRefund('ord_3');
    assert.ok(refund !== undefined);
    assert.equal(await ledger.recordRefund('ord_3'), undefined, 'a refund is recorded once');
    assert.equal(await ledger.recordRefund('ord_never'), undefined, 'nothing to reverse for an order never sold');
    entries = await ledger.entries();
    b = balances(entries);
    assert.deepEqual(
      b.map((x) => [x.recipient, x.earned, x.paidOut, x.owed]),
      [
        ['did:xo:asha', 6309, 0, 6309],
        ['Ravi Kumar', 2700, 3000, -300],
      ],
      'the refund takes back each share; Ravi, already paid, owes back his',
    );

    // any edit to an entry, or a removed one, is found
    const file = join(dir, 'settlement.jsonl');
    const text = await readFile(file, 'utf8');
    await writeFile(file, text.replace('"credit":701', '"credit":801'));
    await assert.rejects(ledger.entries(), /does not check out at line 1/);
    await writeFile(
      file,
      text
        .split('\n')
        .filter((_, i) => i !== 4)
        .join('\n'),
    );
    await assert.rejects(ledger.entries(), /does not check out at line 5/);
    await writeFile(file, text);
    assert.equal((await ledger.entries()).length, 12);
  });
});
