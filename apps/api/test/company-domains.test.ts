// ADR 0077 — verified company domains: an organization proves a domain by DNS, and people with a verified address at it join as
// members when they sign in. Never a public mail domain, one organization per domain, paused when the record lapses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TestServer } from './test-helpers.js';
import { TestIdp } from './oidc-test-idp.js';
import { FsIdentityBindingStore } from '../src/auth/oidc/fs-binding-store.js';
import { loadSessionAuthConfig } from '../src/auth/session/config.js';
import { createSessionAuth } from '../src/auth/session/bundle.js';
import { createRateLimiter } from '../src/auth/session/rate-limiter.js';
import { companyDomainJoin } from '../src/organizations/domain-join.js';
import { joinFor, recheckDomainClaims, type DomainClaim } from '../src/organizations/domains.js';

const CLIENT_ID = '1234567890-xotest.apps.googleusercontent.com';

test('joining by a company domain needs a verified address, and for Google the Workspace itself (hd)', () => {
  const claims: DomainClaim[] = [
    { orgId: 'org_1', domain: 'acme.example', token: 't', claimedBy: 'o', claimedAt: '', verifiedAt: '2026-11-30T00:00:00Z' },
    {
      orgId: 'org_2',
      domain: 'lapsed.example',
      token: 't',
      claimedBy: 'o',
      claimedAt: '',
      verifiedAt: '2026-11-30T00:00:00Z',
      lapsed: true,
    },
  ];
  const g = 'https://accounts.google.com';
  assert.equal(joinFor(claims, { issuer: g, email: 'a@acme.example', emailVerified: true, hostedDomain: 'acme.example' })?.orgId, 'org_1');
  assert.equal(
    joinFor(claims, { issuer: g, email: 'a@acme.example', emailVerified: true }),
    undefined,
    'a Google account outside the Workspace',
  );
  assert.equal(joinFor(claims, { issuer: g, email: 'a@acme.example', emailVerified: false, hostedDomain: 'acme.example' }), undefined);
  assert.equal(joinFor(claims, { issuer: 'https://idp.example', email: 'a@lapsed.example', emailVerified: true }), undefined, 'lapsed');
  assert.equal(joinFor(claims, { issuer: 'https://idp.example', email: 'a@other.example', emailVerified: true }), undefined);
});

test('an organization claims and verifies its domain; a colleague signing in joins it as a member; nothing else does', async () => {
  const idp = await TestIdp.start();
  const dataDir = await mkdtemp(join(tmpdir(), 'xo-domains-'));
  const sessionsDir = await mkdtemp(join(tmpdir(), 'xo-domains-s-'));
  const bindDir = await mkdtemp(join(tmpdir(), 'xo-domains-b-'));
  const published = new Map<string, string>();
  const resolveTxt = async (name: string) => (published.has(name) ? [[published.get(name)!]] : []);
  const config = loadSessionAuthConfig({
    XO_API_GOOGLE_CLIENT_ID: CLIENT_ID,
    XO_API_GOOGLE_ISSUER: idp.issuer,
    XO_API_SESSIONS_DIR: sessionsDir,
    XO_API_OIDC_BINDINGS_DIR: bindDir,
  });
  assert.ok(config);
  const sessionAuth = createSessionAuth(config, {
    bindings: new FsIdentityBindingStore(bindDir),
    verifierTuning: { jwksCooldownMs: 0, discoveryRetryMs: 0, httpTimeoutMs: 2000 },
    limits: {
      challenge: createRateLimiter({ windowMs: 60_000, max: 1000 }),
      exchange: createRateLimiter({ windowMs: 60_000, max: 1000 }),
      refresh: createRateLimiter({ windowMs: 60_000, max: 1000 }),
    },
    domainJoin: companyDomainJoin(dataDir),
  });
  const server = await TestServer.start({ sessionAuth, workspaceDataDir: dataDir, domainTxtResolver: resolveTxt });
  try {
    const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
      const r = await server.request(method, path, body);
      assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
      return r.json<T>();
    };
    const signIn = async (sub: string, claims: Record<string, unknown>) => {
      const c = (await server.request('POST', '/auth/login-challenge', {}, {}, { skipAuth: true })).json<{
        challengeId: string;
        nonce: string;
      }>();
      const idToken = await idp.sign({ sub, aud: CLIENT_ID, claims: { nonce: c.nonce, ...claims } });
      return server.request('POST', '/auth/session', { challengeId: c.challengeId, idToken }, {}, { skipAuth: true });
    };

    const org = await ok<{ orgId: string }>('POST', '/organizations', { name: 'Sahyog Insurance Brokers' });
    const O = `/organizations/${org.orgId}`;
    // a public mail domain is never claimable
    await ok('POST', `${O}/domains`, { domain: 'gmail.com' }, [400]);
    const claimed = await ok<{ domain: { state: string; record: { name: string; value: string } } }>('POST', `${O}/domains`, {
      domain: 'Sahyog-Brokers.example',
    });
    assert.equal(claimed.domain.state, 'waiting_for_dns');
    assert.equal(claimed.domain.record.name, '_xo-verify.sahyog-brokers.example');

    // before the record is published, no one joins
    const early = await signIn('g-priya', { email: 'priya@sahyog-brokers.example', email_verified: true });
    assert.equal(early.status, 401, early.bodyText);
    const notYet = await ok<{ domain: { state: string }; problem?: string }>('POST', `${O}/domains/sahyog-brokers.example/verify`, {});
    assert.equal(notYet.domain.state, 'waiting_for_dns');
    assert.match(notYet.problem!, /not found/);

    published.set(claimed.domain.record.name, claimed.domain.record.value);
    assert.equal(
      (await ok<{ domain: { state: string } }>('POST', `${O}/domains/sahyog-brokers.example/verify`, {})).domain.state,
      'verified',
    );

    // a verified colleague joins as a member, with no operator binding; an unverified address and another domain do not
    const joined = await signIn('g-priya', { email: 'priya@sahyog-brokers.example', email_verified: true });
    assert.equal(joined.status, 201, joined.bodyText);
    const access = joined.json<{ accessCredential: string }>().accessCredential;
    const mine = (
      await server.request('GET', '/organizations', undefined, { authorization: `Bearer ${access}` }, { skipAuth: true })
    ).json<{ organizations: { orgId: string; role: string }[] }>().organizations;
    assert.deepEqual(
      mine.map((o) => [o.orgId, o.role]),
      [[org.orgId, 'member']],
    );
    assert.equal((await signIn('g-ravi', { email: 'ravi@sahyog-brokers.example', email_verified: false })).status, 401);
    assert.equal((await signIn('g-stranger', { email: 'x@elsewhere.example', email_verified: true })).status, 401);

    // one organization per domain
    const other = await ok<{ orgId: string }>('POST', '/organizations', { name: 'Someone else' });
    await ok('POST', `/organizations/${other.orgId}/domains`, { domain: 'sahyog-brokers.example' }, [409]);

    // the record goes away: the daily check pauses joining
    published.clear();
    assert.equal(await recheckDomainClaims(dataDir, new Date(Date.now() + 2 * 86_400_000), resolveTxt), 1);
    assert.equal((await signIn('g-meera', { email: 'meera@sahyog-brokers.example', email_verified: true })).status, 401);
    const listed = await ok<{ domains: { state: string }[] }>('GET', `${O}/domains`);
    assert.equal(listed.domains[0]!.state, 'lapsed');

    // the organization's audit holds no address
    const audit = await server.request('GET', `${O}/audit/events`);
    if (audit.status === 200) assert.ok(!audit.bodyText.includes('priya'), 'no address in the audit');
    await ok('DELETE', `${O}/domains/sahyog-brokers.example`);
    assert.equal((await ok<{ domains: unknown[] }>('GET', `${O}/domains`)).domains.length, 0);
  } finally {
    await server.stop();
    await idp.stop();
    for (const d of [dataDir, sessionsDir, bindDir]) await rm(d, { recursive: true, force: true });
  }
});

test('V11: joining by company domain respects the plan’s member limit, with a reason', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'xo-domains-seats-'));
  const plansFile = join(dataDir, 'plans.json');
  const { writeFile } = await import('node:fs/promises');
  await writeFile(
    plansFile,
    JSON.stringify({
      schema: 'xo.plans.v1',
      default: 'small',
      plans: {
        small: {
          name: 'Small',
          price: null,
          limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: 2 },
        },
      },
    }),
  );
  const { organizationStoreFor } = await import('../src/organizations/organization.js');
  const orgs = organizationStoreFor(dataDir);
  const org = await orgs.create({ name: 'Sahyog', createdBy: 'owner-1' } as never);
  const dj = companyDomainJoin(dataDir, { plansFile });
  assert.deepEqual(await dj.room!(org.orgId), { ok: true });
  assert.deepEqual(await dj.join('priya', org.orgId), { joined: true });
  assert.deepEqual(await dj.join('priya', org.orgId), { joined: false }, 'already a member: nothing changes');
  const full = await dj.join('ravi', org.orgId);
  assert.equal((full as { joined: boolean }).joined, false);
  assert.match((full as { reason: string }).reason, /used every seat/);
  assert.equal((await dj.room!(org.orgId)).ok, false);
  assert.deepEqual((await orgs.get(org.orgId))!.members.map((m) => m.identityId).sort(), ['owner-1', 'priya']);
});
