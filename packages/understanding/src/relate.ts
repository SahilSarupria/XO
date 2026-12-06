/**
 * Phase 7 — how two datasets relate: which column of a reference dataset and which of a reported one carry the same identifiers,
 * proposed from the overlap of their normalised values, with the counts a person needs to judge it (matched, only in the
 * reference, only in the reported, and keys that appear more than once and so cannot be matched by themselves). Exact normalised
 * identifiers only: a similar identifier is never the same one.
 */

export interface KeyedRows {
  /** Column name to the values of that column, one per row (undefined where the row has none). */
  readonly columns: Readonly<Record<string, readonly (string | undefined)[]>>;
  readonly rows: number;
}

export interface JoinProposal {
  readonly referenceColumn: string;
  readonly reportedColumn: string;
  readonly matched: number;
  readonly onlyInReference: number;
  readonly onlyInReported: number;
  /** Keys that appear more than once on either side. */
  readonly ambiguous: number;
  /** matched over the smaller side's distinct keys. */
  readonly overlap: number;
}

/** An identifier as compared: upper case, letters and digits only. */
export const keyOf = (v: string): string =>
  v
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

function counts(values: readonly (string | undefined)[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const v of values) {
    if (v === undefined) continue;
    const k = keyOf(v);
    if (k.length < 2) continue;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

/** The overlap of one pair of columns. */
export function overlapOf(
  ref: readonly (string | undefined)[],
  rep: readonly (string | undefined)[],
  referenceColumn = '',
  reportedColumn = '',
): JoinProposal {
  const a = counts(ref);
  const b = counts(rep);
  let matched = 0;
  let ambiguous = 0;
  for (const [k, n] of a) {
    if (b.has(k)) matched++;
    if (n > 1 || (b.get(k) ?? 0) > 1) ambiguous++;
  }
  for (const [k, n] of b) if (!a.has(k) && n > 1) ambiguous++;
  const onlyInReference = [...a.keys()].filter((k) => !b.has(k)).length;
  const onlyInReported = [...b.keys()].filter((k) => !a.has(k)).length;
  const smaller = Math.min(a.size, b.size);
  return {
    referenceColumn,
    reportedColumn,
    matched,
    onlyInReference,
    onlyInReported,
    ambiguous,
    overlap: smaller === 0 ? 0 : Math.round((matched / smaller) * 1000) / 1000,
  };
}

/** Every pair of candidate key columns, best overlap first; pairs that share nothing are left out. */
export function proposeJoins(
  reference: KeyedRows,
  reported: KeyedRows,
  candidates: { readonly reference: readonly string[]; readonly reported: readonly string[] },
): JoinProposal[] {
  const out: JoinProposal[] = [];
  for (const rc of candidates.reference)
    for (const pc of candidates.reported) {
      const r = reference.columns[rc];
      const p = reported.columns[pc];
      if (r === undefined || p === undefined) continue;
      const o = overlapOf(r, p, rc, pc);
      if (o.matched > 0) out.push(o);
    }
  return out.sort((x, y) => y.matched - x.matched || y.overlap - x.overlap);
}
