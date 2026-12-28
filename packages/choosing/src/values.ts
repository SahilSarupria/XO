/** ADR 0157 — what one piece of an offer says: an amount and how often, a number with its measure, a day, yes or no, more or less, or only words. */
import { DAY, oneDate, type DayRules } from '@xo/roads';
import { foundIn } from '@xo/papers';
import { GRADES, MISSING, NO, PER, TAX_IN, TAX_OUT, UNITS, YES } from './lexicon/names.js';
import type { Kind, Per } from './model.js';

export interface Said {
  readonly kind: Kind;
  readonly v?: number | string | boolean;
  readonly currency?: string;
  readonly per?: Per;
  readonly tax?: 'in' | 'out';
  readonly rate?: number;
  readonly unit?: string;
  /** What it measures: time, weight, people. */
  readonly of?: string;
  /** How much one of that unit is in the measure the family is kept in. */
  readonly times?: number;
  readonly about?: string;
  /** The words that are left when the number and its measure are taken out. */
  readonly rest: string;
  /** The words stand for more or less: "low", "very good". */
  readonly grade?: true;
}
const NUMBER: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  thirty: 30, fifty: 50, hundred: 100, half: 0.5,
}; // prettier-ignore
const N = `(?:\\d+(?:[.,]\\d+)*|${Object.keys(NUMBER).join('|')})`;
export const numberOf = (s: string): number | undefined => {
  const low = s.trim().toLowerCase();
  if (Object.hasOwn(NUMBER, low)) return NUMBER[low];
  if (!/^\d/.test(low)) return undefined;
  const t = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(low) ? low.replace(/,/g, '') : low.replace(/,(?=\d{1,2}$)/, '.').replace(/,/g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
};
/** "Five evenings a week" says how much is done, not how often it is paid. */
export const OFTEN =
  /(?<![£$€₹\d.,])\b(?:(one|two|three|four|five|six|seven|\d{1,2})\s+(?!(?:a|per|each|every)\b)(\p{L}+)|once|twice)\s+(?:a|per|each|every)\s+(day|week|month|year)\b/iu;
/** Paid by two things at once: "$12 per user per month". */
export const persIn = (s: string): readonly Per[] => {
  const t = s.replace(new RegExp(OFTEN.source, 'giu'), ' ');
  const first = perIn(s);
  if (first === undefined || first === 'once') return first === undefined ? [] : [first];
  const then = PER.find(([re, k]) => k !== 'once' && k !== first && re.test(t.replace(/\b(?:a|an|each|every)\s/gi, '\u0001 ')));
  const slashed = then ?? PER.find(([re, k]) => k !== 'once' && k !== first && /\//.test(t) && re.test(t));
  // a week, a month and a year are one and the same measure
  const long = new Set(['week', 'month', 'year']);
  return slashed === undefined || (long.has(first) && long.has(slashed[1])) ? [first] : [first, slashed[1]];
};
export const perIn = (s: string): Per | undefined => {
  const t = s.replace(new RegExp(OFTEN.source, 'giu'), ' ');
  // "per month" is plainer than "a month"
  const plain = PER.find(([re, k]) => k !== 'once' && re.test(t.replace(/\b(?:a|an|each|every)\s/gi, '\u0001 ')));
  const own = (plain ?? PER.find(([re]) => re.test(t)))?.[1];
  // "per signature": whatever it is, it is paid one by one
  return own ?? (/\bper\s+(?!cent\b|se\b)\p{L}{3,}/iu.test(t) ? 'unit' : undefined);
};
/** What is paid for one by one: the parcel in "€4.20 per parcel". */
export const thingIn = (s: string): string | undefined => {
  const m = /(?:\b(?:per|each|every|a|an)\s+|\/\s?)(\p{L}{2,18}[²2]?)\b/iu.exec(s.replace(new RegExp(OFTEN.source, 'giu'), ' '));
  const w = m?.[1];
  return w === undefined || /^(?:unit|piece|item|pc|pcs|one|each|month|year|week|day|hour|person)$/i.test(w)
    ? undefined
    : /^kwh$/i.test(w)
      ? 'kWh'
      : w.toLowerCase();
};
export const taxIn = (s: string): { readonly tax?: 'in' | 'out'; readonly rate?: number } => {
  const tax = TAX_OUT.test(s) ? 'out' : TAX_IN.test(s) ? 'in' : undefined;
  if (tax === undefined) return {};
  const rate = /(\d+(?:\.\d+)?)\s?%/.exec(s)?.[1];
  return { tax, ...(rate !== undefined && Number(rate) <= 40 ? { rate: Number(rate) } : {}) };
};
const squeeze = (s: string): string =>
  s
    .replace(/\(\s*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:–—-]+|[\s,;:–—-]+$/g, '')
    .trim();
export const isMissing = (s: string): boolean => MISSING.test(s.trim());

const MEASURED = new RegExp(
  `(?<![\\p{L}\\d.,])(?:(?:up to|about|around|approx\\.?|roughly|circa|c\\.|~|over|at least|min\\.?|max\\.?|only)\\s*)?(${N})\\s*(?:(?:-|–|to|or)\\s*(${N}))?\\s*\\+?\\s*-?\\s*((?:sq\\.?|square|working|business)\\s?\\p{L}+|m²|m2|ft²|ft2|mb\\/s|gb\\/s|["″]|\\p{L}+['’]?)(?![\\p{L}\\d])`,
  'giu',
);
/** The first number with a measure XO knows. */
export function measured(s: string): (Said & { readonly from: number; readonly to: number }) | undefined {
  // "2 hours 30", "1h 20min"
  const both = /(?<![\p{L}\d.,])(\d{1,2})\s*(?:hours?|hrs?|h)\s*(?:and\s+)?(\d{1,2})\s*(?:minutes?|mins?|m)?(?![\p{L}\d])/iu.exec(s);
  if (both !== null)
    return {
      kind: 'number',
      v: Number(both[1]) * 60 + Number(both[2]),
      unit: 'min',
      of: 'time',
      times: 1,
      rest: squeeze(`${s.slice(0, both.index)} ${s.slice(both.index + both[0].length)}`),
      from: both.index,
      to: both.index + both[0].length,
    };
  for (const m of s.matchAll(MEASURED)) {
    const word = m[3]!.replace(/['’]$/, '');
    const u = UNITS.find((x) => x.says.test(word));
    if (u === undefined) continue;
    const [a, b] = [numberOf(m[1]!), m[2] === undefined ? undefined : numberOf(m[2])];
    if (a === undefined) continue;
    // of a stretch the end that promises less counts: up to three weeks may be three
    const n = b === undefined ? a : Math.max(a, b);
    return {
      kind: 'number',
      v: n,
      unit: u.unit,
      of: u.of,
      times: u.times,
      ...(u.about !== undefined ? { about: u.about } : {}),
      rest: squeeze(`${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`),
      from: m.index,
      to: m.index + m[0].length,
    };
  }
  return undefined;
}
export interface ReadRules extends DayRules {
  /** The currency amounts without a sign are in. */
  readonly currency?: string;
}
const DAYS = new RegExp(`(?<![\\p{L}\\d])(${DAY})(?![\\p{L}\\d])`, 'iu');
export function dayIn(s: string, c: DayRules): { readonly v: string; readonly from: number; readonly to: number } | undefined {
  const m = DAYS.exec(s);
  if (m === null || /^24\s?\/\s?7$/.test(m[1]!)) return undefined;
  const v = oneDate(m[1]!.replace(/\s+/g, ' '), c);
  return v === undefined ? undefined : { v, from: m.index, to: m.index + m[0].length };
}
export interface Money {
  readonly v: number;
  readonly currency?: string;
  readonly from: number;
  readonly to: number;
}
/** Amounts with a sign of money; "£5 million", "£1.2k". */
export function moneyIn(s: string): readonly Money[] {
  const t = s.replace(/\s/g, ' ');
  const out: Money[] = [];
  for (const f of foundIn(t)) {
    if (f.kind !== 'money' || typeof f.value !== 'number' || f.currency === undefined) continue;
    const more = /^\s?(million|m|bn|billion|k|thousand|lakh|lakhs|crore)\b/i.exec(t.slice(f.to));
    const by = more === null ? 1 : { m: 1e6, b: 1e9, k: 1e3, t: 1e3, l: 1e5, c: 1e7 }[more[1]!.toLowerCase()[0] as 'm']!;
    out.push({ v: f.value * by, currency: f.currency, from: f.from, to: f.to + (more?.[0].length ?? 0) });
  }
  // "£1.2k" is glued together, which is no amount to the reader of papers
  for (const m of t.matchAll(/([£$€₹])\s?(\d+(?:\.\d+)?)\s?(k|m)\b/gi)) {
    if (out.some((x) => x.from < m.index + m[0].length && m.index < x.to)) continue;
    out.push({ v: Number(m[2]) * (m[3]!.toLowerCase() === 'k' ? 1e3 : 1e6), currency: m[1]!, from: m.index, to: m.index + m[0].length });
  }
  // "30 pounds for 45 minutes", "39 euros", "24.5p per kWh"
  for (const m of t.matchAll(
    /(?<![\p{L}\d.,£$€₹])(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s?(pounds?|quid|euros?|dollars?|rupees?)(?=\s*(?:[,.;:)!?]|$|for\b|an?\b|per\b|each\b|and\b|or\b|plus\b|\/|monthly|weekly|with\b|in\b|incl|\+|set[- ]?up\b|fees?\b|deposit\b|delivery\b|cash\b|once\b|one[- ]off\b|extra\b|installation\b|total\b|all\b|up ?front\b|off\b))|\s?(p|pence|c|ct|cents?|¢)(?=\s*(?:\/|per\b|an?\b|each\b)))/giu,
  )) {
    if (out.some((x) => x.from < m.index + m[0].length && m.index < x.to)) continue;
    const word = (m[2] ?? m[3])!.toLowerCase();
    const sign = /^(?:pound|quid|p$|pence)/.test(word)
      ? '£'
      : /^euro/.test(word)
        ? '€'
        : /^dollar/.test(word)
          ? '$'
          : /^rupee/.test(word)
            ? '₹'
            : undefined;
    out.push({
      v: m[3] !== undefined ? Math.round(numberOf(m[1]!)! * 100) / 10_000 : numberOf(m[1]!)!,
      ...(sign !== undefined ? { currency: sign } : {}),
      from: m.index,
      to: m.index + m[0].length,
    });
  }
  return out.sort((a, b) => a.from - b.from);
}
/** A whole cell or the value behind a label. Nothing where it says that nothing is known. */
export function readValue(said: string, c: ReadRules): Said | undefined {
  const s = said
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (isMissing(s)) return undefined;
  const bare = s.replace(/^(?:approx\.?|about|around|roughly|circa|c\.|~|from|only|just|up to|over)\s*(?=[\d£$€₹])/i, '');
  const money = moneyIn(bare)[0];
  if (money !== undefined) {
    const rest = squeeze(`${bare.slice(0, money.from)} ${bare.slice(money.to)}`);
    const per = perIn(rest);
    return {
      kind: 'money',
      v: money.v,
      ...(money.currency !== undefined ? { currency: money.currency } : {}),
      ...(per !== undefined ? { per } : {}),
      ...taxIn(bare),
      rest,
    };
  }
  let m = /^(\d(?:[.,]\d+)?)\s*(?:\/|out of|of)\s*(5|10|100)\b/i.exec(bare);
  if (m !== null)
    return {
      kind: 'number',
      v: (numberOf(m[1]!)! / Number(m[2])) * 5,
      unit: 'stars',
      of: 'stars',
      times: 1,
      about: 'rating',
      rest: squeeze(bare.slice(m[0].length)),
    };
  m = /^([★⭐]+)(½)?[☆]*/u.exec(bare);
  if (m !== null)
    return {
      kind: 'number',
      v: [...m[1]!].length + (m[2] !== undefined ? 0.5 : 0),
      unit: 'stars',
      of: 'stars',
      times: 1,
      about: 'rating',
      rest: '',
    };
  const day = dayIn(bare, c);
  if (day !== undefined) return { kind: 'date', v: day.v, rest: squeeze(`${bare.slice(0, day.from)} ${bare.slice(day.to)}`) };
  if (/^(?:now|immediately|straight away|at once|today|any time|right away|asap|immediate)$/i.test(bare))
    return { kind: 'date', v: c.today, rest: '' };
  const said1 = YES.exec(bare);
  const said0 = NO.exec(bare);
  const num = measured(bare);
  if (num !== undefined && !(said1 !== null && said1[0].length > 1 && num.from > said1[0].length)) {
    const { from: _f, to: _t, ...x } = num;
    return x;
  }
  m = /^(-?\d+(?:[.,]\d+)?)\s?%/.exec(bare);
  if (m !== null)
    return { kind: 'number', v: numberOf(m[1]!.replace('-', ''))!, unit: '%', of: '%', times: 1, rest: squeeze(bare.slice(m[0].length)) };
  // "none", "no minimum", "cancel any time": nothing of it, which is an amount where the others have one
  if (said0 !== null) return { kind: 'yes', v: false, rest: squeeze(bare.slice(said0[0].length)) };
  if (said1 !== null) return { kind: 'yes', v: true, rest: squeeze(bare.slice(said1[0].length)) };
  m = /^(\d+(?:[.,]\d+)*)\b(?!\s*[/:x×]\s*\d)/.exec(bare);
  if (m !== null && bare.length - m[0].length < 24) {
    const v = numberOf(m[1]!);
    if (v !== undefined) return { kind: 'number', v, rest: squeeze(bare.slice(m[0].length)) };
  }
  // "high (no updates)"
  const grade = GRADES.find(([re]) =>
    re.test(
      bare
        .toLowerCase()
        .replace(/\s*\([^)]*\)\s*$/, '')
        .replace(/[.!]+$/, ''),
    ),
  );
  if (grade !== undefined) return { kind: 'number', v: grade[1], unit: 'grade', of: 'grade', times: 1, rest: '', grade: true };
  return { kind: 'words', rest: bare };
}
