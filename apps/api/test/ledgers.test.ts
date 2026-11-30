// Phase 1.3 (ADR 0070) — a standing ledger fed by documents' field readings, matched by rules, decided by people.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';

const REGISTER_SCHEMA = {
  id: 'test.register',
  version: 1,
  label: 'Register of amounts due',
  description: 'A list of amounts each party owes, by reference.',
  fields: [],
  tables: [
    {
      name: 'items',
      label: 'Items',
      minRows: 1,
      columns: [
        { name: 'reference', type: 'identifier', label: 'Reference', aliases: ['Policy No'], required: true },
        { name: 'party', type: 'text', label: 'Party', aliases: ['Insurer'], required: true },
        { name: 'amount', type: 'money', label: 'Amount', aliases: ['Brokerage'], required: true },
        { name: 'issued', type: 'date', label: 'Issued' },
      ],
    },
  ],
  checks: [],
};
const ADVICE_SCHEMA = {
  id: 'test.advice',
  version: 1,
  label: 'Payment advice',
  description: 'A notice of a payment, with the references it pays.',
  fields: [
    { name: 'payer', type: 'text', label: 'Payer', required: true },
    { name: 'paid_on', type: 'date', label: 'Paid on', required: true },
    { name: 'total', type: 'money', label: 'Total', required: true },
    { name: 'utr', type: 'identifier', label: 'UTR' },
  ],
  tables: [
    {
      name: 'lines',
      label: 'Lines',
      columns: [
        { name: 'reference', type: 'identifier', label: 'Reference', aliases: ['Policy No'], required: true },
        { name: 'amount', type: 'money', label: 'Amount', required: true },
      ],
    },
  ],
  checks: [{ id: 'adds_up', kind: 'sum', table: 'lines', column: 'amount', equals: 'total' }],
};
const REGISTER =
  'Policy No,Insurer,Brokerage,Issued\nP-1001,Alpha Assurance,750,01/10/2026\nP-1002,Alpha Assurance,600,01/10/2026\nP-2001,Beta General,1000,15/09/2026\n';
const ADVICE_1 = 'Payer,Alpha Assurance\nPaid on,10/11/2026\nTotal,"1,350.00"\nUTR,UTR0001\n,\nPolicy No,Amount\nP-1001,750\nP-1002,600\n';
const ADVICE_2 = 'Payer,Beta General\nPaid on,12/11/2026\nTotal,900\nUTR,UTR0002\n';

test('a ledger: documents in, rule matches, statuses with reasons, exceptions for a person, and a person’s decision', async () => {
  await withTempDir('xo-ledger-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      for (const schema of [REGISTER_SCHEMA, ADVICE_SCHEMA])
        assert.equal((await server.request('POST', `${base}/document-schemas`, { schema })).status, 201);
      const created = await server.request('POST', `${base}/ledgers`, {
        name: 'Commission receivable',
        policy: { currency: 'INR', tolerance: 1, deductions: [{ id: 'wht', label: 'withholding tax', rate: 0.1 }] },
        intake: {
          'test.register': {
            as: 'expected',
            table: 'items',
            reference: { column: 'reference' },
            amount: { column: 'amount' },
            party: { column: 'party' },
            dueFrom: { column: 'issued' },
            dueAfterDays: 30,
          },
          'test.advice': {
            as: 'received',
            amount: { field: 'total' },
            date: { field: 'paid_on' },
            party: { field: 'payer' },
            paymentReference: { field: 'utr' },
            lines: { table: 'lines', reference: 'reference', amount: 'amount' },
          },
        },
      });
      assert.equal(created.status, 201, created.bodyText);
      const ledgerId = created.json<{ ledger: { ledgerId: string } }>().ledger.ledgerId;
      const L = `${base}/ledgers/${ledgerId}`;

      const feed = async (name: string, text: string, schemaId: string) => {
        const s = (await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(text))).json<{ sourceId: string }>();
        const read = await server.request('POST', `${base}/sources/${s.sourceId}/field-readings`, { schemaId });
        assert.equal(read.status, 201, read.bodyText);
        const r = await server.request('POST', `${L}/intake`, { sourceId: s.sourceId, schemaId });
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ expected: number; received: number; unchanged: number; skipped: unknown[] }>();
      };
      assert.deepEqual(await feed('register.csv', REGISTER, 'test.register'), { expected: 3, received: 0, unchanged: 0, skipped: [] });
      assert.equal((await feed('register-again.csv', REGISTER, 'test.register')).expected, 3, 'a second copy adds its evidence');
      assert.deepEqual(await feed('advice-1.csv', ADVICE_1, 'test.advice'), { expected: 0, received: 1, unchanged: 0, skipped: [] });
      await feed('advice-2.csv', ADVICE_2, 'test.advice');

      const m = await server.request('POST', `${L}/match?asOf=2026-11-30`, {});
      assert.equal(m.status, 200, m.bodyText);
      const st = m.json<{
        matched: number;
        expected: { reference: string; status: string; because: string; daysOverdue?: number; evidence: unknown[] }[];
        exceptions: { kind: string; receivedId: string; suggestions?: { allocations: { expectedId: string; amount: number }[] }[] }[];
        summary: { outstanding: number; overdue: number };
      }>();
      assert.equal(st.matched, 1);
      const by = (r: string) => st.expected.find((x) => x.reference === r)!;
      assert.equal(by('P-1001').status, 'paid');
      assert.equal(by('P-1001').evidence.length, 2, 'both copies of the register are cited');
      assert.equal(by('P-2001').status, 'overdue');
      assert.equal(by('P-2001').daysOverdue, 46);
      // The Beta receipt quotes nothing: an exception, with the one exact combination (net of withholding) suggested.
      const ex = st.exceptions.find((e) => e.kind === 'no_reference')!;
      assert.deepEqual(ex.suggestions?.[0]?.allocations, [{ expectedId: 'exp:BETAGENERAL:P2001', amount: 900 }]);
      assert.equal((await server.request('POST', `${L}/match?asOf=2026-11-30`, {})).json<{ matched: number }>().matched, 0, 'idempotent');

      // A person accepts the suggestion.
      const d = await server.request('POST', `${L}/decisions`, {
        kind: 'match',
        receivedId: ex.receivedId,
        allocations: ex.suggestions![0]!.allocations,
        note: 'confirmed with Beta by phone',
      });
      assert.equal(d.status, 200, d.bodyText);
      const after = (await server.request('GET', `${L}?asOf=2026-11-30`)).json<{
        expected: { reference: string; status: string }[];
        exceptions: unknown[];
      }>();
      assert.equal(after.expected.find((x) => x.reference === 'P-2001')?.status, 'short_by_deduction');
      assert.deepEqual(after.exceptions, []);
      assert.equal(
        (await server.request('POST', `${L}/decisions`, { kind: 'mark_expected', expectedId: 'nope', mark: 'disputed' })).status,
        400,
      );

      const list = (await server.request('GET', `${base}/ledgers?asOf=2026-11-30`)).json<{
        ledgers: { summary: { outstanding: number } }[];
      }>();
      assert.equal(list.ledgers[0]?.summary.outstanding, 100);

      const audit = await server.request('GET', `${base}/audit?limit=200`);
      if (audit.status === 200) assert.ok(!audit.bodyText.includes('P-1001') && !audit.bodyText.includes('Alpha'), 'ids and counts only');
    } finally {
      await server.stop();
    }
  });
});
