import type { CandidateView } from '../platform/wire-ledgers';

/**
 * The designs XO offers for a goal, grouped the way a person decides between them. Designs that differ in one choice only are one
 * option with that choice, not two look-alike cards:
 *   - an installed design and its variants differ in how close two amounts must be to agree (`tolerance`);
 *   - two designs XO built that compare the same two kinds of document differ in which one is right when they disagree (`direction`).
 */
export interface DesignGroup {
  readonly key: string;
  readonly options: readonly CandidateView[];
  readonly choice?: 'tolerance' | 'direction';
}

const baseOf = (id: string) => id.replace(/\.tolerance-[\d.]+$/, '');

export function groupDesigns(candidates: readonly CandidateView[]): DesignGroup[] {
  const groups = new Map<string, CandidateView[]>();
  for (const c of candidates) {
    const k =
      c.construction !== undefined
        ? `built:${c.construction.ledger !== undefined ? 'ledger' : 'compare'}:${[c.construction.reference, c.construction.reported].sort().join('|')}`
        : c.from === 'model'
          ? `model:${c.digest}`
          : `design:${baseOf(c.blueprintId)}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  return [...groups.entries()].map(([key, options]) => ({
    key,
    options,
    ...(options.length > 1 ? { choice: key.startsWith('built:') ? ('direction' as const) : ('tolerance' as const) } : {}),
  }));
}

/** Money in words: "₹1", "₹10", "USD 5". */
export function money(n: number, currency = 'INR'): string {
  const v = Number.isInteger(n) ? String(n) : n.toFixed(2);
  return currency === 'INR' ? `₹${v}` : `${currency} ${v}`;
}

/** "Payable, Sheet2 and 9 × Brokerage statement (per policy)": what a design leaves out, without repeating a name. */
export function leftOut(names: readonly string[]): { count: number; text: string } {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const parts = [...counts.entries()].map(([n, k]) => (k > 1 ? `${k} × ${n}` : n));
  const text = parts.length <= 1 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  return { count: names.length, text };
}

/** The warning that only asks which side is right: answered by the direction choice itself. */
export const isDirectionQuestion = (w: string) => /which is the reference|is the one to check against/i.test(w);
