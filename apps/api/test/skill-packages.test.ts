/**
 * ADR 0085 — skill packages, end to end through the real API, on synthetic files. Organisation A answers XO's questions about its
 * statements once and exports what its workflow learned. The package carries no value, file name or person. Organisation B, on its
 * first day, proposes installing it: it is verified, replayed against B's own documents, and once approved B's documents of those
 * layouts are placed with no question and no model. A changed package is refused; a retired one is no longer used.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const zz = (rows: (string | number)[][]) =>
  xlsx('Sheet1', [['POLICY_NO', 'AGENT_CODE', 'INSURED', 'PREMIUM', 'BROKERAGE_AMT', 'GST_AMT', 'TOTAL_BRKG'], ...rows]);
const yy = (rows: (string | number)[][]) => xlsx('Data', [['Policy Number', 'Commission', 'GST', 'Net Payable', 'Client'], ...rows]);

type Skill = {
  id: string;
  status: string;
  layouts: { id: string; record: { decisions: number; confirmed: number } }[];
  extensionId?: string;
};

test('skill packages: learned once at A, signed, carry no values, recognised at B on day one, refused when changed', async () => {
  await withTempDir('xo-skill-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const make = async () => (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const upload = async (ws: string, name: string, bytes: Uint8Array) =>
        (await server.request('POST', `/workspaces/${ws}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes))).json<{
          sourceId: string;
        }>().sourceId;

      // --- organisation A: compose, run, answer once per layout
      const a = await make();
      const comp = (await server.request('POST', `/workspaces/${a}/compositions`, { goal: 'Reconcile April brokerage' })).json<{
        composition: { compositionId: string; candidates: { digest: string; blueprint: { id: string } }[] };
      }>().composition;
      const pick = comp.candidates.find((c) => c.blueprint.id === 'insurance_broking.brokerage_reconciliation')!;
      const extA = (
        await server.request('POST', `/workspaces/${a}/compositions/${comp.compositionId}/approve`, {
          digest: pick.digest,
          acceptUnscored: true,
        })
      ).json<{ extension: { extensionId: string } }>().extension.extensionId;
      const s1 = await upload(a, 'AcmeBroking_ZZ_April.xlsx', zz([['ZZ/2026/00001', 'AG1', 'Secret Person', 1000, 84.75, 15.25, 100]]));
      const s2 = await upload(a, 'AcmeBroking_YY_April.xlsx', yy([['YY-0001', 50, 9, 59, 'Hidden Client']]));
      await server.request('POST', `/workspaces/${a}/extensions/${extA}/run`, {});
      for (const id of [s1, s2]) {
        const r = await server.request('POST', `/workspaces/${a}/extensions/${extA}/questions/${id}`, {
          decision: 'confirm',
          schemaId: 'insurance_broking.brokerage_lines',
        });
        assert.equal(r.status, 200, r.bodyText);
      }
      // a later month at A: placed by what was learned
      await upload(a, 'AcmeBroking_ZZ_May.xlsx', zz([['ZZ/2026/00005', 'AG1', 'Another Secret', 500, 42.37, 7.63, 50]]));
      await server.request('POST', `/workspaces/${a}/extensions/${extA}/run`, {});

      const ex = await server.request('POST', `/workspaces/${a}/extensions/${extA}/skill-package`, { name: 'Brokerage statements' });
      assert.equal(ex.status, 200, ex.bodyText);
      const exported = ex.json<{ package: unknown; discloses: { headers: string[] }; leftOut: number }>();
      assert.equal(exported.leftOut, 0);
      assert.ok(exported.discloses.headers.includes('POLICY_NO'), 'every header that leaves is listed for the person exporting');
      const text = JSON.stringify(exported.package);
      for (const secret of ['Secret Person', 'Hidden Client', 'ZZ/2026', 'YY-0001', 'AcmeBroking', 'April.xlsx', a])
        assert.equal(text.includes(secret), false, `the package carries ${secret}`);

      // --- organisation B: day one, documents of the same layouts, different values, no workflow yet
      const b = await make();
      const b1 = await upload(b, 'zz-statement-jan.xlsx', zz([['ZZ/2027/00100', 'AG9', 'B Person', 300, 25.42, 4.58, 30]]));
      const b2 = await upload(b, 'yy-jan.xlsx', yy([['YY-9000', 20, 3.6, 23.6, 'B Client']]));
      await upload(
        b,
        'unrelated.xlsx',
        xlsx('S', [
          ['Name', 'Phone'],
          ['x', '1'],
        ]),
      );

      // a package changed after it was signed is refused
      const tampered = JSON.parse(text) as { content: { name: string } };
      tampered.content.name = 'Changed';
      const bad = await server.request('POST', `/workspaces/${b}/skill-packages`, { package: tampered });
      assert.equal(bad.status, 400);
      assert.match(bad.bodyText, /changed after it was signed/);

      // proposing: verified and replayed against B's own documents; nothing is used yet
      const prop = await server.request('POST', `/workspaces/${b}/skill-packages`, { package: exported.package });
      assert.equal(prop.status, 201, prop.bodyText);
      const proposed = prop.json<{ skill: Skill; replay: { documents: number; recognised: number; safe: boolean } }>();
      assert.equal(proposed.skill.status, 'proposed');
      assert.deepEqual([proposed.replay.documents, proposed.replay.recognised, proposed.replay.safe], [3, 2, true]);
      const zzLayout = proposed.skill.layouts.find((l) => l.record.decisions > 0);
      assert.ok(zzLayout !== undefined, 'the layout carries how it held up where it was learned');
      assert.equal((await server.request('POST', `/workspaces/${b}/skill-packages`, { package: exported.package })).status, 409);

      // approving: B gets the workflow from the design, and its documents of those layouts are placed with no question
      const ap = await server.request('POST', `/workspaces/${b}/skill-packages/${proposed.skill.id}/approve`, {});
      assert.equal(ap.status, 200, ap.bodyText);
      const extB = ap.json<{ extensionId: string }>().extensionId;
      const ext = (await server.request('GET', `/workspaces/${b}/extensions/${extB}`)).json<{
        extension: { placedAs: Record<string, { how: string; layout?: { claimId: string } }>; questions?: { sourceId: string }[] };
      }>().extension;
      assert.equal(ext.placedAs[b1]!.how, 'layout');
      assert.equal(ext.placedAs[b2]!.how, 'layout');
      assert.match(ext.placedAs[b1]!.layout!.claimId, /^skill:ins_/);
      assert.equal((ext.questions ?? []).length, 1, 'only the unrelated document is asked about');
      const v = (await server.request('GET', `/workspaces/${b}/extensions/${extB}/value`)).json<{
        value: { byTier: Record<string, number>; model: { calls: number } };
      }>().value;
      assert.deepEqual([v.byTier.knowledge, v.byTier.person, v.model.calls], [2, 1, 0]);

      // retired: no longer used for the next document
      assert.equal((await server.request('POST', `/workspaces/${b}/skill-packages/${proposed.skill.id}/retire`, {})).status, 200);
      const b3 = await upload(b, 'zz-statement-feb.xlsx', zz([['ZZ/2027/00200', 'AG9', 'C Person', 300, 25.42, 4.58, 30]]));
      await server.request('POST', `/workspaces/${b}/extensions/${extB}/run`, {});
      const after = (await server.request('GET', `/workspaces/${b}/extensions/${extB}`)).json<{
        extension: { questions?: { sourceId: string }[] };
      }>().extension;
      assert.ok((after.questions ?? []).some((q) => q.sourceId === b3));
      const list = (await server.request('GET', `/workspaces/${b}/skill-packages`)).json<{ skills: Skill[] }>().skills;
      assert.deepEqual(
        list.map((s) => s.status),
        ['retired'],
      );
    } finally {
      await server.stop();
    }
  });
});
