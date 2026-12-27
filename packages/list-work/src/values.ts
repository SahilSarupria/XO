/**
 * ADR 0139 — one cell read as what it is: a day, an amount, a phone number, a word. A cell that cannot be read for certain is not read:
 * "04/09/2026" with nothing beside it to say which way round it goes is two days, and it is a person who knows which.
 */
const DAY = 86_400_000;
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
export const monthAt = (w: string): number =>
  w.length < 3
    ? -1
    : MONTHS.findIndex(
        (m) => m === w.toLowerCase() || m.slice(0, 3) === w.toLowerCase() || (w.toLowerCase() === 'sept' && m === 'september'),
      );
const dayNo = (y: number, m: number, d: number): number | undefined => {
  if (m < 0 || m > 11 || d < 1 || d > 31) return undefined;
  const t = Date.UTC(y, m, d);
  const x = new Date(t);
  return x.getUTCMonth() === m && x.getUTCDate() === d ? t / DAY : undefined;
};
const year = (s: string): number => (s.length === 4 ? Number(s) : Number(s) < 50 ? 2000 + Number(s) : 1900 + Number(s));

/** The same cell is read many times over while a list is looked at and worked on: what it came to is kept for a while. */
function kept<T>(f: (s: string) => T): (s: string) => T {
  let m = new Map<string, T>();
  return (s) => {
    if (s.length > 120) return f(s);
    const have = m.get(s);
    if (have !== undefined || m.has(s)) return have as T;
    if (m.size > 60_000) m = new Map();
    const v = f(s);
    m.set(s, v);
    return v;
  };
}

export const DAY_FORMS = [
  'yyyy-mm-dd',
  'dd/mm/yyyy',
  'mm/dd/yyyy',
  'dd.mm.yyyy',
  'dd-mm-yyyy',
  'mm-dd-yyyy',
  'd mmm yyyy',
  'd mmmm yyyy',
  'mmm d, yyyy',
  'mmmm d, yyyy',
] as const;
export type DayForm = (typeof DAY_FORMS)[number];
export type Order = 'dmy' | 'mdy';
export interface DayRead {
  readonly n: number;
  readonly form: DayForm | 'serial';
  /** The other day it could be, where the order of day and month is all that tells them apart. */
  readonly or?: number;
}
const TIME = /[\sT,]+(?:at\s+)?\d{1,2}[:.]\d{2}(?:[:.]\d{2}(?:\.\d+)?)?\s*(?:am|pm)?(?:\s*(?:z|utc|gmt|[+-]\d{2}:?\d{2}))?$/i;
/** A day as somebody wrote it. `order` settles which way round figures go; without it both are given. */
export const readDay = (raw: string, order?: Order): DayRead | undefined =>
  (order === undefined ? days : order === 'dmy' ? daysDmy : daysMdy)(raw);
function readDay1(raw: string, order?: Order): DayRead | undefined {
  const s = raw
    .trim()
    .replace(TIME, '')
    .replace(/^(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?\.?,?\s+/i, '')
    .trim();
  if (s.length < 6 || s.length > 30 || !/\d/.test(s)) return undefined;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m !== null) {
    const n = dayNo(+m[1]!, +m[2]! - 1, +m[3]!);
    return n === undefined ? undefined : { n, form: 'yyyy-mm-dd' };
  }
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})$/.exec(s);
  if (m !== null) {
    const [a, b, y] = [+m[1]!, +m[3]!, year(m[4]!)];
    const [dmy, mdy] = [dayNo(y, b - 1, a), dayNo(y, a - 1, b)];
    const form = (o: Order): DayForm =>
      m![2] === '.'
        ? 'dd.mm.yyyy'
        : o === 'dmy'
          ? m![2] === '/'
            ? 'dd/mm/yyyy'
            : 'dd-mm-yyyy'
          : m![2] === '/'
            ? 'mm/dd/yyyy'
            : 'mm-dd-yyyy';
    // points are only ever written day first
    if (m[2] === '.') return dmy === undefined ? undefined : { n: dmy, form: 'dd.mm.yyyy' };
    if (dmy === undefined && mdy === undefined) return undefined;
    if (dmy === undefined) return { n: mdy!, form: form('mdy') };
    if (mdy === undefined) return { n: dmy, form: form('dmy') };
    if (dmy === mdy) return { n: dmy, form: form(order ?? 'dmy') };
    if (order === undefined) return { n: dmy, or: mdy, form: form('dmy') };
    return { n: order === 'dmy' ? dmy : mdy, form: form(order) };
  }
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s-]+(?:of\s+)?([A-Za-z]{3,9})\.?,?[\s-]+(\d{4}|\d{2})$/i.exec(s);
  if (m !== null) {
    const n = dayNo(year(m[3]!), monthAt(m[2]!), +m[1]!);
    return n === undefined ? undefined : { n, form: m[2]!.length > 4 ? 'd mmmm yyyy' : 'd mmm yyyy' };
  }
  m = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})$/i.exec(s);
  if (m !== null) {
    const n = dayNo(year(m[3]!), monthAt(m[1]!), +m[2]!);
    return n === undefined ? undefined : { n, form: m[1]!.length > 4 ? 'mmmm d, yyyy' : 'mmm d, yyyy' };
  }
  return undefined;
}
/** How a spreadsheet keeps a day where its cell forgot that it is one: 46021 is 30 December 2025. */
export const serialDay = (raw: string): number | undefined => {
  const m = /^(\d{5})(?:\.\d+)?$/.exec(raw.trim());
  const n = m === null ? 0 : Number(m[1]);
  return n >= 30_000 && n <= 65_000 ? n - 25_569 : undefined;
};
const two = (n: number) => String(n).padStart(2, '0');
export function writeDay(n: number, form: DayForm): string {
  const t = new Date(n * DAY);
  const [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()];
  const long = `${MONTHS[m]!.charAt(0).toUpperCase()}${MONTHS[m]!.slice(1)}`;
  switch (form) {
    case 'yyyy-mm-dd':
      return `${y}-${two(m + 1)}-${two(d)}`;
    case 'dd/mm/yyyy':
      return `${two(d)}/${two(m + 1)}/${y}`;
    case 'mm/dd/yyyy':
      return `${two(m + 1)}/${two(d)}/${y}`;
    case 'dd.mm.yyyy':
      return `${two(d)}.${two(m + 1)}.${y}`;
    case 'dd-mm-yyyy':
      return `${two(d)}-${two(m + 1)}-${y}`;
    case 'mm-dd-yyyy':
      return `${two(m + 1)}-${two(d)}-${y}`;
    case 'd mmm yyyy':
      return `${d} ${long.slice(0, 3)} ${y}`;
    case 'd mmmm yyyy':
      return `${d} ${long} ${y}`;
    case 'mmm d, yyyy':
      return `${long.slice(0, 3)} ${d}, ${y}`;
    case 'mmmm d, yyyy':
      return `${long} ${d}, ${y}`;
  }
}

// ---- amounts ---------------------------------------------------------------------------------------------------------------------------

export interface AmountRead {
  readonly n: number;
  readonly sign?: string;
  readonly percent?: true;
  readonly cents: boolean;
  /** Written in a way a sheet cannot add up: a sign, a space, a comma. */
  readonly dressed: boolean;
  /** Written with a comma before the cents: 1.172,95. */
  readonly comma?: true;
}
const SIGNS: Readonly<Record<string, string>> = { INR: '₹', RS: '₹', 'RS.': '₹', USD: '$', US$: '$', EUR: '€', GBP: '£', JPY: '¥' };
const SIGN = /₹|US\$|\$|€|£|¥|\b(?:INR|USD|EUR|GBP|JPY|AED|SGD|AUD|CAD|CHF|Rs)\b\.?/i;
export const readAmount = (raw: string): AmountRead | undefined => amounts(raw);
function readAmount1(raw: string): AmountRead | undefined {
  let s = raw.replace(/[\u00a0\u202f]/g, ' ').trim();
  if (s === '' || s.length > 40 || !/\d/.test(s)) return undefined;
  const dressed = !/^-?\d+(?:\.\d+)?$/.test(s);
  let minus = false;
  if (/^\(.*\)$/.test(s)) [minus, s] = [true, s.slice(1, -1).trim()];
  const sg = SIGN.exec(s);
  if (sg !== null) s = `${s.slice(0, sg.index)}${s.slice(sg.index + sg[0].length)}`.trim();
  const percent = /%$/.test(s);
  s = s.replace(/%$/, '').trim();
  if (/^[-−–]\s*/.test(s) || /[-−]$/.test(s)) [minus, s] = [true, s.replace(/^[-−–]\s*|[-−]$/g, '').trim()];
  s = s.replace(/^\+\s*/, '').replace(/\/-$/, '');
  // a unit after the number: "246 cm", "12 kg"
  s = s.replace(/(?<=\d)\s*(?:mm|cm|m|km|kg|g|mg|lbs?|oz|ml|l|ft|in|hrs?|hours?|mins?|days?|pcs|units?|nos?)\.?$/i, '');
  if (!/^\d[\d,.' ]*$/.test(s)) return undefined;
  // four figures and more in groups of three, or the Indian way; a space or an apostrophe groups too
  let t = s.replace(/(?<=\d)[' ](?=\d{3}(?:\D|$))/g, '');
  const [c, p] = [t.lastIndexOf(','), t.lastIndexOf('.')];
  const comma = c > p && /,\d{1,2}$/.test(t);
  if (c >= 0 && p >= 0) t = c > p ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (c >= 0)
    t = /^\d{1,3}(?:,\d{3})+$|^\d{1,2}(?:,\d{2})*,\d{3}$/.test(t) ? t.replace(/,/g, '') : /^\d+,\d{1,2}$/.test(t) ? t.replace(',', '.') : t;
  else if (/^\d{1,3}(?:\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, '');
  if (!/^\d+(?:\.\d+)?$/.test(t)) return undefined;
  const sign =
    sg === null ? undefined : (SIGNS[sg[0].toUpperCase()] ?? SIGNS[sg[0].toUpperCase().replace(/\.$/, '')] ?? sg[0].toUpperCase());
  const n = Number(t) * (minus ? -1 : 1);
  return {
    n,
    cents: /\.\d*[1-9]/.test(t),
    dressed,
    ...(sign !== undefined ? { sign } : {}),
    ...(percent ? { percent: true as const } : {}),
    ...(comma ? { comma: true as const } : {}),
  };
}
/** Commas as the Indian system or the western one puts them. */
export function writeAmount(
  n: number,
  o: {
    readonly sign?: string;
    readonly cents?: boolean;
    readonly indian?: boolean;
    readonly percent?: boolean;
    readonly comma?: boolean;
    readonly plain?: boolean;
  } = {},
): string {
  if (o.plain === true) return o.cents === true ? n.toFixed(2) : String(n);
  const s = Math.abs(n).toLocaleString(o.indian === true ? 'en-IN' : o.comma === true ? 'de-DE' : 'en-GB', {
    minimumFractionDigits: o.cents === true ? 2 : 0,
    maximumFractionDigits: o.cents === true ? 2 : 6,
  });
  const word = o.sign !== undefined && /^[A-Z]/.test(o.sign);
  return `${n < 0 ? '-' : ''}${o.sign ?? ''}${word ? ' ' : ''}${s}${o.percent === true ? '%' : ''}`;
}

// ---- phone numbers ---------------------------------------------------------------------------------------------------------------------

/** Calling codes of two or three figures that begin with these; every other is taken as two, and 1 and 7 as one. */
const LONG = /^(?:21[1-689]|22\d|23\d|24\d|25\d|26\d|29[01789]|35\d|37\d|38\d|42\d|50\d|59\d|67\d|69\d|80\d|85\d|87\d|88\d|96\d|97\d|99\d)/;
export interface PhoneRead {
  /** The figures after the country's code, without a nought in front. */
  readonly own: string;
  readonly code?: string;
  readonly nought: boolean;
}
export function readPhone(raw: string): PhoneRead | undefined {
  const s = raw
    .trim()
    .replace(/^'/, '')
    .replace(/\s*(?:ext|x)\.?\s*\d+$/i, '');
  if (!/^[+(\d][\d\s().\-/]*$/.test(s)) return undefined;
  const d = s.replace(/\D/g, '');
  if (d.length < 7 || d.length > 15) return undefined;
  if (s.startsWith('+') || d.startsWith('00')) {
    const x = d.replace(/^00/, '');
    const code = /^[17]/.test(x) ? x[0]! : x.slice(0, LONG.test(x) ? 3 : 2);
    return { code, own: x.slice(code.length).replace(/^0/, ''), nought: false };
  }
  return { own: d.replace(/^0/, ''), nought: d.startsWith('0') };
}

// ---- words -----------------------------------------------------------------------------------------------------------------------------

export const spaced = (s: string): string => s.replace(/[\u00a0\u200b\u202f\s]+/g, ' ').trim();
/** A word without what people leave out or add: case, accents, points, "&" for "and", "Ltd" for "Limited". */
export const fold = (s: string): string => folds(s);
const fold1 = (s: string): string =>
  spaced(s)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’'`.]/g, '')
    .replace(/\blimited\b/g, 'ltd')
    .replace(/\bincorporated\b/g, 'inc')
    .replace(/\bcompany\b/g, 'co')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .trim();
export const tight = (s: string): string => fold(s).replace(/ /g, '');
/** How many letters are put in, left out, changed or changed round between two words; more than `max` is not counted. */
export function apart(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let [p, q] = [[] as number[], Array.from({ length: b.length + 1 }, (_, j) => j)];
  let pp: number[] = [];
  for (let i = 1; i <= a.length; i++) {
    [pp, p, q] = [p, q, [i]];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p[j]! + 1, q[j - 1]! + 1, p[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2]! + 1);
      q.push(v);
    }
    if (Math.min(...q) > max) return max + 1;
  }
  return q[b.length]!;
}
export const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/;
const SMALL = new Set('de da di del della der den van von la le du des dos das bin binti al el y e'.split(' '));
/** "ISLA REID", "isla reid": as names are written. Only for a name that is all capitals or has none. */
export function asName(s: string, known: ReadonlyMap<string, string> = new Map()): string {
  const shout = s === s.toUpperCase();
  return spaced(s)
    .split(' ')
    .map((w, i) => {
      const k = known.get(w.toLowerCase());
      if (k !== undefined) return k;
      if (i > 0 && SMALL.has(w.toLowerCase())) return w.toLowerCase();
      if (shout && /^(?:\p{L}\.?){1,2}$/u.test(w) && (w.includes('.') || w.length === 1)) return w;
      return w
        .toLowerCase()
        .replace(/(^|[-'’])(\p{L})/gu, (_, a: string, b: string, at: number, all: string) =>
          a !== '-' && a !== '' && all.length - at <= 2 ? `${a}${b}` : `${a}${b.toUpperCase()}`,
        )
        .replace(/^Mc(\p{L})/u, (_, b: string) => `Mc${b.toUpperCase()}`);
    })
    .join(' ');
}
const folds = kept(fold1);
const amounts = kept(readAmount1);
const days = kept((s) => readDay1(s));
const daysDmy = kept((s) => readDay1(s, 'dmy'));
const daysMdy = kept((s) => readDay1(s, 'mdy'));
