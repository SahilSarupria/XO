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
 *
 * L6: the keys of the catalogues' trust lists this workspace relies on (`trust-anchors.ts`) count too, while each list is fresh. A key
 * a catalogue revoked as `retired` still verifies what was installed here before its revocation; any other revoked key verifies
 * nothing. Each verified signature says whose list (or this workspace's own) its key came from.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluatePackageTrust, normalizeEd25519PublicKey, PackageTrustPolicy } from '@xo/package-sdk';
import type { XoManifest } from '@xo/types';
import { ErrorCode, XoError } from '@xo/errors';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { isStale, readAnchors } from './trust-anchors.js';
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

/** L6: a key as this workspace uses it: its own, or from a catalogue's trust list it relies on. */
export interface EffectiveSigningKey extends SigningKey {
  /** Where the key comes from: this workspace's own registry, or the trust lists that vouch for it. */
  readonly sources: readonly string[];
  /** A revocation's reason, when a catalogue gave one (this workspace's own revocations stop everything: `compromised`). */
  readonly revocationReason?: 'retired' | 'compromised';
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

/**
 * L6: this workspace's own keys and the keys of every fresh trust list it relies on, merged by key: a key revoked anywhere is revoked
 * (compromised, if anyone says so), and in force from the latest of its starts.
 */
export async function effectiveSigningKeys(w: WorkspaceRecord, dc: WorkspaceDataConfig, now = Date.now()): Promise<EffectiveSigningKey[]> {
  const out = new Map<string, EffectiveSigningKey>();
  const merge = (k: EffectiveSigningKey) => {
    const was = out.get(k.keyId);
    if (was === undefined) return void out.set(k.keyId, k);
    if (was.signerDid !== k.signerDid) {
      // two lists name the same key for different signers: it is trusted for neither
      out.set(k.keyId, {
        ...was,
        status: 'revoked',
        revokedAt: new Date(0).toISOString(),
        revocationReason: 'compromised',
        sources: [...was.sources, ...k.sources],
      });
      return;
    }
    const revoked = was.status === 'revoked' || k.status === 'revoked';
    const reason: EffectiveSigningKey['revocationReason'] =
      was.revocationReason === 'compromised' || k.revocationReason === 'compromised'
        ? 'compromised'
        : (was.revocationReason ?? k.revocationReason);
    const revokedAt = [was.revokedAt, k.revokedAt].filter((x): x is string => x !== undefined).sort()[0];
    out.set(k.keyId, {
      ...was,
      status: revoked ? 'revoked' : 'active',
      notBefore: [was.notBefore, k.notBefore].sort()[1]!,
      ...(revokedAt !== undefined ? { revokedAt } : {}),
      ...(revoked ? { revocationReason: reason ?? 'compromised' } : {}),
      sources: [...was.sources, ...k.sources],
    });
  };
  for (const k of await listSigningKeys(w, dc))
    merge({ ...k, sources: ['this workspace'], ...(k.status === 'revoked' ? { revocationReason: 'compromised' as const } : {}) });
  for (const a of await readAnchors(w, dc)) {
    if (isStale(a, now)) continue;
    for (const k of a.signers)
      merge({
        keyId: k.keyId,
        signerDid: k.signerDid,
        publicKeyPem: k.publicKeyPem,
        addedBy: `trust list of ${a.catalogue.name}`,
        addedAt: k.addedAt,
        notBefore: k.notBefore,
        status: k.status,
        ...(k.revokedAt !== undefined ? { revokedAt: k.revokedAt } : {}),
        ...(k.status === 'revoked' ? { revocationReason: k.revocation?.reason ?? 'compromised' } : {}),
        sources: [`${a.catalogue.name}’s trust list`],
      });
  }
  return [...out.values()];
}

export interface SigningVerdict {
  readonly acceptable: boolean;
  readonly author?: string;
  readonly reviewer?: string;
  readonly reasons: readonly string[];
  /** L6 (§7.2): each verified signature, and whose keys verified it. */
  readonly verifiedUnder?: readonly {
    readonly role: string;
    readonly signerDid: string;
    readonly keyId: string;
    readonly under: readonly string[];
  }[];
}

/**
 * Whether a manifest carries an author's and a different reviewer's verified signatures under this workspace's keys, now. `arrivedAt`
 * (L6): when the package was installed here; a key retired after it still verifies it (§7.5).
 */
export function authorAndReviewer(
  manifest: XoManifest,
  keys: readonly (SigningKey | EffectiveSigningKey)[],
  now = new Date(),
  arrivedAt?: Date,
): SigningVerdict {
  const stillGood = (k: SigningKey | EffectiveSigningKey) =>
    k.status === 'revoked' &&
    'revocationReason' in k &&
    k.revocationReason === 'retired' &&
    arrivedAt !== undefined &&
    k.revokedAt !== undefined &&
    arrivedAt.getTime() < Date.parse(k.revokedAt);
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
      status: stillGood(k) ? ('active' as const) : k.status,
      notBefore: k.notBefore,
      ...(k.revokedAt !== undefined && !stillGood(k) ? { revokedAt: k.revokedAt } : {}),
    })),
  });
  if (!policy.ok) return { acceptable: false, reasons: [policy.error.message] };
  const v = evaluatePackageTrust(manifest, policy.value, now);
  const revokedFor = (did: string | undefined): EffectiveSigningKey | undefined => {
    const k = keys.find((x) => x.signerDid === did && x.status === 'revoked' && !stillGood(x));
    return k !== undefined && 'sources' in k ? k : undefined;
  };
  const reasons = v.failures.map((f) => {
    if (f.code === 'KEY_NOT_VALID_NOW') return `${f.message} (a rotated key is in force only after its delay)`;
    const k = f.code === 'KEY_REVOKED' ? revokedFor(f.signerDid) : undefined;
    if (k !== undefined) return `${f.message} (revoked as ${k.revocationReason ?? 'compromised'}, by ${k.sources.join(' and ')})`;
    return f.message;
  });
  const author = v.signers.find((s) => s.role === 'creator')?.signerDid;
  const reviewers = v.signers.filter((s) => s.role === 'reviewer').map((s) => s.signerDid);
  const reviewer = reviewers.find((d) => d !== author);
  if (author !== undefined && reviewers.length > 0 && reviewer === undefined)
    reasons.push('the reviewer’s signature is the author’s own: a second person reviews an XO');
  const byId = new Map(keys.map((k) => [k.keyId, k] as const));
  return {
    acceptable: v.acceptable && reasons.length === 0,
    ...(author !== undefined ? { author } : {}),
    ...(reviewer !== undefined ? { reviewer } : {}),
    reasons,
    verifiedUnder: v.signers.map((sg) => {
      const k = byId.get(sg.keyId);
      return {
        role: sg.role,
        signerDid: sg.signerDid,
        keyId: sg.keyId,
        under: k !== undefined && 'sources' in k ? k.sources : ['this workspace'],
      };
    }),
  };
}
