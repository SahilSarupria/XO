/**
 * S8 — SCIM 2.0 provisioning, end to end: an owner creates a token; the directory provisions people (as Okta and Entra ID send
 * it); a provisioned person joins at their first sign-in through the verified domain, an unprovisioned colleague does not;
 * deactivating removes them from the organization and its workspaces at once, reactivating gives the place back, deleting removes
 * them; the last owner cannot be deprovisioned; tokens are checked, revocable, and the audit holds ids only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FsIdentityBindingStore } from '../src/auth/oidc/fs-binding-store.js';
import { createSessionAuth } from '../src/auth/session/bundle.js';
import { loadSessionAuthConfig } from '../src/auth/session/config.js';
import { createRateLimiter } from '../src/auth/session/rate-limiter.js';
import { companyDomainJoin } from '../src/organizations/domain-join.js';
import { applyPatch, parseFilter, type UserFields } from '../src/organizations/scim.js';
import { TestIdp } from './oidc-test-idp.js';
import { TestServer } from './test-helpers.js';

const CLIENT_ID = '1234567890-xotest.apps.googleusercontent.com';
const DOMAIN = 'acme-brokers.example';

interface Rig {
  readonly server: TestServer;
  readonly dataDir: string;
  readonly orgId: string;
  signIn(sub: string, email: string): Promise<{ status: number; access?: string }>;
  scim(
    method: string,
    path: string,
    body?: unknown,
    token?: string,
  ): Promise<{ status: number; json: <T>() => T; text: string; type: string }>;
  token: string;
}

async function withRig(fn: (r: Rig) => Promise<void>): Promise<void> {
  const idp = await TestIdp.start();
  const dataDir = await mkdtemp(join(tmpdir(), 'xo-scim-'));
  const sessionsDir = await mkdtemp(join(tmpdir(), 'xo-scim-s-'));
  const bindDir = await mkdtemp(join(tmpdir(), 'xo-scim-b-'));
  const published = new Map<string, string>();
  const config = loadSessionAuthConfig({
    XO_API_GOOGLE_CLIENT_ID: CLIENT_ID,
    XO_API_GOOGLE_ISSUER: idp.issuer,
    XO_API_SESSIONS_DIR: sessionsDir,
    XO_API_OIDC_BINDINGS_DIR: bindDir,
  });
  assert.ok(config);
  const unlimited = () => createRateLimiter({ windowMs: 60_000, max: 1000 });
  const sessionAuth = createSessionAuth(config, {
    bindings: new FsIdentityBindingStore(bindDir),
    verifierTuning: { jwksCooldownMs: 0, discoveryRetryMs: 0, httpTimeoutMs: 2000 },
    limits: { challenge: unlimited(), exchange: unlimited(), refresh: unlimited() },
    domainJoin: companyDomainJoin(dataDir),
  });
  const server = await TestServer.start({
    sessionAuth,
    workspaceDataDir: dataDir,
    domainTxtResolver: async (name: string) => (published.has(name) ? [[published.get(name)!]] : []),
    env: { XO_PUBLIC_BASE_URL: 'https://xo.example.com' },
  });
  try {
    const org = (await server.request('POST', '/organizations', { name: 'Acme Brokers' })).json<{ orgId: string }>();
    const claimed = (await server.request('POST', `/organizations/${org.orgId}/domains`, { domain: DOMAIN })).json<{
      domain: { record: { name: string; value: string } };
    }>();
    published.set(claimed.domain.record.name, claimed.domain.record.value);
    assert.equal((await server.request('POST', `/organizations/${org.orgId}/domains/${DOMAIN}/verify`, {})).status, 200);
    const rig: Rig = {
      server,
      dataDir,
      orgId: org.orgId,
      token: '',
      async signIn(sub, email) {
        const c = (await server.request('POST', '/auth/login-challenge', {}, {}, { skipAuth: true })).json<{
          challengeId: string;
          nonce: string;
        }>();
        const idToken = await idp.sign({ sub, aud: CLIENT_ID, claims: { nonce: c.nonce, email, email_verified: true } });
        const r = await server.request('POST', '/auth/session', { challengeId: c.challengeId, idToken }, {}, { skipAuth: true });
        return { status: r.status, ...(r.status === 201 ? { access: r.json<{ accessCredential: string }>().accessCredential } : {}) };
      },
      async scim(method, path, body, token) {
        const res = await fetch(`${server.baseUrl}/scim/v2${path}`, {
          method,
          headers: {
            authorization: `Bearer ${token ?? rig.token}`,
            ...(body !== undefined ? { 'content-type': 'application/scim+json' } : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        const text = await res.text();
        return { status: res.status, text, type: res.headers.get('content-type') ?? '', json: <T>() => JSON.parse(text) as T };
      },
    };
    await fn(rig);
  } finally {
    await server.stop();
    await idp.stop();
    for (const d of [dataDir, sessionsDir, bindDir]) await rm(d, { recursive: true, force: true });
  }
}

const orgsOf = async (server: TestServer, access: string): Promise<string[]> =>
  (await server.request('GET', '/organizations', undefined, { authorization: `Bearer ${access}` }, { skipAuth: true }))
    .json<{ organizations: { orgId: string }[] }>()
    .organizations.map((o) => o.orgId);

test('S8: SCIM provisioning end to end — join, deactivate, reactivate, delete, as Okta and Entra ID send it', async () => {
  await withRig(async (r) => {
    const O = `/organizations/${r.orgId}`;
    // off until an owner creates a token; a member who is not an owner cannot
    const off = (await r.server.request('GET', `${O}/scim-tokens`)).json<{ enabled: boolean; scimBaseUrl: string }>();
    assert.equal(off.enabled, false);
    assert.equal(off.scimBaseUrl, 'https://xo.example.com/api/scim/v2');
    const created = await r.server.request('POST', `${O}/scim-tokens`, {});
    assert.equal(created.status, 201, created.bodyText);
    r.token = created.json<{ token: string }>().token;
    assert.match(r.token, new RegExp(`^xoscim_${r.orgId}_`));
    assert.ok(!(await r.server.request('GET', `${O}/scim-tokens`)).bodyText.includes(r.token), 'the secret is shown once');

    // discovery, as the directories read it
    const spc = await r.scim('GET', '/ServiceProviderConfig');
    assert.equal(spc.status, 200);
    assert.match(spc.type, /application\/scim\+json/);
    assert.equal(spc.json<{ patch: { supported: boolean } }>().patch.supported, true);
    assert.equal((await r.scim('GET', '/ResourceTypes')).json<{ totalResults: number }>().totalResults, 1);
    assert.equal((await r.scim('GET', '/Schemas')).status, 200);

    // the "test connection" lookup: an unknown userName is an empty list, not an error
    const none = await r.scim('GET', `/Users?filter=${encodeURIComponent('userName eq "nobody@acme-brokers.example"')}`);
    assert.deepEqual(none.json<{ totalResults: number; Resources: unknown[] }>().totalResults, 0);

    // Okta-style create
    const made = await r.scim('POST', '/Users', {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      userName: 'Priya@Acme-Brokers.example',
      name: { givenName: 'Priya', familyName: 'Shah' },
      emails: [{ primary: true, value: 'priya@acme-brokers.example', type: 'work' }],
      active: true,
      externalId: '00u-priya',
      'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User': { department: 'Claims' },
    });
    assert.equal(made.status, 201, made.text);
    const priya = made.json<{ id: string; meta: { location: string } }>();
    assert.equal(priya.meta.location, `https://xo.example.com/api/scim/v2/Users/${priya.id}`);
    assert.equal(
      (await r.scim('POST', '/Users', { userName: 'priya@acme-brokers.example' })).status,
      409,
      'userName is unique, case ignored',
    );
    const found = await r.scim('GET', `/Users?filter=${encodeURIComponent('userName eq "PRIYA@acme-brokers.example"')}`);
    assert.equal(found.json<{ Resources: { id: string }[] }>().Resources[0]?.id, priya.id);
    assert.equal(
      (await r.scim('GET', `/Users?filter=${encodeURIComponent('externalId eq "00u-priya"')}`)).json<{ totalResults: number }>()
        .totalResults,
      1,
    );
    assert.equal((await r.scim('GET', `/Users?filter=${encodeURIComponent('title co "x"')}`)).status, 400);

    // provisioned: joins at first sign-in through the verified domain; an unprovisioned colleague at the same domain does not
    const priyaIn = await r.signIn('g-priya', 'priya@acme-brokers.example');
    assert.equal(priyaIn.status, 201);
    assert.deepEqual(await orgsOf(r.server, priyaIn.access!), [r.orgId]);
    assert.equal((await r.signIn('g-ravi', 'ravi@acme-brokers.example')).status, 401, 'not provisioned: not admitted by the domain');

    // a workspace of the organization she is a member of
    const ws = (await r.server.request('POST', '/workspaces', { name: 'Claims', orgId: r.orgId })).json<{ workspaceId: string }>()
      .workspaceId;
    const identityId = (
      await r.server.request('GET', '/me', undefined, { authorization: `Bearer ${priyaIn.access!}` }, { skipAuth: true })
    ).json<{
      identityId: string;
    }>().identityId;
    assert.equal((await r.server.request('POST', `/workspaces/${ws}/members`, { identityId, role: 'reviewer' })).status, 201);
    const asPriya = { authorization: `Bearer ${priyaIn.access!}` };
    assert.equal((await r.server.request('GET', `/workspaces/${ws}`, undefined, asPriya, { skipAuth: true })).status, 200);

    // Entra-style deactivation: out of the organization and its workspaces, at once
    const deactivated = await r.scim('PATCH', `/Users/${priya.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'Replace', path: 'active', value: 'False' }],
    });
    assert.equal(deactivated.status, 200, deactivated.text);
    assert.equal(deactivated.json<{ active: boolean }>().active, false);
    assert.equal((await r.server.request('GET', `/workspaces/${ws}`, undefined, asPriya, { skipAuth: true })).status, 404);
    assert.deepEqual(await orgsOf(r.server, priyaIn.access!), []);
    const members = (await r.server.request('GET', `/workspaces/${ws}/members`)).bodyText;
    assert.ok(!members.includes(identityId), 'removed from the workspace too');
    // and she does not come back by signing in again
    const again = await r.signIn('g-priya', 'priya@acme-brokers.example');
    assert.deepEqual(await orgsOf(r.server, again.access!), []);

    // Okta-style reactivation gives the membership back
    const back = await r.scim('PATCH', `/Users/${priya.id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', value: { active: true } }],
    });
    assert.equal(back.status, 200, back.text);
    assert.deepEqual(await orgsOf(r.server, priyaIn.access!), [r.orgId]);

    // PUT replaces; DELETE removes the person and the record
    const put = await r.scim('PUT', `/Users/${priya.id}`, {
      userName: 'priya@acme-brokers.example',
      active: true,
      displayName: 'Priya S.',
    });
    assert.equal(put.json<{ displayName: string; name?: unknown }>().displayName, 'Priya S.');
    assert.equal((await r.scim('DELETE', `/Users/${priya.id}`)).status, 204);
    assert.equal((await r.scim('GET', `/Users/${priya.id}`)).status, 404);
    assert.deepEqual(await orgsOf(r.server, priyaIn.access!), []);

    // the last owner cannot be deprovisioned
    const ownerId = (await r.server.request('GET', '/me')).json<{ identityId: string }>().identityId;
    const ownerUser = (await r.scim('POST', '/Users', { userName: 'owner@acme-brokers.example' })).json<{ id: string }>();
    const { linkProvisionedUser } = await import('../src/organizations/scim-store.js');
    await linkProvisionedUser(r.dataDir, r.orgId, ownerUser.id, ownerId);
    const lastOwner = await r.scim('PATCH', `/Users/${ownerUser.id}`, { Operations: [{ op: 'replace', path: 'active', value: false }] });
    assert.equal(lastOwner.status, 409);
    assert.equal(lastOwner.json<{ scimType: string }>().scimType, 'mutability');
    assert.equal((await r.scim('GET', `/Users/${ownerUser.id}`)).json<{ active: boolean }>().active, true, 'nothing changed');

    // the organization's audit: ids and the active flag, never a name or an address
    const audit = await r.server.request('GET', `${O}/audit/events`);
    assert.equal(audit.status, 200, audit.bodyText);
    for (const e of [
      'organization.scim_token_created',
      'organization.scim_user_provisioned',
      'organization.scim_user_changed',
      'organization.scim_user_deleted',
    ])
      assert.ok(audit.bodyText.includes(e), e);
    assert.match(audit.bodyText, /"through":"scim"/);
    assert.ok(!/priya|Shah|acme-brokers/i.test(audit.bodyText), 'no name or address in the audit');
  });
});

test('S8: SCIM tokens — wrong, foreign, revoked and missing tokens are refused; only an owner manages them', async () => {
  await withRig(async (r) => {
    const O = `/organizations/${r.orgId}`;
    const member = await r.server.issueAdditionalIdentity('usr_member');
    assert.equal((await r.server.request('GET', `${O}/scim-tokens`, undefined, TestServer.authHeader(member.apiKey))).status, 404);
    const t = (await r.server.request('POST', `${O}/scim-tokens`, {})).json<{ token: string; tokenId: string }>();
    r.token = t.token;
    assert.equal((await r.scim('GET', '/Users')).status, 200);
    const forged = `${t.token.slice(0, -4)}AAAA`;
    const bad = await r.scim('GET', '/Users', undefined, forged);
    assert.equal(bad.status, 401);
    assert.deepEqual(bad.json<{ schemas: string[]; status: string }>().status, '401');
    assert.equal((await r.scim('GET', '/Users', undefined, 'xo_some_api_key')).status, 401);
    assert.equal((await r.scim('GET', '/Users', undefined, `xoscim_org_${'0'.repeat(24)}_${'A'.repeat(43)}`)).status, 401);
    assert.equal((await r.server.request('DELETE', `${O}/scim-tokens/${t.tokenId}`)).status, 200);
    assert.equal((await r.scim('GET', '/Users')).status, 401, 'revoked');
    assert.equal((await r.server.request('GET', `${O}/scim-tokens`)).json<{ enabled: boolean }>().enabled, false, 'provisioning off again');
    // repeated failures from one address are slowed down
    let limited = false;
    for (let i = 0; i < 40 && !limited; i++) limited = (await r.scim('GET', '/Users', undefined, forged)).status === 429;
    assert.ok(limited);
  });
});

test('S8: PATCH and filters as directories send them', () => {
  const u: UserFields = {
    userName: 'a@x.example',
    active: true,
    name: { givenName: 'A' },
    emails: [{ value: 'a@x.example', type: 'work' }],
  };
  const p = (ops: unknown[]) => applyPatch(u, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: ops });
  assert.equal(p([{ op: 'Replace', path: 'active', value: 'False' }]).active, false);
  assert.equal(p([{ op: 'replace', value: { active: false, 'name.familyName': 'B' } }]).name?.familyName, 'B');
  assert.equal(p([{ op: 'Add', path: 'name.familyName', value: 'C' }]).name?.familyName, 'C');
  assert.deepEqual(p([{ op: 'Replace', path: 'emails[type eq "work"].value', value: 'n@x.example' }]).emails, [
    { value: 'n@x.example', type: 'work', primary: true },
  ]);
  assert.equal(
    p([{ op: 'Add', path: 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:department', value: 'D' }]).userName,
    'a@x.example',
  );
  assert.equal(
    p([{ op: 'replace', path: 'urn:ietf:params:scim:schemas:core:2.0:User:userName', value: 'b@x.example' }]).userName,
    'b@x.example',
  );
  assert.equal(p([{ op: 'add', path: 'phoneNumbers', value: [{ value: '1' }] }]).active, true, 'not kept, not refused');
  assert.throws(() => p([{ op: 'remove', path: 'userName' }]), /cannot be removed/);
  assert.throws(() => p([{ op: 'move', path: 'active' }]), /add, replace or remove/);
  assert.throws(() => p([{ op: 'replace', path: 'active', value: 'maybe' }]), /true or false/);
  const f = parseFilter('emails[type eq "work"].value eq "A@X.example"');
  assert.ok(f?.({ id: '1', userName: 'z', active: true, emails: [{ value: 'a@x.example' }], created: '', lastModified: '', version: 0 }));
  assert.throws(() => parseFilter('userName sw "a"'), /attribute eq/);
  assert.throws(() => parseFilter('displayName eq "a"'), /not supported/);
});
