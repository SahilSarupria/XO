/**
 * X5 (SPECIFICATION §4) — licenses, royalties and payouts for a hosted catalogue's XOs. No blockchain: payment goes through a
 * payment provider, settlement is recorded in the catalogue's own hash-chained ledger (`settlement.ts`), and the license is a
 * document the instance signs.
 *
 * - **Offer.** A catalogue's owners set, per XO (by name, so every version), its license: `free`, `commercial_per_seat` (a price per
 *   seat) or `commercial_org` (one price for the buying organisation); what the license allows (redistribution, derivative works,
 *   training on its outputs, jurisdictions it may not be used in); and the royalty split, basis points summing to 10,000, naming
 *   who is paid (a DID or a name). Every change is a new revision; an order keeps the revision it was bought under.
 * - **Order.** Another instance (with read access to the catalogue) orders a license: the price is worked out here, never taken from
 *   the buyer. The buyer gets a license key once (`xolic_…`, kept here as its SHA-256), which unlocks the archive once paid.
 * - **Payment.** `XO_REGISTRY_PAYMENTS`: `test` settles at once into a test ledger kept apart from the real one (refused in
 *   production); `razorpay` makes a Razorpay payment link, and the order is paid when Razorpay's signed webhook says so (or, when a
 *   webhook was missed, when the buyer checks the order and Razorpay's API says the link is paid); `none` (the default) sells nothing.
 * - **License.** When an order is paid the instance issues a license — an in-toto–style statement in a DSSE envelope, signed with
 *   the instance's governed Ed25519 key — naming the XO, the licensee, the terms and the split. The buyer checks it against the keys
 *   the catalogue publishes.
 * - **Settlement.** Each paid order is one sale in the ledger: the platform's fee (`XO_REGISTRY_PLATFORM_BPS`) first, then each
 *   recipient's share, in whole minor units, summing exactly to what was paid. A refund reverses the sale (and revokes the license);
 *   a payout records money sent to a recipient and is never more than they are owed.
 * - **Seats.** A per-seat license is used by at most its number of workspaces: each fetch names its seat (an opaque hash of the
 *   buyer's workspace), and a new seat beyond the number bought is refused.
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
import { pinnedFetch } from '@xo/connectors';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { pae, type DsseEnvelope } from '../compilations/attestation.js';
import { RazorpayBilling } from '../plans/razorpay.js';
import { SettlementLedger, balances, checkSplit, type LedgerEntry, type RecipientBalance, type RoyaltyShare } from './settlement.js';

export const LICENSE_PAYLOAD_TYPE = 'application/vnd.xo.license+json';
export const LICENSE_TYPE = 'https://xo.dev/licenses/v1';
const ORDER_PREFIX = 'xo-order:';

export type LicenseType = 'free' | 'commercial_per_seat' | 'commercial_org';
export type PaymentsMode = 'none' | 'test' | 'razorpay';

export interface LicenseTerms {
  readonly redistribution: boolean;
  readonly derivativeWorks: boolean;
  readonly trainingOnOutputs: boolean;
  /** ISO 3166-1 alpha-2 codes of countries the XO may not be used in. */
  readonly jurisdictionRestrictions: readonly string[];
}

export interface XoOffer {
  readonly name: string;
  readonly licenseType: LicenseType;
  /** Commercial: per seat (`commercial_per_seat`) or for the organisation (`commercial_org`), in the currency's smallest unit. */
  readonly price?: { readonly amount: number; readonly currency: string };
  /** Per seat: the most seats one order may buy. */
  readonly maxSeats?: number;
  readonly terms: LicenseTerms;
  readonly royaltySplit: readonly RoyaltyShare[];
  readonly revision: number;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export type OrderStatus = 'pending' | 'paid' | 'cancelled' | 'refunded' | 'revoked';

interface StoredOrder {
  readonly orderId: string;
  readonly name: string;
  readonly licenseType: Exclude<LicenseType, 'free'>;
  readonly seats: number | null;
  readonly amount: number;
  readonly currency: string;
  readonly licensee: { readonly name: string };
  readonly tokenId: string | null;
  readonly keyHash: string;
  readonly provider: Exclude<PaymentsMode, 'none'>;
  readonly offerRevision: number;
  readonly offer: Pick<XoOffer, 'terms' | 'royaltySplit'>;
  /** M10: sold under a partner agreement: the catalogue's commission, as it stood when the order was made. */
  readonly commission?: { readonly agreementId: string; readonly recipient: string; readonly bps: number };
  readonly status: OrderStatus;
  readonly createdAt: string;
  readonly reference?: string;
  readonly checkoutUrl?: string;
  readonly paidAt?: string;
  readonly paymentId?: string;
  readonly licenseId?: string;
  readonly activations: readonly string[];
  readonly endedAt?: string;
  readonly endedBy?: string;
  readonly reason?: string;
}

/** What an order shows its buyer and the catalogue's owners: never its key. */
export type OrderView = Omit<StoredOrder, 'keyHash' | 'activations' | 'offer'> & {
  readonly seatsInUse: number;
  readonly terms: LicenseTerms;
  readonly royaltySplit: readonly RoyaltyShare[];
};

export interface LicenseStatement {
  readonly _type: typeof LICENSE_TYPE;
  readonly licenseId: string;
  readonly orderId: string;
  readonly catalogue: { readonly id: string; readonly name: string };
  readonly licensee: { readonly name: string };
  readonly xo: { readonly name: string };
  readonly licenseType: Exclude<LicenseType, 'free'>;
  readonly seats: number | null;
  readonly terms: LicenseTerms;
  readonly royaltySplit: readonly RoyaltyShare[];
  readonly price: { readonly amount: number; readonly currency: string };
  readonly issuedAt: string;
  /** Issued for a test payment: no money moved. */
  readonly test: boolean;
}

export function paymentsMode(env: Readonly<Record<string, string | undefined>>): PaymentsMode {
  const v = env['XO_REGISTRY_PAYMENTS'];
  if (v === 'razorpay') return 'razorpay';
  if (v === 'test') {
    if (env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production') return 'none';
    return 'test';
  }
  return 'none';
}

export function platformBps(env: Readonly<Record<string, string | undefined>>): number {
  const n = Number(env['XO_REGISTRY_PLATFORM_BPS'] ?? '0');
  return Number.isInteger(n) && n >= 0 && n <= 5000 ? n : 0;
}

// ---- checking what owners and buyers send ------------------------------------------------------------------------------

const CURRENCY = /^[A-Z]{3}$/;
const COUNTRY = /^[A-Z]{2}$/;
const LICENSEE = /^[\p{L}\p{N} .,&_'’()-]{1,120}$/u;

export function parseOffer(name: string, b: Record<string, unknown>): Omit<XoOffer, 'revision' | 'updatedAt' | 'updatedBy'> {
  const type = b['licenseType'];
  if (type !== 'free' && type !== 'commercial_per_seat' && type !== 'commercial_org')
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"licenseType" is "free", "commercial_per_seat" or "commercial_org"');
  const t = (b['terms'] ?? {}) as Record<string, unknown>;
  if (typeof t !== 'object' || t === null || Array.isArray(t))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"terms" says what the license allows');
  const flag = (k: string): boolean => {
    const v = t[k];
    if (typeof v !== 'boolean') throw new XoError(ErrorCode.INVALID_ARGUMENT, `"terms.${k}" is true or false`);
    return v;
  };
  const j = t['jurisdictionRestrictions'] ?? [];
  if (!Array.isArray(j) || j.length > 250 || !j.every((c) => typeof c === 'string' && COUNTRY.test(c)))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"terms.jurisdictionRestrictions" lists two-letter country codes (ISO 3166-1)');
  const terms: LicenseTerms = {
    redistribution: flag('redistribution'),
    derivativeWorks: flag('derivativeWorks'),
    trainingOnOutputs: flag('trainingOnOutputs'),
    jurisdictionRestrictions: [...new Set(j as string[])].sort(),
  };
  if (type === 'free') {
    const split =
      b['royaltySplit'] === undefined || (Array.isArray(b['royaltySplit']) && b['royaltySplit'].length === 0)
        ? []
        : checkSplit(b['royaltySplit']);
    return { name, licenseType: type, terms, royaltySplit: split };
  }
  const p = b['price'] as { amount?: unknown; currency?: unknown } | undefined;
  if (typeof p !== 'object' || p === null)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a commercial license has a "price": { amount, currency }');
  const amount = p.amount;
  const currency = typeof p.currency === 'string' ? p.currency.toUpperCase() : '';
  if (!Number.isInteger(amount) || (amount as number) < 100 || (amount as number) > 100_000_000_00)
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      '"price.amount" is a whole number of the currency’s smallest unit (paise, cents), at least 100',
    );
  if (!CURRENCY.test(currency))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"price.currency" is a three-letter currency code (ISO 4217)');
  const maxSeats = b['maxSeats'] ?? (type === 'commercial_per_seat' ? 1000 : undefined);
  if (type === 'commercial_per_seat' && (!Number.isInteger(maxSeats) || (maxSeats as number) < 1 || (maxSeats as number) > 100_000))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"maxSeats" is the most seats one order may buy, 1 to 100000');
  return {
    name,
    licenseType: type,
    price: { amount: amount as number, currency },
    ...(type === 'commercial_per_seat' ? { maxSeats: maxSeats as number } : {}),
    terms,
    royaltySplit: checkSplit(b['royaltySplit']),
  };
}

/** What a reader of the catalogue sees of an offer. */
export function offerView(o: XoOffer | undefined) {
  if (o === undefined) return { licenseType: 'free' as const, terms: null, royaltySplit: [], price: null, maxSeats: null, revision: 0 };
  return {
    licenseType: o.licenseType,
    terms: o.terms,
    royaltySplit: o.royaltySplit,
    price: o.price ?? null,
    maxSeats: o.maxSeats ?? null,
    revision: o.revision,
  };
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const sameHash = (a: string, b: string): boolean => {
  const x = Buffer.from(a, 'hex');
  const y = Buffer.from(b, 'hex');
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};
const viewOf = ({ keyHash: _k, activations, offer, ...o }: StoredOrder): OrderView => ({
  ...o,
  seatsInUse: activations.length,
  terms: offer.terms,
  royaltySplit: offer.royaltySplit,
});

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

/** An unpaid order is cancelled after a day, and the most a buyer token may have waiting at once. */
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_PENDING_PER_BUYER = 20;
const MAX_ACTIVATIONS = 10_000;

// ---- payment providers -------------------------------------------------------------------------------------------------

export interface SaleEvent {
  readonly catalogue: string;
  readonly orderId: string;
  readonly status: 'paid' | 'refunded';
  readonly reference: string;
  readonly paymentId?: string;
  readonly amount?: number;
  readonly currency?: string;
}

export interface SalesProvider {
  readonly name: Exclude<PaymentsMode, 'none'>;
  /** Where the buyer pays, or `settled` when the payment is already made (test). */
  checkout(o: {
    readonly catalogue: string;
    readonly orderId: string;
    readonly amount: number;
    readonly currency: string;
    readonly description: string;
  }): Promise<{ readonly reference: string; readonly url?: string; readonly settled: boolean }>;
  /** The event a webhook carries, when it is genuine and about an order. */
  verify(raw: Uint8Array, headers: Readonly<Record<string, string | undefined>>): Promise<SaleEvent | undefined>;
  /** Asks the provider whether a pending order was paid (when its webhook was missed). */
  lookup(o: { readonly catalogue: string; readonly orderId: string; readonly reference: string }): Promise<SaleEvent | undefined>;
}

/** Settles at once; for trials and tests. Its sales go to the test ledger and its licenses say `test: true`. */
export class TestSales implements SalesProvider {
  readonly name = 'test' as const;
  async checkout(): Promise<{ reference: string; settled: boolean }> {
    return { reference: `test_${randomBytes(8).toString('hex')}`, settled: true };
  }
  async verify(): Promise<undefined> {
    return undefined;
  }
  async lookup(): Promise<undefined> {
    return undefined;
  }
}

export interface RazorpaySalesOptions {
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
  readonly callbackUrl?: string;
  readonly baseUrl?: string;
  /** Tests: a fake Razorpay. */
  readonly fetch?: (
    url: URL,
    init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal },
  ) => Promise<Response>;
}

/** Razorpay payment links (the account the instance's plans use); the order is in the link's notes. */
export class RazorpaySales implements SalesProvider {
  readonly name = 'razorpay' as const;
  private readonly links: RazorpayBilling;
  constructor(private readonly o: RazorpaySalesOptions) {
    this.links = new RazorpayBilling(o);
  }

  async checkout(o: { catalogue: string; orderId: string; amount: number; currency: string; description: string }) {
    const link = await this.links.checkout({
      orgId: o.catalogue,
      planId: `${ORDER_PREFIX}${o.orderId}`,
      amount: o.amount,
      currency: o.currency,
      description: o.description,
    });
    return { reference: link.reference, url: link.url, settled: false };
  }

  async verify(raw: Uint8Array, headers: Readonly<Record<string, string | undefined>>): Promise<SaleEvent | undefined> {
    const e = await this.links.verify(raw, headers);
    if (e === undefined || !e.planId.startsWith(ORDER_PREFIX)) return undefined;
    return {
      catalogue: e.orgId,
      orderId: e.planId.slice(ORDER_PREFIX.length),
      status: e.status === 'active' ? 'paid' : 'refunded',
      reference: e.reference,
      ...(e.paid !== undefined ? { paymentId: e.paid.paymentId, amount: e.paid.amount, currency: e.paid.currency } : {}),
    };
  }

  async lookup(o: { catalogue: string; orderId: string; reference: string }): Promise<SaleEvent | undefined> {
    if (!/^plink_[A-Za-z0-9]{6,40}$/.test(o.reference)) return undefined;
    const res = await (this.o.fetch ?? ((u, i) => pinnedFetch(u, i, { allowPrivate: false })))(
      new URL(`/v1/payment_links/${o.reference}`, this.o.baseUrl ?? 'https://api.razorpay.com'),
      {
        method: 'GET',
        headers: { authorization: `Basic ${Buffer.from(`${this.o.keyId}:${this.o.keySecret}`).toString('base64')}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (res.status !== 200) return undefined;
    const link = JSON.parse(await res.text()) as {
      status?: string;
      amount_paid?: number;
      currency?: string;
      notes?: Record<string, string>;
      payments?: { payment_id?: string; status?: string }[];
    };
    // the link must be the one this order made, and fully paid
    if (link.notes?.['planId'] !== `${ORDER_PREFIX}${o.orderId}` || link.notes?.['orgId'] !== o.catalogue) return undefined;
    if (link.status !== 'paid') return undefined;
    const paymentId = (link.payments ?? []).find((p) => p.status === 'captured')?.payment_id;
    return {
      catalogue: o.catalogue,
      orderId: o.orderId,
      status: 'paid',
      reference: o.reference,
      ...(typeof paymentId === 'string' ? { paymentId } : {}),
      ...(typeof link.amount_paid === 'number' ? { amount: link.amount_paid, currency: (link.currency ?? '').toUpperCase() } : {}),
    };
  }
}

export function salesFromEnv(env: Readonly<Record<string, string | undefined>>): SalesProvider | undefined {
  const mode = paymentsMode(env);
  if (mode === 'test') return new TestSales();
  if (mode === 'razorpay') {
    const keyId = env['RAZORPAY_KEY_ID'] ?? '';
    const keySecret = env['RAZORPAY_KEY_SECRET'] ?? '';
    const webhookSecret = env['RAZORPAY_WEBHOOK_SECRET'] ?? '';
    if (keyId === '' || keySecret === '' || webhookSecret === '') return undefined;
    return new RazorpaySales({ keyId, keySecret, webhookSecret });
  }
  return undefined;
}

// ---- licenses ----------------------------------------------------------------------------------------------------------

export function signLicense(statement: LicenseStatement, key: ApprovalSigningKey): DsseEnvelope {
  const body = Buffer.from(JSON.stringify(statement), 'utf8');
  const sig = edSign(null, pae(LICENSE_PAYLOAD_TYPE, body), createPrivateKey(key.privateKeyPem));
  return {
    payloadType: LICENSE_PAYLOAD_TYPE,
    payload: body.toString('base64'),
    signatures: [{ keyid: key.keyId, sig: sig.toString('base64') }],
  };
}

/** The statement, when a key in `keys` signed it and it is a license; otherwise why not. */
export function verifyLicense(
  envelope: unknown,
  keys: ReadonlyMap<string, string>,
): { readonly ok: true; readonly license: LicenseStatement; readonly keyId: string } | { readonly ok: false; readonly why: string } {
  const e = envelope as Partial<DsseEnvelope> | undefined;
  if (
    typeof e !== 'object' ||
    e === null ||
    e.payloadType !== LICENSE_PAYLOAD_TYPE ||
    typeof e.payload !== 'string' ||
    !Array.isArray(e.signatures)
  )
    return { ok: false, why: 'not a license envelope' };
  const body = Buffer.from(e.payload, 'base64');
  const message = pae(LICENSE_PAYLOAD_TYPE, body);
  let keyId: string | undefined;
  for (const s of e.signatures) {
    const pem = typeof s?.keyid === 'string' ? keys.get(s.keyid) : undefined;
    if (pem === undefined || typeof s.sig !== 'string') continue;
    try {
      if (edVerify(null, message, createPublicKey(pem), Buffer.from(s.sig, 'base64'))) {
        keyId = s.keyid;
        break;
      }
    } catch {
      // a malformed key or signature verifies nothing
    }
  }
  if (keyId === undefined) return { ok: false, why: 'no key the catalogue publishes signed it' };
  let license: LicenseStatement;
  try {
    license = JSON.parse(body.toString('utf8')) as LicenseStatement;
  } catch {
    return { ok: false, why: 'the payload is not JSON' };
  }
  if (license?._type !== LICENSE_TYPE || typeof license.licenseId !== 'string' || typeof license.xo?.name !== 'string')
    return { ok: false, why: 'the payload is not a license' };
  return { ok: true, license, keyId };
}

// ---- the catalogue's sales ---------------------------------------------------------------------------------------------

export class CatalogueSales {
  constructor(
    private readonly dir: string,
    readonly catalogue: { readonly id: string; readonly name: string },
  ) {}

  private get offersFile(): string {
    return join(this.dir, 'offers.json');
  }
  private get ordersFile(): string {
    return join(this.dir, 'orders.json');
  }
  private licenseFile(licenseId: string): string {
    return join(this.dir, 'licenses', `${licenseId}.json`);
  }

  ledger(test: boolean): SettlementLedger {
    return new SettlementLedger(join(this.dir, test ? 'settlement-test' : 'settlement'));
  }

  private async readJson<T>(file: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(await readFile(file, 'utf8')) as T;
    } catch {
      return fallback;
    }
  }
  private async writeJson(file: string, value: unknown): Promise<void> {
    await mkdir(join(file, '..'), { recursive: true });
    const tmp = `${file}.${randomBytes(4).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
    await rename(tmp, file);
  }

  async offers(): Promise<Record<string, XoOffer>> {
    return this.readJson<Record<string, XoOffer>>(this.offersFile, {});
  }
  async offer(name: string): Promise<XoOffer | undefined> {
    return (await this.offers())[name];
  }

  setOffer(o: Omit<XoOffer, 'revision' | 'updatedAt' | 'updatedBy'>, by: string, expectedRevision?: number): Promise<XoOffer> {
    return serial(this.offersFile, async () => {
      const all = await this.offers();
      const current = all[o.name]?.revision ?? 0;
      if (expectedRevision !== undefined && expectedRevision !== current)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `the license for ${o.name} changed (revision ${current}); reload and try again`);
      const next: XoOffer = { ...o, revision: current + 1, updatedAt: new Date().toISOString(), updatedBy: by };
      await this.writeJson(this.offersFile, { ...all, [o.name]: next });
      return next;
    });
  }

  private async orders(): Promise<StoredOrder[]> {
    const all = await this.readJson<StoredOrder[]>(this.ordersFile, []);
    return Array.isArray(all) ? all : [];
  }

  /** The orders as they stand: one left unpaid for a day is cancelled. */
  private async live(): Promise<{ readonly orders: StoredOrder[]; readonly expired: boolean }> {
    const now = Date.now();
    let expired = false;
    const orders = (await this.orders()).map((o) => {
      if (o.status !== 'pending' || now - Date.parse(o.createdAt) <= PENDING_TTL_MS) return o;
      expired = true;
      return {
        ...o,
        status: 'cancelled' as const,
        endedAt: new Date(Date.parse(o.createdAt) + PENDING_TTL_MS).toISOString(),
        endedBy: 'system',
        reason: 'not paid within a day',
      };
    });
    return { orders, expired };
  }

  /** One change to the orders at a time; written only when something changed. */
  private changeOrders<T>(f: (all: StoredOrder[]) => { orders: StoredOrder[]; result: T }): Promise<T> {
    return serial(this.ordersFile, async () => {
      const { orders: current, expired } = await this.live();
      const { orders, result } = f(current);
      if (expired || orders !== current) await this.writeJson(this.ordersFile, orders);
      return result;
    });
  }

  async listOrders(limit = 200): Promise<OrderView[]> {
    return (await this.live()).orders.slice(-limit).reverse().map(viewOf);
  }

  /** Orders a license: the price is the offer's, worked out here. The license key is returned once. */
  async order(
    input: { readonly name: string; readonly seats?: number; readonly licensee: string; readonly tokenId?: string },
    provider: SalesProvider,
    /** M10: a partner's XO: the catalogue's commission under the agreement in force. */
    commission?: StoredOrder['commission'],
  ): Promise<{ readonly order: StoredOrder; readonly key: string }> {
    const offer = await this.offer(input.name);
    if (offer === undefined || offer.licenseType === 'free' || offer.price === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, `${input.name} is free to use: there is nothing to buy`);
    const licensee = input.licensee.trim();
    if (!LICENSEE.test(licensee))
      throw new XoError(
        ErrorCode.INVALID_ARGUMENT,
        '"licensee" names who the license is for (an organisation’s name), up to 120 characters',
      );
    let seats: number | null = null;
    if (offer.licenseType === 'commercial_per_seat') {
      seats = input.seats ?? 1;
      if (!Number.isInteger(seats) || seats < 1 || seats > (offer.maxSeats ?? 1000))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"seats" is 1 to ${offer.maxSeats ?? 1000}`);
    } else if (input.seats !== undefined) {
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `${input.name} is licensed to a whole organisation: an order names no seats`);
    }
    const amount = offer.price.amount * (seats ?? 1);
    if (!Number.isSafeInteger(amount)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'that many seats cost more than one order can hold');
    const key = `xolic_${randomBytes(32).toString('base64url')}`;
    const orderId = `ord_${randomBytes(8).toString('hex')}`;
    // the waiting count is checked before the provider is asked, so a buyer cannot make links without limit
    await this.changeOrders((all) => {
      const waiting = all.filter((o) => o.status === 'pending' && o.tokenId === (input.tokenId ?? null)).length;
      if (waiting >= MAX_PENDING_PER_BUYER)
        throw new XoError(
          ErrorCode.QUOTA_EXCEEDED,
          `${MAX_PENDING_PER_BUYER} orders are already waiting for payment; pay or let them lapse first`,
        );
      return { orders: all, result: undefined };
    });
    const checkout = await provider.checkout({
      catalogue: this.catalogue.id,
      orderId,
      amount,
      currency: offer.price.currency,
      description: `License for ${input.name} (${seats === null ? 'organisation' : `${seats} seat${seats === 1 ? '' : 's'}`}) from ${this.catalogue.name}`,
    });
    const order: StoredOrder = {
      orderId,
      name: input.name,
      licenseType: offer.licenseType,
      seats,
      amount,
      currency: offer.price.currency,
      licensee: { name: licensee },
      tokenId: input.tokenId ?? null,
      keyHash: sha(key),
      provider: provider.name,
      offerRevision: offer.revision,
      offer: { terms: offer.terms, royaltySplit: offer.royaltySplit },
      ...(commission !== undefined ? { commission } : {}),
      status: 'pending',
      createdAt: new Date().toISOString(),
      reference: checkout.reference,
      ...(checkout.url !== undefined ? { checkoutUrl: checkout.url } : {}),
      activations: [],
    };
    await this.changeOrders((all) => {
      // checked again where the order is added, so orders made at the same moment cannot pass the limit together
      if (all.filter((o) => o.status === 'pending' && o.tokenId === order.tokenId).length >= MAX_PENDING_PER_BUYER)
        throw new XoError(
          ErrorCode.QUOTA_EXCEEDED,
          `${MAX_PENDING_PER_BUYER} orders are already waiting for payment; pay or let them lapse first`,
        );
      return { orders: [...all, order], result: undefined };
    });
    return { order, key };
  }

  /** The order a license key opens; 401 when it opens none (without saying whether the order exists). */
  async orderFor(orderId: string, key: string | undefined): Promise<StoredOrder> {
    const o = (await this.live()).orders.find((x) => x.orderId === orderId);
    if (o === undefined || key === undefined || !/^xolic_[A-Za-z0-9_-]{43}$/.test(key) || !sameHash(o.keyHash, sha(key)))
      throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'that license key does not open this order');
    return o;
  }

  async license(licenseId: string): Promise<DsseEnvelope | undefined> {
    return this.readJson<DsseEnvelope | undefined>(this.licenseFile(licenseId), undefined);
  }

  /**
   * Settles a payment: the order is paid, its license is issued and its sale recorded. Settling the same order again changes
   * nothing. A payment for a different amount than the order's is refused (and left for the owners to see).
   */
  async settle(
    e: SaleEvent,
    platformFeeBps: number,
    key: ApprovalSigningKey,
  ): Promise<{ readonly order: StoredOrder; readonly changed: boolean; readonly entry?: LedgerEntry }> {
    if (e.status === 'refunded') return this.end(e.orderId, 'refunded', 'system', 'refunded through the payment provider');
    const result = await this.changeOrders((all) => {
      const i = all.findIndex((o) => o.orderId === e.orderId);
      if (i < 0) throw new NotFoundError(`order "${e.orderId}"`);
      const o = all[i]!;
      if (o.status === 'paid' || o.status === 'refunded' || o.status === 'revoked')
        return { orders: all, result: { order: o, changed: false } };
      if (e.amount !== undefined && (e.amount !== o.amount || (e.currency !== undefined && e.currency !== o.currency)))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the payment for ${o.orderId} was ${e.amount} ${e.currency ?? ''}, not ${o.amount} ${o.currency}`,
        );
      const licenseId = `lic_${randomBytes(8).toString('hex')}`;
      const paid: StoredOrder = {
        ...o,
        status: 'paid',
        paidAt: new Date().toISOString(),
        licenseId,
        ...(e.paymentId !== undefined ? { paymentId: e.paymentId } : {}),
      };
      const next = [...all];
      next[i] = paid;
      return { orders: next, result: { order: paid, changed: true } };
    });
    if (!result.changed) return result;
    const o = result.order;
    const statement: LicenseStatement = {
      _type: LICENSE_TYPE,
      licenseId: o.licenseId!,
      orderId: o.orderId,
      catalogue: this.catalogue,
      licensee: o.licensee,
      xo: { name: o.name },
      licenseType: o.licenseType,
      seats: o.seats,
      terms: o.offer.terms,
      royaltySplit: o.offer.royaltySplit,
      price: { amount: o.amount, currency: o.currency },
      issuedAt: o.paidAt!,
      test: o.provider === 'test',
    };
    await this.writeJson(this.licenseFile(o.licenseId!), signLicense(statement, key));
    const entry = await this.ledger(o.provider === 'test').recordSale({
      orderId: o.orderId,
      amount: o.amount,
      currency: o.currency,
      split: o.offer.royaltySplit,
      platformBps: platformFeeBps,
      ...(o.commission !== undefined ? { commission: { recipient: o.commission.recipient, bps: o.commission.bps } } : {}),
    });
    return { ...result, ...(entry !== undefined ? { entry } : {}) };
  }

  /** Ends a license: `revoked` stops it; `refunded` also reverses its sale in the ledger. An unpaid order is cancelled. */
  async end(
    orderId: string,
    how: 'revoked' | 'refunded',
    by: string,
    reason: string,
  ): Promise<{ readonly order: StoredOrder; readonly changed: boolean; readonly entry?: LedgerEntry }> {
    const result = await this.changeOrders((all) => {
      const i = all.findIndex((o) => o.orderId === orderId);
      if (i < 0) throw new NotFoundError(`order "${orderId}"`);
      const o = all[i]!;
      if (o.status === 'cancelled' || o.status === 'refunded' || (o.status === 'revoked' && how === 'revoked'))
        return { orders: all, result: { order: o, changed: false, wasPaid: false } };
      const status: OrderStatus = o.status === 'pending' ? 'cancelled' : how;
      const ended: StoredOrder = { ...o, status, endedAt: new Date().toISOString(), endedBy: by, reason: reason.slice(0, 300) };
      const next = [...all];
      next[i] = ended;
      return { orders: next, result: { order: ended, changed: true, wasPaid: o.status === 'paid' || o.status === 'revoked' } };
    });
    if (!result.changed || !result.wasPaid || how !== 'refunded') return { order: result.order, changed: result.changed };
    const entry = await this.ledger(result.order.provider === 'test').recordRefund(orderId);
    return { order: result.order, changed: true, ...(entry !== undefined ? { entry } : {}) };
  }

  /**
   * Whether the archive of `name` may be fetched: always for a free XO; for a commercial one, only with the key of a paid order
   * for it, and (per seat) from one of its seats. A new seat is taken while seats remain.
   */
  async admit(name: string, key: string | undefined, seat: string | undefined): Promise<{ readonly licenseId?: string }> {
    const offer = await this.offer(name);
    if (offer === undefined || offer.licenseType === 'free') return {};
    if (key === undefined || !/^xolic_[A-Za-z0-9_-]{43}$/.test(key))
      throw new XoError(ErrorCode.REGISTRY_LICENSE_REQUIRED, `${name} needs a license: order one from this catalogue`, {
        context: { name },
      });
    const h = sha(key);
    return this.changeOrders((all) => {
      const i = all.findIndex((o) => o.name === name && sameHash(o.keyHash, h));
      const o = i < 0 ? undefined : all[i]!;
      if (o === undefined) throw new XoError(ErrorCode.REGISTRY_LICENSE_REQUIRED, `that license is not for ${name}`, { context: { name } });
      if (o.status !== 'paid')
        throw new XoError(
          ErrorCode.REGISTRY_LICENSE_REQUIRED,
          `the license for ${name} is ${o.status === 'pending' ? 'not paid yet' : o.status}`,
          {
            context: { name, status: o.status },
          },
        );
      const s = seat !== undefined && /^[0-9a-f]{64}$/.test(seat) ? seat : undefined;
      if (o.licenseType === 'commercial_per_seat' && s === undefined)
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          'a per-seat license is used from a seat: send x-xo-seat (the hash of the workspace using it)',
        );
      if (s === undefined || o.activations.includes(s)) return { orders: all, result: { licenseId: o.licenseId! } };
      if (o.seats !== null && o.activations.length >= o.seats)
        throw new XoError(
          ErrorCode.REGISTRY_LICENSE_REQUIRED,
          `all ${o.seats} seat${o.seats === 1 ? '' : 's'} of the license for ${name} are in use`,
          {
            context: { name, seats: o.seats },
          },
        );
      if (o.activations.length >= MAX_ACTIVATIONS) return { orders: all, result: { licenseId: o.licenseId! } };
      const next = [...all];
      next[i] = { ...o, activations: [...o.activations, s] };
      return { orders: next, result: { licenseId: o.licenseId! } };
    });
  }

  /** The ledger's entries (checked), balances, and whether it checks out. */
  async settlement(test: boolean): Promise<{
    readonly verified: boolean;
    readonly problem?: string;
    readonly entries: readonly LedgerEntry[];
    readonly balances: readonly RecipientBalance[];
  }> {
    try {
      const entries = await this.ledger(test).entries();
      return { verified: true, entries, balances: balances(entries) };
    } catch (cause) {
      return { verified: false, problem: cause instanceof Error ? cause.message : String(cause), entries: [], balances: [] };
    }
  }
}

export { viewOf as orderView };
export type { StoredOrder };
