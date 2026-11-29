/** G-2 — a loosely named need is matched by its words through the product, and a tie is a question for the person. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

const PROCEDURE =
  '# Release procedure\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Pull the latest code from the main branch. | The working copy matches main. | Release engineer |\n| 2 | Run the full test suite. | All tests pass. | Release engineer |\n| 3 | Run the smoke test suite. | It passes. | Release engineer |\n';

test('G-2: "run tests" ties between two test suites and asks; "pull code" composes by its words', async () => {
  await withTempDir('xo-need-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      workspacesDir: join(dir, 'w'),
      extraction: { pageTiers: [], ocr: { mode: 'off' } },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=release.md`, Buffer.from(PROCEDURE))).json<{
        sourceId: string;
      }>();
      const cid = (await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>()
        .compilationId;
      const inv = (await server.request('GET', `/workspaces/${ws}/compilations/${cid}/capability-inventory`)).json<{
        inventory: { capabilities: { capabilityId: string }[] };
      }>().inventory;
      for (const c of inv.capabilities)
        await server.request('POST', `/workspaces/${ws}/compilations/${cid}/capabilities/${encodeURIComponent(c.capabilityId)}/approve`);
      const generate = (needs: string[]) =>
        server.request('POST', `/workspaces/${ws}/compilations/${cid}/generated-workflows`, { goal: { text: 'Ship a release', needs } });

      const tie = await generate(['run tests']);
      const body = tie.json<{ definition: unknown; gaps?: { need: string; options?: string[] }[] }>();
      assert.equal(body.definition, null, tie.bodyText);
      const g = body.gaps?.find((x) => x.need === 'run tests');
      assert.ok(g?.options !== undefined && g.options.length === 2, tie.bodyText);

      const words = await generate(['pull code']);
      const made = words.json<{ definition: { definitionId: string } | null }>();
      assert.notEqual(made.definition, null, words.bodyText);
    } finally {
      await server.stop();
    }
  });
});
