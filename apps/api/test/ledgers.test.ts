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
        const r = await server.request('POST', `${L}/intake?asOf=2026-11-30`, { sourceId: s.sourceId, schemaId });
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
      // a person's decision is recorded now, so the ledger is read as of today from here on
      const after = (await server.request('GET', `${L}`)).json<{
        expected: { reference: string; status: string }[];
        exceptions: unknown[];
      }>();
      assert.equal(after.expected.find((x) => x.reference === 'P-2001')?.status, 'short_by_deduction');
      assert.deepEqual(after.exceptions, []);
      assert.equal(
        (await server.request('POST', `${L}/decisions`, { kind: 'mark_expected', expectedId: 'nope', mark: 'disputed' })).status,
        400,
      );

      // every number opens its evidence: the item, why, and the document it came from
      const anItem = (await server.request('GET', `${L}`)).json<{ expected: { id: string; reference: string }[] }>().expected[0]!;
      const ev = await server.request('POST', `${L}/evidence`, { ids: [anItem.id, 'nope'] });
      assert.equal(ev.status, 200, ev.bodyText);
      const evItems = ev.json<{ items: { reference: string; because: string; evidence: { document: string }[] }[] }>().items;
      assert.equal(evItems.length, 1, 'an unknown id is left out');
      assert.equal(evItems[0]!.reference, anItem.reference);
      assert.ok(evItems[0]!.evidence.length > 0 && evItems[0]!.evidence[0]!.document.length > 0);

      // Phase 1.5: what the ledger measured, from its own records.
      const ms = await server.request('GET', `${L}/measures`);
      assert.equal(ms.status, 200, ms.bodyText);
      const measures = ms.json<{
        measures: {
          documents: { total: number; byChannel: Record<string, number> };
          matching: { byRule: number; byPerson: number; automaticShare: number };
          personDecisions: number;
          effort: { manualMinutes: number };
          arrivals: { channel: string; dates: string[] }[];
        };
      }>().measures;
      assert.deepEqual(measures.documents, { total: 4, byChannel: { upload: 4 } });
      assert.deepEqual([measures.matching.byRule, measures.matching.byPerson, measures.matching.automaticShare], [1, 1, 0.5]);
      assert.equal(measures.personDecisions, 1);
      assert.equal(measures.effort.manualMinutes, 4 * 4 + 2 * 3);
      assert.equal(measures.arrivals[0]?.channel, 'upload');

      const list = (await server.request('GET', `${base}/ledgers`)).json<{
        ledgers: { summary: { outstanding: number } }[];
      }>();
      // P-2001 was paid less its 10% TDS (100). The deduction is credited as tax, not owed by the payer, so nothing is outstanding
      // (it was 100 before the stack review: a chaser could then have asked the payer for tax it was entitled to deduct).
      assert.equal(list.ledgers[0]?.summary.outstanding, 0);

      const audit = await server.request('GET', `${base}/audit/events?limit=200`);
      assert.equal(audit.status, 200, audit.bodyText);
      assert.ok(!audit.bodyText.includes('P-1001') && !audit.bodyText.includes('Alpha'), 'ids and counts only');
    } finally {
      await server.stop();
    }
  });
});

test('follow-up cases: open per party, draft a chaser, record the send, link the reply by thread and read it', async () => {
  await withTempDir('xo-cases-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/document-schemas`, { schema: REGISTER_SCHEMA })).status, 201);
      const ledgerId = (
        await server.request('POST', `${base}/ledgers`, {
          name: 'Receivable',
          policy: { currency: 'INR' },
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
          },
        })
      ).json<{ ledger: { ledgerId: string } }>().ledger.ledgerId;
      const L = `${base}/ledgers/${ledgerId}`;
      const s = (await server.request('POST', `${base}/sources?filename=register.csv`, Buffer.from(REGISTER))).json<{ sourceId: string }>();
      await server.request('POST', `${base}/sources/${s.sourceId}/field-readings`, { schemaId: 'test.register' });
      await server.request('POST', `${L}/intake?asOf=2026-11-30`, { sourceId: s.sourceId, schemaId: 'test.register' });

      assert.equal((await server.request('POST', `${L}/cases/open`, {})).status, 412, 'no follow-up set yet');
      const set = await server.request('PUT', `${L}/follow-up`, {
        followUp: {
          contacts: { 'Alpha Assurance': ['accounts@alpha.example'] },
          subject: '{party}: {count} amounts outstanding',
          body: 'Dear {party},\n{items}\nTotal {currency} {total}. Please quote {case}.',
          escalateTo: 'the accounts manager',
        },
      });
      assert.equal(set.status, 200, set.bodyText);
      const opened = await server.request('POST', `${L}/cases/open`, {});
      assert.equal(opened.status, 200, opened.bodyText);
      const cases = opened.json<{ cases: { caseId: string; party: string; status: string; token: string }[] }>().cases;
      assert.deepEqual(cases.map((c) => [c.party, c.status]).sort(), [
        ['Alpha Assurance', 'needs_chaser'],
        ['Beta General', 'needs_person'],
      ]);
      const alpha = cases.find((c) => c.party === 'Alpha Assurance')!;
      const draft = await server.request('POST', `${L}/cases/${alpha.caseId}/chasers`, {});
      assert.equal(draft.status, 201, draft.bodyText);
      const d = draft.json<{ draft: { draftId: string; to: string[]; subject: string; body: string } }>().draft;
      assert.deepEqual(d.to, ['accounts@alpha.example']);
      assert.match(d.body, /P-1001: 750\.00/);
      assert.equal(
        (await server.request('POST', `${L}/cases/${cases.find((c) => c.party === 'Beta General')!.caseId}/chasers`, {})).status,
        412,
      );

      const sent = await server.request('POST', `${L}/cases/${alpha.caseId}/chasers/${d.draftId}/sent`, {
        messageId: '<xo.0001@broker.example>',
      });
      assert.equal(sent.status, 200, sent.bodyText);

      // the reply arrives after the chaser, and promises a day ten days on
      const promised = new Date(Date.now() + 10 * 86_400_000);
      const promisedIso = promised.toISOString().slice(0, 10);
      const promisedWords = `${promised.getUTCDate()} ${promised.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })}`;
      const reply =
        `From: Accounts <accounts@alpha.example>\r\nTo: broker@broker.example\r\nSubject: Re: outstanding\r\nDate: ${new Date(Date.now() + 60_000).toUTCString()}\r\n` +
        'Message-ID: <r1@alpha.example>\r\nIn-Reply-To: <xo.0001@broker.example>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\n' +
        `Dear Sir,\r\nWe will release the payment by ${promisedWords}.\r\nRegards\r\n`;
      const r = (await server.request('POST', `${base}/sources?filename=reply.eml`, Buffer.from(reply))).json<{ sourceId: string }>();
      const stray = (
        await server.request(
          'POST',
          `${base}/sources?filename=stray.eml`,
          Buffer.from(reply.replace('In-Reply-To: <xo.0001@broker.example>\r\n', '').replace('<r1@', '<r2@')),
        )
      ).json<{ sourceId: string }>();
      const linked = await server.request('POST', `${L}/replies`, { sourceIds: [r.sourceId, stray.sourceId] });
      assert.equal(linked.status, 200, linked.bodyText);
      const lr = linked.json<{
        linked: number;
        unlinked: string[];
        byIntent: Record<string, number>;
        cases: { caseId: string; status: string; next: string }[];
      }>();
      assert.equal(lr.linked, 1);
      assert.deepEqual(lr.unlinked, [stray.sourceId], 'never linked by the sender alone');
      assert.deepEqual(lr.byIntent, { will_pay: 1 });
      const after = (await server.request('GET', `${L}/cases`)).json<{
        cases: { caseId: string; status: string; next: string }[];
      }>();
      assert.deepEqual(
        after.cases.find((c) => c.caseId === alpha.caseId),
        { ...after.cases.find((c) => c.caseId === alpha.caseId)!, status: 'promised', next: `wait until ${promisedIso}` },
      );
      assert.equal(
        (await server.request('POST', `${L}/replies`, { sourceIds: [r.sourceId] })).json<{ linked: number }>().linked,
        0,
        'linked once',
      );

      const resolved = await server.request('POST', `${L}/cases/${alpha.caseId}/decisions`, { kind: 'resolve', why: 'settled by phone' });
      assert.equal(resolved.status, 200, resolved.bodyText);
      const audit = await server.request('GET', `${base}/audit/events?limit=200`);
      assert.equal(audit.status, 200, audit.bodyText);
      assert.ok(!audit.bodyText.includes('alpha.example') && !audit.bodyText.includes(promisedWords), 'ids and counts only');
    } finally {
      await server.stop();
    }
  });
});
