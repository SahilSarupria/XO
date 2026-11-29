import { classifyPayment, type ReconFacts } from './rules.js';
import type { BankCredit, LedgerItem, ReconLabel } from './types.js';

export interface ReconDataset {
  readonly ledger: LedgerItem[];
  readonly bank: BankCredit[];
  readonly labels: ReconLabel[];
  /** the facts behind each label (what an extraction step should read out of the line) */
  readonly facts: Record<string, ReconFacts>;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAYERS: ReadonlyArray<{ name: string; short: string; prefix: string }> = [
  { name: 'Northwind Assurance', short: 'NWA', prefix: 'NW' },
  { name: 'Bluepeak General Insurance', short: 'BPK', prefix: 'BP' },
  { name: 'Cedar Mutual Life', short: 'CML', prefix: 'CM' },
  { name: 'Delta Shield Insurance', short: 'DSH', prefix: 'DS' },
  { name: 'Evergreen Cover', short: 'EVG', prefix: 'EG' },
];
const addDays = (iso: string, d: number): string => new Date(Date.parse(iso) + d * 86_400_000).toISOString().slice(0, 10);

/**
 * Synthetic payments with ground truth: messy narrations (order, case, spacing, punctuation, noise), partial payments, duplicates,
 * wrong payers, late payments and credits that quote no reference at all. Truth comes from the desk rules applied to the facts the
 * generator knows, never from the engine under test.
 */
export function generateReconDataset(seed = 7, n = 200): ReconDataset {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const ledger: LedgerItem[] = [];
  const bank: BankCredit[] = [];
  const labels: ReconLabel[] = [];
  const facts: Record<string, ReconFacts> = {};
  for (let i = 0; i < n; i++) {
    const p = pick(PAYERS);
    const reference = `${p.prefix}-${2000 + Math.floor(r() * 900)}-${String(Math.floor(r() * 900000) + 100000)}`;
    const expectedAmount = Math.round((8000 + r() * 90000) * 100) / 100;
    const dueDate = addDays('2026-01-05', Math.floor(r() * 300));
    const item: LedgerItem = { id: `L${String(i + 1).padStart(4, '0')}`, reference, payer: p.name, expectedAmount, dueDate };
    ledger.push(item);
    const roll = r();
    const kind =
      roll < 0.5
        ? 'match'
        : roll < 0.57
          ? 'short_pay'
          : roll < 0.61
            ? 'short_pay_major'
            : roll < 0.66
              ? 'over_pay'
              : roll < 0.73
                ? 'late'
                : roll < 0.78
                  ? 'wrong_payer'
                  : roll < 0.86
                    ? 'duplicate'
                    : 'unmatched';
    const mkNarration = (payerShort: string, ref: string, noRef = false): string => {
      const refForm = pick([ref, ref.replace(/-/g, ' '), ref.replace(/-/g, ''), ref.toLowerCase()]);
      const noise = pick(['', ' PREM', ' ref', ' ADV', ' INW']);
      const shown = noRef ? pick(['PREMIUM', 'POLICY PAYMENT', 'AS PER MAIL', 'ADJ']) : refForm;
      return pick([
        `NEFT/${payerShort}/${shown}${noise}/UTR${Math.floor(r() * 1e8)}`,
        `RTGS ${payerShort} POL ${shown}${noise}`,
        `${shown} PREMIUM FROM ${payerShort}`,
        `UPI-${payerShort}-${shown}${noise}`,
      ]);
    };
    let amount = expectedAmount;
    let date = addDays(dueDate, Math.floor(r() * 25) - 5);
    if (kind === 'short_pay') amount = Math.round(expectedAmount * (1 - (0.01 + r() * 0.08)) * 100) / 100;
    if (kind === 'short_pay_major') amount = Math.round(expectedAmount * (1 - (0.12 + r() * 0.4)) * 100) / 100;
    if (kind === 'over_pay') amount = Math.round(expectedAmount * (1 + 0.01 + r() * 0.08) * 100) / 100;
    if (kind === 'late') date = addDays(dueDate, 31 + Math.floor(r() * 60));
    if (kind === 'match' && r() < 0.3) amount = Math.round(expectedAmount * (1 - r() * 0.004) * 100) / 100; // rounding noise inside tolerance
    const payerShort = kind === 'wrong_payer' ? pick(PAYERS.filter((q) => q.name !== p.name)).short : p.short;
    const id = `B${String(bank.length + 1).padStart(4, '0')}`;
    const noRef = kind === 'unmatched';
    bank.push({ id, date, amount, narration: mkNarration(payerShort, reference, noRef) });
    const f: ReconFacts = {
      reference_found: !noRef,
      payer_matches_policy: kind !== 'wrong_payer',
      repeats_reconciled_payment: false,
      days_after_due: Math.round((Date.parse(date) - Date.parse(dueDate)) / 86_400_000),
      amount_difference_pct: ((expectedAmount - amount) / expectedAmount) * 100,
    };
    const action = classifyPayment(f).action;
    labels.push({ creditId: id, ledgerId: noRef ? '' : item.id, action });
    facts[id] = f;
    if (kind === 'duplicate') {
      // a second credit for the same item and amount, after a first that reconciled cleanly (so the first is forced to be a clean match)
      const first = bank[bank.length - 1]!;
      bank[bank.length - 1] = { ...first, amount: expectedAmount, date: addDays(dueDate, 2) };
      facts[id] = { ...f, days_after_due: 2, amount_difference_pct: 0 };
      labels[labels.length - 1] = { creditId: id, ledgerId: item.id, action: 'match' };
      const id2 = `B${String(bank.length + 1).padStart(4, '0')}`;
      bank.push({ id: id2, date: addDays(dueDate, 6), amount: expectedAmount, narration: mkNarration(p.short, reference) });
      const f2: ReconFacts = {
        reference_found: true,
        payer_matches_policy: true,
        repeats_reconciled_payment: true,
        days_after_due: 6,
        amount_difference_pct: 0,
      };
      facts[id2] = f2;
      labels.push({ creditId: id2, ledgerId: item.id, action: classifyPayment(f2).action });
    }
  }
  return { ledger, bank, labels, facts };
}

/** The matcher config that goes with the synthetic data: how its narrations abbreviate the payers. */
export const RECON_SYNTH_MATCHER_CONFIG = {
  payerAliases: Object.fromEntries(PAYERS.map((p) => [p.name, [p.short.toLowerCase()]])),
} as const;
export const RECON_SYNTH_PAYER_ALIASES: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  PAYERS.map((p) => [p.name, [p.short]]),
);
