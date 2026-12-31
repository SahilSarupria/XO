/**
 * E6 — the generality suites: a second vertical (invoice reconciliation, through the composed workflow) and a third (an order
 * release desk, compiled from its manual), each measured on a labelled set, with a set kept outside the repository read where it lies.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateInvoiceBench, scoreInvoices, truthAsInvoiceAnswer } from '../sets/invoice-bench/invoices.js';
import { generateOrderCases, releaseDecision } from '../sets/order-release/oracle.js';
import { SUITES } from '../suites/index.js';
import { bindByName, v3OrderReleaseSuite } from '../suites/v3-order-release.js';
import { v2InvoiceReconciliationSuite } from '../suites/v2-invoice-reconciliation.js';

test('E6: both verticals are suites of the harness', () => {
  for (const id of ['v2-invoice-reconciliation', 'v3-order-release'])
    assert.ok(
      SUITES.some((s) => s.id === id),
      id,
    );
});

test('E6, V2: the invoice set is seeded, its truth scores exact, and it holds every case it says it does', () => {
  const months = generateInvoiceBench({ seed: 4242 });
  assert.deepEqual(
    months.map((m) => m.label),
    ['April', 'May'],
  );
  assert.deepEqual(
    generateInvoiceBench({ seed: 4242 }).map((m) => m.truth),
    months.map((m) => m.truth),
    'the same seed, the same set',
  );
  for (const m of months) assert.equal(scoreInvoices(m.truth, truthAsInvoiceAnswer(m.truth)).exact, true);
  const may = months[1]!.truth;
  for (const c of ['matched', 'lower', 'higher', 'missing', 'unexpected'] as const)
    assert.ok(
      may.some((t) => t.category === c),
      c,
    );
  // an invoice raised in April and paid in May: missing after April, matched after May
  const late = months[0]!.truth
    .filter((t) => t.category === 'missing')
    .find((t) => may.find((x) => x.key === t.key)?.category === 'matched');
  assert.ok(late !== undefined, 'one invoice is paid the month after');
  // a wrong claim is counted, a claim for a key that is no record too
  const wrong = scoreInvoices(may, [
    { ...may[0]!, category: may[0]!.category === 'matched' ? 'lower' : 'matched' },
    { key: 'CHQ4500', category: 'unexpected', theirs: 1 },
  ]);
  assert.equal(wrong.wrongClaims, 2);
});

test('E6, V2: XO reconciles the second business exactly, with no model, asking nothing the second month', async () => {
  const r = await v2InvoiceReconciliationSuite.run();
  const m = Object.fromEntries(r.measures.map((x) => [x.id.split('/')[1]!, x.value]));
  assert.deepEqual(m, {
    'records-right': 1,
    'months-exact': 1,
    'wrong-claims': 0,
    'person-steps-first-month': 4,
    'person-steps-later': 0,
    'model-calls': 0,
  });
  assert.equal(r.sets[0]!.provenance, 'synthetic');
});

test('E6, V3: the oracle follows the manual’s order; the measure fails closed, and binds facts by their names', async () => {
  const base = {
    account_blocked: false,
    open_dispute: false,
    oldest_overdue_days: 10,
    paid_orders: 9,
    prepaid: false,
    export_order: false,
    export_licence_checked: false,
    order_value_usd: 1000,
    outstanding_balance_usd: 0,
    credit_limit_usd: 10_000,
  };
  assert.equal(releaseDecision(base), 'approve');
  assert.equal(releaseDecision({ ...base, account_blocked: true, open_dispute: true }), 'deny', 'a blocked account comes first');
  assert.equal(releaseDecision({ ...base, oldest_overdue_days: 60 }), 'approve', '60 days is not more than 60');
  assert.equal(releaseDecision({ ...base, outstanding_balance_usd: 9000 }), 'approve', 'at the limit is within it');
  assert.equal(releaseDecision({ ...base, outstanding_balance_usd: 9001 }), 'escalate');
  assert.equal(generateOrderCases().length, 53);
  assert.deepEqual(
    [...bindByName([{ name: 'orders_usd' }, { name: 'credit_limit' }, { name: 'nothing_alike' }], ['order_value_usd', 'credit_limit_usd'])],
    [
      ['orders_usd', 'order_value_usd'],
      ['credit_limit', 'credit_limit_usd'],
    ],
  );
  const r = await v3OrderReleaseSuite.run();
  const m = Object.fromEntries(r.measures.map((x) => [x.id.split('/')[1]!, x]));
  // whatever the compiler recognises, it never releases or holds against the rules: what it cannot decide goes to a person
  assert.equal(m['wrong-confident']!.value, 0);
  assert.equal(m['failed-closed']!.value === null || m['failed-closed']!.value === 1, true);
  assert.equal(m['agreement']!.denominator, 53);
  assert.equal(m['sentences-recognised']!.denominator, 10);
});

test('E6: a set kept outside the repository is read where it lies, and refused when it reaches outside itself', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-e6-'));
  try {
    // V3: a desk's own manual and cases
    await writeFile(
      join(dir, 'manual.md'),
      '# Desk\n\n**R1 Large orders.** Orders above $50,000 need Credit Manager approval; the desk refers them to the Credit Manager.\n',
    );
    await writeFile(
      join(dir, 'labels.json'),
      JSON.stringify({
        format: 'xo-decision-set/1',
        provenance: 'customer',
        labelledBy: 'desk lead',
        labelledWith: 'blind',
        manual: 'manual.md',
        cases: [
          { id: 'a', facts: { order_value_usd: 60_000 }, expected: 'escalate' },
          { id: 'b', facts: { order_value_usd: 100 }, expected: 'approve' },
        ],
      }),
    );
    const v3 = await v3OrderReleaseSuite.runExternal!({ repoRoot: '/', externalSets: { 'v3-order-release': dir } } as never);
    assert.equal(v3?.suite, 'v3-order-release-external');
    assert.equal(v3?.sets[0]!.provenance, 'real');
    assert.equal(v3?.notes.length, 0, 'nothing of the set enters the report but its measures');
    await writeFile(join(dir, 'labels.json'), JSON.stringify({ format: 'xo-decision-set/1', manual: '../outside.md', cases: [] }));
    await assert.rejects(
      v3OrderReleaseSuite.runExternal!({ repoRoot: '/', externalSets: { 'v3-order-release': dir } } as never),
      /outside the set/,
    );
    // V2: a symbolic link is refused
    const v2dir = join(dir, 'v2');
    await mkdir(v2dir);
    await symlink('/etc/hostname', join(v2dir, 'register.xlsx'));
    await writeFile(
      join(v2dir, 'labels.json'),
      JSON.stringify({
        format: 'xo-reconcile-set/1',
        provenance: 'customer',
        labelledBy: 'accounts',
        labelledWith: 'blind',
        months: [{ label: 'April', files: [{ file: 'register.xlsx', role: 'register', columns: {} }], truth: [] }],
      }),
    );
    await assert.rejects(
      v2InvoiceReconciliationSuite.runExternal!({ repoRoot: '/', externalSets: { 'v2-invoice-reconciliation': v2dir } } as never),
      /symbolic link/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
