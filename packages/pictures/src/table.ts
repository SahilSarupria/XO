/** ADR 0131 — the rows of a file as a table that can be asked about: which row holds the headings, and what each column holds. */
import { figuresIn, isoOf, type Kind } from '@xo/made-from';
import { monthOf, saidIn, stemsOf } from './words.js';

export type ColumnKind =
  /** Numbers that add up. */
  | 'number'
  | 'money'
  | 'percent'
  | 'day'
  /** Months by their name alone, with no year. */
  | 'month'
  /** Words that several rows share: a shop, a status, a person. */
  | 'words'
  /** What tells one row from another: a number of an order, an address, a note. */
  | 'name';
export interface Value {
  readonly as: string;
  readonly stems: readonly string[];
  readonly rows: readonly number[];
}
export interface Column {
  readonly name: string;
  readonly stems: readonly string[];
  readonly kind: ColumnKind;
  /** The number, the day (since 1970) or the month (0 to 11) of each row. */
  readonly values: readonly (number | undefined)[];
  /** For words and names: each thing said, with the rows that say it. */
  readonly says: ReadonlyMap<string, Value>;
  readonly sign?: string;
}
export interface Table {
  /** Stays the same in the next version of the file. */
  readonly id: string;
  readonly source: string;
  /** What a person calls it: the sheet's name, or the file's. */
  readonly name: string;
  readonly stems: readonly string[];
  readonly columns: readonly Column[];
  readonly rows: number;
  readonly cells: readonly (readonly string[])[];
  readonly grouping: 'indian' | 'western';
  readonly asOf?: string;
}
export interface FileRows {
  readonly key: string;
  readonly name: string;
  readonly asOf?: string;
  readonly tables: readonly { readonly name?: string; readonly rows: readonly (readonly string[])[] }[];
}
export const TABLE = { rows: 50_000, columns: 60, values: 5000 } as const;

const PLAIN = /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
interface Read {
  readonly n: number;
  readonly kind: Kind;
}
function read(raw: string): Read | undefined {
  const s = raw.trim();
  if (s === '' || s.length > 60 || !/\d/.test(s)) return undefined;
  if (PLAIN.test(s)) return /^-?0\d/.test(s) || s.replace(/\D/g, '').length > 15 ? undefined : { n: Number(s), kind: 'number' };
  // a day with its time of day is that day
  const f = figuresIn(s);
  if (f[0]?.kind === 'date' && saidIn(s.slice(0, f[0].from)).length <= 1 && /^[\sT,]*(?:at\s+)?\d{1,2}[:.]\d\d/i.test(s.slice(f[0].to)))
    return { n: f[0].n, kind: 'date' };
  return f.length === 1 && saidIn(s.slice(0, f[0]!.from)).length === 0 && saidIn(s.slice(f[0]!.to)).length <= 1
    ? { n: f[0]!.n, kind: f[0]!.kind }
    : undefined;
}
/** The number of a thing, not how much of it. */
const NAMES = /(?:^|[\s_.-])(?:id|no|nr|num|number|code|phone|mobile|tel|pin|zip|postcode|sr|sl|s\.?no|ref|reference|year)\.?$|^#$/i;
const TOTALS = /^\s*(?:grand |sub[- ]?)?totals?\b/i;
const SIGN = /₹|\$|€|£|¥|\b(?:INR|USD|EUR|GBP|AED|SGD)\b|\bRs\b/i;
const signIn = (s: string): string | undefined => {
  const m = SIGN.exec(s)?.[0].toUpperCase();
  return m === undefined ? undefined : ({ INR: '₹', RS: '₹', USD: '$', EUR: '€', GBP: '£' }[m] ?? m);
};
/** "Nov 2026", "November 2026", "2026-11", "11/2026": the first day of that month. */
export function monthDay(s: string): number | undefined {
  const t = s.trim();
  const a = /^(\p{L}{3,9})\.?[\s'’-]*(\d{4}|\d{2})$/u.exec(t);
  const b = /^(\d{4})-(\d{1,2})$/.exec(t);
  const c = /^(\d{1,2})\/(\d{4})$/.exec(t);
  const [y, m] =
    a !== null
      ? [Number(a[2]!.length === 2 ? `20${a[2]}` : a[2]), monthOf(a[1]!)]
      : b !== null
        ? [+b[1]!, +b[2]! - 1]
        : c !== null
          ? [+c[2]!, +c[1]! - 1]
          : [0, -1];
  return m < 0 || m > 11 || y < 1900 || y > 2200 ? undefined : Date.UTC(y, m, 1) / 86_400_000;
}

function columnOf(name: string, cells: readonly string[]): Column {
  const reads = cells.map(read);
  const full = cells.filter((c) => c.trim() !== '' && c.trim() !== '-').length;
  const most = Math.max(1, full * 0.8);
  const is = (f: (r: Read) => boolean) => reads.filter((r) => r !== undefined && f(r)).length;
  const base = { name, stems: stemsOf(name) };
  const only = (kind: ColumnKind, values: readonly (number | undefined)[], extra: { sign?: string } = {}): Column => ({
    ...base,
    kind,
    values,
    says: new Map(),
    ...extra,
  });
  if (full > 0) {
    if (is((r) => r.kind === 'date') >= most)
      return only(
        'day',
        reads.map((r) => (r?.kind === 'date' ? r.n : undefined)),
      );
    const months = cells.map(monthDay);
    if (months.filter((m) => m !== undefined).length >= most) return only('day', months);
    const named = cells.map((c) => (c.trim() === '' ? -1 : monthOf(c.trim())));
    if (named.filter((m) => m >= 0).length >= most)
      return only(
        'month',
        named.map((m) => (m >= 0 ? m : undefined)),
      );
    const numbers = is((r) => r.kind !== 'date' && r.kind !== 'time');
    if (numbers >= most && !NAMES.test(name)) {
      const sign = signIn(name) ?? signIn(cells.find((c) => signIn(c) !== undefined) ?? '');
      const kinds = reads.filter((r): r is Read => r !== undefined);
      const kind =
        kinds.some((r) => r.kind === 'percent') || /%|\bper ?cent(?:age)?\b/i.test(name)
          ? 'percent'
          : sign !== undefined || kinds.some((r) => r.kind === 'money')
            ? 'money'
            : 'number';
      return only(
        kind,
        reads.map((r) => (r !== undefined && r.kind !== 'date' && r.kind !== 'time' ? r.n : undefined)),
        sign !== undefined && kind === 'money' ? { sign } : {},
      );
    }
  }
  const says = new Map<string, { as: string; stems: string[]; rows: number[] }>();
  cells.forEach((c, i) => {
    const as = c.replace(/\s+/g, ' ').trim();
    if (as === '' || as.length > 200 || says.size >= TABLE.values) return;
    const key = as.toLowerCase();
    const have = says.get(key);
    if (have === undefined) says.set(key, { as, stems: stemsOf(as), rows: [i] });
    else have.rows.push(i);
  });
  // what nearly every row says differently names the row; a short list may well say each thing once
  const kind = NAMES.test(name) || (full > 12 && says.size > full * 0.7) || [...says.keys()].some((k) => k.length > 80) ? 'name' : 'words';
  return { ...base, kind, values: [], says };
}

/** A sheet with a column for each month, as rows with a month: what people type, and what nothing can be added up from as it stands. */
function unfolded(
  head: readonly string[],
  body: readonly (readonly string[])[],
  name: string,
): { readonly head: readonly string[]; readonly body: readonly (readonly string[])[] } | undefined {
  const at = head.flatMap((h, i) => (monthDay(h) !== undefined || monthOf(h.trim()) >= 0 ? [i] : []));
  if (at.length < 3 || !at.every((i) => body.filter((r) => read(r[i] ?? '') !== undefined).length >= body.length * 0.5)) return undefined;
  const rest = head.flatMap((_, i) => (at.includes(i) || TOTALS.test(head[i]!) ? [] : [i]));
  return {
    head: [...rest.map((i) => head[i]!), 'Month', name],
    body: body.flatMap((r) => at.map((i) => [...rest.map((k) => r[k] ?? ''), head[i]!, r[i] ?? ''])),
  };
}

function tableOf(file: FileRows, rows: readonly (readonly string[])[], sheet: string | undefined): Table | undefined {
  const live = rows.slice(0, TABLE.rows).filter((r) => r.some((c) => c.trim() !== ''));
  const filled = (r: readonly string[]) => r.filter((c) => c.trim() !== '').length;
  if (live.length < 2) return undefined;
  const some = live
    .slice(0, 200)
    .map(filled)
    .sort((a, b) => a - b);
  const usual = some[Math.floor(some.length / 2)]!;
  const at = live
    .slice(0, 20)
    .findIndex((r) => filled(r) >= Math.max(Math.min(2, usual), usual - 1) && r.every((c) => c.trim() === '' || read(c) === undefined));
  if (at < 0) return undefined;
  const width = Math.min(TABLE.columns, Math.max(...live.slice(at).map((r) => r.length)));
  const names = Array.from({ length: width }, (_, i) => (live[at]![i] ?? '').replace(/\s+/g, ' ').trim());
  // a row of totals is what the rows add up to, not one of them
  const body = live.slice(at + 1).filter((r) => !r.some((c) => TOTALS.test(c)) && filled(r) >= Math.min(2, usual));
  if (body.length === 0) return undefined;
  const name = (sheet !== undefined && !/^sheet ?\d*$/i.test(sheet) ? sheet : file.name.replace(/\.[a-z0-9]{1,5}$/i, ''))
    .replace(/[_-]+/g, ' ')
    .trim();
  const flat: NonNullable<ReturnType<typeof unfolded>> = unfolded(names, body, name) ?? { head: names, body };
  const keep = flat.head.flatMap((h, i) => (h === '' ? [] : [i]));
  // two columns of one name are told apart by their place
  const seen = new Map<string, number>();
  const head = keep.map((i) => {
    const n = (seen.get(flat.head[i]!.toLowerCase()) ?? 0) + 1;
    seen.set(flat.head[i]!.toLowerCase(), n);
    return n === 1 ? flat.head[i]! : `${flat.head[i]!} (${n})`;
  });
  const cells = [head, ...flat.body.map((r) => keep.map((i) => r[i] ?? ''))];
  const columns = head.map((h, k) =>
    columnOf(
      h,
      flat.body.map((r) => r[keep[k]!] ?? ''),
    ),
  );
  const indian =
    columns.some((c) => c.sign === '₹') ||
    cells.slice(0, 200).some((r) => r.some((c) => /(?<![\d,])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])/.test(c)));
  return {
    id: `${file.key}#${sheet ?? ''}`,
    source: file.name,
    name: `${name.charAt(0).toUpperCase()}${name.slice(1)}`,
    stems: stemsOf(name),
    columns,
    rows: flat.body.length,
    cells: cells.slice(1),
    grouping: indian ? 'indian' : 'western',
    ...(file.asOf !== undefined ? { asOf: file.asOf } : {}),
  };
}
export function tablesIn(file: FileRows): Table[] {
  const out = file.tables.flatMap((t, i) => {
    const x = tableOf(file, t.rows, t.name ?? (file.tables.length > 1 ? `table ${i + 1}` : undefined));
    return x === undefined ? [] : [x];
  });
  return out;
}
export const adds = (c: Column): boolean => c.kind === 'number' || c.kind === 'money' || c.kind === 'percent';
export const iso = isoOf;
