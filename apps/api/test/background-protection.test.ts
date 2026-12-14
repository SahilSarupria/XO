/**
 * A10 — model work no request carries (a scheduled judgment step, a run started by a webhook, a run picked up after a restart) is
 * checked against the workspace's own values exactly as a request's is: in `masked_hosted` it runs, and a known client's name
 * reaches the hosted model only as a placeholder. A hosted call outside any context is still refused (fail-closed).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import {
  ScriptableTestProvider,
  buildEgressRequest,
  currentProtection,
  defineTemplate,
  getInferenceDenial,
  resolveResidency,
} from '@xo/ai-core';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { guardedFactory } from '../src/chat/model-provider.js';
import { modelJudge } from '../src/goals/judge.js';
import { withWorkspaceProtection } from '../src/protection/data-protection.js';

const reply = (text: string) => ({
  kind: 'success' as const,
  response: { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const },
});

test('A10: a judgment step run outside any request, in masked_hosted, sends a known name only as a placeholder', async () => {
  await withTempDir('xo-a10-', async (dir) => {
    const dataDir = join(dir, 'data');
    const workspacesDir = join(dir, 'ws');
    const masterKey = randomBytes(32);
    const credentials = { masterKey, clients: { google: undefined, microsoft: undefined }, redirectUri: 'https://xo.example/cb' };
    const residency = resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' });
    const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir, residency, credentials });
    let wsId = '';
    try {
      wsId = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const up = await server.request(
        'POST',
        `/workspaces/${wsId}/sources?filename=clients.csv`,
        Buffer.from('Client name,Email,Premium\nZephyrine Okonkwo-Bhat,zephyrine.ob@clientmail.in,1200\n'),
      );
      assert.equal(up.status, 201, up.bodyText);
      await server.request('PUT', `/workspaces/${wsId}/settings`, { model: { primary: { provider: 'anthropic', model: 'claude' } } });
    } finally {
      await server.stop();
    }
    // now as the scheduler does it: no request, no context
    assert.equal(currentProtection(), undefined);
    const ws = await new FsWorkspaceStore(new LocalFsBlobStore(workspacesDir)).get(wsId);
    assert.ok(ws.ok);
    const hosted = new ScriptableTestProvider('anthropic', [reply('{"answers":[{"key":0,"column":"Note","value":"renewal due"}]}')]);
    const judge = modelJudge({
      workspace: ws.value,
      dataConfig: { dataRootDir: dataDir, credentials: async () => credentials } as never,
      env: {},
      providerFor: guardedFactory((id) => (id === 'anthropic' ? hosted : undefined), residency),
    });
    const out = await judge({
      task: 'summarise',
      instruction: 'Say what to do next for this client',
      into: ['Note'],
      items: [{ key: 0, fields: { 'Client name': 'Zephyrine Okonkwo-Bhat', Premium: '1200' } }],
    } as never);
    assert.equal(hosted.callLog.length, 1, 'the hosted model was reached');
    const sent = JSON.stringify(hosted.callLog[0]).toLowerCase();
    assert.ok(!sent.includes('zephyrine') && !sent.includes('okonkwo'), 'the known name left only as a placeholder');
    assert.equal(out.get(0)?.['Note'], 'renewal due');

    // anything else a background run does in the workspace's context is checked against its values too
    const typed = buildEgressRequest({
      model: 'm',
      maxOutputTokens: 5,
      messages: [{ role: 'user', parts: [defineTemplate('t/a10', 'Say hello.')] }],
    });
    const other = new ScriptableTestProvider('anthropic', [reply('hello')]);
    const g = guardedFactory(() => other, residency)('anthropic')!;
    assert.equal(
      getInferenceDenial(await g.complete(typed).catch((e: unknown) => e))?.reason,
      'leak_guard_unavailable',
      'no context: refused',
    );
    const r = await withWorkspaceProtection(ws.value, { dataRootDir: dataDir } as never, () => g.complete(typed));
    assert.equal(r.text, 'hello', 'in the workspace’s context: checked, and sent');
  });
});
