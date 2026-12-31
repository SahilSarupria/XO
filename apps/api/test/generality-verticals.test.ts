/**
 * E6, V2 — the second vertical through the product: the goal "Reconcile the bank statement's credits against our invoices" composes
 * the accounts-receivable workflow, and the same generic code that reconciles a broker's brokerage reconciles a company's invoices
 * against two banks' statements, exactly, with no model and nothing asked the second month. Measured in the
 * `v2-invoice-reconciliation` suite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateInvoiceBench, scoreInvoices } from '../../../packages/evaluation/sets/invoice-bench/invoices.js';
import { reconcileThroughXo } from '../../../packages/evaluation/suites/v2-invoice-reconciliation.js';
import { TestServer, withTempDir } from './test-helpers.js';

test('E6, V2: invoices reconciled against two banks’ statements through the composed workflow, exactly, month after month', async () => {
  const months = generateInvoiceBench({ seed: 4242 });
  await withTempDir('xo-v2-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const runs = await reconcileThroughXo(server, months);
      const scores = runs.map((r, i) => scoreInvoices(months[i]!.truth, r.answer));
      assert.deepEqual(
        scores.map((s) => [s.exact, s.wrongClaims]),
        [
          [true, 0],
          [true, 0],
        ],
        JSON.stringify(scores),
      );
      assert.deepEqual(
        runs.map((r) => [r.personSteps, r.modelCalls]),
        [
          [4, 0],
          [0, 0],
        ],
        'the register, each bank’s layout and the relationship the first month; nothing the second',
      );
    } finally {
      await server.stop();
    }
  });
});
