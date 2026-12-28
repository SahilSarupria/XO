/** ADR 0144 — what is written in a piece of text: days, money, numbers, telephone numbers, addresses, codes and names, and where each stands. */
import { datesIn } from '@xo/document-fields';
import { NOT_A_NAME, STAFF_TITLE } from './lexicon/words.js';

export type Kind = 'date' | 'money' | 'number' | 'percent' | 'phone' | 'email' | 'code' | 'name' | 'text';
export type Order = 'DMY' | 'MDY';
export interface Found {
  readonly kind: Kind;
  /** A day as YYYY-MM-DD, an amount or number as a number, anything else as it is written. */
  readonly value: string | number;
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly currency?: string;
  /** What it is a number of, where the word follows it: "45 minutes". */
  readonly unit?: string;
  /** Something had to be read into it: a letter for a digit, a missing point. */
  readonly mended?: true;
  /** A day whose day and month could be the other way round. */
  readonly either?: string;
}

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = [
  /(?<![\d/.-])\d{4}[-/.]\d{1,2}[-/.]\d{1,2}(?![\d/])/g,
  /(?<![\d/.-])\d{1,2}\s?[/.-]\s?\d{1,2}\s?[/.-]\s?(?:\d{4}|\d{2})(?![\d/])/g,
  new RegExp(`(?<![\\p{L}\\d])\\d{1,2}(?:st|nd|rd|th)?[\\s.-]*(?:of\\s+)?${MONTH}\\.?[\\s,.-]*(?:\\d{4}|\\d{2})(?!\\d)`, 'giu'),
  new RegExp(`(?<![\\p{L}\\d])${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}(?!\\d)`, 'giu'),
];
const SIGN: Readonly<Record<string, string>> = {
  '£': '£', $: '$', '€': '€', '₹': '₹', 'rs': '₹', 'rs.': '₹', inr: '₹', gbp: '£', eur: '€', usd: '$', 'us$': '$', aed: 'AED', chf: 'CHF',
}; // prettier-ignore
const CUR = '(?:£|\\$|€|₹|US\\$|Rs\\.?|INR|GBP|EUR|USD|AED|CHF)';
const AMOUNT = new RegExp(
  `(?<![\\p{L}\\d.,/-])(-\\s?)?(${CUR})?\\s?(-\\s?)?((?:\\d{1,3}(?:[,.' ]\\d{2,3})+|\\d+)(?:[.,]\\d{1,2})?)(?:\\s?(${CUR}))?(?![\\d%]|[.,/-]\\d|\\p{L})`,
  'giu',
);
const PERCENT = /(?<![\p{L}\d.,])(\d{1,3}(?:[.,]\d+)?)\s?%/gu;
const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/giu;
const PHONE = /(?<![\p{L}\d/.,-])(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,5}\)\s?)?\d[\d\s()-]{7,16}\d(?![\d/.,-]?\d|\p{L})/gu;
/** "5682 6507 17": digits set apart to be read out, not three numbers. */
const SPACED = /(?<![\p{L}\d.,£$€₹/-]|[£$€₹]\s)\d{2,6}(?: \d{2,6}){1,4}(?![\d.,/-]|\p{L})/gu;
const CODE = /(?<![\p{L}\d])(?=[\p{L}\d/.#-]*\d)[\p{Lu}\d][\p{Lu}\d]*(?:[-/.#][\p{Lu}\d]+)*(?![\p{L}\d])/gu;

/** `1.234,56` or `1,234.56`, `1,23,456` or `1 234`: the number, or nothing where the parts do not fit. */
export function amountOf(s: string): number | undefined {
  const t = s.replace(/[' ]/g, '');
  // "0.015" for a page: no number of thousands begins with nothing
  if (/^0[.,]\d+$/.test(t)) return Number(t.replace(',', '.'));
  const last = Math.max(t.lastIndexOf('.'), t.lastIndexOf(','));
  const tail = last < 0 ? '' : t.slice(last + 1);
  const one = t.includes('.') && t.includes(',');
  // what follows the last mark is pence when there are one or two of them, or when both marks are there
  const cents = last >= 0 && (tail.length === 1 || tail.length === 2 || (one && tail.length <= 2));
  const whole = (cents ? t.slice(0, last) : t).replace(/[.,]/g, '');
  const n = Number(cents ? `${whole}.${tail}` : whole);
  return Number.isFinite(n) ? n : undefined;
}
const iso = (s: string, order: Order) => datesIn(s.replace(/(\d)\s?([/.-])\s?(?=\d)/g, '$1$2').replace(/\s+of\s+/i, ' '), order)[0];

/** Letters a machine takes for digits, put back where the rest of the word is digits. */
export function digitsMended(s: string): string {
  return s.replace(/(?<![\p{L}])[\dOoQlI|SBZ£$€.,/:-]{3,}(?![\p{L}])/gu, (w) => {
    const digits = w.replace(/\D/g, '').length;
    if (digits < 2 || digits * 2 < w.replace(/[^\p{L}\d|]/gu, '').length) return w;
    return w.replace(/[OoQ]/g, '0').replace(/[lI|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
  });
}

const CAP = /^(?:\p{Lu}[\p{L}'’.-]*|\p{Lu}\.?|(?:de|van|von|der|den|la|le|bin|al|da|dos|du)$)/u;
/** Two to four words that begin with a capital, none of them a word that stands on papers for something else. */
export function namesIn(s: string): Found[] {
  const out: Found[] = [];
  const words = [...s.matchAll(/[\p{L}'’.-]+/gu)].map((m) => ({ t: m[0], from: m.index, to: m.index + m[0].length }));
  let run: typeof words = [];
  const end = () => {
    let w = run;
    while (w.length > 0 && STAFF_TITLE.test(w[0]!.t)) w = w.slice(1);
    const last = w.at(-1);
    if (w.length >= 2 && w.length <= 4 && last !== undefined) {
      const text = s.slice(w[0]!.from, last.to).replace(/[.]$/, '');
      out.push({ kind: 'name', value: text, text, from: w[0]!.from, to: w[0]!.from + text.length });
    }
    run = [];
  };
  for (const w of words) {
    const gap = run.length > 0 ? s.slice(run.at(-1)!.to, w.from) : ' ';
    if (!/^\s$/.test(gap) || !CAP.test(w.t) || NOT_A_NAME.has(w.t.toLowerCase().replace(/[.'’]s?$/, ''))) end();
    if (CAP.test(w.t) && !NOT_A_NAME.has(w.t.toLowerCase().replace(/[.'’]s?$/, ''))) run.push(w);
  }
  end();
  return out;
}

export function foundIn(raw: string, o: { readonly order?: Order; readonly picture?: boolean } = {}): Found[] {
  const order = o.order ?? 'DMY';
  const s = o.picture === true ? digitsMended(raw) : raw;
  const out: Found[] = [];
  const free = (from: number, to: number) => !out.some((x) => x.from < to && from < x.to);
  const add = (f: Omit<Found, 'text'>) => {
    if (!free(f.from, f.to)) return;
    const text = raw.slice(f.from, f.to);
    out.push({ ...f, text, ...(s.slice(f.from, f.to) !== text ? { mended: true as const } : {}) });
  };
  for (const m of s.matchAll(EMAIL)) add({ kind: 'email', value: m[0].replace(/\.$/, ''), from: m.index, to: m.index + m[0].length });
  for (const re of DAY)
    for (const m of s.matchAll(re)) {
      const day = iso(m[0], order) ?? iso(m[0], order === 'DMY' ? 'MDY' : 'DMY');
      if (day === undefined) continue;
      const plain = /^\D*(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]/.exec(m[0]);
      const other =
        plain !== null && +plain[1]! <= 12 && +plain[2]! <= 12 && plain[1] !== plain[2]
          ? iso(m[0], order === 'DMY' ? 'MDY' : 'DMY')
          : undefined;
      add({
        kind: 'date',
        value: day,
        from: m.index,
        to: m.index + m[0].length,
        ...(other !== undefined && other !== day ? { either: other } : {}),
      });
    }
  for (const m of s.matchAll(PERCENT))
    add({ kind: 'percent', value: Number(m[1]!.replace(',', '.')), from: m.index, to: m.index + m[0].length });
  for (const m of s.matchAll(PHONE)) {
    const d = m[0].replace(/\D/g, '');
    if (d.length < 9 || d.length > 14 || (!/^\+|^\(|^0/.test(m[0]) && !/^\d{3}[\s-]\d{3}[\s-]\d{4}$|^[6-9]\d{4}\s?\d{5}$/.test(m[0])))
      continue;
    add({ kind: 'phone', value: m[0].trim(), from: m.index, to: m.index + m[0].length });
  }
  for (const m of s.matchAll(SPACED)) add({ kind: 'code', value: m[0], from: m.index, to: m.index + m[0].length });
  for (const m of s.matchAll(AMOUNT)) {
    const text = m[4]!;
    const sign = (m[2] ?? m[5])?.toLowerCase();
    const pence = /[.,]\d{2}$/.test(text);
    if (sign === undefined && / /.test(text)) continue;
    const n = amountOf(text);
    if (n === undefined) continue;
    const value = m[1] !== undefined || m[3] !== undefined ? -n : n;
    const from = m.index + (/^\s*/.exec(m[0])?.[0].length ?? 0);
    const to = m.index + m[0].trimEnd().length;
    const currency = sign === undefined ? undefined : (SIGN[sign] ?? sign.toUpperCase());
    if (currency !== undefined || pence) {
      add({ kind: 'money', value, from, to, ...(currency !== undefined ? { currency } : {}) });
      continue;
    }
    const unit = /^\s+(\p{Ll}[\p{L}/]{1,14})(?!\p{L})/u.exec(s.slice(to));
    // a run of digits with a nought in front, or a long one, is written to tell things apart, not to count
    if (/^0\d/.test(text) || /^\d{6,}$/.test(text)) add({ kind: 'code', value: text, from, to });
    else add({ kind: 'number', value, from, to, ...(unit !== null ? { unit: unit[1]! } : {}) });
  }
  for (const m of s.matchAll(CODE))
    if (m[0].length >= 3 && /\d/.test(m[0])) add({ kind: 'code', value: m[0], from: m.index, to: m.index + m[0].length });
  for (const f of namesIn(raw)) add(f);
  return out.sort((a, b) => a.from - b.from);
}
/** The same thing said twice is said once: for holding two values against each other. */
export const plain = (v: string | number): string =>
  typeof v === 'number'
    ? String(Math.round(v * 100) / 100)
    : v
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[^\p{L}\p{N}]+/gu, '');
