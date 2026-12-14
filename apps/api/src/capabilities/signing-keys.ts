/**
 * X12 — author identity for signing XOs in an organisation (specification §8).
 *
 * The workspace keeps the public keys of the people who author and review XOs: an Ed25519 key per signer identity (a DID). A
 * signer's first key is in force at once; a further key (a rotation) only after a delay (`XO_SIGNING_KEY_DELAY_HOURS`, default 72),
 * so a key added from a taken-over account cannot be used straight away and the people watching the audit log have time to revoke
 * it. A revoked key is refused at once, for every package it signed. The older key stays in force until it is revoked.
 *
 * With the workspace's `trust.requireAuthorAndReviewer` on, an XO is installed and used only when its manifest carries a verified
 * `creator` signature by its author (`manifest.creatorDid`) and a verified `reviewer` signature by someone else, each by a key of
 * this registry in force now; any signature that does not verify refuses the package. A package signed by one person is refused.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluatePackageTrust, normalizeEd25519PublicKey, PackageTrustPolicy } from '@xo/package-sdk';
import type { XoManifest } from '@xo/types';
import { ErrorCode, XoError } from '@xo/errors';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface SigningKey {
  readonly keyId: string;
  readonly signerDid: string;
  readonly publicKeyPem: string;
  readonly addedBy: string;
  readonly addedAt: string;
  /** When it comes into force: at once for a signer's first key; after the rotation delay for any later one. */
  readonly notBefore: string;
  readonly status: 'active' | 'revoked';
  readonly revokedAt?: string;
  readonly revokedBy?: string;
  readonly comment?: string;
}

const DID = /^[A-Za-z0-9][A-Za-z0-9._:%@-]{0,255}$/;
const fileOf = (w: WorkspaceRecord, dc: WorkspaceDataConfig) => join(dc.dataRootDir, w.workspaceId, 'trust', 'signing-keys.json');

export const rotationDelayHours = (env: Readonly<Record<string, string | undefined>>): number => {
  const n = Number(env['XO_SIGNING_KEY_DELAY_HOURS'] ?? 72);
  return Number.isFinite(n) && n >= 0 && n <= 24 * 90 ? n : 72;
};

export async function listSigningKeys(w: WorkspaceRecord, dc: WorkspaceDataConfig): Promise<SigningKey[]> {
  return readFile(fileOf(w, dc), 'utf8')
    .then((t) => JSON.parse(t) as SigningKey[])
    .catch(() => []);
}

async function save(w: WorkspaceRecord, dc: WorkspaceDataConfig, keys: readonly SigningKey[]): Promise<void> {
  const f = fileOf(w, dc);
  await mkdir(join(f, '..'), { recursive: true });
  const tmp = `${f}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(keys));
  await rename(tmp, f);
}

const locks = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  locks.set(key, run);
  return run;
}

export async function registerSigningKey(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  input: { readonly signerDid: string; readonly publicKeyPem: unknown; readonly comment?: string },
  by: string,
  delayHours: number,
  now = new Date(),
): Promise<SigningKey> {
  if (!DID.test(input.signerDid)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"signerDid" is an identity such as did:xo:…');
  const norm = normalizeEd25519PublicKey(input.publicKeyPem);
  if (!norm.ok) throw new XoError(ErrorCode.INVALID_ARGUMENT, norm.error.message);
  return serial(w.workspaceId, async () => {
    const keys = await listSigningKeys(w, dc);
    if (keys.some((k) => k.keyId === norm.value.keyId))
      throw new XoError(ErrorCode.ALREADY_EXISTS, 'this key is already registered (a key is registered once, for one signer)');
    const rotating = keys.some((k) => k.signerDid === input.signerDid && k.status === 'active');
    const key: SigningKey = {
      keyId: norm.value.keyId,
      signerDid: input.signerDid,
      publicKeyPem: norm.value.publicKeyPem,
      addedBy: by,
      addedAt: now.toISOString(),
      notBefore: new Date(now.getTime() + (rotating ? delayHours * 3_600_000 : 0)).toISOString(),
      status: 'active',
      ...(input.comment !== undefined ? { comment: input.comment.slice(0, 200) } : {}),
    };
    await save(w, dc, [...keys, key]);
    return key;
  });
}

export async function revokeSigningKey(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  keyId: string,
  by: string,
  now = new Date(),
): Promise<SigningKey | undefined> {
  return serial(w.workspaceId, async () => {
    const keys = await listSigningKeys(w, dc);
    const k = keys.find((x) => x.keyId === keyId);
    if (k === undefined) return undefined;
    if (k.status === 'revoked') return k;
    const revoked: SigningKey = { ...k, status: 'revoked', revokedAt: now.toISOString(), revokedBy: by };
    await save(
      w,
      dc,
      keys.map((x) => (x.keyId === keyId ? revoked : x)),
    );
    return revoked;
  });
}

export interface SigningVerdict {
  readonly acceptable: boolean;
  readonly author?: string;
  readonly reviewer?: string;
  readonly reasons: readonly string[];
}

/** Whether a manifest carries an author's and a different reviewer's verified signatures under this workspace's keys, now. */
export function authorAndReviewer(manifest: XoManifest, keys: readonly SigningKey[], now = new Date()): SigningVerdict {
  const policy = PackageTrustPolicy.create({
    mode: 'enforce',
    requireSignature: true,
    requiredRoles: ['creator', 'reviewer'],
    bindPublisher: true,
    keys: keys.map((k) => ({
      keyId: k.keyId,
      signerDid: k.signerDid,
      publicKeyPem: k.publicKeyPem,
      algorithm: 'ed25519' as const,
      status: k.status,
      notBefore: k.notBefore,
      ...(k.revokedAt !== undefined ? { revokedAt: k.revokedAt } : {}),
    })),
  });
  if (!policy.ok) return { acceptable: false, reasons: [policy.error.message] };
  const v = evaluatePackageTrust(manifest, policy.value, now);
  const reasons = v.failures.map((f) =>
    f.code === 'KEY_NOT_VALID_NOW' ? `${f.message} (a rotated key is in force only after its delay)` : f.message,
  );
  const author = v.signers.find((s) => s.role === 'creator')?.signerDid;
  const reviewers = v.signers.filter((s) => s.role === 'reviewer').map((s) => s.signerDid);
  const reviewer = reviewers.find((d) => d !== author);
  if (author !== undefined && reviewers.length > 0 && reviewer === undefined)
    reasons.push('the reviewer’s signature is the author’s own: a second person reviews an XO');
  return {
    acceptable: v.acceptable && reasons.length === 0,
    ...(author !== undefined ? { author } : {}),
    ...(reviewer !== undefined ? { reviewer } : {}),
    reasons,
  };
}
