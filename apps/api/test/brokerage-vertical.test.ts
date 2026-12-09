/**
 * Brokerage reconciliation vertical (ADR 0079), end to end through the real API, on anonymized fixtures that reproduce the pilot's
 * shapes: insurer exports with their own headers and file names (one row per policy, no payment event), a premium register whose
 * columns the pack does not name, a file XO cannot open, and a register that covers one insurer of three. The headers were written
 * without looking at the pack's aliases (the dummy run's fixtures had been shaped to them, which is why it passed and the pilot did
 * not). Then the second month: a remembered layout applied visibly, minor drift tolerated, major drift asked about, a rollback.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { xlsb } from '../../../packages/compiler/test/tabular/xlsb-builder.js';
import { TestServer, withTempDir } from './test-helpers.js';

type Ext = {
  extensionId: string;
  coverage: {
    status: string;
    headline: string;
    byKind: Record<string, number>;
    gaps: { sourceId: string; kind: string; why: string; next: string }[];
  };
  questions?: {
    sourceId: string;
    filename: string;
    kind: string;
    why: string;
    proposals: {
      schemaId: string;
      score: number;
      strength: string;
      evidence: string[];
      tables: { table: string; columns: { column: string; proposed?: { header: string; tier: string } }[] }[];
    }[];
  }[];
  unreadable?: { sourceId: string; why: string }[];
  placedAs?: Record<string, { schemaId: string; how: string; layout?: { claimId: string; similarity: number } }>;
  reconciliation?: {
    relationship: { status: string; proposals?: { referenceColumn: string; reportedColumn: string; matched: number }[] };
    coverageLabel: string;
    request?: string;
    counts?: Record<string, number>;
    documents: { reconciled: number; awaitingReference: number };
  };
};

const INSURER = 'National Insurance';
// the register: the audit's description of the pilot's headers, and a brokerage column named its own way
const REGISTER = xlsx('Register', [
  ['Premium Register Report - April 2026'],
  [],
  ['Policy/Endorsement Issue Date', 'Business Source Code', 'Policy No', 'Insured Name', 'Net Premium', 'Brokerage Amt', 'Insurer Name'],
  ['01/04/2026', 'BSC1', 'NIC/2026/00001', 'Insured A', 1000, 100, INSURER],
  ['02/04/2026', 'BSC1', 'NIC/2026/00002', 'Insured B', 2000, 200, INSURER],
  ['03/04/2026', 'BSC2', 'NIC/2026/00003', 'Insured C', 3000, 300, INSURER],
  ['04/04/2026', 'BSC2', 'NIC/2026/00004', 'Insured D', 4000, 400, INSURER],
  ['05/04/2026', 'BSC3', 'NIC/2026/00006', 'Insured F', 600, 60, INSURER],
  ['06/04/2026', 'BSC3', 'OTH/2026/00001', 'Insured Q', 900, 90, 'Other Insurer'],
]);
const nic = (rows: (string | number)[][], extra: string[] = []) =>
  xlsx('Sheet1', [['POLICY_NO', 'AGENT_CODE', 'INSURED', 'PREMIUM', 'BROKERAGE_AMT', 'GST_AMT', 'TOTAL_BRKG', ...extra], ...rows]);
const NIC_APRIL = nic([
  ['NIC/2026/00001', 'AG1', 'Insured A', 1000, 84.75, 15.25, 100],
  ['NIC/2026/00002', 'AG1', 'Insured B', 2000, 161.02, 28.98, 190],
  ['NIC/2026/00003', 'AG2', 'Insured C', 3000, 262.71, 47.29, 310],
  ['NIC/2026/00006', 'AG2', 'Insured F', 600, 25.42, 4.58, 30],
  ['NIC/2026/00006', 'AG2', 'Insured F', 600, 25.42, 4.58, 30],
  ['NIC/2026/00009', 'AG3', 'Insured Z', 700, 59.32, 10.68, 70],
]);
const HDFC = xlsx('Data', [
  ['Policy Number', 'Commission', 'GST', 'Net Payable', 'Client'],
  ['HE-77001', 50, 9, 59, 'Insured H'],
  ['HE-77002', 80, 14.4, 94.4, 'Insured I'],
]);
// the pilot's one "unsupported format": an Excel binary workbook
const DIGIT = xlsb([
  {
    name: 'Sheet1',
    rows: [
      ['Pol. No.', 'Comm Amt (Rs.)', 'Proposer'],
      ['D2026000101', 45, 'Insured J'],
      ['D2026000102', 55, 'Insured K'],
    ],
  },
]);

test('brokerage vertical: questions, confirmations, relationship, results, missing reference; never a false zero', async () => {
  await withTempDir('xo-brv-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const comp = await server.request('POST', `${base}/compositions`, { goal: 'Reconcile April brokerage' });
      assert.equal(comp.status, 201, comp.bodyText);
      const cand = comp.json<{ composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] } }>()
        .composition;
      const pick = cand.candidates.find((c) => c.blueprint.id === 'insurance_broking.brokerage_reconciliation')!;
      const ap = await server.request('POST', `${base}/compositions/${cand.compositionId}/approve`, {
        digest: pick.digest,
        acceptUnscored: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const extId = ap.json<{ extension: { extensionId: string; ledgerId: string } }>().extension.extensionId;
      const ledgerId = ap.json<{ extension: { ledgerId: string } }>().extension.ledgerId;
      const E = `${base}/extensions/${extId}`;
      const upload = async (name: string, bytes: Uint8Array | Buffer) => {
        const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes));
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ sourceId: string }>().sourceId;
      };
      const reg = await upload('NIC APR-Premium Register-Report.xlsx', REGISTER);
      const st = await upload('FY26-27_APR2026_NIC_BROKERAGE.xlsx', NIC_APRIL);
      const hd = await upload('HDFC_ERGO_Apr26.xlsx', HDFC);
      const dg = await upload('Digit_brokerage_Apr.xlsb', DIGIT);
      // a scanned statement: an image XO stores but cannot read without a model
      const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
      const broken = await upload('Reliance_Apr26_scan.png', PNG);

      const run = await server.request('POST', `${E}/run`, {});
      assert.equal(run.status, 200, run.bodyText);
      const r1 = run.json<{ coverage: Ext['coverage']; questions: unknown[]; unreadable: { sourceId: string; why: string }[] }>();
      // Phase 2: incomplete, with every gap named; the unreadable file is not "could not place"
      assert.equal(r1.coverage.status, 'incomplete');
      assert.match(r1.coverage.headline, /0 of 5 documents fully understood; 5 need a person/);
      assert.deepEqual(
        r1.unreadable.map((u) => u.sourceId),
        [broken],
      );
      assert.match(r1.unreadable[0]!.why, /no text XO can read/);
      // the ledger's dashboard says so before any number: no ₹0 presented as a result
      const dash = (await server.request('GET', `${base}/ledgers/${ledgerId}/dashboard`)).json<{
        coverage?: { status: string; headline: string };
      }>();
      assert.equal(dash.coverage?.status, 'incomplete');

      // Phase 3/4/6: each placed-nowhere document is a question with ranked, evidenced proposals
      let ext = (await server.request('GET', E)).json<{ extension: Ext }>().extension;
      const q = (id: string) => ext.questions!.find((x) => x.sourceId === id)!;
      assert.equal(ext.questions!.length, 4);
      for (const id of [st, hd, dg]) {
        assert.equal(
          q(id).proposals[0]!.schemaId,
          'insurance_broking.brokerage_lines',
          `${q(id).filename}: ${JSON.stringify(q(id).proposals.map((p) => [p.schemaId, p.score]))}`,
        );
        assert.ok(q(id).proposals[0]!.evidence.length > 0);
      }
      // the register was placed by its name, but its columns are not the pack's names: XO asks to confirm them, it does not record nothing
      assert.equal(q(reg).proposals[0]!.schemaId, 'insurance_broking.policy_register');
      assert.match(q(reg).why, /Confirm the columns XO proposes/);
      const nicCols = q(st).proposals[0]!.tables[0]!.columns;
      assert.equal(nicCols.find((c) => c.column === 'policy_number')!.proposed!.tier, 'alias');
      assert.ok(['words', 'alias'].includes(nicCols.find((c) => c.column === 'brokerage')!.proposed!.tier));
      assert.ok(ext.coverage.gaps.every((g) => g.next.length > 0));

      // a person confirms: the register as proposed; the NIC export with the column that includes GST (they change XO's pick)
      const confirm = async (sourceId: string, b: Record<string, unknown>) => {
        const r = await server.request('POST', `${E}/questions/${sourceId}`, { decision: 'confirm', ...b });
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ extension: Ext }>().extension;
      };
      const wrong = await server.request('POST', `${E}/questions/${st}`, {
        decision: 'confirm',
        schemaId: 'insurance_broking.brokerage_lines',
        columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'NO SUCH COLUMN' } },
      });
      assert.equal(wrong.status, 400, 'a header the document does not have is refused');
      await confirm(reg, { schemaId: 'insurance_broking.policy_register' });
      await confirm(st, {
        schemaId: 'insurance_broking.brokerage_lines',
        columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'TOTAL_BRKG', insured: 'INSURED' } },
      });
      await confirm(hd, { schemaId: 'insurance_broking.brokerage_lines' });
      ext = await confirm(dg, { schemaId: 'insurance_broking.brokerage_lines' });
      assert.equal(ext.questions!.length, 0);
      assert.equal(ext.placedAs![st]!.how, 'person');

      // Phase 7: the relationship is proposed from the overlap, with counts; nothing is reconciled until a person confirms it
      assert.equal(ext.reconciliation!.relationship.status, 'awaiting_confirmation');
      const top = ext.reconciliation!.relationship.proposals![0]!;
      assert.deepEqual([top.referenceColumn, top.reportedColumn], ['policy_number', 'policy_number']);
      assert.ok(top.matched >= 4);
      assert.equal(ext.coverage.status, 'incomplete');
      const rel = await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: 'policy_number',
        reportedColumn: 'policy_number',
      });
      assert.equal(rel.status, 200, rel.bodyText);
      ext = rel.json<{ extension: Ext }>().extension;

      // Phase 7: one insurer reconcilable, the other two named by their sender (from the file name), placed and totalled
      // while their reference is missing (ADR 0083)
      assert.deepEqual([ext.reconciliation!.documents.reconciled, ext.reconciliation!.documents.awaitingReference], [1, 2]);
      assert.match(
        ext.reconciliation!.request!,
        /2 of 3 reported documents have nothing to check against yet: each is placed under its sender with its totals below\. Add the policy register covering Digit, HDFC ERGO to reconcile them\./,
      );
      assert.equal(ext.coverage.byKind['awaiting_reference'], 2);
      assert.equal(ext.coverage.status, 'incomplete', 'partial coverage is never presented as complete');

      // Phase 8: every category, decimal-safe, with the rows and mapping behind each
      const res = (await server.request('GET', `${E}/results`)).json<{
        reconciliation: {
          coverageLabel: string;
          result: {
            counts: Record<string, number>;
            results: {
              key: string;
              category: string;
              difference?: number;
              reportedRows: { sourceId: string; row: number; mapping?: string }[];
            }[];
          };
        };
      }>();
      assert.deepEqual(res.reconciliation.result.counts, {
        matched: 1,
        underpaid: 1,
        overpaid: 1,
        missing_from_reported: 1,
        unexpected_in_reported: 1,
        ambiguous: 1,
      });
      assert.match(
        res.reconciliation.coverageLabel,
        /^Reconciled 4 of 10 reported records; 2 documents from 2 senders with nothing to check against yet, placed and totalled; 1 ambiguous/,
      );
      // every sender is shown: the reconciled one with each difference explained, the others placed with their totals
      type Party = {
        party: string;
        reconciled: boolean;
        records: number;
        reportedTotal: number;
        differences: { reference: string; category: string; why?: { kind: string; sentence: string } }[];
      };
      const parties = res.reconciliation.parties as Party[];
      assert.deepEqual(
        parties.map((p) => [p.party, p.reconciled]),
        [
          ['NIC', true],
          ['Digit', false],
          ['HDFC ERGO', false],
        ],
      );
      assert.ok(
        parties.filter((p) => !p.reconciled).every((p) => p.records > 0 && p.reportedTotal > 0),
        'placed, with totals',
      );
      const nicParty = parties[0]!;
      assert.ok(
        nicParty.differences.every((x) => x.why !== undefined && x.why.sentence.length > 0),
        'every difference says why, in words',
      );

      // the differences become a query case for NIC; with no address it waits for a person, and nothing is drafted or sent
      const noAddress = (await server.request('GET', `${base}/ledgers/${ledgerId}/cases`)).json<{
        cases: { party: string; kind?: string; status: string; drafts: unknown[] }[];
        followUp: Record<string, unknown>;
      }>();
      const query = noAddress.cases.find((c) => c.kind === 'query')!;
      assert.deepEqual([query.party, query.status, query.drafts.length], ['NIC', 'needs_person', 0]);
      // once a person gives NIC's address, the next reconciliation drafts the formal letter; it waits for approval
      const fu = await server.request('PUT', `${base}/ledgers/${ledgerId}/follow-up`, {
        followUp: { ...noAddress.followUp, contacts: { NIC: ['accounts@nic.example'] } },
      });
      assert.equal(fu.status, 200, fu.bodyText);
      await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: 'policy_number',
        reportedColumn: 'policy_number',
      });
      const withAddress = (await server.request('GET', `${base}/ledgers/${ledgerId}/cases`)).json<{
        cases: { kind?: string; status: string; drafts: { to: string[]; subject: string; body: string }[] }[];
      }>();
      const letterCase = withAddress.cases.find((c) => c.kind === 'query')!;
      assert.equal(letterCase.status, 'awaiting_approval');
      const letter = letterCase.drafts[0]!;
      assert.deepEqual(letter.to, ['accounts@nic.example']);
      assert.match(letter.body, /Dear NIC team/);
      assert.match(letter.body, /as per our records/);
      assert.match(letter.body, /Please quote XO-[0-9A-F]{6} in your reply\./);

      // disputed records: a person disputes one; NIC's reply to the letter disputes the letter's records
      type Diff = { key: string; reference: string; disputed?: { from: string; why: string } };
      const firstDiff = (parties as unknown as { differences: Diff[] }[])[0]!.differences[0]!;
      const disputed = await server.request('POST', `${E}/disputes`, {
        decision: 'dispute',
        key: firstDiff.key,
        why: 'our rate is the agreed one',
      });
      assert.equal(disputed.status, 200, disputed.bodyText);
      const after = (await server.request('GET', `${E}/results`)).json<{
        reconciliation: { coverageLabel: string; parties: { differences: Diff[]; disputed: number }[] };
      }>().reconciliation;
      assert.deepEqual(after.parties[0]!.differences.find((x) => x.key === firstDiff.key)!.disputed, {
        from: 'person',
        why: 'our rate is the agreed one',
        at: (after.parties[0]!.differences.find((x) => x.key === firstDiff.key)!.disputed as { at: string }).at,
        by: (after.parties[0]!.differences.find((x) => x.key === firstDiff.key)!.disputed as { by: string }).by,
      });
      assert.match(after.coverageLabel, /; 1 disputed\./);
      const notDiffering = await server.request('POST', `${E}/disputes`, { decision: 'dispute', key: 'NOPE', why: 'x' });
      assert.equal(notDiffering.status, 412, 'only a record that differs can be disputed');

      const caseNow = (await server.request('GET', `${base}/ledgers/${ledgerId}/cases`))
        .json<{
          cases: { caseId: string; kind?: string; drafts: { draftId: string }[] }[];
        }>()
        .cases.find((c) => c.kind === 'query')!;
      const sentLetter = await server.request(
        'POST',
        `${base}/ledgers/${ledgerId}/cases/${caseNow.caseId}/chasers/${caseNow.drafts[0]!.draftId}/sent`,
        {
          messageId: '<xo.letter1@broker.example>',
        },
      );
      assert.equal(sentLetter.status, 200, sentLetter.bodyText);
      const replyText =
        `From: Accounts <accounts@nic.example>\r\nTo: broker@broker.example\r\nSubject: Re: reconciliation\r\nDate: ${new Date(Date.now() + 60_000).toUTCString()}\r\n` +
        'Message-ID: <r9@nic.example>\r\nIn-Reply-To: <xo.letter1@broker.example>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\n' +
        'Dear Sir,\r\nThe amounts in your letter are incorrect: our statement applies the agreed rate.\r\nRegards\r\n';
      const replyId = await upload('nic-reply.eml', Buffer.from(replyText));
      const linkedReply = await server.request('POST', `${base}/ledgers/${ledgerId}/replies`, { sourceIds: [replyId] });
      assert.equal(linkedReply.status, 200, linkedReply.bodyText);
      // the next reconciliation reads the reply from the case log: the letter's other records are disputed by NIC's reply
      await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: 'policy_number',
        reportedColumn: 'policy_number',
      });
      const byReply = (await server.request('GET', `${E}/results`)).json<{
        reconciliation: { parties: { differences: Diff[] }[] };
      }>().reconciliation.parties[0]!.differences;
      assert.equal(byReply.find((x) => x.key === firstDiff.key)!.disputed!.from, 'person', 'a person’s dispute stands over a reply’s');
      assert.ok(
        byReply.some((x) => x.disputed?.from === 'reply' && /NIC replied: “[^”]*incorrect/.test(x.disputed.why)),
        JSON.stringify(byReply.map((x) => x.disputed)),
      );
      const under = res.reconciliation.result.results.find((x) => x.category === 'underpaid')!;
      assert.deepEqual([under.key, under.difference], ['NIC202600002', -1000]);
      assert.equal(under.reportedRows[0]!.sourceId, st);
      assert.equal(under.reportedRows[0]!.row, 3, 'the sheet row it came from');
      assert.ok(under.reportedRows[0]!.mapping?.startsWith('clm'), 'read with the remembered layout claim');
      assert.ok(
        !res.reconciliation.result.results.some((x) => x.key === 'OTH202600001'),
        'another insurer’s register row is not "missing"',
      );

      // Phase 5: the layouts are knowledge now
      const layouts = (await server.request('GET', `${base}/understanding/layouts`)).json<{
        layouts: { claimId: string; layout: { schemaId: string; columnMaps: Record<string, Record<string, string>> } }[];
      }>().layouts;
      assert.equal(layouts.length, 4);
      const nicLayout = layouts.find((l) => l.layout.columnMaps['lines']?.['brokerage'] === 'TOTAL_BRKG')!;
      assert.ok(nicLayout !== undefined);

      // next month: same NIC layout plus a column -> applied visibly, no question; HDFC dropped a mapped column -> drift question
      const may = await upload(
        'FY26-27_MAY2026_NIC_BROKERAGE.xlsx',
        nic([['NIC/2026/00004', 'AG1', 'Insured D', 4000, 338.98, 61.02, 400, 'X']], ['BRANCH']),
      );
      const hdMay = await upload(
        'HDFC_ERGO_May26.xlsx',
        xlsx('Data', [
          ['Policy Number', 'GST', 'Client'],
          ['HE-77003', 9, 'Insured L'],
        ]),
      );
      const r2 = (await server.request('POST', `${E}/run`, {})).json<{
        appliedLayouts: { sourceId: string; claimId: string; similarity: number }[];
        questions: { sourceId: string; kind: string; why: string }[];
      }>();
      assert.deepEqual(
        r2.appliedLayouts.map((a) => [a.sourceId, a.claimId]),
        [[may, nicLayout.claimId]],
      );
      assert.ok(r2.appliedLayouts[0]!.similarity >= 0.8 && r2.appliedLayouts[0]!.similarity < 1, JSON.stringify(r2.appliedLayouts));
      const drift = r2.questions.find((x) => x.sourceId === hdMay)!;
      assert.equal(drift.kind, 'drift');
      assert.match(drift.why, /may be stale/);

      // rollback: forget the NIC layout; the next NIC file is a question again, and the forgetting is audited
      const fg = await server.request('POST', `${base}/understanding/layouts/${nicLayout.claimId}/forget`, {
        reason: 'wrong brokerage column',
      });
      assert.equal(fg.status, 200, fg.bodyText);
      const june = await upload('FY26-27_JUN2026_NIC_BROKERAGE.xlsx', nic([['NIC/2026/00005', 'AG1', 'Insured E', 500, 42.37, 7.63, 50]]));
      const r3 = (await server.request('POST', `${E}/run`, {})).json<{ appliedLayouts: unknown[]; questions: { sourceId: string }[] }>();
      assert.deepEqual(r3.appliedLayouts, []);
      assert.ok(r3.questions.some((x) => x.sourceId === june));

      const auditRes = await server.request('GET', `${base}/audit/events?limit=500`);
      assert.equal(auditRes.status, 200, auditRes.bodyText);
      const auditText = auditRes.bodyText;
      for (const e of [
        'extension.question_decided',
        'understanding.layout_remembered',
        'understanding.layout_forgotten',
        'extension.relationship_decided',
      ])
        assert.ok(auditText.includes(e), e);
      assert.ok(!auditText.includes('NIC/2026') && !auditText.includes('TOTAL_BRKG'), 'ids and counts only');
    } finally {
      await server.stop();
    }
  });
});

/**
 * Genericity proof (D9): the same engine and the same API, a different pack (accounts receivable) and different files, with no
 * change to any generic code. A bank statement in a common Indian bank's layout against an invoice register with its own headers.
 */
test('genericity: bank credits against invoices, by the same code with only pack data different', async () => {
  await withTempDir('xo-brv-ar-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const comp = await server.request('POST', `${base}/compositions`, { goal: 'Reconcile the bank statement against our invoices' });
      assert.equal(comp.status, 201, comp.bodyText);
      const c = comp.json<{ composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] } }>()
        .composition;
      const pick = c.candidates.find((x) => x.blueprint.id === 'accounts_receivable.bank_reconciliation')!;
      assert.ok(pick !== undefined, 'the pack for this goal is offered');
      // goal words select patterns shallowly (KNOWN_LIMITATIONS): the better-fitting pack is offered first, the person picks
      assert.equal(c.candidates[0]!.blueprint.id, 'accounts_receivable.bank_reconciliation');
      const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
        digest: pick.digest,
        acceptUnscored: true,
      });
      const extId = ap.json<{ extension: { extensionId: string } }>().extension.extensionId;
      const E = `${base}/extensions/${extId}`;
      const upload = async (name: string, bytes: Uint8Array | Buffer) => {
        const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes));
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ sourceId: string }>().sourceId;
      };
      const invoices = await upload(
        'sales_q2.xlsx',
        xlsx('Sales', [
          ['Inv #', 'Bill To', 'Inv Date', 'Invoice Value', 'Due On'],
          ['INV-24001', 'Customer A', '01/04/2026', 11800, '01/05/2026'],
          ['INV-24002', 'Customer B', '03/04/2026', 5900, '03/05/2026'],
          ['INV-24003', 'Customer A', '07/04/2026', 2360, '07/05/2026'],
        ]),
      );
      const bank = await upload(
        'acct_stmt_0042.csv',
        Buffer.from(
          [
            'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance',
            '02/05/2026,NEFT CR CUSTOMER A,INV-24001,02/05/2026,,11800.00,111800.00',
            '04/05/2026,NEFT CR CUSTOMER B,INV-24002,04/05/2026,,5000.00,116800.00',
            '06/05/2026,NEFT CR CUSTOMER C,INV-29999,06/05/2026,,1000.00,117800.00',
          ].join('\n'),
        ),
      );
      const r1 = (await server.request('POST', `${E}/run`, {})).json<{
        coverage: { status: string };
        questions: { sourceId: string; proposals: { schemaId: string }[] }[];
      }>();
      assert.equal(r1.coverage.status, 'incomplete');
      const top = (id: string) => r1.questions.find((q) => q.sourceId === id)!.proposals[0]!.schemaId;
      assert.equal(top(invoices), 'accounts_receivable.invoice_register');
      assert.equal(top(bank), 'accounts_receivable.bank_lines');
      // XO's proposals taken as they are
      for (const [id, schemaId] of [
        [invoices, 'accounts_receivable.invoice_register'],
        [bank, 'accounts_receivable.bank_lines'],
      ] as const) {
        const r = await server.request('POST', `${E}/questions/${id}`, { decision: 'confirm', schemaId });
        assert.equal(r.status, 200, r.bodyText);
      }
      const ext = (await server.request('GET', E)).json<{
        extension: {
          reconciliation: { relationship: { status: string; proposals: { referenceColumn: string; reportedColumn: string }[] } };
        };
      }>().extension;
      assert.equal(ext.reconciliation.relationship.status, 'awaiting_confirmation');
      const p = ext.reconciliation.relationship.proposals[0]!;
      assert.deepEqual([p.referenceColumn, p.reportedColumn], ['invoice_number', 'reference']);
      await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: 'invoice_number',
        reportedColumn: 'reference',
      });
      const res = (await server.request('GET', `${E}/results`)).json<{
        coverage: { status: string };
        reconciliation: { result: { counts: Record<string, number> } };
      }>();
      assert.deepEqual(res.reconciliation.result.counts, {
        matched: 1,
        underpaid: 1,
        overpaid: 0,
        missing_from_reported: 1,
        unexpected_in_reported: 1,
        ambiguous: 0,
      });
      assert.equal(res.coverage.status, 'complete', 'every document understood and reconciled against its reference');
    } finally {
      await server.stop();
    }
  });
});

/** Phase 6, tier 4: a governed model proposes a header no other tier could, only when the instance allows it, within its cap. */
test('model tier: off by default; when allowed, a capped call fills a column no other tier mapped, as a proposal', async () => {
  const { xlsx: make } = await import('../../../packages/evaluation/sets/broker/xlsx.js');
  const seen: string[] = [];
  const provider = {
    id: 'ollama',
    describeCapabilities: () => ({
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r: { messages?: { content: string }[] }) => {
      seen.push(JSON.stringify(r));
      return {
        text: JSON.stringify({ invoice_number: 'Doc Ref' }),
        usage: { inputTokens: 1, outputTokens: 1 },
        modelUsed: 'm',
        finishReason: 'stop' as const,
      };
    },
  };
  for (const cap of ['0', '1']) {
    await withTempDir('xo-brv-model-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        env: { ...process.env, XO_MAPPING_MODEL_CALLS_PER_RUN: cap },
        chatProviderFactory: (id: string) => (id === 'ollama' ? (provider as never) : undefined),
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        await server.request('PUT', `${base}/settings`, {
          model: { primary: { provider: 'ollama', model: 'llama3' } },
          modelSteps: { mode: 'local' },
        });
        const c = (
          await server.request('POST', `${base}/compositions`, { goal: 'Reconcile the bank statement against our invoices' })
        ).json<{
          composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
        }>().composition;
        const pick = c.candidates.find((x) => x.blueprint.id === 'accounts_receivable.bank_reconciliation')!;
        const extId = (
          await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, { digest: pick.digest, acceptUnscored: true })
        ).json<{ extension: { extensionId: string } }>().extension.extensionId;
        // invoice numbers written with a space read as text, under a header no name fits: only a model could propose it
        const id = (
          await server.request(
            'POST',
            `${base}/sources?filename=book.xlsx`,
            Buffer.from(
              make('S', [
                ['Doc Ref', 'Bill To', 'Total'],
                ['SO 24001', 'Customer A', 100],
                ['SO 24002', 'Customer B', 200],
              ]),
            ),
          )
        ).json<{ sourceId: string }>().sourceId;
        seen.length = 0;
        const r = (await server.request('POST', `${base}/extensions/${extId}/run`, {})).json<{
          modelMappingCalls: number;
          questions: {
            sourceId: string;
            proposals: { schemaId: string; tables: { columns: { column: string; proposed?: { header: string; tier: string } }[] }[] }[];
          }[];
        }>();
        const top = r.questions
          .find((q) => q.sourceId === id)
          ?.proposals.find((p) => p.schemaId === 'accounts_receivable.invoice_register');
        const col = top?.tables[0]?.columns.find((x) => x.column === 'invoice_number');
        if (cap === '0') {
          assert.equal(r.modelMappingCalls, 0);
          assert.equal(col?.proposed, undefined, 'no tier maps it without a model');
        } else {
          assert.equal(r.modelMappingCalls, 1);
          assert.deepEqual([col?.proposed?.header, col?.proposed?.tier], ['Doc Ref', 'model']);
          assert.ok(!seen.join('').includes('SO 24001'), 'the model saw headers and shapes, never a value');
        }
      } finally {
        await server.stop();
      }
    });
  }
});

test('a failure says why and what would help: no pattern for a goal, a format XO reads once converted', async () => {
  await withTempDir('xo-brv-why-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const none = await server.request('POST', `/workspaces/${ws}/compositions`, { goal: 'Plan the office party' });
      assert.equal(none.status, 412);
      assert.match(none.bodyText, /XO cannot build this kind of workflow yet.*checking one set of records against another/);
      assert.match(none.bodyText, /Designs installed here: “/);
      const xls = await server.request('POST', `/workspaces/${ws}/sources?filename=old.xls`, Buffer.from('x'));
      assert.equal(xls.status, 400);
      assert.match(xls.bodyText, /save it as \.xlsx \(or \.xlsb\)/);
    } finally {
      await server.stop();
    }
  });
});
