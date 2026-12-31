/**
 * X5 (SPECIFICATION §4) — what a catalogue's sales owe the people who made what was sold: a double-entry, hash-chained settlement
 * ledger (no blockchain), kept with the catalogue.
 *
 * A sale credits each recipient their share of what was paid, by the license's royalty split (basis points summing to 10,000),
 * after the instance's platform fee (`XO_REGISTRY_PLATFORM_BPS`, default 0) is taken; shares are whole minor units (paise, cents),
 * the rounding left over going by the largest remainder, so every sale's lines sum exactly to what was paid. A payout records money
 * sent to a recipient (by bank transfer or the like, with its reference) and can never exceed what they are owed.
 *
 * Each entry holds the hash of the one before it; reading the ledger checks the whole chain, so an edited, removed or reordered
 * entry is found. Balances are always worked out from the entries, never stored beside them.
 */
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';

export interface RoyaltyShare {
  readonly role: 'primary_author' | 'co_author' | 'reviewer' | 'dataset_contributor' | 'platform';
  /** Who is paid: a DID, or the name the catalogue knows them by. */
  readonly recipient: string;
  readonly bps: number;
}

export interface LedgerLine {
  /** `cash:<CUR>` (what was received), `payable:<recipient>` (owed to them), `platform` (the instance's fee). */
  readonly account: string;
  readonly debit: number;
  readonly credit: number;
}

export interface LedgerEntry {
  readonly seq: number;
  readonly at: string;
  readonly kind: 'sale' | 'refund' | 'payout';
  readonly currency: string;
  /** The order a sale settles, or the reference of a payout. */
  readonly reference: string;
  readonly lines: readonly LedgerLine[];
  readonly prevHash: string;
  readonly hash: string;
}

const GENESIS = '0'.repeat(64);
const hashOf = (e: Omit<LedgerEntry, 'hash'>): string => createHash('sha256').update(JSON.stringify(e)).digest('hex');

/** A split as published: roles, recipients, basis points summing to 10,000. Throws INVALID_ARGUMENT otherwise. */
export function checkSplit(raw: unknown): RoyaltyShare[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 20)
    throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, '"royaltySplit" lists one to twenty recipients');
  const roles = new Set(['primary_author', 'co_author', 'reviewer', 'dataset_contributor', 'platform']);
  const out: RoyaltyShare[] = raw.map((s, i) => {
    const o = s as Partial<RoyaltyShare>;
    if (typeof o !== 'object' || o === null || !roles.has(String(o.role)))
      throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, `royaltySplit[${i}].role is one of ${[...roles].join(', ')}`);
    if (typeof o.recipient !== 'string' || !/^[\p{L}\p{N} .:_@'’()-]{1,120}$/u.test(o.recipient))
      throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, `royaltySplit[${i}].recipient names who is paid (a DID or a name)`);
    if (!Number.isInteger(o.bps) || (o.bps as number) <= 0 || (o.bps as number) > 10_000)
      throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, `royaltySplit[${i}].bps is a whole number of basis points, 1 to 10000`);
    return { role: o.role as RoyaltyShare['role'], recipient: o.recipient, bps: o.bps as number };
  });
  const total = out.reduce((a, s) => a + s.bps, 0);
  if (total !== 10_000)
    throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, `the royalty split sums to ${total} basis points, not 10000`);
  if (new Set(out.map((s) => s.recipient)).size !== out.length)
    throw new XoError(ErrorCode.REGISTRY_ROYALTY_SPLIT_INVALID, 'each recipient appears once in a royalty split');
  return out;
}

/** `amount` split by `bps` (summing to 10,000) in whole units: largest remainder, ties to the earlier share. */
export function apportion(amount: number, bps: readonly number[]): number[] {
  const exact = bps.map((b) => (amount * b) / 10_000);
  const floors = exact.map(Math.floor);
  let left = amount - floors.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    floors[i]! += 1;
    left--;
  }
  return floors;
}

/**
 * The lines of one sale: cash in, the platform fee, then (M10, a partner's XO) the catalogue's commission of what is left, then each
 * recipient's share of the rest.
 */
export function saleLines(
  amount: number,
  currency: string,
  split: readonly RoyaltyShare[],
  platformBps: number,
  commission?: { readonly recipient: string; readonly bps: number },
): LedgerLine[] {
  const fee = Math.floor((amount * platformBps) / 10_000);
  const cut = commission === undefined ? 0 : Math.floor(((amount - fee) * commission.bps) / 10_000);
  const shares = apportion(
    amount - fee - cut,
    split.map((s) => s.bps),
  );
  return [
    { account: `cash:${currency}`, debit: amount, credit: 0 },
    ...(fee > 0 ? [{ account: 'platform', debit: 0, credit: fee }] : []),
    ...(cut > 0 && commission !== undefined ? [{ account: `payable:${commission.recipient}`, debit: 0, credit: cut }] : []),
    ...split.map((s, i) => ({ account: `payable:${s.recipient}`, debit: 0, credit: shares[i]! })),
  ].filter((l) => l.debit > 0 || l.credit > 0 || l.account.startsWith('cash:'));
}

export interface RecipientBalance {
  readonly recipient: string;
  readonly currency: string;
  readonly earned: number;
  readonly paidOut: number;
  readonly owed: number;
}

export class SettlementLedger {
  private readonly file: string;
  private chain: Promise<unknown> = Promise.resolve();

  constructor(dir: string) {
    this.file = join(dir, 'settlement.jsonl');
  }

  /** Every entry, the chain checked. Throws INTEGRITY when an entry was changed, removed or reordered. */
  async entries(): Promise<LedgerEntry[]> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch {
      return [];
    }
    const out: LedgerEntry[] = [];
    let prev = GENESIS;
    for (const [i, line] of text.split('\n').entries()) {
      if (line.trim() === '') continue;
      const e = JSON.parse(line) as LedgerEntry;
      const { hash, ...rest } = e;
      if (e.seq !== out.length + 1 || e.prevHash !== prev || hashOf(rest) !== hash)
        throw new XoError(ErrorCode.REGISTRY_LEDGER_TAMPERED, `the settlement ledger does not check out at line ${i + 1}`);
      const debits = e.lines.reduce((a, l) => a + l.debit, 0);
      const credits = e.lines.reduce((a, l) => a + l.credit, 0);
      if (debits !== credits) throw new XoError(ErrorCode.REGISTRY_LEDGER_TAMPERED, `settlement entry ${e.seq} does not balance`);
      out.push(e);
      prev = hash;
    }
    return out;
  }

  private append(
    make: (prev: { seq: number; hash: string }, all: readonly LedgerEntry[]) => Omit<LedgerEntry, 'seq' | 'prevHash' | 'hash'> | undefined,
  ): Promise<LedgerEntry | undefined> {
    const run = this.chain
      .catch(() => undefined)
      .then(async () => {
        const all = await this.entries();
        const last = all[all.length - 1];
        const body = make({ seq: last?.seq ?? 0, hash: last?.hash ?? GENESIS }, all);
        if (body === undefined) return undefined;
        const entry0 = { ...body, seq: (last?.seq ?? 0) + 1, prevHash: last?.hash ?? GENESIS };
        const entry: LedgerEntry = { ...entry0, hash: hashOf(entry0) };
        await mkdir(join(this.file, '..'), { recursive: true });
        await appendFile(this.file, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
        return entry;
      });
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /** Records a sale once: a sale for an order already settled is not recorded again (undefined). */
  recordSale(input: {
    readonly orderId: string;
    readonly amount: number;
    readonly currency: string;
    readonly split: readonly RoyaltyShare[];
    readonly platformBps: number;
    /** M10: a partner's XO: the catalogue's commission. */
    readonly commission?: { readonly recipient: string; readonly bps: number };
  }): Promise<LedgerEntry | undefined> {
    if (!Number.isInteger(input.amount) || input.amount <= 0)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a sale is a positive whole amount');
    return this.append((_p, all) =>
      all.some((e) => e.kind === 'sale' && e.reference === input.orderId)
        ? undefined
        : {
            at: new Date().toISOString(),
            kind: 'sale',
            currency: input.currency,
            reference: input.orderId,
            lines: saleLines(input.amount, input.currency, input.split, input.platformBps, input.commission),
          },
    );
  }

  /**
   * Reverses a sale (a refund): every line of the sale, the other way round. A recipient already paid their share then owes it
   * back (a negative balance). Refunding the same order again records nothing (undefined); an order never sold, likewise.
   */
  recordRefund(orderId: string): Promise<LedgerEntry | undefined> {
    return this.append((_p, all) => {
      const sale = all.find((e) => e.kind === 'sale' && e.reference === orderId);
      if (sale === undefined || all.some((e) => e.kind === 'refund' && e.reference === orderId)) return undefined;
      return {
        at: new Date().toISOString(),
        kind: 'refund',
        currency: sale.currency,
        reference: orderId,
        lines: sale.lines.map((l) => ({ account: l.account, debit: l.credit, credit: l.debit })),
      };
    });
  }

  /** Records money sent to a recipient; never more than they are owed. */
  async recordPayout(input: {
    readonly recipient: string;
    readonly amount: number;
    readonly currency: string;
    readonly reference: string;
  }): Promise<LedgerEntry> {
    if (!Number.isInteger(input.amount) || input.amount <= 0)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"amount" is a positive whole number of the currency’s smallest unit');
    const entry = await this.append((_p, all) => {
      const owed = balances(all).find((b) => b.recipient === input.recipient && b.currency === input.currency)?.owed ?? 0;
      if (input.amount > owed)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `${input.recipient} is owed ${owed} ${input.currency}; a payout cannot be more`);
      return {
        at: new Date().toISOString(),
        kind: 'payout',
        currency: input.currency,
        reference: input.reference,
        lines: [
          { account: `payable:${input.recipient}`, debit: input.amount, credit: 0 },
          { account: `cash:${input.currency}`, debit: 0, credit: input.amount },
        ],
      };
    });
    return entry!;
  }
}

/** What each recipient has earned (net of refunds), been paid and is owed, per currency, from the entries. */
export function balances(entries: readonly LedgerEntry[]): RecipientBalance[] {
  const map = new Map<string, { recipient: string; currency: string; earned: number; paidOut: number }>();
  for (const e of entries)
    for (const l of e.lines) {
      if (!l.account.startsWith('payable:')) continue;
      const recipient = l.account.slice('payable:'.length);
      const key = `${recipient}\u0000${e.currency}`;
      const b = map.get(key) ?? { recipient, currency: e.currency, earned: 0, paidOut: 0 };
      // a refund takes back what the sale earned; a payout is what was sent
      if (e.kind === 'refund') b.earned -= l.debit - l.credit;
      else if (e.kind === 'payout') b.paidOut += l.debit - l.credit;
      else b.earned += l.credit - l.debit;
      map.set(key, b);
    }
  return [...map.values()]
    .map((b) => ({ ...b, owed: b.earned - b.paidOut }))
    .sort((a, b) => a.currency.localeCompare(b.currency) || a.recipient.localeCompare(b.recipient));
}
