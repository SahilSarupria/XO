/**
 * O5 — Razorpay as the billing provider. A paid plan is bought through a Razorpay Payment Link (amount, currency, the
 * organisation and plan in its notes); the plan changes only when Razorpay's webhook says the link was paid, signed with the
 * webhook secret (`X-Razorpay-Signature`: hex HMAC-SHA256 of the exact body). Every call reaches only api.razorpay.com, through
 * the pinned, egress-checked fetch (C8). A test mode key (`rzp_test_…`) works the same way.
 *
 * Configuration: XO_BILLING_PROVIDER=razorpay, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pinnedFetch } from '@xo/connectors';
import type { BillingEvent, BillingProvider } from './billing.js';

export interface RazorpayOptions {
  readonly keyId: string;
  readonly keySecret: string;
  readonly webhookSecret: string;
  /** Tests: a fake Razorpay. */
  readonly baseUrl?: string;
  readonly fetch?: (
    url: URL,
    init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
  ) => Promise<Response>;
  /** Where the person returns after paying. */
  readonly callbackUrl?: string;
}

export class RazorpayBilling implements BillingProvider {
  readonly name = 'razorpay';
  constructor(private readonly o: RazorpayOptions) {
    if (!/^rzp_(test|live)_[A-Za-z0-9]+$/.test(o.keyId)) throw new Error('RAZORPAY_KEY_ID is not a Razorpay key id');
    if (o.keySecret.length < 8 || o.webhookSecret.length < 8) throw new Error('Razorpay key secret and webhook secret are required');
  }

  get testMode(): boolean {
    return this.o.keyId.startsWith('rzp_test_');
  }

  async checkout(input: {
    readonly orgId: string;
    readonly planId: string;
    readonly amount?: number;
    readonly currency?: string;
    readonly description?: string;
    readonly email?: string;
  }): Promise<{ url: string; reference: string }> {
    if (input.amount === undefined || !Number.isInteger(input.amount) || input.amount < 100)
      throw new Error('a paid plan needs its price in the smallest unit of its currency');
    const body = {
      amount: input.amount,
      currency: (input.currency ?? 'INR').toUpperCase(),
      accept_partial: false,
      description: (input.description ?? `XO plan ${input.planId}`).slice(0, 2048),
      reference_id: `${input.orgId.slice(4, 20)}-${Date.now().toString(36)}`,
      ...(input.email !== undefined ? { customer: { email: input.email }, notify: { email: true } } : {}),
      notes: { orgId: input.orgId, planId: input.planId },
      ...(this.o.callbackUrl !== undefined ? { callback_url: this.o.callbackUrl, callback_method: 'get' } : {}),
    };
    const res = await (this.o.fetch ?? ((u, i) => pinnedFetch(u, i, { allowPrivate: false })))(
      new URL('/v1/payment_links', this.o.baseUrl ?? 'https://api.razorpay.com'),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Basic ${Buffer.from(`${this.o.keyId}:${this.o.keySecret}`).toString('base64')}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const text = await res.text();
    if (res.status < 200 || res.status >= 300) {
      // Razorpay's error description names the problem; nothing secret is in it
      let why = `HTTP ${res.status}`;
      try {
        why = String((JSON.parse(text) as { error?: { description?: string } }).error?.description ?? why).slice(0, 200);
      } catch {
        // not JSON
      }
      throw new Error(`Razorpay refused the payment link: ${why}`);
    }
    const link = JSON.parse(text) as { id?: string; short_url?: string };
    if (typeof link.id !== 'string' || typeof link.short_url !== 'string' || !link.short_url.startsWith('https://'))
      throw new Error('Razorpay answered without a payment link');
    return { url: link.short_url, reference: link.id };
  }

  async verify(raw: Uint8Array, headers: Readonly<Record<string, string | undefined>>): Promise<BillingEvent | undefined> {
    const sig = headers['x-razorpay-signature'] ?? '';
    const want = createHmac('sha256', this.o.webhookSecret).update(raw).digest();
    const got = Buffer.from(/^[0-9a-f]{64}$/i.test(sig) ? sig : '00', 'hex');
    if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
    let e: {
      event?: string;
      payload?: {
        payment_link?: { entity?: { id?: string; notes?: Record<string, string>; amount_paid?: number; currency?: string } };
        payment?: { entity?: { id?: string; amount?: number; currency?: string; notes?: Record<string, string> } };
      };
    };
    try {
      e = JSON.parse(Buffer.from(raw).toString('utf8')) as typeof e;
    } catch {
      return undefined;
    }
    if (e.event === 'payment_link.paid') {
      const link = e.payload?.payment_link?.entity;
      const pay = e.payload?.payment?.entity;
      const orgId = link?.notes?.['orgId'];
      const planId = link?.notes?.['planId'];
      if (typeof orgId !== 'string' || typeof planId !== 'string' || typeof link?.id !== 'string') return undefined;
      const amount = pay?.amount ?? link.amount_paid;
      return {
        orgId,
        planId,
        status: 'active',
        reference: link.id,
        ...(typeof amount === 'number' && typeof pay?.id === 'string'
          ? { paid: { amount, currency: (pay.currency ?? link.currency ?? 'INR').toUpperCase(), paymentId: pay.id } }
          : {}),
      };
    }
    // a refund ends the plan bought with that payment
    if (e.event === 'refund.processed' || e.event === 'payment_link.cancelled' || e.event === 'payment_link.expired') {
      const notes = e.payload?.payment_link?.entity?.notes ?? e.payload?.payment?.entity?.notes;
      const orgId = notes?.['orgId'];
      const planId = notes?.['planId'];
      if (typeof orgId !== 'string' || typeof planId !== 'string') return undefined;
      // an expired or cancelled link was never paid: nothing changes (the plan is what it was)
      if (e.event !== 'refund.processed') return undefined;
      return { orgId, planId, status: 'cancelled', reference: String(e.payload?.payment?.entity?.id ?? '') };
    }
    return undefined;
  }
}

/** The provider the environment names, or undefined (paid plans then cannot be chosen). */
export function billingFromEnv(env: Readonly<Record<string, string | undefined>>): RazorpayBilling | undefined {
  if (env['XO_BILLING_PROVIDER'] !== 'razorpay') return undefined;
  return new RazorpayBilling({
    keyId: env['RAZORPAY_KEY_ID'] ?? '',
    keySecret: env['RAZORPAY_KEY_SECRET'] ?? '',
    webhookSecret: env['RAZORPAY_WEBHOOK_SECRET'] ?? '',
    ...(env['XO_PUBLIC_BASE_URL'] !== undefined ? { callbackUrl: `${env['XO_PUBLIC_BASE_URL'].replace(/\/$/, '')}/billing/return` } : {}),
  });
}
