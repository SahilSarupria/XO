import type { BankCredit, LedgerItem, ReconAction, ReconDecision } from './types.js';
import { classifyPayment } from './rules.js';

/**
 * A deterministic reference reconciliation engine: the thing an XO-built workflow is measured against. It never guesses. A credit
 * whose reference it cannot find, or finds more than one of, is "unmatched" and goes to a person; every decision names the text
 * that justifies it. Reference detection needs no per-insurer patterns by default: it looks for any ledger reference, ignoring
 * punctuation, spacing and case, inside the narration (so "NW 2201-488213" finds NW2201488213).
 */
export interface MatcherConfig {
  /** per canonical payer name, extra lower-case substrings that identify them in a narration (abbreviations); default: first two words of the name */
  readonly payerAliases?: Readonly<Record<string, readonly string[]>>;
  readonly tolerancePct?: number;
  readonly majorShortPct?: number;
  readonly lateDays?: number;
}

const alnum = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const days = (a: string, b: string): number => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

function aliasesOf(payer: string, cfg: MatcherConfig): string[] {
  const own = payer.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
  return [own, payer.toLowerCase(), ...(cfg.payerAliases?.[payer] ?? []).map((a) => a.toLowerCase())];
}

export function reconcile(bank: readonly BankCredit[], ledger: readonly LedgerItem[], cfg: MatcherConfig = {}): ReconDecision[] {
  const refs = ledger.map((l) => ({ item: l, key: alnum(l.reference) })).filter((r) => r.key.length >= 4);
  const payers = [...new Set(ledger.map((l) => l.payer))];
  const settled = new Map<string, number[]>(); // ledgerId -> amounts already reconciled as a match
  const out: ReconDecision[] = [];
  const ordered = [...bank].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const c of ordered) {
    const text = alnum(c.narration);
    const hits = refs.filter((r) => text.includes(r.key));
    // the longest reference wins when one contains another; two different references in one line is ambiguous
    const longest = hits.filter((h) => !hits.some((o) => o !== h && o.key.length > h.key.length && o.key.includes(h.key)));
    if (longest.length !== 1) {
      out.push({
        creditId: c.id,
        ledgerId: '',
        action: 'unmatched',
        evidence:
          longest.length === 0
            ? 'no ledger reference found in the narration'
            : `ambiguous: ${longest.length} ledger references in the narration`,
        escalated: true,
      });
      continue;
    }
    const item = longest[0]!.item;
    const low = c.narration.toLowerCase();
    const payerOk = aliasesOf(item.payer, cfg).some((a) => low.includes(a));
    const repeats = (settled.get(item.id) ?? []).includes(c.amount);
    const f = {
      reference_found: true,
      payer_matches_policy: payerOk,
      repeats_reconciled_payment: repeats,
      days_after_due: days(c.date, item.dueDate),
      amount_difference_pct: ((item.expectedAmount - c.amount) / item.expectedAmount) * 100,
    };
    const tol = cfg.tolerancePct ?? 0.5;
    const late = cfg.lateDays ?? 30;
    const major = cfg.majorShortPct ?? 10;
    // the same rule order as the desk manual, with the desk's thresholds taken from the config
    let action: ReconAction;
    if (!f.payer_matches_policy) action = 'wrong_payer';
    else if (f.repeats_reconciled_payment) action = 'duplicate';
    else if (f.days_after_due > late) action = 'late';
    else if (Math.abs(f.amount_difference_pct) <= tol) action = 'match';
    else if (f.amount_difference_pct > major) action = 'short_pay_major';
    else if (f.amount_difference_pct > tol) action = 'short_pay';
    else action = 'over_pay';
    if (cfg.tolerancePct === undefined && cfg.lateDays === undefined && cfg.majorShortPct === undefined) action = classifyPayment(f).action; // defaults ARE the manual
    if (action === 'match') settled.set(item.id, [...(settled.get(item.id) ?? []), c.amount]);
    out.push({
      creditId: c.id,
      ledgerId: item.id,
      action,
      evidence: `reference ${item.reference} found in the narration${payerOk ? `; payer ${item.payer} named` : '; payer not named'}`,
      escalated: action !== 'match',
    });
  }
  void payers;
  return out;
}
