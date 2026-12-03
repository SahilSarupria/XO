import { createHash, createPublicKey, verify } from 'node:crypto';
import { readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthError, ErrorCode, XoError } from '@xo/errors';
import type { IdentityBindingStore } from '../oidc/binding-store.interface.js';
import type { FsChallengeStore } from '../session/challenge-store.js';
import { ensureDir, isErrno, readJson, writeJsonAtomic } from '../session/fs-util.js';
import type { RateLimiter } from '../session/rate-limiter.js';
import type { SessionResponse } from '../session/service.js';
import type { LoginCompleter } from './types.js';

/**
 * Sign in with an Ed25519 signing key. The person proves they hold the private key by signing a one-time challenge; the private
 * key never leaves their device and nothing but the signature and the PUBLIC key is sent.
 *
 *   message   = UTF-8 `xo-signin-v1:<challengeId>:<nonce>`   (the challenge is the existing login challenge: single use, 5 minutes)
 *   publicKey = the raw 32 bytes, base64url
 *   signature = the 64 bytes, base64url
 *
 * A key signs in as the principal that REGISTERED it: registering writes a binding `(xo:signing-key, fingerprint) -> identity`, so
 * revoking a key (or its binding) ends its sessions at once, like every other method. Unknown key, revoked key and wrong
 * signature are one indistinguishable answer.
 */
export const SIGNING_KEY_ISSUER = 'xo:signing-key';
export const MAX_KEYS_PER_IDENTITY = 10;
const RAW_KEY_BYTES = 32;
const SIG_BYTES = 64;

export interface SigningKeyRecord {
  readonly fingerprint: string;
  /** Raw 32-byte public key, base64url. */
  readonly publicKey: string;
  readonly label: string;
  readonly identityId: string;
  readonly createdAt: string;
  readonly revokedAt?: string;
}

export function signingMessage(challengeId: string, nonce: string): string {
  return `xo-signin-v1:${challengeId}:${nonce}`;
}

/** Accepts the raw key (base64url) or an SPKI PEM; returns the raw bytes, or throws INVALID_ARGUMENT. */
export function parsePublicKey(input: { publicKey?: unknown; publicKeyPem?: unknown }): Buffer {
  const bad = (): XoError => new XoError(ErrorCode.INVALID_ARGUMENT, 'the public key must be an Ed25519 key (raw base64url or an SPKI PEM)');
  try {
    if (typeof input.publicKeyPem === 'string' && input.publicKeyPem.length <= 4096) {
      const jwk = createPublicKey(input.publicKeyPem).export({ format: 'jwk' });
      if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') throw bad();
      return decodeRaw(jwk.x);
    }
    if (typeof input.publicKey === 'string') return decodeRaw(input.publicKey);
  } catch (cause) {
    if (cause instanceof XoError) throw cause;
  }
  throw bad();
}

function decodeRaw(b64: string): Buffer {
  if (!/^[A-Za-z0-9_-]{43}$/.test(b64)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the public key must be 32 bytes, base64url');
  const raw = Buffer.from(b64, 'base64url');
  if (raw.length !== RAW_KEY_BYTES) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the public key must be 32 bytes, base64url');
  return raw;
}

export const fingerprintOf = (raw: Buffer): string => createHash('sha256').update(raw).digest('hex');

export class FsSigningKeyStore {
  private readonly dir: string;
  constructor(rootDir: string) {
    this.dir = join(rootDir, 'signing-keys');
  }
  async get(fingerprint: string): Promise<SigningKeyRecord | undefined> {
    if (!/^[0-9a-f]{64}$/.test(fingerprint)) return undefined;
    const r = await readJson<SigningKeyRecord>(join(this.dir, `${fingerprint}.json`)).catch(() => undefined);
    return r !== undefined && r.fingerprint === fingerprint && typeof r.publicKey === 'string' ? r : undefined;
  }
  async put(r: SigningKeyRecord): Promise<void> {
    await ensureDir(this.dir);
    await writeJsonAtomic(this.dir, `${r.fingerprint}.json`, r);
  }
  async list(): Promise<readonly SigningKeyRecord[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch (cause) {
      if (isErrno(cause, 'ENOENT')) return [];
      throw cause;
    }
    const out: SigningKeyRecord[] = [];
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const r = await this.get(n.slice(0, -5));
      if (r !== undefined) out.push(r);
    }
    return out;
  }
  async remove(fingerprint: string): Promise<void> {
    await unlink(join(this.dir, `${fingerprint}.json`)).catch(() => undefined);
  }
}

export interface SigningKeyDeps {
  readonly store: FsSigningKeyStore;
  readonly bindings: IdentityBindingStore;
  readonly challenges: FsChallengeStore;
  readonly completer: LoginCompleter;
  readonly signInLimit: RateLimiter;
  readonly now?: () => number;
}

const generic = (): AuthError => new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this signing key was not accepted');

export class SigningKeyService {
  constructor(private readonly deps: SigningKeyDeps) {}

  async signIn(clientKey: string, input: { challengeId: unknown; publicKey: unknown; signature: unknown }): Promise<SessionResponse> {
    if (!this.deps.signInLimit.allow(clientKey)) throw new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');
    if (typeof input.challengeId !== 'string' || typeof input.publicKey !== 'string' || typeof input.signature !== 'string')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"challengeId", "publicKey" and "signature" must be strings');
    // Spent first, whatever follows: a challenge signs in at most once.
    const challenge = await this.deps.challenges.consume(input.challengeId);
    if (challenge === undefined) throw new AuthError(ErrorCode.AUTH_CHALLENGE_INVALID, 'the sign-in attempt is invalid or has expired; start again');

    let raw: Buffer;
    let sig: Buffer;
    try {
      raw = decodeRaw(input.publicKey);
      if (!/^[A-Za-z0-9_-]{86}$/.test(input.signature)) throw generic();
      sig = Buffer.from(input.signature, 'base64url');
      if (sig.length !== SIG_BYTES) throw generic();
    } catch {
      throw generic();
    }
    const fingerprint = fingerprintOf(raw);
    const record = await this.deps.store.get(fingerprint);
    let ok = false;
    try {
      const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
      ok = verify(null, Buffer.from(signingMessage(input.challengeId, challenge.nonce), 'utf8'), key, sig);
    } catch {
      ok = false;
    }
    if (!ok || record === undefined || record.revokedAt !== undefined || record.publicKey !== raw.toString('base64url')) throw generic();
    return this.deps.completer.completeLogin({ issuer: SIGNING_KEY_ISSUER, subject: fingerprint }, { provision: false });
  }

  async register(identityId: string, input: { publicKey?: unknown; publicKeyPem?: unknown; label?: unknown }): Promise<Pick<SigningKeyRecord, 'fingerprint' | 'label' | 'createdAt'>> {
    const raw = parsePublicKey(input);
    const label = typeof input.label === 'string' ? input.label.trim().slice(0, 80) : '';
    const mine = (await this.deps.store.list()).filter((k) => k.identityId === identityId && k.revokedAt === undefined);
    if (mine.length >= MAX_KEYS_PER_IDENTITY) throw new XoError(ErrorCode.PRECONDITION_FAILED, `at most ${MAX_KEYS_PER_IDENTITY} signing keys per account`);
    const fingerprint = fingerprintOf(raw);
    const createdAt = new Date((this.deps.now ?? ((): number => Date.now()))()).toISOString();
    // The binding first and create-only: a key already bound (to anyone, revoked or not) is never taken over.
    const made = await this.deps.bindings.createIfAbsent({
      bindingId: createHash('sha256').update(JSON.stringify([SIGNING_KEY_ISSUER, fingerprint])).digest('hex'),
      issuer: SIGNING_KEY_ISSUER,
      subject: fingerprint,
      identityId,
      principalKind: 'human',
      createdAt,
    });
    if (!made.ok) {
      if (made.error.code === ErrorCode.ALREADY_EXISTS) throw new XoError(ErrorCode.ALREADY_EXISTS, 'this signing key is already registered');
      throw made.error;
    }
    await this.deps.store.put({ fingerprint, publicKey: raw.toString('base64url'), label, identityId, createdAt });
    return { fingerprint, label, createdAt };
  }

  async list(identityId: string): Promise<readonly Pick<SigningKeyRecord, 'fingerprint' | 'label' | 'createdAt'>[]> {
    return (await this.deps.store.list())
      .filter((k) => k.identityId === identityId && k.revokedAt === undefined)
      .map(({ fingerprint, label, createdAt }) => ({ fingerprint, label, createdAt }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Revokes the binding (ending the key's sessions at their next request) and marks the key revoked. Own keys only. */
  async revoke(identityId: string, fingerprint: string): Promise<void> {
    const record = await this.deps.store.get(fingerprint);
    if (record === undefined || record.identityId !== identityId || record.revokedAt !== undefined)
      throw new XoError(ErrorCode.NOT_FOUND, 'no such signing key');
    const r = await this.deps.bindings.revoke(SIGNING_KEY_ISSUER, fingerprint);
    if (!r.ok) throw r.error;
    await this.deps.store.put({ ...record, revokedAt: new Date((this.deps.now ?? ((): number => Date.now()))()).toISOString() });
  }
}
