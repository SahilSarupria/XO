/**
 * P-3 — the billing port. The provider (Razorpay or Stripe) is chosen in wave T; until then a hosted instance runs with none
 * (a paid plan cannot be chosen) and tests use `FakeBilling`. A plan changes only when the provider's signed webhook says so,
 * never because a person asked: asking returns where to pay.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export interface BillingEvent {
  readonly orgId: string;
  readonly planId: string;
  readonly status: 'active' | 'cancelled';
  readonly reference: string;
  /** O5: what was paid, in the currency's smallest unit (paise, cents), when the event is a payment (an invoice is issued for it). */
  readonly paid?: { readonly amount: number; readonly currency: string; readonly paymentId: string };
}

export interface BillingProvider {
  readonly name: string;
  checkout(input: {
    readonly orgId: string;
    readonly planId: string;
    /** O5: the plan's price for one period, in the currency's smallest unit. */
    readonly amount?: number;
    readonly currency?: string;
    readonly description?: string;
    readonly email?: string;
  }): Promise<{ readonly url: string; readonly reference: string }>;
  /** The event a webhook carries, when its signature is genuine; otherwise undefined. */
  verify(rawBody: Uint8Array, headers: Readonly<Record<string, string | undefined>>): Promise<BillingEvent | undefined>;
}

/** Signs with HMAC-SHA256 in `x-fake-billing-signature`; for tests and local trials, never a real provider. */
export class FakeBilling implements BillingProvider {
  readonly name = 'fake';
  readonly checkouts: { orgId: string; planId: string; reference: string }[] = [];
  constructor(private readonly secret: string = randomBytes(16).toString('hex')) {}

  async checkout(input: { orgId: string; planId: string }): Promise<{ url: string; reference: string }> {
    const reference = `chk_${randomBytes(8).toString('hex')}`;
    this.checkouts.push({ ...input, reference });
    return { url: `https://billing.invalid/checkout/${reference}`, reference };
  }

  sign(body: string): string {
    return createHmac('sha256', this.secret).update(body).digest('hex');
  }

  async verify(raw: Uint8Array, headers: Readonly<Record<string, string | undefined>>): Promise<BillingEvent | undefined> {
    const sig = headers['x-fake-billing-signature'] ?? '';
    const want = Buffer.from(this.sign(Buffer.from(raw).toString('utf8')), 'hex');
    const got = Buffer.from(/^[0-9a-f]{64}$/.test(sig) ? sig : '00', 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
    const e = JSON.parse(Buffer.from(raw).toString('utf8')) as Partial<BillingEvent>;
    if (typeof e.orgId !== 'string' || typeof e.planId !== 'string' || (e.status !== 'active' && e.status !== 'cancelled'))
      return undefined;
    return { orgId: e.orgId, planId: e.planId, status: e.status, reference: String(e.reference ?? '') };
  }
}
