/**
 * Turning what a document wrote into a typed value, and checking that a value is what a quote says. Deterministic and strict:
 * text that holds no value, or more than one, is not a value. Nothing is rounded, converted or guessed.
 */
import type { FieldDef } from './schema.js';

export type Value = string | number;

/** Whitespace collapsed, typographic quotes and dashes made plain, so a quote copied from a PDF still matches. */
export function normalizeText(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[“”„‟]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/[  -​  　]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Where `quote` occurs in `text`, compared normalized; -1 when it does not. */
export function findQuote(text: string, quote: string): number {
  const q = normalizeText(quote);
  if (q === '') return -1;
  return normalizeText(text).indexOf(q);
}

const CURRENCY = /(?:₹|rs\.?|inr|usd|us\$|\$|eur|€|gbp|£|aed|sgd)/gi;

/**
 * Every number written in `s`: `1,23,456.78` (Indian grouping), `1,234,567.8`, `-1200`, `(1,200.00)` (negative), with currency
 * marks around them. A number glued to letters (`INV2026`) is not one. Returns them in order.
 */
export function numbersIn(s: string): number[] {
  const out: number[] = [];
  const text = normalizeText(s).replace(CURRENCY, ' ');
  const re = /(\(\s*)?(-\s*)?(?<![A-Za-z0-9.,])(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![A-Za-z0-9]|[.,]\d)(\s*\))?/g;
  for (const m of text.matchAll(re)) {
    const digits = m[3]!;
    if (digits.includes(',') && !validGrouping(digits)) continue;
    let n = Number(digits.replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    if (m[2] !== undefined || (m[1] !== undefined && m[4] !== undefined)) n = -n;
    out.push(n);
  }
  return out;
}

/** `1,23,456` (Indian) and `123,456` (international) are numbers; `1,2,3` is a list. */
function validGrouping(d: string): boolean {
  const int = d.split('.')[0]!;
  return /^\d{1,3}(,\d{3})+$/.test(int) || /^\d{1,2}(,\d{2})*,\d{3}$/.test(int);
}

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const iso = (y: number, m: number, d: number): string | undefined => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return undefined;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return undefined;
  return t.toISOString().slice(0, 10);
};

/** Every date written in `s`, as ISO dates. Numeric dates are read in `order` (day first unless the schema says otherwise). */
export function datesIn(s: string, order: 'DMY' | 'MDY' | 'YMD' = 'DMY'): string[] {
  const t = normalizeText(s);
  const out: string[] = [];
  const push = (x: string | undefined) => {
    if (x !== undefined) out.push(x);
  };
  for (const m of t.matchAll(/(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/g)) push(iso(+m[1]!, +m[2]!, +m[3]!));
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g)) {
    const [a, b, y] = [+m[1]!, +m[2]!, +m[3]!];
    push(order === 'MDY' ? iso(y, a, b) : order === 'DMY' ? iso(y, b, a) : undefined);
  }
  for (const m of t.matchAll(/(?<![A-Za-z\d])(\d{1,2})(?:st|nd|rd|th)?[\s-]*([A-Za-z]{3,9})\.?[\s,-]*(\d{4}|\d{2})(?!\d)/g)) {
    const mo = MONTHS[m[2]!.toLowerCase()];
    if (mo !== undefined) push(iso(+m[3]!, mo, +m[1]!));
  }
  for (const m of t.matchAll(/(?<![A-Za-z])([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?!\d)/g)) {
    const mo = MONTHS[m[1]!.toLowerCase()];
    if (mo !== undefined) push(iso(+m[3]!, mo, +m[2]!));
  }
  return [...new Set(out)];
}

/**
 * Dates in `s`, including ones written without a year (`5 December`, `Dec 5th`), which are read as the first such day on or after
 * `from` (YYYY-MM-DD). For promises in replies: "we will pay by 5 December".
 */
export function datesFrom(s: string, from: string, order: 'DMY' | 'MDY' | 'YMD' = 'DMY'): string[] {
  const full = datesIn(s, order);
  if (full.length > 0) return full;
  const t = normalizeText(s);
  const out: string[] = [];
  const year = Number(from.slice(0, 4));
  const push = (m: number, d: number) => {
    for (const y of [year, year + 1]) {
      const x = iso(y, m, d);
      if (x !== undefined && x >= from) return void out.push(x);
    }
  };
  for (const m of t.matchAll(/(?<![A-Za-z\d])(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([A-Za-z]{3,9})\b(?!\s*,?\s*\d{2,4})/g)) {
    const mo = MONTHS[m[2]!.toLowerCase()];
    if (mo !== undefined) push(mo, +m[1]!);
  }
  for (const m of t.matchAll(/(?<![A-Za-z])([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*,?\s*\d{2,4})/g)) {
    const mo = MONTHS[m[1]!.toLowerCase()];
    if (mo !== undefined) push(mo, +m[2]!);
  }
  return [...new Set(out)];
}

export interface ParseContext {
  readonly dateOrder?: 'DMY' | 'MDY' | 'YMD';
}

/** The one value of `f`'s type that `text` holds, or why there is none. */
export function parseValue(f: FieldDef, text: string, ctx: ParseContext = {}): { value: Value } | { problem: string } {
  const t = normalizeText(text);
  if (t === '') return { problem: 'empty' };
  switch (f.type) {
    case 'text':
      return { value: t };
    case 'identifier':
      return /\s{2,}/.test(t) || t.length > 120 ? { problem: 'not an identifier' } : { value: t };
    case 'number':
    case 'money':
    case 'percent': {
      const ns = numbersIn(t.replace(/%/g, ' '));
      if (ns.length !== 1) return { problem: ns.length === 0 ? 'no number' : 'more than one number' };
      return { value: ns[0]! };
    }
    case 'date': {
      const ds = datesIn(t, ctx.dateOrder);
      if (ds.length !== 1) return { problem: ds.length === 0 ? 'no date' : 'more than one date' };
      return { value: ds[0]! };
    }
    case 'enum': {
      const hit = enumOptionIn(f, t);
      return hit === undefined ? { problem: 'not one of the options' } : { value: hit };
    }
  }
}

/** The option `text` names (by the option itself or one of its aliases, as whole words); undefined when none or several. */
export function enumOptionIn(f: FieldDef, text: string): string | undefined {
  const t = ` ${normalizeText(text).toLowerCase()} `;
  const hits = (f.options ?? []).filter((o) =>
    [o, ...(f.optionAliases?.[o] ?? [])].some((w) => new RegExp(`[^a-z0-9]${escape(normalizeText(w).toLowerCase())}[^a-z0-9]`).test(t)),
  );
  return hits.length === 1 ? hits[0] : undefined;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `quote` says `value` for a field of this type. The check a model's answer must pass. */
export function quoteSupports(f: FieldDef, value: Value, quote: string, ctx: ParseContext = {}): boolean {
  const q = normalizeText(quote);
  switch (f.type) {
    case 'text':
    case 'identifier':
      return typeof value === 'string' && value.trim() !== '' && q.toLowerCase().includes(normalizeText(value).toLowerCase());
    case 'number':
    case 'money':
    case 'percent':
      return typeof value === 'number' && numbersIn(q.replace(/%/g, ' ')).some((n) => Math.abs(n - value) < 1e-9);
    case 'date':
      return typeof value === 'string' && datesIn(q, ctx.dateOrder).includes(value);
    case 'enum':
      return typeof value === 'string' && enumOptionIn(f, q) === value;
  }
}
