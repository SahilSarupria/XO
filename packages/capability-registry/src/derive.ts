/**
 * X16 — a decision's facts derived from the columns a list has, when no column holds the fact itself. A decision that needs
 * "days until expiry" runs on a list with only an expiry date; "days overdue" on a list with a due date; "age" on a date of
 * birth; "amount minus paid" on two amounts. The derivation is chosen from the fact's own name and the columns' headers and
 * roles when a design is made, shown in the design ("days_until_expiry: computed from “Expiry date” and the run's date"), and
 * computed for each row at run time against the run's date (never the clock), so a run can be repeated exactly.
 *
 * Only these shapes are derived; anything else still needs its own column, and a row whose source value cannot be read leaves
 * the fact blank (the decision then says which fact is missing).
 */
import type { Role } from './types.js';

export type Derivation =
  | { readonly kind: 'days_until' | 'days_since' | 'years_since'; readonly column: string }
  | { readonly kind: 'difference'; readonly a: string; readonly b: string };

const UNTIL = new Set(['until', 'till', 'to', 'before', 'left', 'remaining', 'remain', 'ahead']);
const SINCE = new Set(['since', 'after', 'ago', 'past', 'overdue', 'late', 'elapsed', 'old', 'outstanding', 'open']);
const DAYS = new Set(['day', 'days']);
const YEARS = new Set(['year', 'years', 'age', 'aged']);
const FILLER = new Set(['the', 'a', 'an', 'of', 'from', 'for', 'in', 'on', 'at', 'number', 'count', 'no', 'num', 'total']);

const wordsOf = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 0);

interface Col {
  readonly header: string;
  readonly role: Role;
}

/** The column of a role whose header shares the most of `want` (at least one word); with no words, the only one of that role. */
function bestColumn(columns: readonly Col[], roles: readonly Role[], want: readonly string[], used: ReadonlySet<string>): Col | undefined {
  const pool = columns.filter((c) => roles.includes(c.role) && !used.has(c.header));
  if (want.length === 0) return pool.length === 1 ? pool[0] : undefined;
  const scored = pool
    .map((c) => ({ c, hits: wordsOf(c.header).filter((w) => want.includes(w) || want.includes(w.replace(/s$/, ''))).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || wordsOf(a.c.header).length - wordsOf(b.c.header).length);
  if (scored.length === 0) return undefined;
  // two columns that fit equally well: not guessed
  if (
    scored.length > 1 &&
    scored[1]!.hits === scored[0]!.hits &&
    wordsOf(scored[1]!.c.header).length === wordsOf(scored[0]!.c.header).length
  )
    return undefined;
  return scored[0]!.c;
}

/** How a numeric fact could be computed from the row's columns, or undefined when it cannot be (it then needs its own column). */
export function derivationFor(factName: string, columns: readonly Col[], used: ReadonlySet<string> = new Set()): Derivation | undefined {
  const w = wordsOf(factName);
  const subject = (extra: ReadonlySet<string>) => w.filter((x) => !DAYS.has(x) && !YEARS.has(x) && !extra.has(x) && !FILLER.has(x));
  // a difference: `<a>_minus_<b>`, `difference_between_<a>_and_<b>`
  const minus = w.indexOf('minus');
  const between = w.indexOf('between');
  const and = w.lastIndexOf('and');
  const parts =
    minus > 0
      ? [w.slice(0, minus), w.slice(minus + 1)]
      : between >= 0 && and > between + 1
        ? [w.slice(between + 1, and), w.slice(and + 1)]
        : undefined;
  if (parts !== undefined && parts[0]!.length > 0 && parts[1]!.length > 0) {
    const a = bestColumn(columns, ['money', 'quantity', 'percent'], parts[0]!, used);
    const b = a === undefined ? undefined : bestColumn(columns, ['money', 'quantity', 'percent'], parts[1]!, new Set([...used, a.header]));
    return a !== undefined && b !== undefined ? { kind: 'difference', a: a.header, b: b.header } : undefined;
  }
  const days = w.some((x) => DAYS.has(x));
  const years = w.some((x) => YEARS.has(x));
  if (!days && !years) return undefined;
  const until = w.some((x) => UNTIL.has(x));
  const since = w.some((x) => SINCE.has(x)) || (years && !until);
  if (until === since) return undefined; // neither, or both: not guessed
  const want = subject(new Set([...UNTIL, ...SINCE]));
  // "age" alone reads a date of birth
  const col =
    bestColumn(columns, ['date'], want, used) ??
    (years && want.length === 0 ? bestColumn(columns, ['date'], ['birth', 'dob', 'born'], used) : undefined);
  if (col === undefined) return undefined;
  return { kind: until ? 'days_until' : days ? 'days_since' : 'years_since', column: col.header };
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** A date as written in a business list (ISO, day-first numerals, "10 May 2026", "May 10, 2026", a spreadsheet serial), as UTC ms. */
export function parseDay(raw: string): number | undefined {
  const s = raw.trim();
  if (s === '') return undefined;
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m !== null) return ymd(+m[1]!, +m[2]!, +m[3]!);
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s);
  if (m !== null) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    const a = +m[1]!;
    const b = +m[2]!;
    // day first (as in India and most of the world), unless only month-first can be a date
    return a > 12 || b <= 12 ? ymd(y, b, a) : ymd(y, a, b);
  }
  m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})\.?[\s-,]*(\d{4})$/.exec(s);
  if (m !== null) {
    const mo = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    return mo < 0 ? undefined : ymd(+m[3]!, mo + 1, +m[1]!);
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m !== null) {
    const mo = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    return mo < 0 ? undefined : ymd(+m[3]!, mo + 1, +m[2]!);
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    const n = Math.floor(Number(s));
    if (n >= 20000 && n <= 80000) return Date.UTC(1899, 11, 30) + n * 86_400_000; // spreadsheet serial day
  }
  return undefined;
}

function ymd(y: number, mo: number, d: number): number | undefined {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return undefined;
  const t = Date.UTC(y, mo - 1, d);
  return new Date(t).getUTCDate() === d ? t : undefined; // 31 Feb is not a date
}

const amount = (raw: string): number | undefined => {
  const s = raw.replace(/[,\s₹$€£]|rs\.?|inr|usd/gi, '').replace(/^\((.*)\)$/, '-$1');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return Number(s);
};

/** The fact's value for one row, computed against the run's date (`today`, YYYY-MM-DD); '' when its source cannot be read. */
export function deriveValue(d: Derivation, row: Readonly<Record<string, string>>, today: string): string {
  if (d.kind === 'difference') {
    const a = amount(row[d.a] ?? '');
    const b = amount(row[d.b] ?? '');
    return a === undefined || b === undefined ? '' : String(Math.round((a - b) * 100) / 100);
  }
  const at = parseDay(row[d.column] ?? '');
  const now = parseDay(today);
  if (at === undefined || now === undefined) return '';
  const days = Math.round((at - now) / 86_400_000);
  if (d.kind === 'days_until') return String(days);
  if (d.kind === 'days_since') return String(-days);
  const a = new Date(at);
  const n = new Date(now);
  let years = n.getUTCFullYear() - a.getUTCFullYear();
  if (n.getUTCMonth() < a.getUTCMonth() || (n.getUTCMonth() === a.getUTCMonth() && n.getUTCDate() < a.getUTCDate())) years--;
  return String(years);
}

/** The derivation in words, for a design's trace. */
export const describeDerivation = (d: Derivation): string =>
  d.kind === 'difference'
    ? `computed as “${d.a}” minus “${d.b}”`
    : d.kind === 'days_until'
      ? `computed as the days from the run's date to “${d.column}”`
      : d.kind === 'days_since'
        ? `computed as the days from “${d.column}” to the run's date`
        : `computed as the whole years from “${d.column}” to the run's date`;
