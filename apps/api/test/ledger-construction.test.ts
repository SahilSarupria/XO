/**
 * Workflow construction, second family (ADR 0081), end to end through the real API, in a domain no pack describes: a club bills
 * its members' fees, money comes in, and a separate list holds members' addresses. The goal asks to keep track of what is owed and
 * chase what is overdue. Nothing in XO knows any of these words.
 *
 * XO builds a ledger design from the documents: what is owed and what came in, the due date, whose each item is, and who to write
 * to, each with evidence. What the data cannot settle (a member with no address) must be acknowledged. Approved, it runs like any
 * ledger: overdue items open cases; a chaser is drafted only to an address shown in the design, and only a person sends it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const FEES = xlsx('Fees', [
  ['Fee Ref', 'Member', 'Amount', 'Billed On', 'Due Date'],
  ['FR-1001', 'Avery Club', 120, '01/04/2026', '15/04/2026'],
  ['FR-1002', 'Avery Club', 80, '02/04/2026', '16/04/2026'],
  ['FR-1003', 'Birch Hall', 200, '03/04/2026', '17/04/2026'],
  ['FR-1004', 'Cedar Court', 55.5, '04/04/2026', '18/04/2026'],
  ['FR-1005', 'Cedar Court', 60, '05/04/2026', '19/04/2026'],
]);
const MONEY_IN = xlsx('In', [
  ['Date Paid', 'Paid For', 'Received', 'From'],
  ['14/04/2026', 'FR-1001', 120, 'Avery Club'],
  ['20/04/2026', 'FR-1003', 200, 'Birch Hall'],
  ['21/04/2026', 'FR-1004', 55.5, 'Cedar Court'],
]);
const CONTACTS = xlsx('Members', [
  ['Member', 'Email', 'Phone'],
  ['Avery Club', 'accounts@avery.example', '0100'],
  ['Birch Hall', 'office@birch.example', '0101'],
]);

type Built = {
  digest: string;
  from: string;
  blueprint: { id: string };
  construction: {
    kind: string;
    plan: { reference: string; reported: string; party?: string; amountVerified: boolean; warnings: string[]; evidence: string[] };
    ledger: {
      due: string;
      receivedDate: string;
      receivedParty?: string;
      parties: number;
      contacts: { party: string; addresses: string[] }[];
    };
    capabilities: { used: string[]; notConstructed: string[] };
  };
};

test('ledger construction: what is owed and what came in, due dates and chasers, built from the documents and run', async () => {
  await withTempDir('xo-ledger-construct-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      for (const [n, b] of [
        ['member_fees_2026.xlsx', FEES],
        ['money_in_april.xlsx', MONEY_IN],
        ['member_contacts.xlsx', CONTACTS],
      ] as const)
        assert.equal((await server.request('POST', `${base}/sources?filename=${n}`, Buffer.from(b))).status, 201);

      const comp = await server.request('POST', `${base}/compositions`, {
        goal: 'Keep track of what our members owe and chase what is overdue',
      });
      assert.equal(comp.status, 201, comp.bodyText);
      const c = comp.json<{ composition: { compositionId: string; candidates: Built[] } }>().composition;
      const built = c.candidates.find((x) => x.from === 'constructed')!;
      assert.equal(built.construction.kind, 'ledger');
      const t = built.construction;
      assert.equal(t.plan.reference, 'Member fees');
      assert.equal(t.plan.reported, 'Money');
      assert.equal(t.plan.party, 'Member');
      assert.equal(t.plan.amountVerified, true);
      assert.equal(t.ledger.due, 'the “Due Date” column');
      assert.equal(t.ledger.receivedDate, 'Date Paid');
      assert.equal(t.ledger.receivedParty, 'From');
      assert.equal(t.ledger.parties, 3);
      assert.deepEqual(
        t.ledger.contacts.map((x) => [x.party, x.addresses]),
        [
          ['Avery Club', ['accounts@avery.example']],
          ['Birch Hall', ['office@birch.example']],
        ],
      );
      assert.ok(t.capabilities.notConstructed.some((x) => x.startsWith('sending a chaser without a person')));
      // the member with no address is a point to acknowledge (and so is the missing currency symbol)
      assert.ok(
        t.plan.warnings.some((w) => w.startsWith('1 of 3 parties have no address')),
        JSON.stringify(t.plan.warnings),
      );
      const refused = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: built.digest,
        acceptUnscored: true,
      });
      assert.equal(refused.status, 412);
      const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: built.digest,
        acceptUnscored: true,
        acknowledgeWarnings: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const ext = ap.json<{ extension: { extensionId: string; ledgerId: string } }>().extension;

      const run = await server.request('POST', `${base}/extensions/${ext.extensionId}/run?asOf=2026-04-30`, {});
      assert.equal(run.status, 200, run.bodyText);

      // overdue on 30 April: FR-1002 (Avery Club) and FR-1005 (Cedar Court); the rest were paid
      const cases = (await server.request('GET', `${base}/ledgers/${ext.ledgerId}/cases?asOf=2026-04-30`)).json<{
        cases: { caseId: string; party: string; expectedIds: string[]; outstanding: number }[];
      }>().cases;
      assert.deepEqual(cases.map((x) => [x.party, x.outstanding]).sort(), [
        ['Avery Club', 80],
        ['Cedar Court', 60],
      ]);
      // a chaser goes only to an address the design showed; a member with none is a person's to follow up
      const avery = cases.find((x) => x.party === 'Avery Club')!;
      const d = await server.request('POST', `${base}/ledgers/${ext.ledgerId}/cases/${avery.caseId}/chasers`, {});
      assert.equal(d.status, 201, d.bodyText);
      assert.deepEqual(d.json<{ draft: { to: string[] } }>().draft.to, ['accounts@avery.example']);
      const cedar = cases.find((x) => x.party === 'Cedar Court')!;
      const none = await server.request('POST', `${base}/ledgers/${ext.ledgerId}/cases/${cedar.caseId}/chasers`, {});
      assert.equal(none.status, 412);
      assert.match(none.bodyText, /no address is set for Cedar Court; a person has to follow this up/);
    } finally {
      await server.stop();
    }
  });
});

test('ledger construction: with no due date and no stated term, nothing is called overdue, and XO says so', async () => {
  await withTempDir('xo-ledger-nodue-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const noDue = xlsx('Fees', [
        ['Fee Ref', 'Member', 'Amount'],
        ['FR-1001', 'Avery Club', 120],
        ['FR-1002', 'Avery Club', 80],
        ['FR-1003', 'Birch Hall', 200],
      ]);
      await server.request('POST', `${base}/sources?filename=member_fees.xlsx`, Buffer.from(noDue));
      await server.request('POST', `${base}/sources?filename=money_in.xlsx`, Buffer.from(MONEY_IN));
      const c = (await server.request('POST', `${base}/compositions`, { goal: 'Track what members still owe us' })).json<{
        composition: { candidates: Built[] };
      }>().composition;
      const b = c.candidates.find((x) => x.from === 'constructed')!;
      assert.match(b.construction.ledger.due, /^not known/);
      assert.ok(b.construction.plan.warnings.some((w) => w.includes('no item will ever be called overdue')));
      assert.ok(b.construction.capabilities.notConstructed.some((x) => x.startsWith('chasing: no due date is known')));
      // a stated term settles it, counted from nothing here (no date column): still not guessed
      const withTerm = (
        await server.request('POST', `${base}/compositions`, { goal: 'Track what members owe; fees are due within 30 days' })
      ).json<{
        composition: { candidates: Built[] };
      }>().composition;
      assert.match(withTerm.candidates.find((x) => x.from === 'constructed')!.construction.ledger.due, /^not known/);
    } finally {
      await server.stop();
    }
  });
});
