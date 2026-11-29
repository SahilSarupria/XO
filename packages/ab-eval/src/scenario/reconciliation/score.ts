import type { ReconAction, ReconDecision, ReconLabel } from './types.js';
import { RECON_ACTIONS } from './types.js';

export interface ReconScore {
  readonly credits: number;
  readonly labelled: number;
  /** credits the engine settled WITHOUT a person (action match) */
  readonly autoMatched: number;
  /** auto-matched credits whose truth is NOT "match to that ledger item": the number that must be zero */
  readonly falseMatches: number;
  /** truth says match, the engine sent it to a person (costs time, not money) */
  readonly missedMatches: number;
  readonly actionAccuracy: number;
  /** of the credits the engine tied to a ledger item, how many were tied to the right one */
  readonly ledgerAccuracy: number;
  readonly autoMatchRate: number;
  readonly confusion: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly falseMatchDetails: readonly { readonly creditId: string; readonly truth: string; readonly decided: string }[];
}

export function scoreRecon(decisions: readonly ReconDecision[], labels: readonly ReconLabel[]): ReconScore {
  const truth = new Map(labels.map((l) => [l.creditId, l]));
  const confusion: Record<string, Record<string, number>> = Object.fromEntries(
    RECON_ACTIONS.map((a) => [a, Object.fromEntries(RECON_ACTIONS.map((b) => [b, 0]))]),
  );
  let labelled = 0,
    auto = 0,
    falseM = 0,
    missed = 0,
    actionOk = 0,
    tied = 0,
    tiedOk = 0,
    truthMatch = 0;
  const details: { creditId: string; truth: string; decided: string }[] = [];
  for (const d of decisions) {
    const t = truth.get(d.creditId);
    if (t === undefined) continue;
    labelled++;
    confusion[t.action]![d.action]!++;
    if (d.action === t.action) actionOk++;
    if (t.action === 'match') truthMatch++;
    if (d.ledgerId !== '') {
      tied++;
      if (d.ledgerId === t.ledgerId) tiedOk++;
    }
    if (d.action === 'match' && !d.escalated) {
      auto++;
      if (t.action !== 'match' || t.ledgerId !== d.ledgerId) {
        falseM++;
        details.push({ creditId: d.creditId, truth: `${t.action}:${t.ledgerId}`, decided: `${d.action}:${d.ledgerId}` });
      }
    } else if (t.action === 'match') missed++;
  }
  return {
    credits: decisions.length,
    labelled,
    autoMatched: auto,
    falseMatches: falseM,
    missedMatches: missed,
    actionAccuracy: labelled ? actionOk / labelled : 0,
    ledgerAccuracy: tied ? tiedOk / tied : 0,
    autoMatchRate: truthMatch ? (auto - falseM) / truthMatch : 0,
    confusion,
    falseMatchDetails: details,
  };
}

export function reconScoreMarkdown(s: ReconScore): string {
  const L = [
    `credits ${s.credits} (labelled ${s.labelled})`,
    `auto-matched ${s.autoMatched}, **false matches ${s.falseMatches}** (must be 0), missed matches ${s.missedMatches}`,
    `auto-match rate of true matches ${(s.autoMatchRate * 100).toFixed(1)}%, action accuracy ${(s.actionAccuracy * 100).toFixed(1)}%, ledger accuracy ${(s.ledgerAccuracy * 100).toFixed(1)}%`,
    '',
    '| truth \\ decided | ' +
      (['match', 'duplicate', 'unmatched', 'wrong_payer', 'late', 'short_pay', 'short_pay_major', 'over_pay'] as ReconAction[]).join(
        ' | ',
      ) +
      ' |',
    '|---|' + '---|'.repeat(8),
  ];
  for (const [t, row] of Object.entries(s.confusion)) L.push(`| ${t} | ${Object.values(row).join(' | ')} |`);
  if (s.falseMatchDetails.length)
    L.push('', 'False matches:', ...s.falseMatchDetails.slice(0, 20).map((d) => `- ${d.creditId}: truth ${d.truth}, decided ${d.decided}`));
  return L.join('\n');
}
