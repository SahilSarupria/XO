/**
 * G-2b — the meaning tier through the compose route: a need the free tiers leave a gap gets a checked proposal from the workspace's
 * governed model; nothing is composed until a person chooses it (goal.needChoices). Without model steps, no proposal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';
import { PROCEDURE } from './v1-fixtures.js';

let asked = 0;
const proposer = (): ModelProvider => ({
  id: 'ollama',
  describeCapabilities: () => ({
    providerId: 'ollama',
    models: ['m'],
    supportsStreaming: false,
    supportsStructuredOutput: true,
    supportsVision: false,
    maxContextTokens: 10_000,
  }),
  complete: async (r) => {
    asked++;
    const text = r.messages.map((m) => m.content).join('\n');
    const id = /(cap_[0-9a-f]+) \| Email the client their certificate/.exec(text)?.[1];
    return {
      text: JSON.stringify(
        id === undefined ? { capabilityId: null } : { capabilityId: id, why: 'it emails the certificate to the client', sure: 'medium' },
      ),
      usage: { inputTokens: 1, outputTokens: 1 },
      modelUsed: 'm',
      finishReason: 'stop',
    };
  },
});

async function setup(dir: string, steps: boolean) {
  const server = await TestServer.start({
    workspaceDataDir: dir,
    extraction: { pageTiers: [], ocr: { mode: 'off' } },
    chatProviderFactory: (id: string) => (id === 'ollama' ? proposer() : undefined),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  if (steps)
    await server.request('PUT', `/workspaces/${ws}/settings`, {
      model: { primary: { provider: 'ollama', model: 'llama3' } },
      modelSteps: { mode: 'local' },
    });
  const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=procedure.md`, Buffer.from(PROCEDURE))).json<{
    sourceId: string;
  }>();
  const cid = (await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>()
    .compilationId;
  const compose = (goal: Record<string, unknown>) =>
    server.request('POST', `/workspaces/${ws}/compilations/${cid}/generated-workflows`, {
      goal: { text: 'send the certificates', ...goal },
    });
  return { server, compose };
}

test('G-2b: a loosely named need gets a checked proposal; choosing it composes', async () => {
  await withTempDir('xo-g2b-', async (dir) => {
    const { server, compose } = await setup(dir, true);
    try {
      const r = await compose({ needs: ['mail out the certs'] });
      assert.equal(r.status, 200, r.bodyText);
      const b = r.json<{ definition: null; needProposals: { need: string; capabilityId: string; name: string; sure: string }[] }>();
      assert.equal(b.definition, null, 'a proposal composes nothing');
      assert.equal(b.needProposals.length, 1, r.bodyText);
      const p = b.needProposals[0]!;
      assert.deepEqual([p.need, p.name, p.sure], ['mail out the certs', 'Email the client their certificate', 'medium']);
      const chosen = await compose({ needs: ['mail out the certs'], needChoices: { 'mail out the certs': p.capabilityId } });
      assert.equal(chosen.status, 201, chosen.bodyText);
      assert.equal((await compose({ needs: ['x'], needChoices: { x: 'cap_nope' } })).json<{ definition: null }>().definition, null);
    } finally {
      await server.stop();
    }
  });
});

test('G-2b: with model steps off, no model is asked and no proposal is made', async () => {
  await withTempDir('xo-g2b-off-', async (dir) => {
    const { server, compose } = await setup(dir, false);
    try {
      const before = asked;
      const r = await compose({ needs: ['mail out the certs'] });
      assert.equal(r.status, 200);
      assert.equal(r.json<{ needProposals?: unknown }>().needProposals, undefined);
      assert.equal(asked, before);
    } finally {
      await server.stop();
    }
  });
});
