/**
 * S8 — SAML 2.0 sign-in, end to end over HTTP: start → identity provider → ACS → complete → a session, and everything the ACS
 * must refuse (wrong signer, unsigned, wrong audience, expired, a response meant for another browser's sign-in, a replay, an
 * address outside the connection's domains, a transient NameID).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import { SSO_FILE, checkConnection } from '../src/auth/signin/sso.js';
import { TestServer } from './test-helpers.js';
import { makeIdp, requestIdOf, samlResponse, type ResponseOptions, type TestIdp } from './saml-idp.js';

const STUDIO = 'https://studio.example.com';
const CALLBACK = `${STUDIO}/auth/callback`;
const SP = `${STUDIO}/api/auth/saml/acme`;
const ACS = `${SP}/acs`;
const IDP = makeIdp('https://idp.acme.test/saml');
const OTHER = makeIdp('https://idp.acme.test/saml', 'someone-else');

interface Rig {
  readonly server: TestServer;
  start(email?: string): Promise<{ state: string; requestId: string; url: URL }>;
  acs(state: string, response: string): Promise<{ status: number; location?: URL; text: string }>;
  complete(state: string, code: string): Promise<{ status: number; json: <T>() => T }>;
  respond(requestId: string, o?: Partial<ResponseOptions>, idp?: TestIdp): string;
}

async function withRig(fn: (r: Rig) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'xo-saml-'));
  await mkdir(join(dir, 'signin'), { recursive: true });
  await writeFile(
    join(dir, 'signin', SSO_FILE),
    JSON.stringify({
      connections: [
        {
          id: 'acme',
          name: 'Acme',
          protocol: 'saml',
          domains: ['acme.com'],
          idpEntityId: IDP.entityId,
          idpSsoUrl: 'https://idp.acme.test/sso',
          idpCertificates: [IDP.certificate],
          autoProvision: true,
        },
      ],
    }),
  );
  const cwd = process.cwd();
  process.chdir(dir); // the session and binding stores default under the working directory
  const server = await TestServer.start({
    workspacesDir: join(dir, 'ws'),
    workspaceDataDir: join(dir, 'data'),
    env: { XO_API_SIGNIN: '1', XO_API_SIGNIN_DIR: join(dir, 'signin'), XO_PUBLIC_BASE_URL: STUDIO },
  });
  const anon = { authorization: '' };
  try {
    await fn({
      server,
      async start(email = 'alice@acme.com') {
        const r = await server.request('POST', '/auth/oauth/start', { provider: 'sso', redirectUri: CALLBACK, email }, anon);
        assert.equal(r.status, 201, r.bodyText);
        const { authorizationUrl, state } = r.json<{ authorizationUrl: string; state: string }>();
        return { state, requestId: requestIdOf(authorizationUrl), url: new URL(authorizationUrl) };
      },
      async acs(state, response) {
        const res = await fetch(`${server.baseUrl}/auth/saml/acme/acs`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ SAMLResponse: response, RelayState: state }).toString(),
          redirect: 'manual',
        });
        const loc = res.headers.get('location');
        return { status: res.status, ...(loc !== null ? { location: new URL(loc) } : {}), text: await res.text() };
      },
      async complete(state, code) {
        const r = await server.request('POST', '/auth/oauth/complete', { state, code }, anon);
        return { status: r.status, json: r.json };
      },
      respond: (requestId, o = {}, idp = IDP) =>
        samlResponse(idp, {
          inResponseTo: requestId,
          acs: ACS,
          audience: SP,
          nameId: '00u-alice',
          attributes: { email: 'Alice@Acme.com' },
          ...o,
        }),
    });
  } finally {
    await server.stop();
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
}

const refusedWith = (r: { status: number; location?: URL }, state: string, code: string): void => {
  assert.equal(r.status, 303);
  assert.equal(r.location?.origin + (r.location?.pathname ?? ''), CALLBACK);
  assert.equal(r.location?.searchParams.get('state'), state);
  assert.equal(r.location?.searchParams.get('code'), null);
  assert.equal(r.location?.searchParams.get('error'), code);
};

test('S8: a SAML sign-in from start to session; the same person again is the same identity; nothing can be used twice', async () => {
  await withRig(async (r) => {
    const meta = await fetch(`${r.server.baseUrl}/auth/saml/acme/metadata`);
    assert.equal(meta.status, 200);
    assert.match(meta.headers.get('content-type') ?? '', /samlmetadata\+xml/);
    const xml = await meta.text();
    assert.ok(xml.includes(`entityID="${SP}"`), xml);
    assert.ok(xml.includes(`Location="${ACS}"`), xml);
    assert.equal((await fetch(`${r.server.baseUrl}/auth/saml/nope/metadata`)).status, 404);

    const a = await r.start();
    assert.equal(a.url.origin + a.url.pathname, 'https://idp.acme.test/sso');
    assert.equal(a.url.searchParams.get('RelayState'), a.state);
    const response = r.respond(a.requestId);
    const back = await r.acs(a.state, response);
    assert.equal(back.status, 303, back.text);
    assert.equal(back.location?.origin + (back.location?.pathname ?? ''), CALLBACK);
    assert.equal(back.location?.searchParams.get('state'), a.state);
    const code = back.location?.searchParams.get('code') ?? '';
    assert.match(code, /^xosaml\./);

    assert.equal((await r.complete('another-state', code)).status, 401, 'the code redeems only with its own state');
    assert.equal((await r.complete(a.state, code)).status, 401, '... and a failed try spends it');

    const b = await r.start();
    const code2 = (await r.acs(b.state, r.respond(b.requestId))).location?.searchParams.get('code') ?? '';
    const session = await r.complete(b.state, code2);
    assert.equal(session.status, 201);
    const { accessCredential } = session.json<{ accessCredential: string }>();
    const me = await r.server.request('GET', '/me', undefined, { authorization: `Bearer ${accessCredential}` });
    assert.equal(me.status, 200);
    const first = me.json<{ identityId: string; email: string }>();
    assert.equal(first.email, 'alice@acme.com');
    assert.equal((await r.complete(b.state, code2)).status, 401, 'a code is single use');

    // the same response again: the sign-in it answered is spent
    const replay = await r.acs(b.state, r.respond(b.requestId));
    assert.equal(replay.status, 400);
    assert.match(replay.text, /expired, was already used/);

    const c = await r.start();
    const again = await r.complete(c.state, (await r.acs(c.state, r.respond(c.requestId))).location?.searchParams.get('code') ?? '');
    const me2 = await r.server.request('GET', '/me', undefined, {
      authorization: `Bearer ${again.json<{ accessCredential: string }>().accessCredential}`,
    });
    assert.equal(me2.json<{ identityId: string }>().identityId, first.identityId, 'the NameID is the identity');
  });
});

test('S8: the ACS refuses what it must, and says why with an error code only', async () => {
  await withRig(async (r) => {
    const cases: [string, (id: string) => string, string][] = [
      ['signed with another key', (id) => r.respond(id, {}, OTHER), 'saml_invalid'],
      ['unsigned', (id) => r.respond(id, { unsigned: true }), 'saml_invalid'],
      ['for another service provider', (id) => r.respond(id, { audience: 'https://elsewhere.example/sp' }), 'saml_invalid'],
      ['from another issuer', (id) => r.respond(id, { issuer: 'https://idp.evil.test' }), 'saml_invalid'],
      ['too old', (id) => r.respond(id, { shiftMs: -20 * 60_000 }), 'saml_invalid'],
      ['for an address at another company', (id) => r.respond(id, { attributes: { email: 'mallory@evil.com' } }), 'saml_wrong_domain'],
      ['without an address', (id) => r.respond(id, { attributes: {}, nameId: 'opaque-1' }), 'saml_no_address'],
      [
        'with a transient NameID',
        (id) => r.respond(id, { nameIdFormat: 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient' }),
        'saml_transient_id',
      ],
    ];
    for (const [what, make, code] of cases) {
      const s = await r.start();
      const out = await r.acs(s.state, make(s.requestId));
      assert.doesNotThrow(() => refusedWith(out, s.state, code), what);
    }

    // a response that answers ANOTHER browser's sign-in is refused, and burns that request too
    const mine = await r.start();
    const theirs = await r.start();
    refusedWith(await r.acs(mine.state, r.respond(theirs.requestId)), mine.state, 'saml_invalid');
    refusedWith(await r.acs(theirs.state, r.respond(theirs.requestId)), theirs.state, 'saml_invalid');

    // an assertion id is accepted once, even inside a fresh sign-in
    const one = await r.start();
    const fixed = '_assertion-once';
    assert.equal((await r.acs(one.state, r.respond(one.requestId, { assertionId: fixed }))).location?.searchParams.has('code'), true);
    const two = await r.start();
    refusedWith(await r.acs(two.state, r.respond(two.requestId, { assertionId: fixed })), two.state, 'saml_invalid');

    // a post that names no sign-in gets a page, not a redirect anywhere
    const none = await r.acs('not-a-state', r.respond('_x'));
    assert.equal(none.status, 400);
    assert.equal(none.location, undefined);
  });
});

test('S8: a SAML connection is checked when it is loaded', () => {
  const base = {
    id: 'acme',
    protocol: 'saml',
    domains: ['acme.com'],
    idpEntityId: IDP.entityId,
    idpSsoUrl: 'https://idp.acme.test/sso',
    idpCertificates: [IDP.certificate],
  };
  const ok = checkConnection(base);
  assert.equal(ok.protocol, 'saml');
  const refused = (c: unknown, why: RegExp): void =>
    assert.throws(
      () => checkConnection(c),
      (e: unknown) => e instanceof XoError && e.code === ErrorCode.CONFIG_INVALID_VALUE && why.test(e.message),
    );
  refused({ ...base, idpSsoUrl: 'http://idp.acme.test/sso' }, /idpSsoUrl/);
  refused({ ...base, idpCertificates: [] }, /1 to 4/);
  refused({ ...base, idpCertificates: ['not a certificate'] }, /one PEM certificate/);
  refused({ ...base, idpCertificates: [IDP.certificate + OTHER.certificate] }, /one PEM certificate/);
  refused({ ...base, idpCertificates: [makeIdp('x', 'old', -2).certificate] }, /expired/);
  refused({ ...base, protocol: 'ws-fed' }, /"oidc" or "saml"/);
  assert.equal(
    checkConnection({
      ...base,
      protocol: undefined,
      issuer: 'https://idp.acme.test',
      clientId: 'c',
      clientSecretEnv: 'ACME_SECRET',
      authorizationEndpoint: 'https://idp.acme.test/a',
      tokenEndpoint: 'https://idp.acme.test/t',
    }).protocol,
    'oidc',
  );
});
