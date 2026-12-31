/**
 * L6 (XO_PROTOCOL §7.2–7.5) — a catalogue's trust list: the signers it vouches for, so that a publisher verified by one installation
 * is recognised by every other that trusts the catalogue.
 *
 * - The catalogue's owners vouch for a signer's Ed25519 key (a DID and its key). A signer's first key is in force at once; a further
 *   key (a rotation) only after `XO_SIGNING_KEY_DELAY_HOURS` (default 72), so a key added from a taken-over account cannot be used
 *   straight away (SPECIFICATION §8, key compromise recovery).
 * - A key is revoked as `retired` (the signer stopped using it: what it signed before stays valid) or `compromised` (someone else may
 *   hold it: everything it signed stops being trusted, wherever it was installed).
 * - The list is published as a DSSE envelope signed with the instance's key, numbered (`sequence` grows with every change, so an
 *   older list replayed is refused) and with how long a reader may rely on it before reading it again (`maxAgeHours`, §7.5's
 *   bounded interval).
 */
import { randomBytes, createPrivateKey, sign as edSign } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { normalizeEd25519PublicKey } from '@xo/package-sdk';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { pae, type DsseEnvelope } from '../compilations/attestation.js';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { orgDir } from '../organizations/organization.js';

export const TRUST_LIST_PAYLOAD_TYPE = 'application/vnd.xo.trust-list+json';
export const TRUST_LIST_TYPE = 'https://xo.dev/trust-lists/v1';
export const MAX_SIGNERS = 1000;

export type RevocationReason = 'retired' | 'compromised';

export interface VouchedSigner {
  readonly keyId: string;
  readonly signerDid: string;
  readonly publicKeyPem: string;
  readonly addedAt: string;
  /** When it comes into force: at once for a signer's first key, after the rotation delay for a later one. */
  readonly notBefore: string;
  readonly status: 'active' | 'revoked';
  readonly revokedAt?: string;
  readonly revocation?: { readonly reason: RevocationReason; readonly comment?: string };
  readonly comment?: string;
}

export interface TrustListStatement {
  readonly _type: typeof TRUST_LIST_TYPE;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly sequence: number;
  readonly issuedAt: string;
  readonly maxAgeHours: number;
  readonly signers: readonly VouchedSigner[];
  /**
   * Every public key this instance has signed with (its keyring), inside what is signed: a reader that pinned one of them accepts a
   * later list signed by another only because a list it already trusts named it.
   */
  readonly instanceKeys: readonly { readonly keyId: string; readonly publicKeyPem: string }[];
}

interface State {
  readonly sequence: number;
  readonly maxAgeHours: number;
  readonly signers: readonly (VouchedSigner & { readonly addedBy: string; readonly revokedBy?: string })[];
}

const DID = /^[A-Za-z0-9][A-Za-z0-9._:%@-]{0,255}$/;
const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}

export class CatalogueTrust {
  private readonly file: string;

  constructor(
    dataRootDir: string,
    private readonly catalogue: { readonly id: string; readonly name: string },
  ) {
    this.file = join(orgDir(dataRootDir, catalogue.id), 'registry-hosting', 'trust.json');
  }

  async state(): Promise<State> {
    try {
      const s = JSON.parse(await readFile(this.file, 'utf8')) as Partial<State>;
      return {
        sequence: Number.isInteger(s.sequence) ? (s.sequence as number) : 0,
        maxAgeHours: Number.isInteger(s.maxAgeHours) ? (s.maxAgeHours as number) : 24,
        signers: Array.isArray(s.signers) ? s.signers : [],
      };
    } catch {
      return { sequence: 0, maxAgeHours: 24, signers: [] };
    }
  }

  private change<T>(f: (s: State) => { state: Omit<State, 'sequence'>; result: T }): Promise<T> {
    return serial(this.file, async () => {
      const s = await this.state();
      const { state, result } = f(s);
      await mkdir(join(this.file, '..'), { recursive: true });
      const tmp = `${this.file}.${randomBytes(4).toString('hex')}`;
      // every change is a new list
      await writeFile(tmp, JSON.stringify({ ...state, sequence: s.sequence + 1 }), { mode: 0o600 });
      await rename(tmp, this.file);
      return result;
    });
  }

  async vouch(
    input: { readonly signerDid: unknown; readonly publicKeyPem: unknown; readonly comment?: unknown },
    by: string,
    delayHours: number,
    now = new Date(),
  ): Promise<VouchedSigner> {
    const did = typeof input.signerDid === 'string' ? input.signerDid.trim() : '';
    if (!DID.test(did)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"signerDid" is an identity such as did:xo:…');
    const norm = normalizeEd25519PublicKey(input.publicKeyPem);
    if (!norm.ok) throw new XoError(ErrorCode.INVALID_ARGUMENT, norm.error.message);
    const comment = typeof input.comment === 'string' && input.comment.trim() !== '' ? input.comment.trim().slice(0, 200) : undefined;
    return this.change((s) => {
      if (s.signers.length >= MAX_SIGNERS)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `a trust list holds at most ${MAX_SIGNERS} keys`);
      if (s.signers.some((k) => k.keyId === norm.value.keyId))
        throw new XoError(ErrorCode.ALREADY_EXISTS, 'this key is already on the list (a key is vouched for once, for one signer)');
      const rotating = s.signers.some((k) => k.signerDid === did && k.status === 'active');
      const signer = {
        keyId: norm.value.keyId,
        signerDid: did,
        publicKeyPem: norm.value.publicKeyPem,
        addedAt: now.toISOString(),
        addedBy: by,
        notBefore: new Date(now.getTime() + (rotating ? delayHours * 3_600_000 : 0)).toISOString(),
        status: 'active' as const,
        ...(comment !== undefined ? { comment } : {}),
      };
      const { addedBy: _a, ...view } = signer;
      return { state: { ...s, signers: [...s.signers, signer] }, result: view };
    });
  }

  async revoke(keyId: string, reason: unknown, comment: unknown, by: string, now = new Date()): Promise<VouchedSigner> {
    if (reason !== 'retired' && reason !== 'compromised')
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        '"reason" is "retired" (what it signed before stays valid) or "compromised" (nothing it signed is trusted)',
      );
    const why: RevocationReason = reason;
    const note = typeof comment === 'string' && comment.trim() !== '' ? comment.trim().slice(0, 300) : undefined;
    return this.change((s) => {
      const k = s.signers.find((x) => x.keyId === keyId);
      if (k === undefined) throw new NotFoundError(`signing key "${keyId}"`);
      // a retired key may still be found compromised later; nothing else changes a revocation
      if (k.status === 'revoked' && !(k.revocation?.reason === 'retired' && why === 'compromised')) return { state: s, result: strip(k) };
      const revoked = {
        ...k,
        status: 'revoked' as const,
        revokedAt: k.revokedAt ?? now.toISOString(),
        revokedBy: by,
        revocation: { reason: why, ...(note !== undefined ? { comment: note } : {}) },
      };
      return { state: { ...s, signers: s.signers.map((x) => (x.keyId === keyId ? revoked : x)) }, result: strip(revoked) };
    });
  }

  async setMaxAge(hours: number): Promise<void> {
    if (!Number.isInteger(hours) || hours < 1 || hours > 24 * 30)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"maxAgeHours" is how long readers may rely on the list, 1 to 720 hours');
    await this.change((s) => ({ state: { ...s, maxAgeHours: hours }, result: undefined }));
  }

  async list(): Promise<{ readonly sequence: number; readonly maxAgeHours: number; readonly signers: readonly VouchedSigner[] }> {
    const s = await this.state();
    return { sequence: s.sequence, maxAgeHours: s.maxAgeHours, signers: s.signers.map(strip) };
  }

  /** The list as published: signed with the instance's key, naming every key the instance has signed with. */
  async signed(key: ApprovalSigningKey, instanceKeys: ReadonlyMap<string, string>): Promise<DsseEnvelope> {
    const s = await this.state();
    const statement: TrustListStatement = {
      _type: TRUST_LIST_TYPE,
      catalogue: this.catalogue,
      sequence: s.sequence,
      issuedAt: new Date().toISOString(),
      maxAgeHours: s.maxAgeHours,
      signers: s.signers.map(strip),
      instanceKeys: [...instanceKeys].map(([keyId, publicKeyPem]) => ({ keyId, publicKeyPem })),
    };
    const body = Buffer.from(JSON.stringify(statement), 'utf8');
    return {
      payloadType: TRUST_LIST_PAYLOAD_TYPE,
      payload: body.toString('base64'),
      signatures: [
        { keyid: key.keyId, sig: edSign(null, pae(TRUST_LIST_PAYLOAD_TYPE, body), createPrivateKey(key.privateKeyPem)).toString('base64') },
      ],
    };
  }
}

const strip = (k: VouchedSigner & { readonly addedBy?: string; readonly revokedBy?: string }): VouchedSigner => {
  const { addedBy: _a, revokedBy: _r, ...v } = k;
  return v;
};
