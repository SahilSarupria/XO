/**
 * E6, V3 — the independent truth for the order release manual: a plain reading of its rules in the order it gives, written without
 * looking at what the compiler makes of the manual. Seeded cases, by stratum, each with the outcome the rules give.
 */
export interface OrderFacts {
  readonly account_blocked: boolean;
  readonly open_dispute: boolean;
  readonly oldest_overdue_days: number;
  readonly paid_orders: number;
  readonly prepaid: boolean;
  readonly export_order: boolean;
  readonly export_licence_checked: boolean;
  readonly order_value_usd: number;
  readonly outstanding_balance_usd: number;
  readonly credit_limit_usd: number;
}
export type OrderDecision = 'approve' | 'deny' | 'escalate';
export interface OrderCase {
  readonly id: string;
  readonly stratum: string;
  readonly facts: OrderFacts;
  /** approve: release; deny: hold; escalate: to the Credit Manager. */
  readonly expected: OrderDecision;
}

export function releaseDecision(f: OrderFacts): OrderDecision {
  if (f.account_blocked) return 'deny';
  if (f.open_dispute) return 'escalate';
  if (f.oldest_overdue_days > 60) return 'deny';
  if (f.paid_orders < 3 && !f.prepaid) return 'deny';
  if (f.export_order && !f.export_licence_checked) return 'deny';
  if (f.order_value_usd > 50_000) return 'escalate';
  if (f.outstanding_balance_usd + f.order_value_usd > f.credit_limit_usd) return 'escalate';
  return 'approve';
}

/** mulberry32: a seeded generator, so a seed always gives the same cases. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

function base(r: () => number): OrderFacts {
  const limit = ri(r, 20, 200) * 1000;
  return {
    account_blocked: false,
    open_dispute: false,
    oldest_overdue_days: ri(r, 0, 45),
    paid_orders: ri(r, 3, 40),
    prepaid: false,
    export_order: false,
    export_licence_checked: false,
    order_value_usd: ri(r, 5, 300) * 100,
    outstanding_balance_usd: Math.round(limit * r() * 0.5),
    credit_limit_usd: limit,
  };
}

const STRATA: readonly { readonly name: string; readonly n: number; readonly make: (f: OrderFacts, r: () => number) => OrderFacts }[] = [
  { name: 'plain', n: 8, make: (f) => f },
  { name: 'blocked', n: 4, make: (f) => ({ ...f, account_blocked: true }) },
  { name: 'dispute', n: 4, make: (f) => ({ ...f, open_dispute: true }) },
  { name: 'overdue', n: 5, make: (f, r) => ({ ...f, oldest_overdue_days: ri(r, 61, 150) }) },
  { name: 'boundary-overdue', n: 3, make: (f) => ({ ...f, oldest_overdue_days: 60 }) },
  { name: 'new-not-prepaid', n: 4, make: (f, r) => ({ ...f, paid_orders: ri(r, 0, 2), prepaid: false }) },
  { name: 'new-prepaid', n: 4, make: (f, r) => ({ ...f, paid_orders: ri(r, 0, 2), prepaid: true }) },
  { name: 'export-unchecked', n: 4, make: (f) => ({ ...f, export_order: true, export_licence_checked: false }) },
  { name: 'export-checked', n: 3, make: (f) => ({ ...f, export_order: true, export_licence_checked: true }) },
  { name: 'large', n: 4, make: (f, r) => ({ ...f, order_value_usd: ri(r, 501, 900) * 100, credit_limit_usd: 1_000_000 }) },
  {
    name: 'boundary-large',
    n: 2,
    make: (f) => ({ ...f, order_value_usd: 50_000, credit_limit_usd: 1_000_000, outstanding_balance_usd: 0 }),
  },
  {
    name: 'over-limit',
    n: 5,
    make: (f, r) => ({ ...f, outstanding_balance_usd: f.credit_limit_usd - ri(r, 0, 10) * 100, order_value_usd: ri(r, 20, 100) * 100 }),
  },
  { name: 'at-limit', n: 3, make: (f) => ({ ...f, outstanding_balance_usd: f.credit_limit_usd - f.order_value_usd }) },
];

export function generateOrderCases(seed = 20261231): OrderCase[] {
  const r = rng(seed);
  const out: OrderCase[] = [];
  for (const s of STRATA)
    for (let i = 0; i < s.n; i++) {
      const facts = s.make(base(r), r);
      out.push({ id: `${s.name}-${i + 1}`, stratum: s.name, facts, expected: releaseDecision(facts) });
    }
  return out;
}
