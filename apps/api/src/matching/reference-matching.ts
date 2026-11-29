/**
 * G-8 (D-C10) — matching what arrived against what was expected, by the reference it quotes. Generic: two tables with named column
 * roles (an expected table: id, reference, party, amount, due date; a received table: id, date, amount, free text), no industry
 * words, no per-sender patterns. It never guesses: a received row quoting no expected reference, or more than one, is reported as
 * such and has no candidate. For every row it computes the facts a compiled decision tree reads, each with the text that justifies
 * it. It decides nothing; the tree does.
 */

export interface ExpectedRow {
  readonly id: string;
  readonly reference: string;
  readonly party: string;
  readonly amount: number;
  /** yyyy-mm-dd */
  readonly dueDate: string;
}

export interface ReceivedRow {
  readonly id: string;
  /** yyyy-mm-dd */
  readonly date: string;
  readonly amount: number;
  readonly text: string;
}

/** The generic facts, by name. A request maps the tree's input names onto these. */
export const MATCH_FACTS = ['reference_found', 'counterpart_named', 'repeats_settled', 'days_after_due', 'amount_difference_pct'] as const;
export type MatchFact = (typeof MATCH_FACTS)[number];

export interface MatchedRow {
  readonly receivedId: string;
  /** the one expected row whose reference the text quotes; absent when none or several */
  readonly candidate?: string;
  readonly facts: Readonly<Record<MatchFact, boolean | number>>;
  /** the text behind the facts: which reference was found where, whether the party was named */
  readonly evidence: string;
}

const alnum = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const daysBetween = (a: string, b: string): number => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

/** The ways a party may be named in free text: its first two words, its full name, and any aliases the request gives. */
function namesOf(party: string, aliases: Readonly<Record<string, readonly string[]>>): string[] {
  const own = party.toLowerCase().split(/\s+/).slice(0, 2).join(' ');
  return [own, party.toLowerCase(), ...(aliases[party] ?? []).map((a) => a.toLowerCase())].filter((a) => a.length >= 2);
}

/**
 * Reads each received row, in date order, against the expected rows. `settled` is called with the candidate once the caller's
 * decision settles a row, so a later row repeating a settled amount for the same expected row is reported as a repeat.
 */
export function* matchRows(
  received: readonly ReceivedRow[],
  expected: readonly ExpectedRow[],
  aliases: Readonly<Record<string, readonly string[]>> = {},
): Generator<MatchedRow, void, { readonly settled: boolean } | undefined> {
  const refs = expected.map((e) => ({ row: e, key: alnum(e.reference) })).filter((r) => r.key.length >= 4);
  const settledAmounts = new Map<string, number[]>();
  const ordered = [...received].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const c of ordered) {
    const text = alnum(c.text);
    const hits = refs.filter((r) => text.includes(r.key));
    // the longest reference wins when one contains another; two different references in one text is ambiguous
    const longest = hits.filter((h) => !hits.some((o) => o !== h && o.key.length > h.key.length && o.key.includes(h.key)));
    if (longest.length !== 1) {
      yield {
        receivedId: c.id,
        facts: { reference_found: false, counterpart_named: false, repeats_settled: false, days_after_due: 0, amount_difference_pct: 0 },
        evidence:
          longest.length === 0 ? 'no expected reference found in the text' : `ambiguous: ${longest.length} expected references in the text`,
      };
      continue;
    }
    const row = longest[0]!.row;
    const named = namesOf(row.party, aliases).some((n) => c.text.toLowerCase().includes(n));
    const repeats = (settledAmounts.get(row.id) ?? []).includes(c.amount);
    const answer = yield {
      receivedId: c.id,
      candidate: row.id,
      facts: {
        reference_found: true,
        counterpart_named: named,
        repeats_settled: repeats,
        days_after_due: daysBetween(c.date, row.dueDate),
        amount_difference_pct: row.amount === 0 ? 0 : ((row.amount - c.amount) / row.amount) * 100,
      },
      evidence: `reference ${row.reference} found in the text${named ? `; ${row.party} named` : '; the party is not named'}`,
    };
    if (answer?.settled === true) settledAmounts.set(row.id, [...(settledAmounts.get(row.id) ?? []), c.amount]);
  }
}
