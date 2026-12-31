/**
 * M10 — a catalogue's partner channel: consultants and professional firms author XOs (X1) and resell them through the catalogue (X4)
 * under a signed agreement, paid by its licences and royalties (X5).
 *
 * - **Offer.** The catalogue's owners offer a firm an agreement: the catalogue's commission on each sale of the partner's XOs (basis
 *   points of what is left after the instance's platform fee), the namespace the partner publishes in (a name prefix, so a partner can
 *   never publish over anyone else's XOs), and its term. The instance signs it; the firm gets the agreement's id and a one-time code.
 * - **Acceptance.** The firm's own XO server checks the catalogue's signature against the keys the catalogue publishes, countersigns the
 *   same bytes with its own key, and sends its signature. The catalogue checks it. The agreement is now signed by both parties (one
 *   DSSE envelope, two signatures), and the catalogue issues the partner's publish token, shown once.
 * - **In force.** With that token the partner publishes XOs in its namespace and sets their licences and royalty splits; it sees its
 *   own XOs, their sales, and what its contributors are owed. Each sale of a partner XO credits the catalogue its commission, as the
 *   agreement stood when the order was made.
 * - **Ending.** The owners end an agreement (or it reaches its end date): the partner's token stops, and its XOs are no longer sold.
 *   Licences already sold stay in force, and everything stays on the record.
 */
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign as edSign,
  timingSafeEqual,
  verify as edVerify,
} from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { pae, type DsseEnvelope } from '../compilations/attestation.js';
import { keyIdOfPem } from '../library/score-reports.js';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { orgDir } from '../organizations/organization.js';

export const AGREEMENT_PAYLOAD_TYPE = 'application/vnd.xo.partner-agreement+json';
export const AGREEMENT_TYPE = 'https://xo.dev/partner-agreements/v1';
export const MAX_PARTNERS = 200;

export interface AgreementTerms {
  /** The catalogue's share of each sale of the partner's XOs, after the platform fee, in basis points. */
  readonly commissionBps: number;
  /** The partner publishes only XOs whose names start with this. */
  readonly namespace: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

export interface AgreementStatement {
  readonly _type: typeof AGREEMENT_TYPE;
  readonly agreementId: string;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly partner: { readonly name: string };
  readonly terms: AgreementTerms;
  /** What the partner may do under it, in words both parties read. */
  readonly grants: readonly string[];
  readonly issuedAt: string;
}

export type AgreementState = 'offered' | 'in_force' | 'ended';

interface StoredAgreement {
  readonly agreementId: string;
  readonly partner: { readonly name: string };
  readonly terms: AgreementTerms;
  readonly envelope: DsseEnvelope;
  readonly codeHash: string;
  readonly state: AgreementState;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly partnerKey?: { readonly keyId: string; readonly publicKeyPem: string; readonly signedBy: string; readonly at: string };
  readonly tokenId?: string;
  readonly endedAt?: string;
  readonly endedBy?: string;
  readonly reason?: string;
}

export type AgreementView = Omit<StoredAgreement, 'codeHash'> & { readonly state: AgreementState };

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const NAMESPACE = /^[a-z0-9][a-z0-9._-]{1,40}$/;
const NAME = /^[\p{L}\p{N} .,&_'’()-]{1,120}$/u;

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

/** The bytes both parties sign. */
export function agreementBytes(envelope: DsseEnvelope): Buffer {
  return pae(AGREEMENT_PAYLOAD_TYPE, Buffer.from(envelope.payload, 'base64'));
}

export function readAgreement(envelope: DsseEnvelope): AgreementStatement {
  return JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8')) as AgreementStatement;
}

/** Signs an agreement's bytes as one party: what the partner's server does when it accepts. */
export function countersign(envelope: DsseEnvelope, key: ApprovalSigningKey): { readonly keyid: string; readonly sig: string } {
  return { keyid: key.keyId, sig: edSign(null, agreementBytes(envelope), createPrivateKey(key.privateKeyPem)).toString('base64') };
}

/** Whether `keyid`'s public key signed the envelope's bytes. */
export function signedBy(envelope: DsseEnvelope, publicKeyPem: string): boolean {
  const keyId = keyIdOfPem(publicKeyPem);
  return envelope.signatures.some((s) => {
    if (s.keyid !== keyId) return false;
    try {
      return edVerify(null, agreementBytes(envelope), createPublicKey(publicKeyPem), Buffer.from(s.sig, 'base64'));
    } catch {
      return false;
    }
  });
}

export function parseTerms(b: Record<string, unknown>, now = new Date()): { readonly partner: string; readonly terms: AgreementTerms } {
  const partner = typeof b['partner'] === 'string' ? b['partner'].trim() : '';
  if (!NAME.test(partner)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"partner" names the firm, in at most 120 characters');
  const c = b['commissionBps'];
  if (!Number.isInteger(c) || (c as number) < 0 || (c as number) > 9000)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"commissionBps" is the catalogue’s share of each sale, 0 to 9000 basis points');
  const namespace = typeof b['namespace'] === 'string' ? b['namespace'].trim().toLowerCase() : '';
  if (!NAMESPACE.test(namespace) || !/[-._]$/.test(namespace))
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      '"namespace" is the name prefix the partner publishes under, ending in "-", "." or "_" (e.g. "lex-")',
    );
  const months = b['months'];
  if (!Number.isInteger(months) || (months as number) < 1 || (months as number) > 60)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"months" is how long the agreement runs, 1 to 60');
  const ends = new Date(now);
  ends.setUTCMonth(ends.getUTCMonth() + (months as number));
  return { partner, terms: { commissionBps: c as number, namespace, startsAt: now.toISOString(), endsAt: ends.toISOString() } };
}

export class CataloguePartners {
  private readonly file: string;

  constructor(
    dataRootDir: string,
    private readonly catalogue: { readonly id: string; readonly name: string },
  ) {
    this.file = join(orgDir(dataRootDir, catalogue.id), 'registry-hosting', 'partners.json');
  }

  private async all(): Promise<StoredAgreement[]> {
    try {
      const v = JSON.parse(await readFile(this.file, 'utf8')) as unknown;
      return Array.isArray(v) ? (v as StoredAgreement[]) : [];
    } catch {
      return [];
    }
  }
  private change<T>(f: (all: StoredAgreement[]) => { all: StoredAgreement[]; result: T }): Promise<T> {
    return serial(this.file, async () => {
      const { all, result } = f(await this.all());
      await mkdir(join(this.file, '..'), { recursive: true });
      const tmp = `${this.file}.${randomBytes(4).toString('hex')}`;
      await writeFile(tmp, JSON.stringify(all), { mode: 0o600 });
      await rename(tmp, this.file);
      return result;
    });
  }

  /** An agreement past its end date is ended. */
  private live(a: StoredAgreement, now = Date.now()): StoredAgreement {
    return a.state === 'in_force' && now > Date.parse(a.terms.endsAt)
      ? { ...a, state: 'ended', endedAt: a.terms.endsAt, endedBy: 'system', reason: 'the agreement reached its end date' }
      : a;
  }
  private view = (a: StoredAgreement): AgreementView => {
    const { codeHash: _c, ...rest } = this.live(a);
    return rest;
  };

  async list(): Promise<AgreementView[]> {
    return (await this.all()).map(this.view).reverse();
  }

  async get(agreementId: string): Promise<AgreementView> {
    const a = (await this.all()).find((x) => x.agreementId === agreementId);
    if (a === undefined) throw new NotFoundError(`partner agreement "${agreementId}"`);
    return this.view(a);
  }

  /** Offers a firm an agreement, signed by this instance. The code is returned once. */
  async offer(
    input: { readonly partner: string; readonly terms: AgreementTerms },
    key: ApprovalSigningKey,
    by: string,
  ): Promise<{ readonly agreement: AgreementView; readonly code: string }> {
    const agreementId = `pag_${randomBytes(8).toString('hex')}`;
    const statement: AgreementStatement = {
      _type: AGREEMENT_TYPE,
      agreementId,
      catalogue: this.catalogue,
      partner: { name: input.partner },
      terms: input.terms,
      grants: [
        `publish XOs whose names start with "${input.terms.namespace}" in the catalogue ${this.catalogue.name}`,
        'set the license, price and royalty split of those XOs, and resell them through the catalogue',
        `the catalogue keeps ${(input.terms.commissionBps / 100).toLocaleString('en', { maximumFractionDigits: 2 })}% of each sale of them, after the platform's fee`,
        `from ${input.terms.startsAt.slice(0, 10)} to ${input.terms.endsAt.slice(0, 10)}, unless either party ends it sooner`,
      ],
      issuedAt: new Date().toISOString(),
    };
    const body = Buffer.from(JSON.stringify(statement), 'utf8');
    const envelope: DsseEnvelope = { payloadType: AGREEMENT_PAYLOAD_TYPE, payload: body.toString('base64'), signatures: [] };
    const signed: DsseEnvelope = { ...envelope, signatures: [countersign(envelope, key)] };
    const code = `xopa_${randomBytes(24).toString('base64url')}`;
    const stored: StoredAgreement = {
      agreementId,
      partner: { name: input.partner },
      terms: input.terms,
      envelope: signed,
      codeHash: sha(code),
      state: 'offered',
      createdBy: by,
      createdAt: statement.issuedAt,
    };
    await this.change((all) => {
      if (all.length >= MAX_PARTNERS)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `a catalogue has at most ${MAX_PARTNERS} partner agreements`);
      const taken = all
        .map((a) => this.live(a))
        .find(
          (a) =>
            a.state !== 'ended' &&
            (a.terms.namespace.startsWith(input.terms.namespace) || input.terms.namespace.startsWith(a.terms.namespace)),
        );
      if (taken !== undefined)
        throw new XoError(
          ErrorCode.ALREADY_EXISTS,
          `the namespace "${input.terms.namespace}" overlaps ${taken.partner.name}’s ("${taken.terms.namespace}")`,
        );
      return { all: [...all, stored], result: undefined };
    });
    return { agreement: this.view(stored), code };
  }

  /** The offered agreement, opened by its code (before it is accepted). */
  async openByCode(agreementId: string, code: string | undefined): Promise<AgreementView> {
    const a = (await this.all()).find((x) => x.agreementId === agreementId);
    const h = Buffer.from(sha(code ?? ''), 'hex');
    if (a === undefined || code === undefined || !timingSafeEqual(Buffer.from(a.codeHash, 'hex'), h))
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'that code does not open this agreement');
    return this.view(a);
  }

  /**
   * The partner's countersignature. Checked against the key it carries; the agreement must still be on offer. `issueToken` makes the
   * partner's publish token (its id is kept with the agreement).
   */
  async accept(
    agreementId: string,
    code: string | undefined,
    partner: { readonly keyid: string; readonly sig: string; readonly publicKeyPem: string; readonly signedBy: string },
    issueToken: (label: string) => Promise<{ readonly tokenId: string; readonly secret: string }>,
  ): Promise<{ readonly agreement: AgreementView; readonly secret: string }> {
    const offered = await this.openByCode(agreementId, code);
    if (offered.state !== 'offered')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `this agreement is already ${offered.state === 'in_force' ? 'in force' : 'ended'}`);
    const keyId = keyIdOfPem(partner.publicKeyPem);
    if (keyId === undefined || keyId !== partner.keyid)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the signature names a key other than the one given');
    const both: DsseEnvelope = {
      ...offered.envelope,
      signatures: [...offered.envelope.signatures, { keyid: partner.keyid, sig: partner.sig }],
    };
    if (!signedBy(both, partner.publicKeyPem))
      throw new XoError(ErrorCode.REGISTRY_PACKAGE_UNVERIFIED, 'the partner’s signature is not over this agreement');
    if (!NAME.test(partner.signedBy)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"signedBy" names who signed for the firm');
    const token = await issueToken(`Partner: ${offered.partner.name}`);
    const agreement = await this.change((all) => {
      const i = all.findIndex((x) => x.agreementId === agreementId);
      const a = all[i]!;
      if (a.state !== 'offered') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this agreement was accepted meanwhile');
      const next: StoredAgreement = {
        ...a,
        envelope: both,
        state: 'in_force',
        partnerKey: { keyId, publicKeyPem: partner.publicKeyPem, signedBy: partner.signedBy, at: new Date().toISOString() },
        tokenId: token.tokenId,
      };
      const out = [...all];
      out[i] = next;
      return { all: out, result: this.view(next) };
    });
    return { agreement, secret: token.secret };
  }

  /** The agreement a publish token belongs to, when it is a partner's. */
  async ofToken(tokenId: string | undefined): Promise<AgreementView | undefined> {
    if (tokenId === undefined) return undefined;
    const a = (await this.all()).find((x) => x.tokenId === tokenId);
    return a === undefined ? undefined : this.view(a);
  }

  /** The agreement whose namespace an XO name is in, when one is in force (or ended: it still names whose XO it is). */
  async covering(name: string): Promise<AgreementView | undefined> {
    return (await this.list()).find((a) => a.state !== 'offered' && name.startsWith(a.terms.namespace));
  }

  async end(agreementId: string, by: string, reason: string): Promise<AgreementView> {
    return this.change((all) => {
      const i = all.findIndex((x) => x.agreementId === agreementId);
      if (i < 0) throw new NotFoundError(`partner agreement "${agreementId}"`);
      const a = this.live(all[i]!);
      if (a.state === 'ended') return { all, result: this.view(a) };
      const next: StoredAgreement = { ...a, state: 'ended', endedAt: new Date().toISOString(), endedBy: by, reason: reason.slice(0, 300) };
      const out = [...all];
      out[i] = next;
      return { all: out, result: this.view(next) };
    });
  }
}
