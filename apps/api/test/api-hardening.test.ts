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

test('D9: every authenticated answer carries its rate limit; a 429 says when to come back', async () => {
  await withTempDir('xo-d9-h-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, env: { XO_API_CLIENT_RATE_LIMIT_PER_MINUTE: '3' } });
    try {
      const first = await server.request('GET', '/workspaces');
      assert.equal(first.headers['ratelimit-limit'], '3');
      assert.equal(first.headers['ratelimit-remaining'], '2');
      assert.equal(first.headers['ratelimit-policy'], '3;w=60');
      assert.equal(first.headers['x-ratelimit-limit'], '3');
      assert.match(String(first.headers['ratelimit-reset']), /^\d+$/);
      await server.request('GET', '/workspaces');
      const last = await server.request('GET', '/workspaces/ws_nope');
      assert.equal(last.headers['ratelimit-remaining'], '0', 'a refusal from the route still says where the key stands');
      const over = await server.request('GET', '/workspaces');
      assert.equal(over.status, 429);
      assert.equal(over.headers['ratelimit-remaining'], '0');
      assert.equal(over.headers['retry-after'], over.headers['ratelimit-reset']);
    } finally {
      await server.stop();
    }
  });
});

test('D9: each key of an organization gets its plan allowance a minute, within the instance limit', async () => {
  const { planRateLimits, validatePlans } = await import('../src/plans/plans.js');
  const { organizationStoreFor } = await import('../src/organizations/organization.js');
  const { mkdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  await withTempDir('xo-d9-p-', async (dir) => {
    await mkdir(dir, { recursive: true });
    const plansFile = join(dir, 'plans.json');
    const limits = { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null };
    await writeFile(
      plansFile,
      JSON.stringify({
        schema: 'xo.plans.v1',
        default: 'free',
        plans: {
          free: { name: 'Free', price: null, limits, rate: { requestsPerMinute: 2 } },
          pro: { name: 'Pro', price: { amount: 10, currency: 'USD', per: 'month' }, limits, rate: { requestsPerMinute: 4 } },
        },
      }),
    );
    assert.throws(() =>
      validatePlans({
        schema: 'xo.plans.v1',
        default: 'f',
        plans: { f: { name: 'F', price: null, limits, rate: { requestsPerMinute: 0 } } },
      }),
    );
    const orgs = organizationStoreFor(dir);
    const free = await orgs.create({ name: 'Free Co', createdBy: 'u1' });
    const pro = await orgs.create({ name: 'Pro Co', createdBy: 'u2' });
    await orgs.update(pro.orgId, (o) => ({ ...o, plan: 'pro' }));
    const rate = planRateLimits({ dataRootDir: dir, plansFile });
    assert.equal(await rate(free.orgId), 2);
    assert.equal(await rate(pro.orgId), 4);
    assert.equal(await rate('org_unknown'), undefined);

    const t = 0;
    const mw = clientRateLimit(
      3,
      () => t,
      50_000,
      async (r) => {
        const orgId = (r as { principal?: { orgId?: string } }).principal?.orgId;
        return orgId === undefined ? undefined : rate(orgId);
      },
    );
    const ok = async () => ({ status: 200 });
    const req = (key: string, orgId?: string) =>
      ({
        principal: { kind: 'service', id: key, ...(orgId !== undefined ? { orgId } : {}) },
        headers: { authorization: `Bearer ${key}` },
      }) as never;
    const statuses = async (key: string, orgId: string | undefined, n: number) => {
      const out: number[] = [];
      for (let i = 0; i < n; i++) out.push((await mw(req(key, orgId), ok)).status);
      return out;
    };
    assert.deepEqual(await statuses('free-k1', free.orgId, 3), [200, 200, 429], 'the free plan: two a minute');
    assert.deepEqual(await statuses('free-k2', free.orgId, 2), [200, 200], 'per key: a second key has its own two');
    assert.deepEqual(await statuses('pro-k1', pro.orgId, 4), [200, 200, 200, 429], 'the plan allows four; the instance caps at three');
    const h = (await mw(req('free-k3', free.orgId), ok)) as { headers?: Record<string, string> };
    assert.equal(h.headers?.['ratelimit-limit'], '2');
  });
});
