/**
 * G16 — two relationships reconciled in one workflow, and a re-run that reads only new documents, end to end through the real API
 * on the pilot's shapes (the premium register and an insurer's brokerage export). The workflow is the pilot's design approved with
 * a second relationship: the premium on the insurers' statements against the register, beside the brokerage. Each relationship is
 * confirmed by a person on its own, has its own tolerance and disputes, and never changes the other's result.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const INSURER = 'National Insurance';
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
const nic = (rows: (string | number)[][]) =>
  xlsx('Sheet1', [['POLICY_NO', 'AGENT_CODE', 'INSURED', 'PREMIUM', 'BROKERAGE_AMT', 'GST_AMT', 'TOTAL_BRKG'], ...rows]);
// April: 00002 short on brokerage, 00003 reported higher, 00006 twice, 00009 not in the register; every premium as registered
const NIC_APRIL = nic([
  ['NIC/2026/00001', 'AG1', 'Insured A', 1000, 84.75, 15.25, 100],
  ['NIC/2026/00002', 'AG1', 'Insured B', 2000, 161.02, 28.98, 190],
  ['NIC/2026/00003', 'AG2', 'Insured C', 3000, 262.71, 47.29, 310],
  ['NIC/2026/00006', 'AG2', 'Insured F', 600, 25.42, 4.58, 30],
  ['NIC/2026/00006', 'AG2', 'Insured F', 600, 25.42, 4.58, 30],
  ['NIC/2026/00009', 'AG3', 'Insured Z', 700, 59.32, 10.68, 70],
]);
// a later supplementary statement from the same insurer: the policy April's left out, its premium written short
const NIC_SUPPLEMENTARY = nic([['NIC/2026/00004', 'AG2', 'Insured D', 3600, 338.98, 61.02, 400]]);

const PREMIUM = 'Premium on the insurers’ statements against the register';

type Recon = {
  relationshipId?: string;
  relationshipName?: string;
  relationship: { status: string; proposals?: { referenceColumn: string; reportedColumn: string }[] };
  coverageLabel: string;
  counts?: Record<string, number>;
  records: { reported: number; reconciled: number; disputed?: number };
  sinceLast?: {
    documents: { read: number; reused: number; removed: number };
    records?: { new: number; changed: number; unchanged: number; gone: number };
    sentence: string;
  };
};
type Ext = {
  relationships?: { id: string; name?: string; reference: string; reported: string }[];
  coverage: { status: string; headline: string };
  questions?: { sourceId: string }[];
  reconciliation?: Recon;
  alsoReconciliations?: Recon[];
};
type Results = {
  reconciliation: Recon & {
    result: {
      results: { key: string; category: string; expected?: number; reported?: number }[];
      counts: Record<string, number>;
      nearMatches?: { referenceKey: string; reportedKey: string; why: string }[];
    };
    parties: { party: string; differences: { key: string; disputed?: { from: string } }[] }[];
  };
  alsoReconciliations?: Results['reconciliation'][];
};

test('G16: two relationships in one workflow, each decided on its own; a re-run reads only new documents', async () => {
  await withTempDir('xo-g16-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      // the pilot's design, approved earlier in this workspace with a second relationship: its own proven pattern
      const pack = JSON.parse(await readFile(new URL('../config/blueprint-packs/insurance-broking.json', import.meta.url), 'utf8')) as {
        blueprints: Record<string, unknown>[];
      };
      const pilot = pack.blueprints.find((b) => b['id'] === 'insurance_broking.brokerage_reconciliation')!;
      const reconcile = pilot['reconcile'] as {
        reference: Record<string, string>;
        reported: Record<string, string>;
        referenceName?: string;
      };
      const design = {
        ...pilot,
        id: 'insurance_broking.brokerage_and_premium',
        name: 'Brokerage and premium reconciliation',
        alsoReconcile: [
          {
            id: 'premium',
            name: PREMIUM,
            reference: { ...reconcile.reference, amount: 'premium' },
            reported: { ...reconcile.reported, amount: 'premium' },
            referenceName: reconcile.referenceName ?? 'the policy register',
            reportedName: 'the insurer’s statement',
          },
        ],
      };
      const patterns = join(dir, ws, 'extensions', 'patterns');
      await mkdir(patterns, { recursive: true });
      await writeFile(join(patterns, `${design.id}.json`), JSON.stringify(design));

      const comp = await server.request('POST', `${base}/compositions`, { goal: 'Reconcile April brokerage' });
      assert.equal(comp.status, 201, comp.bodyText);
      const cand = comp.json<{ composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] } }>()
        .composition;
      const pick = cand.candidates.find((c) => c.blueprint.id === design.id);
      assert.ok(pick !== undefined, 'the workspace’s own design is offered');
      const ap = await server.request('POST', `${base}/compositions/${cand.compositionId}/approve`, {
        digest: pick.digest,
        acceptUnscored: true,
      });
      assert.equal(ap.status, 201, ap.bodyText);
      const E = `${base}/extensions/${ap.json<{ extension: { extensionId: string } }>().extension.extensionId}`;
      const upload = async (name: string, bytes: Uint8Array | Buffer) => {
        const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes));
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ sourceId: string }>().sourceId;
      };
      const reg = await upload('NIC APR-Premium Register-Report.xlsx', REGISTER);
      const st = await upload('FY26-27_APR2026_NIC_BROKERAGE.xlsx', NIC_APRIL);
      assert.equal((await server.request('POST', `${E}/run`, {})).status, 200);
      const confirm = async (sourceId: string, b: Record<string, unknown>) => {
        const r = await server.request('POST', `${E}/questions/${sourceId}`, { decision: 'confirm', ...b });
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ extension: Ext }>().extension;
      };
      await confirm(reg, { schemaId: 'insurance_broking.policy_register' });
      let ext = await confirm(st, {
        schemaId: 'insurance_broking.brokerage_lines',
        columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'TOTAL_BRKG', premium: 'PREMIUM', insured: 'INSURED' } },
      });
      assert.equal(ext.questions!.length, 0);

      // both relationships are listed, each waiting for a person; nothing is reconciled and coverage says so
      assert.deepEqual(
        ext.relationships!.map((r) => [r.id, r.name ?? null]),
        [
          ['main', null],
          ['premium', PREMIUM],
        ],
      );
      assert.equal(ext.reconciliation!.relationship.status, 'awaiting_confirmation');
      assert.equal(ext.alsoReconciliations!.length, 1);
      assert.equal(ext.alsoReconciliations![0]!.relationshipId, 'premium');
      assert.equal(ext.alsoReconciliations![0]!.relationship.status, 'awaiting_confirmation');
      assert.equal(ext.coverage.status, 'incomplete');

      // confirming the first decides nothing about the second
      const relate = async (b: Record<string, unknown>) => {
        const r = await server.request('POST', `${E}/relationship`, {
          decision: 'confirm',
          referenceColumn: 'policy_number',
          reportedColumn: 'policy_number',
          ...b,
        });
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ extension: Ext }>().extension;
      };
      ext = await relate({});
      assert.equal(ext.reconciliation!.relationship.status, 'confirmed');
      assert.equal(ext.alsoReconciliations![0]!.relationship.status, 'awaiting_confirmation');
      assert.equal(ext.coverage.status, 'incomplete', 'a relationship still unconfirmed holds the result back');
      assert.match(ext.coverage.headline, new RegExp(`${PREMIUM}: Reconciled 0 of`));
      const unknown = await server.request('POST', `${E}/relationship`, {
        decision: 'confirm',
        referenceColumn: 'policy_number',
        reportedColumn: 'policy_number',
        relationship: 'nothing_like_it',
      });
      assert.equal(unknown.status, 400, 'a relationship the workflow does not have is refused');
      ext = await relate({ relationship: 'premium' });
      assert.equal(ext.alsoReconciliations![0]!.relationship.status, 'confirmed');

      // each relationship reconciles its own amounts: the brokerage differs where the premium agrees
      const results = async () => {
        const r = await server.request('GET', `${E}/results`);
        assert.equal(r.status, 200, r.bodyText);
        return r.json<Results>();
      };
      let res = await results();
      const brokerage = res.reconciliation;
      const premium = res.alsoReconciliations![0]!;
      const cat = (r: Results['reconciliation'], key: string) => r.result.results.find((x) => x.key === key)?.category;
      assert.equal(cat(brokerage, 'NIC202600002'), 'underpaid');
      assert.equal(cat(brokerage, 'NIC202600003'), 'overpaid');
      assert.equal(cat(premium, 'NIC202600002'), 'matched');
      assert.equal(cat(premium, 'NIC202600003'), 'matched');
      const c = premium.result.counts;
      assert.deepEqual([c['matched'], c['ambiguous'], c['missing_from_reported'], c['unexpected_in_reported']], [3, 1, 1, 1]);
      assert.equal(cat(premium, 'NIC202600004'), 'missing_from_reported');
      assert.equal(premium.relationshipName, PREMIUM);
      // the policy only in the register and the one only on the statement differ by one character: offered for review in each
      // relationship, and neither is matched by itself
      for (const r of [brokerage, premium]) {
        assert.deepEqual(r.result.nearMatches, [
          { ...r.result.nearMatches![0]!, referenceKey: 'NIC202600004', reportedKey: 'NIC202600009', why: 'one character differs' },
        ]);
        assert.equal(cat(r, 'NIC202600009'), 'unexpected_in_reported');
      }

      // a dispute is on one relationship's record: the same key in the other result stays undisputed
      const dispute = await server.request('POST', `${E}/disputes`, {
        decision: 'dispute',
        key: 'NIC202600004',
        why: 'The policy was cancelled at the insurer',
        relationship: 'premium',
      });
      assert.equal(dispute.status, 200, dispute.bodyText);
      res = await results();
      const disputedIn = (r: Results['reconciliation']) =>
        r.parties.flatMap((p) => p.differences).find((x) => x.key === 'NIC202600004')?.disputed?.from;
      assert.equal(disputedIn(res.alsoReconciliations![0]!), 'person');
      assert.equal(disputedIn(res.reconciliation), undefined);
      // a tolerance is accepted only where XO proposed one, per relationship
      const tol = await server.request('POST', `${E}/tolerance`, { decision: 'accept', tolerance: 100, relationship: 'premium' });
      assert.equal(tol.status, 412, tol.bodyText);

      // a re-run with nothing new reads no document: every summary is reused, and nothing changed
      const again = await server.request('POST', `${E}/run`, {});
      assert.equal(again.status, 200, again.bodyText);
      res = await results();
      for (const r of [res.reconciliation, res.alsoReconciliations![0]!]) {
        assert.deepEqual(r.sinceLast!.documents, { read: 0, reused: 2, removed: 0 });
        assert.deepEqual(r.sinceLast!.records, { new: 0, changed: 0, unchanged: r.result.results.length, gone: 0 });
      }
      assert.match(res.reconciliation.sinceLast!.sentence, /^Since the last run: 0 documents read, 2 documents reused unread; /);

      // the unchanged documents' readings are not loaded again: with the register's reading moved away, the next run (a new
      // statement arrives) still reconciles against it from its summary, and reads only the new document
      const readings = join(dir, ws, 'document-fields', 'readings', reg);
      await rename(join(readings, 'insurance_broking.policy_register.json'), join(readings, 'moved-away'));
      const sup = await upload('FY26-27_APR2026_NIC_BROKERAGE_SUPPLEMENTARY.xlsx', NIC_SUPPLEMENTARY);
      const third = await server.request('POST', `${E}/run`, {});
      assert.equal(third.status, 200, third.bodyText);
      ext = (await server.request('GET', E)).json<{ extension: Ext }>().extension;
      if ((ext.questions ?? []).some((q) => q.sourceId === sup))
        ext = await confirm(sup, {
          schemaId: 'insurance_broking.brokerage_lines',
          columnMaps: { lines: { policy_number: 'POLICY_NO', brokerage: 'TOTAL_BRKG', premium: 'PREMIUM', insured: 'INSURED' } },
        });
      await rename(join(readings, 'moved-away'), join(readings, 'insurance_broking.policy_register.json'));
      res = await results();
      // only the new statement was read; the register and the April statement were reused unread
      assert.deepEqual(res.reconciliation.sinceLast!.documents, { read: 1, reused: 2, removed: 0 });
      // the left-out policy is now reported: its brokerage matches, its premium is short; nothing else changed
      assert.equal(cat(res.reconciliation, 'NIC202600004'), 'matched');
      assert.equal(cat(res.alsoReconciliations![0]!, 'NIC202600004'), 'underpaid');
      for (const r of [res.reconciliation, res.alsoReconciliations![0]!])
        assert.deepEqual(
          { ...r.sinceLast!.records!, unchanged: undefined },
          { new: 0, changed: 1, unchanged: undefined, gone: 0 },
          r.sinceLast!.sentence,
        );
    } finally {
      await server.stop();
    }
  });
});
