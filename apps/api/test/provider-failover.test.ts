/** A7 — the main model provider failing or hanging: the fallback answers within the failover time, and keeps answering while it is down. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { ErrorCode, XoError } from '@xo/errors';
import { attempt, byHealth, circuitOpen, failoverMs, resetProviderHealth } from '../src/chat/provider-health.js';

const ok = (text: string): ProviderResponse => ({ text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' });
const req: ProviderRequest = { model: 'm', messages: [{ role: 'user', content: 'hi' }] } as ProviderRequest;

/** What governedText does: candidates by health, each attempt with the failover time while a fallback is left. */
async function ask(
  providers: Record<string, (r: ProviderRequest) => Promise<ProviderResponse>>,
  env: Record<string, string>,
): Promise<{ by: string; text: string }> {
  const list = byHealth(Object.keys(providers).map((p) => ({ choice: { provider: p } })));
  let last: unknown;
  for (const [i, c] of list.entries()) {
    try {
      const r = await attempt({ complete: providers[c.choice.provider]! }, c.choice.provider, req, {
        fallbackLeft: i < list.length - 1,
        env,
      });
      return { by: c.choice.provider, text: r.text };
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

test('A7: a hanging main provider is abandoned after the failover time and the fallback answers; then the fallback goes first', async () => {
  resetProviderHealth();
  const env = { XO_MODEL_FAILOVER_MS: '1000', XO_MODEL_CIRCUIT_SECONDS: '60' };
  let aborted = false;
  let mainCalls = 0;
  const providers = {
    main: (r: ProviderRequest) => {
      mainCalls++;
      return new Promise<ProviderResponse>((_, reject) => {
        r.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });
    },
    backup: async () => ok('from the fallback'),
  };
  const t0 = Date.now();
  assert.deepEqual(await ask(providers, env), { by: 'backup', text: 'from the fallback' });
  const took = Date.now() - t0;
  assert.ok(took >= 900 && took < 3000, `fell back in ${took} ms`);
  assert.equal(aborted, true, 'the main call was aborted, not left running');
  assert.equal(circuitOpen('main'), true);
  // while its circuit is open, the next call goes straight to the fallback: no wait on the main one
  const t1 = Date.now();
  assert.equal((await ask(providers, env)).by, 'backup');
  assert.ok(Date.now() - t1 < 200);
  assert.equal(mainCalls, 1);
});

test('A7: an error from the main provider falls back at once; a caller’s own bad request is not held against the provider', async () => {
  resetProviderHealth();
  const env = {};
  const down = { main: async () => Promise.reject(new XoError(ErrorCode.AI_PROVIDER_REQUEST_FAILED, '503')), backup: async () => ok('b') };
  const t0 = Date.now();
  assert.equal((await ask(down, env)).by, 'backup');
  assert.ok(Date.now() - t0 < 500);
  assert.equal(circuitOpen('main'), true);
  resetProviderHealth();
  const mine = { main: async () => Promise.reject(new XoError(ErrorCode.INVALID_ARGUMENT, 'bad')), backup: async () => ok('b') };
  await ask(mine, env);
  assert.equal(circuitOpen('main'), false, 'the provider is not to blame');
});

test('A7: after the circuit time the main provider is tried again, and an answer closes its circuit', async () => {
  resetProviderHealth();
  const env = { XO_MODEL_CIRCUIT_SECONDS: '1' };
  let up = false;
  const providers = {
    main: async () => (up ? ok('main') : Promise.reject(new XoError(ErrorCode.AI_PROVIDER_REQUEST_FAILED, 'down'))),
    backup: async () => ok('b'),
  };
  assert.equal((await ask(providers, env)).by, 'backup');
  up = true;
  assert.equal((await ask(providers, env)).by, 'backup', 'still open');
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await ask(providers, env)).by, 'main');
  assert.equal(circuitOpen('main'), false);
});

test('A7: the failover time is 10 seconds by default, and there is no deadline when no fallback is left', async () => {
  assert.equal(failoverMs({}), 10_000);
  resetProviderHealth();
  const slow = async () => new Promise<ProviderResponse>((r) => setTimeout(() => r(ok('slow but sure')), 1200));
  const r = await attempt({ complete: slow }, 'only', req, { fallbackLeft: false, env: { XO_MODEL_FAILOVER_MS: '1000' } });
  assert.equal(r.text, 'slow but sure');
});
