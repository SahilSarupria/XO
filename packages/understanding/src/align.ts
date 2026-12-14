/**
 * G2a — lists of different layouts combined into one: each column of the other list is matched to the column of the first that
 * holds the same thing, so "E-mail ID" fills "Email" and "Mobile No." fills "Phone" instead of standing beside them half empty.
 *
 * A column is matched, one to one, by (in order):
 *   1. the same header once case, spacing and punctuation are set aside ("Member ID" / "member_id");
 *   2. the same words once generic ones are set aside and common spellings made one ("E-mail address" / "Email", "Mobile No." /
 *      "Phone number", "Full name" / "Name");
 *   3. the same kind of value, when that kind is in only one column on each side (the only email column on each side, the only
 *      date column on each side).
 * A column with no match is added as a column of its own (empty for the first list's rows). Nothing is matched on a guess between
 * two candidates: an ambiguity leaves the columns apart, and says so.
 */
import type { ColumnFact } from './goal-plan.js';

const SAME: readonly (readonly string[])[] = [
  ['email', 'e-mail', 'mail', 'emailid', 'mailid'],
  ['phone', 'mobile', 'cell', 'telephone', 'tel', 'contact', 'whatsapp'],
  ['name', 'fullname'],
  ['id', 'identifier', 'code', 'ref', 'reference', 'no', 'number', 'num'],
  ['date', 'dt', 'on'],
  ['amount', 'amt', 'value', 'sum', 'total'],
  ['city', 'town', 'location'],
  ['address', 'addr'],
  ['status', 'state', 'stage'],
];
const GENERIC = new Set(['the', 'of', 'a', 'an', 'address', 'details', 'detail', 'field', 'full']);
const canon = new Map<string, string>();
for (const g of SAME) for (const w of g) canon.set(w, g[0]!);

const flat = (h: string) => h.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function words(h: string): string {
  const ws = h
    .toLowerCase()
    .replace(/e-mail/g, 'email')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');
  const kept = ws.filter((w) => !GENERIC.has(w) || ws.length === 1);
  const said = [...new Set(kept.map((w) => canon.get(w) ?? w.replace(/s$/, '')))];
  // "Mobile No.", "Policy Number": the number word only says it is an identifier of the other word, which names the column
  const named = said.length > 1 ? said.filter((w) => w !== 'id') : said;
  return named.sort().join(' ');
}
const kindOf = (f: ColumnFact): string | undefined => (f.email >= 0.8 ? 'email' : f.date >= 0.8 ? 'date' : undefined);

export interface Alignment {
  /** The other list's header → the first list's header it fills. */
  readonly rename: Readonly<Record<string, string>>;
  /** The other list's columns that stay columns of their own. */
  readonly added: readonly string[];
  /** Columns left apart because two candidates fitted equally. */
  readonly ambiguous: readonly string[];
}

export function alignColumns(target: readonly ColumnFact[], other: readonly ColumnFact[]): Alignment {
  const rename: Record<string, string> = {};
  const taken = new Set<string>();
  const ambiguous: string[] = [];
  const pass = (key: (f: ColumnFact) => string | undefined) => {
    for (const o of other) {
      if (rename[o.header] !== undefined) continue;
      const k = key(o);
      if (k === undefined || k === '') continue;
      const fits = target.filter((t) => !taken.has(t.header) && key(t) === k);
      const rivals = other.filter((x) => rename[x.header] === undefined && key(x) === k);
      if (fits.length === 1 && rivals.length === 1) {
        rename[o.header] = fits[0]!.header;
        taken.add(fits[0]!.header);
      } else if (fits.length > 1 || (fits.length === 1 && rivals.length > 1)) {
        if (!ambiguous.includes(o.header)) ambiguous.push(o.header);
      }
    }
  };
  pass((f) => flat(f.header));
  pass((f) => words(f.header));
  pass(kindOf);
  // a column matched in a later pass is no longer ambiguous
  const stillAmbiguous = ambiguous.filter((h) => rename[h] === undefined);
  return {
    rename,
    added: other.filter((o) => rename[o.header] === undefined).map((o) => o.header),
    ambiguous: stillAmbiguous,
  };
}

/** The share of the first list's columns the other fills (0 to 1). */
export function alignmentShare(target: readonly ColumnFact[], a: Alignment): number {
  return target.length === 0 ? 0 : Object.keys(a.rename).length / target.length;
}
