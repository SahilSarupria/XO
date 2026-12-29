/** ADR 0176 — days, periods and rhythms the way papers write them, and counting with them: "by 8 January 2027", "within 14 days of the date of this letter". */
import { DAY, dayNo, isoOf, MONTH, oneDate, weekday } from '@xo/roads';
import { THIS_PAPER } from './lexicon/words.js';
import type { AnchorKey, Span, Unit } from './model.js';
import { squash } from './text.js';

const WORDS: Readonly<Record<string, number>> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15, eighteen: 18, twenty: 20, 'twenty-one': 21, 'twenty-four': 24, 'twenty-eight': 28, thirty: 30, 'thirty-six': 36, 'forty-five': 45, sixty: 60, ninety: 90,
}; // prettier-ignore
const NUM = `(?:\\d{1,4}|${Object.keys(WORDS).sort((a, b) => b.length - a.length).join('|')})`; // prettier-ignore
const numberOf = (s: string): number => WORDS[s.toLowerCase()] ?? Number(s);
/** "30 days", "two (2) years", "thirty (30) calendar days", "12-month". */
export const SPAN = `(${NUM})(?:\\s*\\((\\d{1,4})\\))?[\\s-]*(?:(?:full|consecutive|calendar|clear|whole)\\s+)*(working\\s+days?|business\\s+days?|week\\s*days?|days?|weeks?|calendar\\s+months?|months?|years?|hours?)(?:['’]s?)?`;
const unitOf = (s: string): Unit | undefined =>
  /^(?:working|business|week\s*day)/i.test(s) ? 'workday' : /^d/i.test(s) ? 'day' : /^w/i.test(s) ? 'week' : /^(?:calendar\s+)?m/i.test(s) ? 'month' : /^y/i.test(s) ? 'year' : undefined; // prettier-ignore
export function spanOf(n: string, digits: string | undefined, unit: string): Span | undefined {
  const k = digits !== undefined ? Number(digits) : numberOf(n);
  if (!Number.isFinite(k) || k <= 0) return undefined;
  if (/^h/i.test(unit)) return k % 24 === 0 ? { n: k / 24, unit: 'day' } : { n: Math.max(1, Math.ceil(k / 24)), unit: 'day' };
  const u = unitOf(unit);
  return u === undefined ? undefined : { n: k, unit: u };
}
export interface SpanAt {
  readonly span: Span;
  readonly said: string;
  readonly at: number;
}
export function spansIn(t: string): SpanAt[] {
  return [...t.matchAll(new RegExp(`(?<![\\p{L}\\p{N}£$€.,/-])${SPAN}(?![\\p{L}\\p{N}])`, 'giu'))].flatMap((m) => {
    // "a day", "a year" in "once a year" are rhythms
    if (/^an?$/i.test(m[1]!) && /\b(?:once|twice|times|per|each|every|\d)\s*$/i.test(t.slice(0, m.index))) return [];
    const span = spanOf(m[1]!, m[2], m[3]!);
    return span === undefined ? [] : [{ span, said: m[0], at: m.index }];
  });
}
/** The same day some months on; the last of the month where there is none. */
export function months(day: string, n: number): string {
  const [y, m, d] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + n, Number(day.slice(8, 10))];
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}
export function add(day: string, s: Span, by = 1): string {
  const n = s.n * by;
  if (s.unit === 'month') return months(day, n);
  if (s.unit === 'year') return months(day, n * 12);
  if (s.unit === 'week') return isoOf(dayNo(day) + n * 7);
  if (s.unit === 'day') return isoOf(dayNo(day) + n);
  // Monday to Friday; which days are free where is not known here
  let d = dayNo(day);
  for (let left = Math.abs(n); left > 0;) {
    d += Math.sign(n);
    if (![0, 6].includes(weekday(isoOf(d)))) left--;
  }
  return isoOf(d);
}
/** The last day to say so where it has to be that long before the end: of two ways to count, the earlier. */
export function noticeBy(end: string, s: Span): string {
  const a = add(end, s, -1);
  const b = isoOf(dayNo(add(isoOf(dayNo(end) + 1), s, -1)) - 1);
  return a < b ? a : b;
}
/** The last day of something that lasts so long from a day. */
export const lastDay = (start: string, s: Span): string => isoOf(dayNo(add(start, s)) - 1);
export const spanWords = (s: Span): string => {
  const u = s.unit === 'workday' ? 'working day' : s.unit;
  return `${s.n} ${u}${s.n === 1 ? '' : 's'}`;
};
/** Rough days of a span, to tell which is longer. */
export const daysOf = (s: Span): number => s.n * { day: 1, workday: 1.4, week: 7, month: 30.4, year: 365.25 }[s.unit];

export interface DayAt {
  readonly day: string;
  readonly to?: string;
  readonly said: string;
  readonly at: number;
  /** "by", "on", "from", "until", "before". */
  readonly lead?: string;
}
const ORDINAL_DAY = `(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+day\\s+of\\s+(${MONTH}),?\\s+(20\\d{2})`;
const LEADS =
  '(?:(no\\s+later\\s+than|not\\s+later\\s+than|by\\s+(?:the\\s+)?(?:latest|end\\s+of)|on\\s+or\\s+before|on\\s+or\\s+after|with\\s+effect\\s+from|effective(?:\\s+(?:from|as\\s+of))?|starting(?:\\s+(?:on|from))?|commencing(?:\\s+on)?|beginning(?:\\s+on)?|as\\s+of|up\\s+to|until|till|before|after|since|from|by|on|dated|to|between|due)\\s*:?\\s+)?';
/** Every day that is named, with the word before it. */
export function daysIn(given: string, today: string, monthFirst = false): DayAt[] {
  // "children under 16 may not": no day in May
  const t = given.replace(
    /\b(\d{1,2}(?:st|nd|rd|th)?\s+)(may|march)(?=\s+[a-z])/g,
    (_x, a: string, b: string) => `${a}${'_'.repeat(b.length)}`,
  );
  const out: DayAt[] = [];
  // without a year the next one is meant, unless it is told what was
  const past = /\b(?:was|were|took place|received|visited|parked|happened|missed|sent on|wrote|spoke|called|dated|since)\b/i.test(t);
  const ahead = (day: string, said: string): string =>
    !past && day < today && !/20\d{2}|\/\d{2,4}\/?|[/.]\d{1,2}[/.]\d{2}/.test(said) ? months(day, 12) : day;
  const free = (a: number, b: number): boolean => out.every((x) => b <= x.at || a >= x.at + x.said.length);
  const lead = (w: string | undefined): { lead?: string } => (w === undefined ? {} : { lead: squash(w).toLowerCase() });
  for (const m of t.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${LEADS}${ORDINAL_DAY}(?![\\p{L}\\p{N}])`, 'giu'))) {
    const day = oneDate(`${m[2]!} ${m[3]!} ${m[4]!}`, { today });
    if (day !== undefined) out.push({ day, said: m[0], at: m.index, ...lead(m[1]) });
  }
  // "12 to 14 March 2027", "12-14 March"
  const two = new RegExp(`(?<![\\p{L}\\p{N}])${LEADS}(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|—|to|and|until)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH})(?:,?\\s+(20\\d{2}))?(?![\\p{L}\\p{N}])`, 'giu'); // prettier-ignore
  for (const m of t.matchAll(two)) {
    const [a, b] = [m[2]!, m[3]!].map((d) => oneDate(`${d} ${m[4]!}${m[5] !== undefined ? ` ${m[5]}` : ''}`, { today }));
    if (a !== undefined && b !== undefined && a < b && free(m.index, m.index + m[0].length))
      out.push({ day: a, to: b, said: m[0], at: m.index, ...lead(m[1]) });
  }
  for (const m of t.matchAll(new RegExp(`(?<![\\p{L}\\p{N}.])${LEADS}(${DAY})(?![\\p{L}\\p{N}])`, 'giu'))) {
    if (!free(m.index, m.index + m[0].length)) continue;
    // "3.2" is a clause, "5/1" without a year is one only after a word for it
    if (/^\d{1,2}[./]\d{1,2}\.?$/.test(m[2]!.trim()) && m[1] === undefined) continue;
    // "30 September of the second year"
    if (/^\s+of\s+(?:the|each|every|any)\s+(?:\p{L}+\s+)?year\b/iu.test(t.slice(m.index + m[0].length))) continue;
    const day0 = oneDate(m[2]!, { today, monthFirst });
    if (day0 === undefined) continue;
    const day = ahead(day0, m[2]!);
    const end = /^by\s+(?:the\s+)?end/i.test(m[1] ?? '') ? { lead: 'by' } : lead(m[1]);
    out.push({ day, said: m[0], at: m.index, ...end });
  }
  // "the first Sunday in April and October"
  for (const m of t.matchAll(
    new RegExp(
      `\\b(?:(on|by|from|before|until)\\s+)?(?:the\\s+)?(first|second|third|fourth|last)\\s+(mon|tues|wednes|thurs|fri|satur|sun)day\\s+(?:in|of)\\s+(${MONTH})(?:\\s+and\\s+(${MONTH}))?(?:\\s+(20\\d{2}))?(?![\\p{L}\\p{N}])`,
      'giu',
    ),
  )) {
    for (const [i, name] of [m[4], m[5]].entries()) {
      if (name === undefined || !free(m.index + i, m.index + i + 1)) continue;
      const first = oneDate(`1 ${name}${m[6] !== undefined ? ` ${m[6]}` : ''}`, {
        today: m[6] === undefined ? isoOf(dayNo(today) + 80) : today,
      });
      if (first === undefined) continue;
      const wd = ['sun', 'mon', 'tues', 'wednes', 'thurs', 'fri', 'satur'].indexOf(m[3]!.toLowerCase());
      const n = ['first', 'second', 'third', 'fourth'].indexOf(m[2]!.toLowerCase());
      const last = dayNo(months(first, 1)) - 1;
      const day = n < 0 ? last - ((weekday(isoOf(last)) - wd + 7) % 7) : dayNo(first) + ((wd - weekday(first) + 7) % 7) + n * 7;
      out.push({ day: isoOf(day), said: i === 0 ? m[0] : name, at: i === 0 ? m.index : m.index + m[0].lastIndexOf(name), ...lead(m[1]) });
    }
  }
  // "the end of March 2027", "by February 2027"
  for (const m of t.matchAll(
    new RegExp(
      `(?<![\\p{L}\\p{N}])${LEADS}(?:(the\\s+end\\s+of|end\\s+of|the\\s+beginning\\s+of|early|late|mid-?)\\s*)?(${MONTH})\\s+(20\\d{2})(?![\\p{L}\\p{N}])`,
      'giu',
    ),
  )) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const first = oneDate(`1 ${m[3]!} ${m[4]!}`, { today });
    if (first === undefined) continue;
    const last = isoOf(dayNo(months(first, 1)) - 1);
    const start = /begin|early/i.test(m[2] ?? '') || /from|effect|start|commenc|begin|as of|after|since/i.test(m[1] ?? '');
    out.push({ day: start ? first : last, said: m[0], at: m.index, ...lead(m[1]) });
  }
  // "by the end of November": the one that comes
  for (const m of t.matchAll(
    new RegExp(
      `\\b(by|before|until|from|in|during|since)\\s+(?:the\\s+)?(?:(end|beginning|start|middle|mid)[\\s-]+(?:of\\s+)?)?(${MONTH})(?![\\p{L}\\p{N}]|\\s+\\d)`,
      'giu',
    ),
  )) {
    if (!free(m.index, m.index + m[0].length) || !/^[A-Z]/.test(m[3]!) || /\d\s*$/.test(t.slice(0, m.index + m[0].indexOf(m[3]!))))
      continue;
    // "from November to March" comes round every year
    if (new RegExp(`^\\s+(?:to|until|till|and)\\s+(?:${MONTH})(?!\\s+\\d)`, 'i').test(t.slice(m.index + m[0].length))) continue;
    const first = oneDate(`1 ${m[3]!}`, { today: isoOf(dayNo(today) + 80) });
    if (first === undefined) continue;
    const early = /beg|start/i.test(m[2] ?? '') || (/^(?:from|since|before)$/i.test(m[1]!) && m[2] === undefined);
    const at = m[1]!.toLowerCase();
    out.push({ day: early ? first : isoOf(dayNo(months(first, 1)) - 1), said: m[0], at: m.index, lead: at });
  }
  // "this Friday", "next Monday"
  for (const m of t.matchAll(/\b(?:(by|on|before|until)\s+)?((?:this|next|coming)\s+(?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/gi)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const day = oneDate(m[2]!.replace(/^coming/i, 'this'), { today });
    if (day !== undefined) out.push({ day, said: m[0], at: m.index, ...lead(m[1]) });
  }
  out.sort((a, b) => a.at - b.at);
  // "from 1 May 2027 to 30 April 2028": one stretch
  const joined: DayAt[] = [];
  for (const d of out) {
    const p = joined.at(-1);
    if (p !== undefined && p.to === undefined && d.to === undefined && d.day > p.day && /^(?:from|between|on)$/.test(p.lead ?? '') && ((/^(?:to|until|till|up to)$/.test(d.lead ?? '') && t.slice(p.at + p.said.length, d.at).trim() === '') || (d.lead === undefined && /^(?:and|to|-|–|—)$/.test(t.slice(p.at + p.said.length, d.at).trim()) && p.lead !== 'on')))
      joined[joined.length - 1] = { ...p, to: d.day, said: t.slice(p.at, d.at + d.said.length) };
    else joined.push(d);
  } // prettier-ignore
  return joined;
}
const TIME = '(?:\\d{1,2}(?:[:.]\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)|\\d{1,2}:\\d{2}(?:\\s*(?:hrs?|hours|uhr))?|noon|midday|midnight)';
export function clockIn(t: string): { readonly clock: string; readonly said: string; readonly at: number } | undefined {
  const m = new RegExp(`(?:\\b(?:at|by|before|from|between|until)\\s+)?(${TIME}|\\d{1,2}(?=\\s*(?:-|–|to|and)\\s*\\d{1,2}(?:[:.]\\d{2})?\\s*[ap]\\.?m))(?:\\s*(?:-|–|—|to|and|until)\\s*(${TIME}))?(?![\\p{L}\\p{N}])`, 'iu').exec(t); // prettier-ignore
  if (m === null) return undefined;
  const tidy = (s: string): string => squash(s).replace(/\s*(a|p)\.?m\.?$/i, (_x, k: string) => ` ${k.toLowerCase()}m`).replace(/\s*(?:hrs?|hours)$/i, ''); // prettier-ignore
  return { clock: m[2] === undefined ? tidy(m[1]!) : `${tidy(m[1]!)} to ${tidy(m[2])}`, said: m[0], at: m.index };
}
const NTH = '(?:first|second|third|fourth|last|\\d{1,2}(?:st|nd|rd|th))';
const EACH =
  '(?:week|fortnight|month|quarter|year|day|term|season|calendar\\s+month|(?:mon|tues|wednes|thurs|fri|satur|sun)day|working\\s+day|weekday|morning|evening)';
/** "each month", "every six months", "on the first Tuesday of each month", "once a year", "monthly". */
const RHYTHM = new RegExp(
  `\\b(?:on|by|before)\\s+the\\s+(?:\\d{1,2}(?:st|nd|rd|th)|first|last)\\s+(?:(?:working\\s+)?day\\s+)?of\\s+(?:the\\s+)?(?:following|next|same)\\s+month\\b|(?:\\b(?:on|by|before)\\s+)?(?:\\bthe\\s+)?(?:\\b${NTH}\\s+(?:(?:working\\s+|calendar\\s+)?day|(?:mon|tues|wednes|thurs|fri|satur|sun)day)?\\s*(?:of|in)\\s+)?\\b(?:each|every|per)\\s+(?:${NUM}\\s+(?:days|weeks|months|years)|(?:calendar\\s+|other\\s+|second\\s+)?${EACH}(?:\\s+(?:and\\s+every\\s+)?${EACH})?)\\b|\\b(?:once|twice|(?:${NUM})\\s+times)\\s+(?:an?|each|every|per)\\s+${EACH}\\b|\\b(?:in\\s+)?(?:monthly|quarterly|weekly|annually|yearly|daily|fortnightly|half-yearly|bi-?annually)\\b(?:\\s+in\\s+(?:advance|arrears)|(?!\\s+(?!in\\b|on\\b|by\\b|at\\b|from\\b|and\\b|or\\b|for\\b|to\\b|unless\\b|if\\b)\\p{Ll}))`,
  'giu',
);
const SEASON = new RegExp(`\\b(?:from|between)\\s+(?:${MONTH})\\s+(?:to|until|till|and)\\s+(?:${MONTH})(?![\\p{L}\\p{N}]|\\s+\\d)`, 'iu');
export function rhythmIn(t: string): { readonly rule: string; readonly said: string; readonly at: number } | undefined {
  // "£20 per month" is a price, "annual fee" a name
  const price = (m: RegExpExecArray): boolean => /^per\b/i.test(m[0].trim()) && /(?:[£$€]\s?[\d.,]+|\d[\d.,]*\s?(?:eur|euros?|gbp|usd|pounds?|dollars?|%))\s*(?:\([^)]*\)\s*)?$/i.test(t.slice(0, m.index)); // prettier-ignore
  const m = [...t.matchAll(RHYTHM)].filter((x) => !price(x)).sort((a, b) => b[0].length - a[0].length)[0] ?? SEASON.exec(t);
  if (m === null) return undefined;
  return { rule: squash(m[0]).replace(/^(?:by|before) /i, 'by '), said: m[0], at: m.index };
}
export interface Rel {
  readonly span: Span;
  readonly dir: 'after' | 'before' | 'within' | 'notice';
  /** What it is counted from, in the words of the paper. */
  readonly from: string;
  readonly said: string;
  readonly at: number;
  /** "at least": more is fine, and it is the last day that counts. */
  readonly least?: true;
}
const TO_HERE = `((?:(?!\\s+(?:to\\s+(?!the\\b|a\\b|an\\b|which\\b)\\p{Ll}|(?:you|we|they|it|he|she|the\\s+[A-Z]\\p{L}+)\\s+(?:may|must|shall|will|can|should)\\b|and\\s+(?:shall|must|will|may|the\\s+[A-Z])|or\\s+(?:shall|must|will|may)|shall|must|will|may|then|otherwise|unless|if|by\\s+paying|by\\s+giving)\\b)[^,.;:()]){2,90})`;
/** "within 14 days of the date of this letter", "at least 3 months before the end of the current period". */
export function relIn(t: string): Rel | undefined {
  const lead =
    '(?:(within|in|no\\s+later\\s+than|not\\s+later\\s+than|no\\s+more\\s+than|at\\s+least|not\\s+less\\s+than|no\\s+less\\s+than|a\\s+minimum\\s+of|up\\s+to|for)\\s+(?:a\\s+(?:maximum\\s+)?period\\s+of\\s+)?)?';
  const m = new RegExp(`(?<![\\p{L}\\p{N}])${lead}${SPAN}\\s+(?:(?:in\\s+)?(?:advance\\s+)?(of|after|following|from|before|prior\\s+to|ahead\\s+of|in\\s+advance\\s+of))\\s+${TO_HERE}`, 'iu').exec(t); // prettier-ignore
  if (m !== null) {
    const span = spanOf(m[2]!, m[3], m[4]!);
    const word = squash(m[5]!).toLowerCase();
    const before = /before|prior|ahead|advance/.test(word);
    // "12 months of cover", "3 weeks of holiday"
    const own = word !== 'of' || m[1] !== undefined;
    if (span !== undefined && own && !(word === 'of' && /^(?:at least|for|a minimum|not less|no less)/i.test(m[1] ?? '')))
      return {
        span,
        dir: before ? 'before' : /^(?:within|in|no|not|up)/i.test(m[1] ?? '') && !/less/i.test(m[1] ?? '') ? 'within' : 'after',
        from: squash(m[6]!), said: m[0], at: m.index, ...(/least|less|minimum/i.test(m[1] ?? '') ? { least: true as const } : {}),
      }; // prettier-ignore
  }
  const w = new RegExp(
    `(?<![\\p{L}\\p{N}])(within|in\\s+the\\s+next|no\\s+later\\s+than|not\\s+later\\s+than)\\s+${SPAN}(?![\\p{L}\\p{N}])`,
    'iu',
  ).exec(t);
  if (w !== null) {
    const span = spanOf(w[2]!, w[3], w[4]!);
    if (span !== undefined) return { span, dir: 'within', from: '', said: w[0], at: w.index };
  }
  return undefined;
}
/** Which day the words mean, where the paper itself has it. */
export function anchorOf(words: string): AnchorKey | undefined {
  const w = words.toLowerCase();
  if (THIS_PAPER.test(w)) return /agreement|contract/.test(w) ? 'signed' : 'paper'; // prettier-ignore
  if (/\b(?:sign(?:ing|ed|ature)|executi(?:on|ng)|acceptance)\b/.test(w)) return 'signed';
  if (/\b(?:end|expiry|expiration|terminat\w*|expires|ends|completion|cancellation|leaving|last day)\b/.test(w) && /\b(?:agreement|contract|lease|tenancy|licen[cs]e|membership|subscription|term|period|engagement|employment|it|appointment|hire|rental|expiry|date|termination|permit|certificate|cover|visa|warranty|offer|policy|plan|loan)\b/.test(w)) return 'end'; // prettier-ignore
  if (/\b(?:start|commencement|effective date|beginning|begins|starts|commences)\b/.test(w)) return 'start';
  return undefined;
}
