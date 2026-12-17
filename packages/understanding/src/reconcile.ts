/**
 * Phase 8 — reconciling what a reference says is due, record by record, against what a reported dataset says (an entitlement
 * reconciliation: per record, not per payment). Decimal-safe: amounts are compared in whole minor units (paise, cents). The
 * default tolerance is zero after rounding to the minor unit; a wider one is only ever a proposal with its evidence, used once a
 * person accepts it. Every result points back at the rows it came from.
 *
 *   matched                 both say the same amount (within the accepted tolerance)
 *   underpaid / overpaid    the reported amount is less / more than the reference
 *   missing_from_reported   in the reference (for a party the reported data covers) but in no reported row
 *   unexpected_in_reported  in a reported row but not in the reference
 *   ambiguous               the key appears more than once on a side: held for a person, never matched by itself
 */

export type ResultCategory = 'matched' | 'underpaid' | 'overpaid' | 'missing_from_reported' | 'unexpected_in_reported' | 'ambiguous';
export const RESULT_CATEGORIES: readonly ResultCategory[] = [
  'matched',
  'underpaid',
  'overpaid',
  'missing_from_reported',
  'unexpected_in_reported',
  'ambiguous',
];

export interface RowRef {
  /** Where the row came from: a document, its table row, and the mapping that read it. */
  readonly sourceId: string;
  readonly row: number;
  readonly mapping?: string;
}

export interface CompareRow {
  readonly key: string;
  /** In minor units (see `toMinor`). */
  readonly amount?: number;
  readonly party?: string;
  /**
   * What tells apart records that share a key (an amendment of an order), as `keyOf` gives it; empty for the record itself.
   * Used only where a key repeats: there, each record is the key and its detail.
   */
  readonly detail?: string;
  readonly ref: RowRef;
}

/**
 * Where a key repeats on either side, and its detail tells every row apart on both sides, each row becomes the record
 * `key/detail` (the key alone for the row with no detail). Elsewhere the key stays as it is; a key whose rows the detail cannot
 * tell apart stays repeated, and is held as ambiguous.
 */
export function refineByDetail(
  reference: readonly CompareRow[],
  reported: readonly CompareRow[],
): { reference: CompareRow[]; reported: CompareRow[] } {
  const count = (rows: readonly CompareRow[]) => {
    const m = new Map<string, CompareRow[]>();
    for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r]);
    return m;
  };
  const a = count(reference);
  const b = count(reported);
  const split = new Set<string>();
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const ra = a.get(key) ?? [];
    const rb = b.get(key) ?? [];
    if (ra.length <= 1 && rb.length <= 1) continue;
    const unique = (rows: readonly CompareRow[]) => new Set(rows.map((r) => r.detail ?? '')).size === rows.length;
    if (unique(ra) && unique(rb)) split.add(key);
  }
  const refine = (r: CompareRow): CompareRow => (split.has(r.key) && (r.detail ?? '') !== '' ? { ...r, key: `${r.key}/${r.detail}` } : r);
  return { reference: reference.map(refine), reported: reported.map(refine) };
}

export interface ReconResult {
  readonly key: string;
  readonly category: ResultCategory;
  readonly expected?: number;
  readonly reported?: number;
  /** reported − expected, in minor units. */
  readonly difference?: number;
  readonly party?: string;
  readonly reference: readonly RowRef[];
  readonly reportedRows: readonly RowRef[];
}

export interface ToleranceProposal {
  /** In minor units. */
  readonly tolerance: number;
  /** How many records it would turn into `matched`, of how many differing. */
  readonly wouldMatch: number;
  readonly differing: number;
  readonly evidence: string;
}

/**
 * G16 — a record only in the reference and one only in the reported data whose keys are nearly the same (a typo, a look-alike
 * character, two characters swapped, the same number under another prefix). Never matched by itself: both stay in their own
 * category, and the pair is offered for a person to confirm. Only a pair each of whose keys has no other near key is offered.
 */
export interface NearMatch {
  readonly referenceKey: string;
  readonly reportedKey: string;
  readonly why: 'look-alike characters' | 'one character differs' | 'two characters swapped' | 'same number, another prefix';
  /** Both sides carry the same amount (a strong sign it is the same record). */
  readonly sameAmount: boolean;
  readonly expected?: number;
  readonly reported?: number;
  readonly reference: readonly RowRef[];
  readonly reportedRows: readonly RowRef[];
}

export interface Reconciliation {
  readonly results: readonly ReconResult[];
  /** G16: likely the same record under keys that differ slightly, for review. */
  readonly nearMatches?: readonly NearMatch[];
  readonly counts: Readonly<Record<ResultCategory, number>>;
  /** Totals in minor units. */
  readonly totals: { readonly expected: number; readonly reported: number; readonly difference: number };
  readonly toleranceProposal?: ToleranceProposal;
}

/** A money value in whole minor units, rounded half away from zero at the second decimal. */
export function toMinor(v: number | string, decimals = 2): number {
  const s = typeof v === 'number' ? v.toFixed(decimals + 2) : v.replace(/[^0-9.\-]/g, '');
  const neg = s.startsWith('-');
  const [whole = '0', frac = ''] = s.replace('-', '').split('.');
  const digits = (frac + '0'.repeat(decimals + 1)).slice(0, decimals + 1);
  const scaled = BigInt(whole === '' ? '0' : whole) * BigInt(10 ** decimals) + BigInt(digits.slice(0, decimals) || '0');
  const rounded = Number(digits[decimals]) >= 5 ? scaled + 1n : scaled;
  const n = Number(rounded);
  return neg && n !== 0 ? -n : n;
}

/** A minor-unit amount back as a decimal string ("1234.50"). */
export function fromMinor(n: number, decimals = 2): string {
  const neg = n < 0;
  const s = String(Math.abs(n)).padStart(decimals + 1, '0');
  return `${neg ? '-' : ''}${s.slice(0, -decimals)}.${s.slice(-decimals)}`;
}

function byKey(rows: readonly CompareRow[]): Map<string, CompareRow[]> {
  const m = new Map<string, CompareRow[]>();
  for (const r of rows) m.set(r.key, [...(m.get(r.key) ?? []), r]);
  return m;
}

/**
 * Reconciles reported rows against reference rows. `scope` limits which reference rows can be "missing": by default those whose
 * party also appears among the matched reference rows (a reference for one party says nothing about another's statements).
 */
export function reconcile(
  reference: readonly CompareRow[],
  reported: readonly CompareRow[],
  o: { readonly tolerance?: number; readonly scopeAllReference?: boolean } = {},
): Reconciliation {
  const tol = Math.max(0, Math.trunc(o.tolerance ?? 0));
  const refined = refineByDetail(reference, reported);
  const ref = byKey(refined.reference);
  const rep = byKey(refined.reported);
  const results: ReconResult[] = [];
  const coveredParties = new Set<string>();
  for (const [key, rows] of rep) {
    const r = ref.get(key);
    if (r === undefined) {
      // only the reported side has it: it is the reporting party's record
      const party = rows[0]!.party !== undefined ? { party: rows[0]!.party } : {};
      if (rows.length > 1) results.push({ key, category: 'ambiguous', reference: [], reportedRows: rows.map((x) => x.ref), ...party });
      else
        results.push({
          key,
          category: 'unexpected_in_reported',
          ...(rows[0]!.amount !== undefined ? { reported: rows[0]!.amount } : {}),
          reference: [],
          reportedRows: [rows[0]!.ref],
          ...party,
        });
      continue;
    }
    for (const x of r) if (x.party !== undefined) coveredParties.add(x.party);
    if (r.length > 1 || rows.length > 1) {
      results.push({
        key,
        category: 'ambiguous',
        reference: r.map((x) => x.ref),
        reportedRows: rows.map((x) => x.ref),
        ...(r[0]!.party !== undefined ? { party: r[0]!.party } : {}),
      });
      continue;
    }
    const e = r[0]!.amount;
    const p = rows[0]!.amount;
    if (e === undefined || p === undefined) {
      results.push({ key, category: 'ambiguous', reference: [r[0]!.ref], reportedRows: [rows[0]!.ref] });
      continue;
    }
    const d = p - e;
    results.push({
      key,
      category: Math.abs(d) <= tol ? 'matched' : d < 0 ? 'underpaid' : 'overpaid',
      expected: e,
      reported: p,
      difference: d,
      ...(r[0]!.party !== undefined ? { party: r[0]!.party } : {}),
      reference: [r[0]!.ref],
      reportedRows: [rows[0]!.ref],
    });
  }
  for (const [key, rows] of ref) {
    if (rep.has(key)) continue;
    const party = rows[0]!.party;
    const inScope =
      o.scopeAllReference === true ||
      (party !== undefined && coveredParties.has(party)) ||
      (party === undefined && coveredParties.size === 0 && reported.length > 0);
    if (!inScope) continue;
    results.push(
      rows.length > 1
        ? { key, category: 'ambiguous', reference: rows.map((x) => x.ref), reportedRows: [], ...(party !== undefined ? { party } : {}) }
        : {
            key,
            category: 'missing_from_reported',
            ...(rows[0]!.amount !== undefined ? { expected: rows[0]!.amount } : {}),
            ...(party !== undefined ? { party } : {}),
            reference: [rows[0]!.ref],
            reportedRows: [],
          },
    );
  }
  results.sort((a, b) => RESULT_CATEGORIES.indexOf(a.category) - RESULT_CATEGORIES.indexOf(b.category) || a.key.localeCompare(b.key));
  const counts = Object.fromEntries(RESULT_CATEGORIES.map((c) => [c, results.filter((x) => x.category === c).length])) as Record<
    ResultCategory,
    number
  >;
  const compared = results.filter((x) => x.expected !== undefined && x.reported !== undefined);
  const totals = {
    expected: compared.reduce((s, x) => s + x.expected!, 0),
    reported: compared.reduce((s, x) => s + x.reported!, 0),
    difference: compared.reduce((s, x) => s + x.difference!, 0),
  };
  const proposal = proposeTolerance(compared, tol);
  const near = nearMatches(
    results.filter((x) => x.category === 'missing_from_reported'),
    results.filter((x) => x.category === 'unexpected_in_reported'),
  );
  return {
    results,
    counts,
    totals,
    ...(near.length > 0 ? { nearMatches: near } : {}),
    ...(proposal !== undefined ? { toleranceProposal: proposal } : {}),
  };
}

const LOOKALIKE: Readonly<Record<string, string>> = { O: '0', Q: '0', D: '0', I: '1', L: '1', S: '5', B: '8', Z: '2', G: '6' };
const plain = (k: string) => k.toUpperCase().replace(/[^A-Z0-9]/g, '');
const lookalike = (k: string) => [...plain(k)].map((c) => LOOKALIKE[c] ?? c).join('');
const digitsOf = (k: string) => k.replace(/\D/g, '');

/** How two keys nearly agree, or undefined. Keys under five characters are too short to call a near match. */
export function nearKey(a: string, b: string): NearMatch['why'] | undefined {
  const x = plain(a);
  const y = plain(b);
  if (x === y || x.length < 5 || y.length < 5) return undefined;
  if (lookalike(x) === lookalike(y)) return 'look-alike characters';
  if (x.length === y.length) {
    const diff = [...x].map((c, i) => (c === y[i] ? -1 : i)).filter((i) => i >= 0);
    if (diff.length === 1) return 'one character differs';
    if (diff.length === 2 && diff[1] === diff[0]! + 1 && x[diff[0]!] === y[diff[1]!] && x[diff[1]!] === y[diff[0]!])
      return 'two characters swapped';
  } else if (Math.abs(x.length - y.length) === 1) {
    const [s1, l1] = x.length < y.length ? [x, y] : [y, x];
    for (let i = 0; i < l1.length; i++) if (l1.slice(0, i) + l1.slice(i + 1) === s1) return 'one character differs';
  }
  const dx = digitsOf(x);
  if (dx.length >= 4 && dx === digitsOf(y) && x !== y) return 'same number, another prefix';
  return undefined;
}

function nearMatches(missing: readonly ReconResult[], unexpected: readonly ReconResult[]): NearMatch[] {
  const pairs: { m: ReconResult; u: ReconResult; why: NearMatch['why'] }[] = [];
  for (const m of missing)
    for (const u of unexpected) {
      const why = nearKey(m.key, u.key);
      if (why !== undefined) pairs.push({ m, u, why });
    }
  const tally = (side: 'm' | 'u') => {
    const n = new Map<string, number>();
    for (const p of pairs) n.set(p[side].key, (n.get(p[side].key) ?? 0) + 1);
    return n;
  };
  const byMissing = tally('m');
  const byUnexpected = tally('u');
  return pairs
    .filter((p) => byMissing.get(p.m.key) === 1 && byUnexpected.get(p.u.key) === 1)
    .map((p) => ({
      referenceKey: p.m.key,
      reportedKey: p.u.key,
      why: p.why,
      sameAmount: p.m.expected !== undefined && p.m.expected === p.u.reported,
      ...(p.m.expected !== undefined ? { expected: p.m.expected } : {}),
      ...(p.u.reported !== undefined ? { reported: p.u.reported } : {}),
      reference: p.m.reference,
      reportedRows: p.u.reportedRows,
    }))
    .sort((a, b) => a.referenceKey.localeCompare(b.referenceKey));
}

/**
 * When most differences are tiny (rounding), a tolerance that would absorb them, with the evidence. Never applied here: proposed
 * only when at least three records and at least half of the differing ones differ by at most one major unit.
 */
function proposeTolerance(compared: readonly ReconResult[], current: number): ToleranceProposal | undefined {
  const differing = compared.filter((x) => Math.abs(x.difference!) > current);
  const tiny = differing.filter((x) => Math.abs(x.difference!) <= 100);
  if (tiny.length < 3 || tiny.length < differing.length / 2) return undefined;
  const tolerance = Math.max(...tiny.map((x) => Math.abs(x.difference!)));
  return {
    tolerance,
    wouldMatch: tiny.length,
    differing: differing.length,
    evidence: `${tiny.length} of ${differing.length} differing records differ by at most ${fromMinor(tolerance)}, which looks like rounding`,
  };
}
