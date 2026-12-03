import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode } from '@xo/errors';
import { createRateLimiter } from '../src/auth/session/rate-limiter.js';
import type { VerifiedLogin } from '../src/auth/session/id-token-verifier.js';
import { OAuthLoginService } from '../src/auth/signin/oauth.js';
import { GITHUB_ISSUER, githubProvider } from '../src/auth/signin/providers.js';
import { SsoRegistry } from '../src/auth/signin/sso.js';

const session = { accessCredential: 'xoas_a', accessExpiresAt: 'x', refreshCredential: 'xoar_a', refreshExpiresAt: 'x' };
const PUBLIC = 'https://studio.example.com/auth/callback';
const code = (e: { code?: string }, c: string): boolean => e.code === c;

interface Seen { url: string; method: string; body: string }

function fakeGithub(user: unknown, emails: unknown, tokenBody: unknown = { access_token: 'gho_token' }): { fetch: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const f = (async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = String(url);
    seen.push({ url: u, method: init?.method ?? 'GET', body: String(init?.body ?? '') });
    const json = (b: unknown): Response => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/login/oauth/access_token')) return json(tokenBody);
    if (u.endsWith('/user/emails')) return json(emails);
    if (u.endsWith('/user')) return json(user);
    return new Response('{}', { status: 204 });
  }) as typeof fetch;
  return { fetch: f, seen };
}

async function rig(github?: ReturnType<typeof fakeGithub>) {
  const dir = await mkdtemp(join(tmpdir(), 'xo-oauth-'));
  const logins: VerifiedLogin[] = [];
  const svc = new OAuthLoginService({
    dir,
    completer: { async completeLogin(l): Promise<typeof session> { logins.push(l); return session; } },
    publicRedirectUri: PUBLIC,
    github: github === undefined ? undefined : githubProvider({ clientId: 'cid', clientSecret: 'sec', fetch: github.fetch }),
    google: undefined,
    sso: new SsoRegistry(dir),
    ssoProvider: async () => undefined,
    startLimit: createRateLimiter({ windowMs: 60_000, max: 1000 }),
    completeLimit: createRateLimiter({ windowMs: 60_000, max: 1000 }),
  });
  return { svc, logins, done: (): Promise<void> => rm(dir, { recursive: true, force: true }) };
}

test('github: start returns a PKCE authorization URL that carries no client secret', async () => {
  const r = await rig(fakeGithub({ id: 1 }, []));
  try {
    const s = await r.svc.start('c', { provider: 'github', redirectUri: PUBLIC });
    const u = new URL(s.authorizationUrl);
    assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(u.searchParams.get('state'), s.state);
    assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(u.searchParams.get('redirect_uri'), PUBLIC);
    assert.ok(!s.authorizationUrl.includes('sec'));
  } finally { await r.done(); }
});

test('github: completing signs in as the numeric id with the primary verified address, and the state works once', async () => {
  const gh = fakeGithub({ id: 4242 }, [{ email: 'Other@x.com', primary: false, verified: true }, { email: 'Priya@LawFirm.com', primary: true, verified: true }]);
  const r = await rig(gh);
  try {
    const s = await r.svc.start('c', { provider: 'github', redirectUri: PUBLIC });
    assert.deepEqual(await r.svc.complete('c', { state: s.state, code: 'abc123' }), session);
    assert.deepEqual(r.logins, [{ issuer: GITHUB_ISSUER, subject: '4242', address: { email: 'priya@lawfirm.com', emailVerified: true } }]);
    const exchange = gh.seen.find((x) => x.url.endsWith('/access_token'));
    assert.match(exchange?.body ?? '', /code_verifier=/);
    await assert.rejects(r.svc.complete('c', { state: s.state, code: 'abc123' }), (e: { code?: string }) => code(e, ErrorCode.AUTH_CHALLENGE_INVALID));
  } finally { await r.done(); }
});

test('github: an unverified address is not trusted, and a refused code signs nobody in', async () => {
  const r = await rig(fakeGithub({ id: 7 }, [{ email: 'a@b.com', primary: true, verified: false }]));
  try {
    const s = await r.svc.start('c', { provider: 'github', redirectUri: PUBLIC });
    await r.svc.complete('c', { state: s.state, code: 'abc123' });
    assert.equal(r.logins[0]?.address, undefined);
  } finally { await r.done(); }
  const bad = await rig(fakeGithub({ id: 7 }, [], { error: 'bad_verification_code' }));
  try {
    const s = await bad.svc.start('c', { provider: 'github', redirectUri: PUBLIC });
    await assert.rejects(bad.svc.complete('c', { state: s.state, code: 'abc123' }), (e: { code?: string }) => code(e, ErrorCode.AUTH_TOKEN_INVALID));
    assert.equal(bad.logins.length, 0);
  } finally { await bad.done(); }
});

test('oauth start: foreign redirects, unknown providers, unconfigured providers and unknown sso domains are refused', async () => {
  const r = await rig();
  try {
    const bad = (input: { provider: unknown; redirectUri: unknown; email?: unknown }, c: string): Promise<void> =>
      assert.rejects(r.svc.start('c', input), (e: { code?: string }) => code(e, c));
    await bad({ provider: 'github', redirectUri: 'https://evil.example.com/auth/callback' }, ErrorCode.INVALID_ARGUMENT);
    await bad({ provider: 'github', redirectUri: `${PUBLIC}/x` }, ErrorCode.INVALID_ARGUMENT);
    await bad({ provider: 'github', redirectUri: 'http://127.0.0.1:80/callback' }, ErrorCode.INVALID_ARGUMENT);
    await bad({ provider: 'facebook', redirectUri: PUBLIC }, ErrorCode.INVALID_ARGUMENT);
    await bad({ provider: 'github', redirectUri: PUBLIC }, ErrorCode.UNIMPLEMENTED);
    await bad({ provider: 'sso', redirectUri: PUBLIC, email: 'p@nowhere.com' }, ErrorCode.NOT_FOUND);
    await bad({ provider: 'sso', redirectUri: PUBLIC }, ErrorCode.INVALID_ARGUMENT);
  } finally { await r.done(); }
});

test('oauth start: a desktop loopback redirect is accepted', async () => {
  const r = await rig(fakeGithub({ id: 1 }, []));
  try {
    const s = await r.svc.start('c', { provider: 'github', redirectUri: 'http://127.0.0.1:51234/callback' });
    assert.ok(s.state.length >= 32);
  } finally { await r.done(); }
});
