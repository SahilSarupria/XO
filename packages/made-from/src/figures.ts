/**
 * ADR 0127 — the figures in a sentence or a cell: where each stands, what it says, and how it was written, so that another value can be
 * written in its place the same way: 1,24,500 for ₹1,18,200; 1.3 lakh for 1.2 lakh; 21 March 2027 for 14 March 2027.
 *
 * What only looks like a figure is none: a year, the number of a list, a phone number, "10-12", "v1.2.3", INV-204.
 */
export type Kind = 'number' | 'money' | 'percent' | 'date' | 'time';
export type Grouping = 'indian' | 'western' | 'none';
export interface Figure {
  readonly from: number;
  readonly to: number;
  readonly raw: string;
  readonly kind: Kind;
  /** A number; for a date the days since 1970, for a time the minutes since midnight. */
  readonly n: number;
  /** The smallest step it was written in: 0.01 for 12.50, 10,000 for 1.2 lakh. */
  readonly step: number;
  /** How many of its digits say something: 2 for 1.2 lakh, 6 for 1,24,501. */
  readonly digits: number;
}

const DAY = 86_400_000;
const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const MONTH =
  '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const monthOf = (w: string) => MONTHS.findIndex((m) => m.startsWith(w.toLowerCase().slice(0, 3)));
const dayNumber = (y: number, m: number, d: number): number | undefined => {
  const t = Date.UTC(y, m, d);
  const x = new Date(t);
  return x.getUTCFullYear() === y && x.getUTCMonth() === m && x.getUTCDate() === d && y >= 1900 && y <= 2200 ? t / DAY : undefined;
};
export const dayOf = (iso: string): number => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY;
export const isoOf = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);

type Shape = 'iso' | 'dmy' | 'mdy' | 'slash';
const DATES: readonly (readonly [Shape, RegExp])[] = [
  ['iso', /(?<![\p{L}\p{N}/-])(\d{4})-(\d{2})-(\d{2})(?![\p{N}-])/giu],
  ['dmy', new RegExp(`(?<![\\p{L}\\p{N}/.-])(\\d{1,2})(?:st|nd|rd|th)?[\\s-]+(?:of\\s+)?${MONTH},?[\\s-]+(\\d{4})(?!\\p{N})`, 'giu')],
  ['mdy', new RegExp(`(?<!\\p{L})${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})(?!\\p{N})`, 'giu')],
  // day first, as in most of the world; one that cannot be is month first
  ['slash', /(?<![\p{L}\p{N}/.-])(\d{1,2})([/.-])(\d{1,2})\2(\d{4})(?![\p{N}/])/giu],
];
const TIME = /(?<![\p{L}\p{N}:.])(\d{1,2})(?:([:.])(\d{2}))?\s?([ap])\.?m\b\.?/giu;
const CLOCK = /(?<![\p{L}\p{N}:.])([01]?\d|2[0-3]):([0-5]\d)(?![\p{N}:])/gu;

const SCALE: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  lakh: 1e5,
  lac: 1e5,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  cr: 1e7,
  crore: 1e7,
  bn: 1e9,
  billion: 1e9,
};
const MONEY = '₹|\\$|€|£|¥|(?:rs\\.?|inr|usd|us\\$|eur|gbp|aed|sgd)(?![\\p{L}])';
const NUMBER = new RegExp(
  `(?<![\\p{L}\\p{N}.,/:#_–-])(?:(${MONEY})\\s*)?(\\((?=[^()\\p{L}]*\\d[^()\\p{L}]*\\))|[-−]\\s?)?(?:(${MONEY})\\s*)?` +
    `(\\d{1,3}(?:,\\d{2,3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)` +
    `(?:(\\s?%|\\s(?:percent|per cent)\\b)|\\s?(k|thousand|lakhs?|lacs?|mn?|million|crores?|cr|bn|billion)\\b|\\s(rupees|dollars|euros|pounds)\\b)?` +
    `(?![\\p{L}\\p{N}]|[.,/:–-]\\p{N})`,
  'giu',
);
const grouped = (d: string): Grouping | undefined => {
  const int = d.split('.')[0]!;
  if (!int.includes(',')) return 'none';
  if (/^\d{1,2}(?:,\d{2})+,\d{3}$/.test(int)) return 'indian';
  return /^\d{1,3}(?:,\d{3})+$/.test(int) ? 'western' : undefined;
};
const digitsOf = (d: string): number => {
  const all = d.replace(/[.,]/g, '').replace(/^0+/, '');
  return d.includes('.') ? all.length : Math.max(1, all.replace(/0+$/, '').length);
};

export function figuresIn(text: string): Figure[] {
  const out: Figure[] = [];
  let left = text;
  const take = (m: RegExpMatchArray, f: Omit<Figure, 'from' | 'to' | 'raw'> | undefined) => {
    if (f === undefined) return;
    out.push({ from: m.index!, to: m.index! + m[0].length, raw: m[0], ...f });
    left = left.slice(0, m.index!) + ' '.repeat(m[0].length) + left.slice(m.index! + m[0].length);
  };
  for (const [shape, re] of DATES)
    for (const m of left.matchAll(re)) {
      const n =
        shape === 'iso'
          ? dayNumber(+m[1]!, +m[2]! - 1, +m[3]!)
          : shape === 'dmy'
            ? dayNumber(+m[3]!, monthOf(m[2]!), +m[1]!)
            : shape === 'mdy'
              ? dayNumber(+m[3]!, monthOf(m[1]!), +m[2]!)
              : (dayNumber(+m[4]!, +m[3]! - 1, +m[1]!) ?? dayNumber(+m[4]!, +m[1]! - 1, +m[3]!));
      take(m, n === undefined ? undefined : { kind: 'date', n, step: 1, digits: 5 });
    }
  for (const m of left.matchAll(TIME)) {
    const h = +m[1]!;
    if (h >= 1 && h <= 12)
      take(m, { kind: 'time', n: ((h % 12) + (m[4]!.toLowerCase() === 'p' ? 12 : 0)) * 60 + +(m[3] ?? 0), step: 1, digits: 3 });
  }
  for (const m of left.matchAll(CLOCK)) take(m, { kind: 'time', n: +m[1]! * 60 + +m[2]!, step: 1, digits: 3 });
  for (const m of left.matchAll(NUMBER)) {
    const d = m[4]!;
    if (grouped(d) === undefined) continue;
    const money = m[1] !== undefined || m[3] !== undefined || m[7] !== undefined;
    const percent = m[5] !== undefined;
    const scale = m[6] === undefined ? 1 : SCALE[m[6].toLowerCase().replace(/s$/, '')]!;
    const plain = !money && !percent && scale === 1 && !/[.,]/.test(d);
    // a year, the number of a list, a phone or account number
    if (plain && m[2] === undefined && d.length === 4 && +d >= 1900 && +d <= 2100) continue;
    if (plain && /^[\s*_#>-]*$/.test(text.slice(0, m.index)) && /^[.)]\s/.test(text.slice(m.index + m[0].length))) continue;
    if (plain && (d.length >= 9 || (d.length > 1 && d.startsWith('0')))) continue;
    // a leading "-" in a list is a dash
    if (m[2] === '- ' && /^\s*$/.test(text.slice(0, m.index))) continue;
    const decimals = (d.split('.')[1] ?? '').length;
    const n = Number(d.replace(/,/g, '')) * scale * (m[2] !== undefined ? -1 : 1);
    // the bracket that closes a minus is part of it
    const close = m[2] === '(' && text[m.index + m[0].length] === ')' ? 1 : 0;
    out.push({
      from: m.index,
      to: m.index + m[0].length + close,
      raw: text.slice(m.index, m.index + m[0].length + close),
      kind: percent ? 'percent' : money || scale > 1 ? 'money' : 'number',
      n,
      step: scale / 10 ** decimals,
      digits: digitsOf(d),
    });
  }
  return out.sort((a, b) => a.from - b.from);
}

/** How a document groups its digits, where a figure on its own does not say: 24,500 is written the same both ways. */
export function groupingOf(texts: readonly string[]): 'indian' | 'western' {
  let [indian, western] = [0, 0];
  for (const t of texts) {
    if (/₹|\b(?:lakhs?|crores?|inr|rs\.)/i.test(t)) indian++;
    for (const m of t.matchAll(/(?<![\d,])\d{1,3}(?:,\d{2,3})+(?![\d,])/g)) {
      const g = grouped(m[0]);
      if (g === 'indian') indian += 3;
      else if (g === 'western' && /^\d{3},|^\d{1,3},\d{3},/.test(m[0])) western += 3;
    }
  }
  return indian > western ? 'indian' : 'western';
}
const group = (int: string, how: Grouping): string =>
  how === 'none' || int.length <= 3
    ? int
    : how === 'western'
      ? int.replace(/\B(?=(\d{3})+$)/g, ',')
      : `${int.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',')},${int.slice(-3)}`;

/** Another value, written the way this one was. */
export function writeLike(f: Figure, n: number, usual: 'indian' | 'western'): string {
  if (f.kind === 'date') {
    const d = new Date(n * DAY);
    const [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
    const two = (x: number) => String(x).padStart(2, '0');
    if (/^\d{4}-/.test(f.raw)) return `${y}-${two(m + 1)}-${two(day)}`;
    const word = /\p{L}{3,}/gu;
    const names = [...f.raw.matchAll(word)].map((x) => x[0]).filter((w) => monthOf(w) >= 0 && !/^(?:of)$/i.test(w));
    if (names.length > 0) {
      const full = MONTHS[m]!;
      const was = names[0]!;
      const long =
        was.length > 4 || (was.length === 4 && /^(?:june|july)$/i.test(was)) || (was.toLowerCase() === 'may' && monthOf(was) === 4);
      const named = long ? full : full.slice(0, 3);
      const cased =
        was === was.toUpperCase()
          ? named.toUpperCase()
          : was[0] === was[0]!.toUpperCase()
            ? named[0]!.toUpperCase() + named.slice(1)
            : named;
      const nth = /\d(?:st|nd|rd|th)/i.test(f.raw)
        ? day % 10 === 1 && day !== 11
          ? 'st'
          : day % 10 === 2 && day !== 12
            ? 'nd'
            : day % 10 === 3 && day !== 13
              ? 'rd'
              : 'th'
        : '';
      const parts = { day: /^0\d|\b0\d\b/.test(f.raw.replace(/\d{4}/, '')) ? two(day) : String(day), y: String(y) };
      let seen = false;
      return f.raw
        .replace(was, cased)
        .replace(/\d+(?:st|nd|rd|th)?/gi, (x) =>
          x.length === 4 && /^\d{4}$/.test(x) ? parts.y : seen ? x : ((seen = true), parts.day + nth),
        );
    }
    const s = /[/.-]/.exec(f.raw)![0];
    const [a, b] = f.raw.split(s) as [string, string];
    const monthFirst = dayNumber(+f.raw.slice(-4), +b - 1, +a) !== f.n;
    const pad = (x: number) => (a.length === 2 && b.length === 2 ? two(x) : String(x));
    return [...(monthFirst ? [pad(m + 1), pad(day)] : [pad(day), pad(m + 1)]), y].join(s);
  }
  if (f.kind === 'time') {
    const [h, min] = [Math.floor(n / 60) % 24, n % 60];
    const ap = /([ap])(\.?)m(\.?)/i.exec(f.raw);
    const two = (x: number) => String(x).padStart(2, '0');
    if (ap === null) return `${/^\d{2}:/.test(f.raw) ? two(h) : h}:${two(min)}`;
    const mark = `${h >= 12 ? 'p' : 'a'}${ap[2]}m${ap[3]}`;
    const sep = /\d([:.])\d/.exec(f.raw)?.[1] ?? ':';
    return `${h % 12 === 0 ? 12 : h % 12}${min > 0 || /\d[:.]\d/.test(f.raw) ? `${sep}${two(min)}` : ''}${/\d\s/.test(f.raw) ? ' ' : ''}${ap[1] === ap[1]!.toUpperCase() ? mark.toUpperCase() : mark}`;
  }
  const m = /\d[\d,]*(?:\.\d+)?/.exec(f.raw)!;
  const decimals = (m[0].split('.')[1] ?? '').length;
  const scale = Math.round(f.step * 10 ** decimals);
  const size = Math.abs(n) / scale;
  const [int, frac] = size.toFixed(decimals).split('.') as [string, string | undefined];
  const was = grouped(m[0])!;
  // 950 says nothing of how a thousand would be written
  const how: Grouping =
    was === 'none'
      ? m[0].split('.')[0]!.length <= 3
        ? f.kind === 'money' || size >= 1e4
          ? usual
          : 'none'
        : 'none'
      : was === 'indian'
        ? 'indian'
        : usual;
  const body = `${group(int, how)}${frac !== undefined ? `.${frac}` : ''}`;
  let out = f.raw.slice(0, m.index) + body + f.raw.slice(m.index + m[0].length);
  const minus = f.n < 0;
  if (minus && n >= 0) out = out.replace(/^([^\d]*?)(?:\(|[-−]\s?)/, '$1').replace(/\)$/, '');
  if (!minus && n < 0) out = out.replace(/\d/, '-$&');
  return out;
}
/** Whether a value, written the way the figure was, is what the figure says. */
export const says = (f: Pick<Figure, 'n' | 'step'>, n: number): boolean =>
  Math.abs(n - f.n) <= f.step / 2 + 1e-9 * Math.max(1, Math.abs(n), Math.abs(f.n));
