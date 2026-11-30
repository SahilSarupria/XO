/**
 * P-4 — the API's public-internet controls: security headers on every response (refusals included), and a per-credential request
 * limit after authentication (per API key; per session family).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TestServer, withTempDir } from './test-helpers.js';
import { clientRateLimit, parseClientRateLimit } from '../src/http/hardening.js';

test('P-4: every response carries the security headers, a refusal and a 404 included; HSTS only when TLS is declared in front', async () => {
  await withTempDir('xo-p4-h-', async (dir) => {
    for (const hsts of [false, true]) {
      const server = await TestServer.start({ workspaceDataDir: dir, env: hsts ? { XO_API_HSTS: '1' } : {} });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        for (const r of [
          await server.request('GET', '/health', undefined, { authorization: '' }),
          await server.request('GET', `/workspaces/${ws}`),
          await server.request('GET', '/workspaces/ws_nope'),
          await server.request('GET', `/workspaces/${ws}`, undefined, { authorization: 'Bearer nope' }),
        ]) {
          const h = r.headers;
          assert.equal(h['x-content-type-options'], 'nosniff', `${r.status}`);
          assert.equal(h['x-frame-options'], 'DENY');
          assert.equal(h['referrer-policy'], 'no-referrer');
          assert.equal(h['cross-origin-resource-policy'], 'same-origin');
          assert.match(String(h['content-security-policy']), /default-src 'none'/);
          assert.equal(h['strict-transport-security'] !== undefined, hsts);
        }
      } finally {
        await server.stop();
      }
    }
  });
});

test('P-4: one credential over its limit is refused (429, Retry-After); another credential is not affected', async () => {
  await withTempDir('xo-p4-rl-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, env: { XO_API_CLIENT_RATE_LIMIT_PER_MINUTE: '5' } });
    try {
      for (let i = 0; i < 5; i++) assert.equal((await server.request('GET', '/workspaces')).status, 200);
      const over = await server.request('GET', '/workspaces');
      assert.equal(over.status, 429);
      assert.match(String(over.headers['retry-after']), /^\d+$/);
      assert.match(over.bodyText, /XO_CLIENT_RATE_LIMITED/);
      const other = TestServer.authHeader((await server.issueAdditionalIdentity('other')).apiKey);
      assert.equal((await server.request('GET', '/workspaces', undefined, other)).status, 200);
      // public routes are under the per-address limits, not this one
      assert.equal((await server.request('GET', '/health', undefined, { authorization: '' })).status, 200);
    } finally {
      await server.stop();
    }
  });
});

test('P-4: the window resets after a minute; sessions are limited per session family', async () => {
  let t = 0;
  const mw = clientRateLimit(2, () => t);
  const ok = async () => ({ status: 200 });
  const req = (session?: string) =>
    ({
      principal: { kind: 'human', id: 'u1' },
      headers: { authorization: `Bearer x${session ?? ''}` },
      ...(session !== undefined ? { session: { familyId: session } } : {}),
    }) as never;
  assert.equal((await mw(req('f1'), ok)).status, 200);
  assert.equal((await mw(req('f1'), ok)).status, 200);
  assert.equal((await mw(req('f1'), ok)).status, 429);
  assert.equal((await mw(req('f2'), ok)).status, 200, 'another session of the same person has its own limit');
  t = 60_000;
  assert.equal((await mw(req('f1'), ok)).status, 200);
  assert.equal(parseClientRateLimit(undefined), 1200);
  assert.equal(parseClientRateLimit('0'), 0);
  assert.throws(() => parseClientRateLimit('-1'));
});
