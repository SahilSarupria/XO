import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ErrorCode } from '@xo/errors';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';
import { FsIdentityBindingStore } from '../src/auth/oidc/fs-binding-store.js';
import { FsChallengeStore } from '../src/auth/session/challenge-store.js';
import { createRateLimiter } from '../src/auth/session/rate-limiter.js';
import type { VerifiedLogin } from '../src/auth/session/id-token-verifier.js';
import type { LoginCompleter } from '../src/auth/signin/types.js';
import { EMAIL_LINK_TTL_MS, EMAIL_RESEND_MS, EMAIL_ISSUER, EmailLinkService, normalizeEmail } from '../src/auth/signin/email-link.js';
import { FsSigningKeyStore, SIGNING_KEY_ISSUER, SigningKeyService, signingMessage } from '../src/auth/signin/signing-keys.js';
import { SsoRegistry, SSO_FILE, checkConnection } from '../src/auth/signin/sso.js';
import { writeFile } from 'node:fs/promises';

const session = { accessCredential: 'xoas_a', accessExpiresAt: 'x', refreshCredential: 'xoar_a', refreshExpiresAt: 'x' };

async function withDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'xo-signin-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function completer(): LoginCompleter & { readonly logins: VerifiedLogin[] } {
  const logins: VerifiedLogin[] = [];
  return {
    logins,
    async completeLogin(login): Promise<typeof session> {
      logins.push(login);
      return session;
    },
  };
}

const limiter = (max = 1000): ReturnType<typeof createRateLimiter> => createRateLimiter({ windowMs: 60_000, max });

function emailRig(dir: string, over: { noMail?: boolean; clock?: { t: number } } = {}) {
  const sink = new FakeMailSink();
  const mail = over.noMail === true ? undefined : sink;
  const clock = over.clock ?? { t: Date.now() };
  const done = completer();
  const svc = new EmailLinkService({
    dir,
    completer: done,
    mail,
    publicBaseUrl: 'https://studio.example.com',
    requestLimit: limiter(),
    perAddressLimit: limiter(),
    verifyLimit: limiter(),
    now: () => clock.t,
  });
  return { svc, mail: sink, clock, done };
}

const tokenOf = (mail: FakeMailSink, to: string): string => {
  const m = /#token=([A-Za-z0-9_-]{43})/.exec(mail.lastTo(to)?.text ?? '');
  assert.ok(m?.[1], 'the mail holds one link with a 43 character token');
  return m[1];
};

test('email link: the mail carries one fragment link, never a code, and it signs in once', async () => {
  await withDir(async (dir) => {
    const { svc, mail, done } = emailRig(dir);
    const r = await svc.request('c1', ' Priya@LawFirm.com ');
    assert.deepEqual(r, { sent: true, expiresInMinutes: 15, resendAfterSeconds: 60 });
    const text = mail.lastTo('priya@lawfirm.com')?.text ?? '';
    assert.match(text, /^https:\/\/studio\.example\.com\/auth\/email#token=/m);
    assert.ok(!/\b\d{6}\b/.test(text), 'no numeric code in the mail');
    const token = tokenOf(mail, 'priya@lawfirm.com');
    assert.deepEqual(await svc.verify('c1', token), session);
    assert.deepEqual(done.logins, [{ issuer: EMAIL_ISSUER, subject: 'priya@lawfirm.com', address: { email: 'priya@lawfirm.com', emailVerified: true } }]);
    await assert.rejects(svc.verify('c1', token), (e: { code?: string }) => e.code === ErrorCode.AUTH_TOKEN_INVALID);
  });
});

test('email link: expired and unknown tokens get the same refusal', async () => {
  await withDir(async (dir) => {
    const { svc, mail, clock } = emailRig(dir);
    await svc.request('c1', 'a@b.com');
    const token = tokenOf(mail, 'a@b.com');
    clock.t += EMAIL_LINK_TTL_MS + 1;
    await assert.rejects(svc.verify('c1', token), (e: { code?: string }) => e.code === ErrorCode.AUTH_TOKEN_INVALID);
    await assert.rejects(svc.verify('c1', 'x'.repeat(43)), (e: { code?: string }) => e.code === ErrorCode.AUTH_TOKEN_INVALID);
  });
});

test('email link: the resend cooldown sends nothing but answers the same', async () => {
  await withDir(async (dir) => {
    const { svc, mail, clock } = emailRig(dir);
    const first = await svc.request('c1', 'a@b.com');
    const again = await svc.request('c1', 'a@b.com');
    assert.deepEqual(again, first);
    assert.equal(mail.sent.length, 1);
    clock.t += EMAIL_RESEND_MS + 1;
    await svc.request('c1', 'a@b.com');
    assert.equal(mail.sent.length, 2);
  });
});

test('email link: a bad address is refused, and an instance without mail says so', async () => {
  await withDir(async (dir) => {
    const { svc } = emailRig(dir);
    await assert.rejects(svc.request('c1', 'not-an-email'), (e: { code?: string }) => e.code === ErrorCode.INVALID_ARGUMENT);
    const none = emailRig(join(dir, 'n'), { noMail: true });
    assert.equal(none.svc.available, false);
    await assert.rejects(none.svc.request('c1', 'a@b.com'), (e: { code?: string }) => e.code === ErrorCode.PRECONDITION_FAILED);
  });
  assert.throws(() => normalizeEmail(42));
});

async function keyRig(dir: string) {
  const bindings = new FsIdentityBindingStore(join(dir, 'bind'));
  const challenges = new FsChallengeStore(join(dir, 'ch'));
  const done = completer();
  const svc = new SigningKeyService({ store: new FsSigningKeyStore(dir), bindings, challenges, completer: done, signInLimit: limiter() });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x as string, 'base64url');
  const signed = async (key = privateKey): Promise<{ challengeId: string; publicKey: string; signature: string }> => {
    const c = await challenges.create();
    const signature = sign(null, Buffer.from(signingMessage(c.challengeId, c.nonce)), key).toString('base64url');
    return { challengeId: c.challengeId, publicKey: raw.toString('base64url'), signature };
  };
  return { svc, done, bindings, raw, signed, challenges };
}

test('signing key: a registered key signs in as its principal, once per challenge', async () => {
  await withDir(async (dir) => {
    const { svc, done, raw, signed } = await keyRig(dir);
    const reg = await svc.register('usr_me', { publicKey: raw.toString('base64url'), label: 'Laptop' });
    assert.match(reg.fingerprint, /^[0-9a-f]{64}$/);
    const attempt = await signed();
    assert.deepEqual(await svc.signIn('c1', attempt), session);
    assert.deepEqual(done.logins[0], { issuer: SIGNING_KEY_ISSUER, subject: reg.fingerprint });
    await assert.rejects(svc.signIn('c1', attempt), (e: { code?: string }) => e.code === ErrorCode.AUTH_CHALLENGE_INVALID);
    assert.deepEqual((await svc.list('usr_me')).map((k) => k.fingerprint), [reg.fingerprint]);
  });
});

test('signing key: wrong signer, unregistered and revoked keys all get one generic refusal', async () => {
  await withDir(async (dir) => {
    const { svc, raw, signed } = await keyRig(dir);
    const generic = (e: { code?: string }): boolean => e.code === ErrorCode.AUTH_TOKEN_INVALID;
    await assert.rejects(svc.signIn('c1', await signed()), generic); // not registered
    const reg = await svc.register('usr_me', { publicKey: raw.toString('base64url') });
    const other = generateKeyPairSync('ed25519').privateKey;
    await assert.rejects(svc.signIn('c1', await signed(other)), generic); // signed by someone else
    await svc.revoke('usr_me', reg.fingerprint);
    await assert.rejects(svc.signIn('c1', await signed()), generic); // revoked
    await assert.rejects(svc.revoke('usr_other', reg.fingerprint), (e: { code?: string }) => e.code === ErrorCode.NOT_FOUND);
  });
});

test('signing key: a key already registered cannot be taken over by another account', async () => {
  await withDir(async (dir) => {
    const { svc, raw } = await keyRig(dir);
    await svc.register('usr_me', { publicKey: raw.toString('base64url') });
    await assert.rejects(svc.register('usr_thief', { publicKey: raw.toString('base64url') }), (e: { code?: string }) => e.code === ErrorCode.ALREADY_EXISTS);
  });
});

test('sso: the address domain picks the connection, and bad entries are refused', async () => {
  await withDir(async (dir) => {
    const good = {
      id: 'acme', domains: ['Acme.com'], issuer: 'https://idp.acme.com', clientId: 'c', clientSecretEnv: 'ACME_SECRET',
      authorizationEndpoint: 'https://idp.acme.com/a', tokenEndpoint: 'https://idp.acme.com/t',
    };
    await writeFile(join(dir, SSO_FILE), JSON.stringify({ connections: [good, { ...good, id: 'Bad Id' }] }));
    const reg = new SsoRegistry(dir);
    assert.equal((await reg.forEmail('p@acme.com'))?.id, 'acme');
    assert.equal(await reg.forEmail('p@other.com'), undefined);
    assert.equal((await reg.list()).length, 1);
  });
  assert.throws(() => checkConnection({ id: 'x', domains: ['a.com'], clientSecretEnv: 'XO_SECRET' }));
});
