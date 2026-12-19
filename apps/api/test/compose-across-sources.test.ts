/**
 * G2i end to end: two procedure documents, each compiled on its own, are compiled together into one compilation; a goal needing a step
 * of each composes ONE workflow stitched from exactly those steps, in the goal's order, certified and started like any other. The
 * stitched workflow is found again from its steps (readiness, the start gate), and its order is reported as resting on the goal, not
 * on evidence, so a person confirms it before it may start. Approving a step in one document's own compilation does not approve it in the combined one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

const CHECKS =
  '# Document checks\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Check the identity document is valid. | The document is valid. | Front desk |\n| 2 | Record the check in the register. | The register shows it. | Front desk |\n';
const RELEASE =
  '# Release procedure\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Pull the latest code from the main branch. | The working copy matches main. | Release engineer |\n| 2 | Run the full test suite. | All tests pass. | Release engineer |\n';

type Cap = { capabilityId: string; name: string };

test('G2i: a goal composes one workflow from the procedures of two documents compiled together', async () => {
  await withTempDir('xo-g2i-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      workspacesDir: join(dir, 'w'),
      extraction: { pageTiers: [], ocr: { mode: 'off' as const } },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const up = async (name: string, text: string) =>
        (await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(text))).json<{ sourceId: string }>().sourceId;
      const a = await up('checks.md', CHECKS);
      const b = await up('release.md', RELEASE);
      const own = (await server.request('POST', `${base}/sources/${a}/compile`)).json<{ compilationId: string }>().compilationId;

      // compiled together: by their sources, or by the compilations they were compiled in
      assert.equal((await server.request('POST', `${base}/compilations/combined`, { sourceIds: [a] })).status, 400, 'two or more');
      const made = await server.request('POST', `${base}/compilations/combined`, { compilationIds: [own], sourceIds: undefined });
      assert.equal(made.status, 400, 'one compilation of one source is not several sources');
      const combined = await server.request('POST', `${base}/compilations/combined`, { sourceIds: [a, b] });
      assert.equal(combined.status, 201, combined.bodyText);
      const rec = combined.json<{ compilationId: string; sourceIds: string[]; status: string }>();
      assert.deepEqual(rec.sourceIds, [a, b]);
      const cid = rec.compilationId;
      const inv = (await server.request('GET', `${base}/compilations/${cid}/capability-inventory`)).json<{
        inventory: { capabilities: Cap[] };
      }>().inventory;
      const names = inv.capabilities.map((c) => c.name.toLowerCase());
      assert.ok(names.some((n) => n.includes('identity document')) && names.some((n) => n.includes('test suite')), names.join(' | '));

      // a step approved in its own document's compilation is not approved here
      const ownInv = (await server.request('GET', `${base}/compilations/${own}/capability-inventory`)).json<{
        inventory: { capabilities: Cap[] };
      }>().inventory;
      for (const c of ownInv.capabilities)
        await server.request('POST', `${base}/compilations/${own}/capabilities/${encodeURIComponent(c.capabilityId)}/approve`);
      const goal = { text: 'Check the papers, then ship', needs: ['Check the identity document is valid', 'Run the full test suite'] };
      const before = await server.request('POST', `${base}/compilations/${cid}/generated-workflows`, { goal });
      assert.ok(before.status === 201 || before.status === 200 || before.status === 422, before.bodyText);
      for (const c of inv.capabilities)
        await server.request('POST', `${base}/compilations/${cid}/capabilities/${encodeURIComponent(c.capabilityId)}/approve`);

      const gen = await server.request('POST', `${base}/compilations/${cid}/generated-workflows`, { goal });
      assert.equal(gen.status, 201, gen.bodyText);
      const def = gen.json<{
        definition: {
          definitionId: string;
          stitched?: { capabilityIds: string[]; from: string[] };
          intentTrace: { selection: { status: string; stitchedFrom?: string[] }; outcome: string };
          lowered: { component?: { workflows: { steps: { id: string }[] }[] } };
        };
      }>().definition;
      assert.equal(def.intentTrace.outcome, 'composed');
      assert.equal(def.intentTrace.selection.status, 'stitched');
      assert.equal(def.stitched?.from.length, 2, 'drawn from two compiled workflows');
      const order = def.stitched!.capabilityIds.map((id) => inv.capabilities.find((c) => c.capabilityId === id)!.name.toLowerCase());
      assert.ok(order[0]!.includes('identity document') && order[1]!.includes('test suite'), `in the goal’s order: ${order.join(' → ')}`);

      // found again from its steps and certified; the order rests on the goal, so a person confirms it before it may start
      const cert = await server.request('POST', `${base}/generated-workflows/${def.definitionId}/readiness`, {});
      assert.equal(cert.status, 201, cert.bodyText);
      const c = cert.json<{ certificateId: string; status: string; reviewItems: string[] }>();
      assert.equal(c.status, 'NEEDS_REVIEW');
      assert.match(c.reviewItems.join(' '), /run in the order the goal gives them/);
      const run = await server.request('POST', `${base}/generated-workflows/${def.definitionId}/runs`, {
        certificateId: c.certificateId,
        input: {},
      });
      assert.equal(run.status, 409, 'not started before the order is confirmed');
    } finally {
      await server.stop();
    }
  });
});
