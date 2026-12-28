/**
 * ADR 0161 — the numbers in a sentence, each with what it is a number of: £35 an hour, 6 hours, 20% on top, 8 people a day. What they are counted in says how
 * they go together: hours times pounds an hour are pounds. Nothing is guessed from the numbers themselves.
 */
import { COLLECTS, EACH, MEASURES, NUMBERS, OWN_MEASURE, PERSON, SPENT, SQUARE } from './lexicon/words.js';
import { clean } from './work.js';

export type Dim = Readonly<Record<string, number>>;
export interface Term {
  readonly i: number;
  readonly from: number;
  readonly to: number;
  readonly said: string;
  readonly v: number;
  readonly kind: 'money' | 'percent' | 'number';
  /** To the unit its measure is reckoned in. */
  readonly scale: number;
  readonly dim: Dim;
  /** What it counts, as people say it: "edited photos". */
  readonly thing?: string;
  readonly noun?: string;
  /** What it is paid or counted for: "hour", "ticket"; "?" for "each". */
  readonly per?: string;
  readonly perWord?: string;
  /** What it is called: "Hall", "Materials". */
  readonly label: string;
  /** What stands between it and the number before and behind it. */
  readonly before: string;
  readonly after: string;
  readonly sentence: number;
  /** "4 by 2.5 metres", "from 3.20 to 3.50". */
  readonly pair?: 'by' | 'from' | 'to' | 'new' | 'old';
  /** "6 of 48 rooms": which number says of how many. */
  readonly of?: number;
  readonly currency?: string;
}
export const CALENDAR: Readonly<Record<string, number>> = { day: 1, week: 7, month: 365 / 12, year: 365 };
/** Fifty-two weeks to a year and twelve months, as people reckon. */
export const between = (big: string, small: string): number =>
  big === small
    ? 1
    : big === 'year' && small === 'week'
      ? 52
      : big === 'year' && small === 'month'
        ? 12
        : big === 'month' && small === 'week'
          ? 52 / 12
          : CALENDAR[big]! / CALENDAR[small]!;

export const stem = (w: string): string => {
  const x = w.toLowerCase().replace(/['’]s?$/, '');
  if (/^(?:people|persons?)$/.test(x)) return 'person';
  if (/^child(?:ren)?$/.test(x)) return 'child';
  if (/^(?:men|women)$/.test(x)) return x.replace('men', 'man');
  if (/(?:loaves|scarves|shelves|halves|calves|wolves)$/.test(x)) return x.replace(/ves$/, 'f');
  if (/(?:knives|wives|lives)$/.test(x)) return x.replace(/ves$/, 'fe');
  if (/^leaves$/.test(x)) return 'leaf';
  if (/uses$/.test(x) && x.length > 4 && !/(?:houses|warehouses|blouses|spouses)$/.test(x)) return x.slice(0, -2);
  if (/ies$/.test(x) && x.length > 4) return `${x.slice(0, -3)}y`;
  if (/(?:ches|shes|xes|sses|zes)$/.test(x)) return x.slice(0, -2);
  if (/[^s]s$/.test(x) && x.length > 2 && !/(?:us|is)$/.test(x)) return x.slice(0, -1);
  return x;
};
export const measureOf = (w: string): { readonly base: string; readonly scale: number; readonly shown: string } | undefined => {
  const m = MEASURES.find(([re]) => re.test(w));
  if (m === undefined) return undefined;
  if (m[1] !== 'day') return { base: m[1], scale: m[2], shown: m[3] };
  // days, weeks, months and years are kept apart: how many days a week has is said, or it is seven
  const s = stem(w);
  const key = /^(?:day|night)$/.test(s)
    ? 'day'
    : /^(?:week|wk)$/.test(s)
      ? 'week'
      : /^(?:month|mth)$/.test(s)
        ? 'month'
        : /^quarter$/.test(s)
          ? 'month'
          : 'year';
  return { base: key, scale: s === 'quarter' ? 3 : 1, shown: m[3] };
};
const STOP = new Set(
  'fit fits a an the this that these those per each every at for of in on and or to from with plus minus is are was were be been if by x we i you he she they it us me our my your his her their its which how what when where who why do does did can could will would should must may might come comes cost costs takes take needs need takes covers cover if then so but as than not no only just about around up out off over under until before after because while more less most least many much some any all both same another other extra instead goes went go gets get got has have had make makes made earn earns charge charges pay pays paid sell sells sold buy buys bought spend spends spent want wants keep keeps lose loses still already now today again also into onto between among equally left there here them ones one done ready finished gone sold empty paid due open'.split(
    ' ',
  ),
);
const ADJ =
  /^(?:extra|other|more|whole|full|working|new|edited|printed|single|additional|empty|open|big|small|large|little|good|half|average|different|separate|paying|hot|cold|clean|own|entire|regular|fewer)$/i;
/** The words of a thing that stand at the beginning of a text: "edited photos, 30 of them" is "edited photos". */
export function thingAt(s: string): { readonly phrase: string; readonly noun: string; readonly to: number } | undefined {
  const words: string[] = [];
  let at = 0;
  for (;;) {
    const m = /^(\s+|\s*-\s*)?([\p{L}][\p{L}'’²2-]*)/u.exec(s.slice(at));
    if (m === null) break;
    const w = m[2]!;
    if (STOP.has(w.toLowerCase()) || words.length >= 3) break;
    words.push(w);
    at += m[0].length;
    if (!ADJ.test(w) && (measureOf(w) !== undefined || SQUARE.test(w) || PERSON.test(w) || OWN_MEASURE.test(w))) break;
    // "6 rooms stay empty": what it is ends before what it does
    if (words.length >= 1 && !ADJ.test(w) && /s$/.test(w)) break;
  }
  if (words.length === 0) return undefined;
  const noun = words.at(-1)!;
  return ADJ.test(noun) && words.length === 1 && !/^(?:empty|full)$/i.test(noun) ? undefined : { phrase: words.join(' '), noun, to: at };
}
const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** The thing named just before: "the hall at £1,200", "The band wants", "Hall hire". */
const LINK =
  /\s*(?:[:=–—-]|\b(?:is|are|was|were|at|costs?(?:\s+(?:us|me))?|wants?|asks?(?:\s+for)?|for|of|be|comes? to|takes?|charges?|stays?|a|an|the|only|about|around|now|currently|another|and|plus|with|of)\b)*\s*$/i;
export function labelOf(before: string, after: string): string {
  const behind =
    /^\s*(?:for|of|in|on|worth of|to|towards)\s+(?:the\s+|a\s+|an\s+|our\s+|my\s+|some\s+|each\s+)?([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/iu.exec(
      after,
    ) ?? /^\s+([\p{L}][\p{L}'’-]*(?:\s+[\p{L}][\p{L}'’-]*){0,2})/iu.exec(after);
  const clip = (s: string): string => {
    const out: string[] = [];
    for (const w of s.split(/\s+/)) {
      if (/^costs?$/i.test(w) && out.length === 1 && /^(?:fixed|running|other|extra|monthly|weekly|total)$/i.test(out[0]!)) {
        out.push(w);
        break;
      }
      if (STOP.has(w.toLowerCase()) || measureOf(w) !== undefined) break;
      out.push(w);
    }
    return out.join(' ');
  };
  const front = before.replace(/^.*[,;.:!?(]/s, '').replace(LINK, '');
  const words = front
    .trim()
    .split(/\s+/)
    .filter((w) => /^[\p{L}][\p{L}'’-]*$/u.test(w));
  const own: string[] = [];
  for (const w of [...words].reverse()) {
    if (STOP.has(w.toLowerCase()) || own.length >= 3) break;
    own.unshift(w);
  }
  const b = behind === null ? '' : clip(behind[1]!);
  const a = own.join(' ');
  const name = a !== '' && !/^(?:cost|costs|price|total|amount|sum)$/i.test(a) ? a : b !== '' ? b : a;
  return CAP(name.slice(0, 60));
}

const D = '\\d[\\d,]*(?:\\.\\d+)?|\\.\\d+';
const WORDS = Object.keys(NUMBERS)
  .filter((w) => !/^(?:one|half|hundred|dozen)$/.test(w))
  .join('|');
const TOKEN = new RegExp(
  [
    `(?<sign>[£$€₹])\\s?(?<money>${D})\\s?(?<times>k|m|bn|million|thousand|lakh|crore)?\\b`,
    `(?<![\\p{L}\\d.,:/])(?<num>${D})(?:\\s?(?<many>k|million|thousand|hundred|dozen)\\b)?`,
    `(?<![\\p{L}-])(?<word>(?:${WORDS})(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?|(?:an?|one) hundred|(?:an?|one|two|three) dozen|half an?|(?:one|two|three|four) and a half)(?![\\p{L}-])`,
    `(?<=\\b(?:for|over|after|within|lasts?)\\s+)(?<unit>(?:an?|one|the whole|a whole)\\s+(?:full\\s+)?(?:day|week|month|year|hour))\\b`,
  ].join('|'),
  'giu',
);
const wordNumber = (w: string): number | undefined => {
  const x = w.toLowerCase();
  if (/^half/.test(x)) return 0.5;
  if (/and a half$/.test(x)) return (NUMBERS[x.split(' ')[0]!] ?? 0) + 0.5;
  const d = /^(an?|one|two|three) (hundred|dozen)$/.exec(x);
  if (d !== null) return (NUMBERS[d[1]!] ?? 1) * NUMBERS[d[2]!]!;
  const [a, b] = x.split(/[ -]/);
  return NUMBERS[a!] === undefined ? undefined : NUMBERS[a!]! + (b !== undefined ? (NUMBERS[b] ?? 0) : 0);
};
const SOLD = /^(?:ticket|entry|admission|membership|place|seat|haircut|lesson|session)$/;
const LEAVE =
  /^(?:\s?(?:st|nd|rd|th)\b|:\d\d|\s?(?:am|pm|o'clock)\b|\s?(?:january|february|march|april|may|june|july|august|september|october|november|december)\b|\s?\/\s?\d+\s+net\b)/i;
const VERB =
  '(?:is|are|do|costs?(?:\\s+(?:us|me|you|them))?|will cost|would cost|sells?(?:\\s+for)?|goes for|go for|at|takes?|needs?|uses?|requires?|covers?|makes?|yields?|holds?|fits?|carries|seats|does|brings?(?:\\s+in)?|earns?(?:\\s+(?:us|me))?|serves?|feeds?|gives?|packs?|cleans?|paints?|sees?|lasts?|pays?|spends?|gets?|which cost|that costs?|which costs?|has|have|can carry|can take|contains?)';
const NEAR = '(?:\\s+(?:about|only|around|up to|roughly|just|another|some|us|me))*';
const RATE_ONE = new RegExp(
  `(?:^|[\\s(,])(?:an?|one|each|every|per|1)\\s+((?:(?!(?:and|or|but)\\s)[\\p{L}'’²-]+\\s+){0,2}?[\\p{L}'’²-]+)(?:\\s+(?:of|with)\\s+[\\p{L} ]{2,24}?)?(?:\\s+(?:now|currently|sold))?\\s+${VERB}${NEAR}\\s*$`,
  'iu',
);
const WHICH = /\b(?:which|that)\s+costs?\s+(?:us|me)\s*(?:about\s+|only\s+)?$/i;
const RATE_EACH = new RegExp(`(?:\\beach(?:\\s+(?:one|of them))?|\\b(?:if|and|,)\\s+one|^\\s*one)\\s+${VERB}${NEAR}\\s*$`, 'iu');
const RATE_MANY = new RegExp(
  `((?:[\\p{L}'’-]+\\s+)?[\\p{L}'’-]*[^\\W\\ds]s)(?:\\s+of\\s+\\p{L}+)?(?:\\s+(?:a|an|per|each)\\s+[\\p{L}]+)?\\s+(?:are|at|cost(?:\\s+us)?|sell for|go for|which cost(?:\\s+(?:us|me))?|that cost(?:\\s+(?:us|me))?|priced at)${NEAR}\\s*$`,
  'iu',
);
const RATE_SOLD = /\b(?:sell|sells|selling|sold)\s+(?:the\s+|a\s+|an\s+|our\s+|my\s+)?((?:\p{L}+\s+)?\p{L}+)\s+(?:at|for)\s*$/iu;

export interface Ratio {
  readonly from: number;
  readonly to: number;
  readonly said: string;
  readonly parts: readonly number[];
}
/** "50/30/20", "3:2:1", "1 part to 4 parts". */
export function ratioIn(text: string): Ratio | undefined {
  const m = /(?<![\d.])\d{1,3}(?:\.\d+)?%?(?:\s?[/:]\s?\d{1,3}(?:\.\d+)?%?){1,9}(?![\d%])/.exec(
    text.replace(/\b\d{1,2}:\d\d\b(?!:)/g, (x) => ' '.repeat(x.length)),
  );
  if (m !== null && !/net\s+\d/i.test(text.slice(m.index + m[0].length, m.index + m[0].length + 8))) {
    const parts = m[0].split(/[/:]/).map((x) => Number(x.replace('%', '').trim()));
    if (parts.length >= 3 || /\b(?:split|divide|share|ratio|between)\b/i.test(text))
      return { from: m.index, to: m.index + m[0].length, said: m[0], parts };
  }
  const p =
    /(\d+(?:\.\d+)?|one|two|three)\s+parts?\s+(?:of\s+)?(?:[\p{L}]+\s+)?(?:to|and|:)\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|eight|ten)(?:\s+parts?)?/iu.exec(
      text,
    );
  if (p !== null) {
    const n = (x: string) => NUMBERS[x.toLowerCase()] ?? Number(x);
    return { from: p.index, to: p.index + p[0].length, said: p[0], parts: [n(p[1]!), n(p[2]!)] };
  }
  return undefined;
}

interface Raw {
  from: number;
  to: number;
  v: number;
  kind: Term['kind'];
  sign?: string;
  /** "a week" after "for": the word is part of it. */
  own?: string;
}
export function termsIn(text: string, rules: { readonly currency?: string; readonly every?: true } = {}): readonly Term[] {
  const t = text;
  const ratio = ratioIn(t);
  const raw: Raw[] = [];
  // "2/10 net 30": two percent less for whoever pays in ten days
  const early = /\b(\d(?:\.\d)?)\s?\/\s?(\d{1,2}),?\s+net\s+(\d{1,3})\b/i.exec(t);
  let skip = 0;
  // "two thirds of the 96 seats"
  const pieces = [
    ...t.matchAll(
      /\b(?:(an?|one|two|three)\s+)?(half|thirds?|quarters?|fifths?)\s+of\s+(?=(?:the|our|my|all|these|those|them)\b|[£$€₹\d])/giu,
    ),
  ].map((m) => {
    const n = NUMBERS[(m[1] ?? 'one').toLowerCase()] ?? 1;
    const d = /^half/i.test(m[2]!) ? 2 : /^third/i.test(m[2]!) ? 3 : /^quarter/i.test(m[2]!) ? 4 : 5;
    return { from: m.index, to: m.index + m[0].trimEnd().length - 3, v: (100 * n) / d };
  });
  for (const m of t.matchAll(TOKEN)) {
    if (m.index < skip) continue;
    while (pieces.length > 0 && pieces[0]!.from <= m.index) {
      const p = pieces.shift()!;
      raw.push({ from: p.from, to: p.to, v: p.v, kind: 'percent' });
      skip = p.to;
    }
    if (m.index < skip) continue;
    const g = m.groups!;
    let to = m.index + m[0].trimEnd().length;
    const from = m.index;
    if (ratio !== undefined && from < ratio.to && to > ratio.from) continue;
    if (early !== null && from < early.index + early[0].length && to > early.index) {
      if (!raw.some((x) => x.from === early.index))
        raw.push({ from: early.index, to: early.index + early[0].length, v: Number(early[1]), kind: 'percent' });
      continue;
    }
    if (g['unit'] !== undefined) {
      const w = /(\p{L}+)$/u.exec(g['unit'])!;
      raw.push({ from, to: from + w.index, v: 1, kind: 'number', own: w[1]! });
      continue;
    }
    const rest = t.slice(to);
    if (g['sign'] === undefined && LEAVE.test(rest)) continue;
    const mult =
      { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, bn: 1e9, hundred: 100, dozen: 12, lakh: 1e5, crore: 1e7 }[
        (g['times'] ?? g['many'] ?? '').toLowerCase()
      ] ?? 1;
    const v = g['word'] !== undefined ? wordNumber(g['word']) : Number((g['money'] ?? g['num'])!.replace(/,/g, '')) * mult;
    if (v === undefined || !Number.isFinite(v)) continue;
    // "1 litre does 12 m²": what one of them does
    if (g['num'] === '1' && new RegExp(`^\\s+[\\p{L}²]+(?:\\s+of\\s+\\p{L}+)?\\s+${VERB}\\s+(?:about\\s+)?[£$€₹]?\\d`, 'iu').test(rest))
      continue;
    if (g['sign'] !== undefined) {
      raw.push({ from, to, v, kind: 'money', sign: g['sign'] });
      continue;
    }
    const pct = /^\s?(?:%|per ?cent\b)/i.exec(rest);
    if (pct !== null) {
      to += pct[0].length;
      raw.push({ from, to, v, kind: 'percent' });
      continue;
    }
    const cur = /^\s?(?:(£|€|\$|₹)|(pounds?|quid|gbp|euros?|eur|dollars?|usd|bucks|rupees?|inr)\b(?!\s+(?:of|weight)\b))/i.exec(rest);
    if (cur !== null) {
      to += cur[0].length;
      const w = (cur[1] ?? cur[2])!.toLowerCase();
      raw.push({
        from,
        to,
        v,
        kind: 'money',
        sign: /^(?:£|pound|quid|gbp)/.test(w) ? '£' : /^(?:€|eur)/.test(w) ? '€' : /^(?:₹|rup|inr)/.test(w) ? '₹' : '$',
      });
      continue;
    }
    const small = /^\s?(?:p|pence|c|ct|cents?|¢)\b(?!\s*=)/i.exec(rest);
    if (small !== null) {
      to += small[0].length;
      raw.push({ from, to, v: clean(v / 100), kind: 'money', ...(/p/i.test(small[0]) ? { sign: '£' } : {}) });
      continue;
    }
    // "earn 1.60 on each", "fuel is 1.62 a litre", "£1,350 rent, 420 for power and 2,900 wages"
    const front = t.slice(Math.max(0, from - 40), from);
    const back = rest.slice(0, 40);
    const paid =
      /\b(?:at|earn|earns|charge|charges|charging|pay|pays|paying|wants|for only|priced at|sell for|sells for|sold for|sold at)\s*$/i.test(
        front,
      ) &&
      (/\./.test(m[0]) ||
        /^\s*(?:a|an|per|each|on)\s+(?:day|hour|week|month|year|night|head|person|piece|each|ticket|litre|kilo|kg|unit|item)\b|^\s*(?:each|apiece)\b/i.test(
          back,
        )) &&
      !/^\s*(?:%|per ?cent)/i.test(back);
    const rate = /\b(?:is|are|costs?|now)\s*$/i.test(front) && /^\d+\.\d\d$/.test(m[0]) && /^\s*(?:a|an|per)\s+\p{L}+/iu.test(back);
    const last = raw.at(-1);
    const listed =
      last?.kind === 'money' &&
      /^[^.!?\d]{0,30}?(?:,|\band\b|\+|\bplus\b)\s*$/i.test(t.slice(last.to, from)) &&
      (/^\s*(?:for|on)\s+(?!\d)\p{L}+/iu.test(back) || SPENT.test(/^\s*\p{L}+/u.exec(back)?.[0] ?? '')) &&
      measureOf(/^\s*(\p{L}+)/u.exec(back)?.[1] ?? '') === undefined;
    // "£27.50 a head and the hall is 420"
    const cost =
      raw.some((x) => x.kind === 'money') &&
      SPENT.test(/(\p{L}+)\s+(?:is|was|costs?|wants|at|:)\s*$/iu.exec(front)?.[1] ?? '') &&
      !/^\s*\p{L}{3,}/u.test(back.replace(/^\s*(?:and|or|plus|with|if|what|how|for|in all)\b.*/i, ''));
    // "lose 1 in 20 customers": five in a hundred
    const inn = /^\s+in\s+(\d+|ten|twenty|five|four|three)\s+\p{L}+/iu.exec(rest);
    if (inn !== null && /\b(?:lose|losing|lost)\s*(?:about\s+)?$/i.test(front)) {
      const n = NUMBERS[inn[1]!.toLowerCase()] ?? Number(inn[1]);
      const end = to + /^\s+in\s+\S+/i.exec(rest)![0].length;
      raw.push({ from, to: end, v: clean((v / n) * 100), kind: 'percent' });
      skip = end;
      continue;
    }
    raw.push({ from, to, v, kind: paid || rate || listed || cost ? 'money' : 'number' });
  }
  const sign = raw.find((r) => r.sign !== undefined)?.sign ?? rules.currency;
  const sentenceOf = (at: number) => (t.slice(0, at).match(/[.!?](?=\s)|\n/g) ?? []).length;
  // the words that count something here: "a ticket" is a thing one pays for, "a lot" is not
  const out: Term[] = [];
  raw.forEach((r, k) => {
    const prev = raw[k - 1];
    const next = raw[k + 1];
    const front = t.slice(Math.min(out.at(-1)?.to ?? prev?.to ?? 0, r.from), r.from);
    const back = t.slice(r.to, next?.from ?? t.length);
    const dim: Record<string, number> = {};
    let scale = 1;
    let [thing, noun]: [string | undefined, string | undefined] = [undefined, undefined];
    let [per, perWord]: [string | undefined, string | undefined] = [undefined, undefined];
    let kind = r.kind;
    // "at £14, each costs me £4.50": the comma ends it
    let to = t[r.to - 1] === ',' ? r.to - 1 : r.to;
    let pair: Term['pair'];
    const add = (w: string, way: 1 | -1): string => {
      const m = measureOf(w);
      if (SQUARE.test(w)) {
        dim['metre'] = (dim['metre'] ?? 0) + 2 * way;
        return 'm²';
      }
      if (m !== undefined) {
        dim[m.base] = (dim[m.base] ?? 0) + way;
        scale *= way === 1 ? m.scale : 1 / m.scale;
        return m.base;
      }
      const s = stem(w);
      dim[s] = (dim[s] ?? 0) + way;
      return s;
    };
    if (kind === 'money') dim['$'] = 1;
    // "4 by 2.5 metres": the unit stands behind the second
    const by = next !== undefined && /^\s*(?:(?:m|metres?|meters?|cm|km|ft|feet)\s*)?(?:by|x|×)\s*$/i.test(back) ? next : undefined;
    const by0 = prev !== undefined && /^\s*(?:(?:m|metres?|meters?|cm|km|ft|feet)\s*)?(?:by|x|×)\s*$/i.test(front) ? prev : undefined;
    if (kind === 'number') {
      const own = r.own ?? undefined;
      const at = own !== undefined ? { phrase: own, noun: own, to: own.length } : thingAt(t.slice(r.to));
      if (by !== undefined || by0 !== undefined) {
        const m =
          /^\s*(m|metres?|meters?|cm|km)\b/i.exec(back) ??
          (by !== undefined ? /^\s*(m|metres?|meters?|cm|km)\b/i.exec(t.slice(by.to)) : null) ??
          /^\s*(m|metres?|meters?|cm|km)\b/i.exec(front);
        add(m?.[1] ?? 'm', 1);
        thing = measureOf(m?.[1] ?? 'm')!.shown;
        noun = 'metre';
        pair = 'by';
        if (m !== null && back.startsWith(m[0])) to += m[0].length;
      } else if (
        /^\s+of\s+us\b/i.test(t.slice(r.to)) ||
        (/\b(?:we are|there are|are we|we're|with)\s*$/i.test(front) && !/^\s*[\p{L}]/u.test(t.slice(r.to)))
      ) {
        dim['person'] = 1;
        noun = 'person';
        thing = 'people';
        to += /^\s+of\s+us\b/i.exec(t.slice(r.to))?.[0].length ?? 0;
      } else if (/\b(\p{L}+)\s+of\s*$/iu.test(front) && COLLECTS.test(/\b(\p{L}+)\s+of\s*$/iu.exec(front)![1]!)) {
        // "packs of 25", "a class of 14"
        const w = /\b(\p{L}+)\s+of\s*$/iu.exec(front)![1]!;
        if (/^(?:class|classes|group|groups|team|party|crew)$/i.test(w)) {
          dim['person'] = 1;
          noun = 'person';
          thing = 'people';
        } else {
          // "packs of 2.2 m²"
          if (at !== undefined && (measureOf(at.noun) !== undefined || SQUARE.test(at.noun))) {
            noun = add(at.noun, 1);
            thing = measureOf(at.noun)?.shown ?? 'm²';
            to += at.to;
          } else if (at !== undefined) {
            noun = add(at.noun, 1);
            thing = at.phrase;
            to += at.to;
          } else dim['?'] = 1;
          // "a crate of 24 bottles costs £31.20" is about one crate and no more
          const alone =
            at !== undefined &&
            new RegExp(`\\b(?:an?|one|the)\\s+${w}\\s+of\\s*$`, 'i').test(front) &&
            /^\s*(?:costs?|is|at|for)\s+(?:me\s+|us\s+)?[£$€₹]/i.test(t.slice(to)) &&
            (t.match(new RegExp(`\\b${stem(w)}(?:e?s)?\\b`, 'gi')) ?? []).length === 1;
          if (!alone) {
            per = add(w, -1);
            perWord = stem(w);
          }
        }
        if (at !== undefined && /^(?:people|guests|children|pupils)$/i.test(at.noun)) to += at.to;
      } else if (at !== undefined && !(at.phrase.split(' ').length === 1 && /^(?:times|percent|years?-old)$/i.test(at.noun))) {
        noun = add(at.noun, 1);
        thing = measureOf(at.noun)?.shown ?? (SQUARE.test(at.noun) ? 'm²' : at.phrase);
        to += at.to;
      } else {
        // "6 of 48 rooms", "49" of whatever is carried
        dim['?'] = 1;
        to += /^\s+(?:fewer|more|extra|less|others?|done|ready|sold)\b(?!\s+than)/i.exec(t.slice(to))?.[0].length ?? 0;
      }
    }
    // paid or counted for: "an hour", "per edited photo", "a night each"
    const tail = (): string => t.slice(to);
    const seen = new Set<string>();
    for (let n = 0; n < 3; n += 1) {
      const rest = tail();
      const far =
        kind === 'money'
          ? /^\s*(?:(?:of|for|in)\s+(?:the\s+)?\p{L}+(?:\s+\p{L}+)?|an?\s+(?!day|night|week|month|year|hour)\p{L}+)\s+each\b/iu.exec(rest)
          : null;
      if (far !== null && !seen.has('?')) {
        seen.add('?');
        dim['?'] = (dim['?'] ?? 0) - 1;
        per ??= '?';
        perWord ??= 'each';
      }
      const each = EACH.exec(rest.trimStart());
      if (each !== null && (kind === 'money' || /^each/i.test(each[0])) && !/^\s*each\s+(?:of|other)\b/i.test(rest)) {
        if (seen.has('?')) break;
        seen.add('?');
        dim['?'] = (dim['?'] ?? 0) - 1;
        per ??= '?';
        perWord ??= 'each';
        to += rest.length - rest.trimStart().length + each[0].length;
        continue;
      }
      if (
        kind === 'money' &&
        /^\s*(?:on|for)\s+(?:each|every one)(?:\s+one)?\b(?!\s+\p{L}+\s+(?:sold|made))/iu.test(rest) &&
        !/^\s*(?:on|for)\s+each\s+(?!one|of|and|but|if|we|i)\p{L}/iu.test(rest) &&
        !seen.has('?')
      ) {
        seen.add('?');
        dim['?'] = (dim['?'] ?? 0) - 1;
        per ??= '?';
        perWord ??= 'each';
        to += /^\s*(?:on|for)\s+(?:each|every one)(?:\s+one)?/i.exec(rest)![0].length;
        continue;
      }
      const m =
        /^\s*(\/|per\s+|an?\s+|each\s+|every\s+|for\s+(?:each|every|one|an?)\s+|on\s+(?:each|every)\s+|in\s+(?:an?|one)\s+)(?:(\d+(?:\.\d+)?)\s*)?((?:(?:extra|single|additional|working|edited|further|full)\s+)?[\p{L}²][\p{L}²'’-]*2?)/iu.exec(
          rest,
        );
      if (m === null) break;
      const w = m[3]!.split(/\s+/).at(-1)!;
      const word = m[1]!.trim().toLowerCase();
      const known = measureOf(w) !== undefined || SQUARE.test(w);
      if (STOP.has(w.toLowerCase())) break;
      if (
        /^(?:a|an|for a|for an|for one|in a|in an|in one)$/.test(word) &&
        !known &&
        !(
          kind === 'money' &&
          (PERSON.test(w) ||
            SOLD.test(stem(w)) ||
            (rules.every === true && !/^for /.test(word)) ||
            new RegExp(`\\b${stem(w)}(?:e?s)?\\b`, 'i').test(`${t.slice(0, t.length - rest.length)} ${rest.slice(m[0].length)}`))
        )
      )
        break;
      if (/^in /.test(word) && !known) break;
      // "£95 a night for a week": the week says for how long
      if (/^for (?:a|an|one)$/.test(word) && known) break;
      const s = add(w, -1);
      if (m[2] !== undefined) scale /= Number(m[2]);
      if (per === undefined) [per, perWord] = [s, m[2] !== undefined ? `${m[2]} ${w}` : w.toLowerCase()];
      to += m[0].length;
    }
    // "£2,300 going out each month"
    if (per === undefined && kind === 'money') {
      const m =
        /^\s*(?:(?:going|goes|go|coming|comes|come)\s+(?:out|in)|(?:of|for|on|in)\s+\p{L}+)\s+(?:a|each|every|per)\s+(day|week|month|year)\b/iu.exec(
          t.slice(to),
        );
      if (m !== null) {
        per = add(m[1]!, -1);
        perWord = m[1]!.toLowerCase();
      }
    }
    // "a 3 kg bag": so much in each
    if (kind === 'number' && noun !== undefined && measureOf(thing ?? '') !== undefined && per === undefined) {
      const m = /^\s+(\p{L}+)/u.exec(t.slice(to));
      if (
        m !== null &&
        ((COLLECTS.test(m[1]!) && (t.match(new RegExp(`\\b${stem(m[1]!)}(?:s|es)?\\b`, 'gi')) ?? []).length > 1) ||
          /\bhow many\s*$/i.test(front))
      ) {
        per = add(m[1]!, -1);
        perWord = stem(m[1]!);
        to += m[0].length;
      }
    }
    // said before: "a ticket is £15", "each costs us £3.10", "haircuts at £32"
    // "one person packs 45 an hour"
    if (kind === 'number' && per !== undefined && (per === 'hour' || per in CALENDAR)) {
      const w = RATE_ONE.exec(front)?.[1]?.split(/\s+/).at(-1);
      // only where it is said how many of them there are; one baker is just the baker
      const several =
        w !== undefined &&
        (new RegExp(
          `\\b(?:\\d+|two|three|four|five|six|seven|eight|nine|ten)\\s+(?:\\p{L}+\\s+)?${stem(w) === 'person' ? '(?:people|persons)' : stem(w)}(?:s|es)?\\b`,
          'iu',
        ).test(t.replace(t.slice(Math.max(0, r.from - 30), to), ' ')) ||
          (PERSON.test(w) &&
            /\b(?:we are|there are|\w+ of us|if we|we're)\s+(?:\d+|two|three|four|five|six|seven|eight|nine|ten)\b|\bof us\b/i.test(t)));
      if (
        w !== undefined &&
        several &&
        (PERSON.test(w) || /^(?:machine|oven|van|bus|car|room|team)$/i.test(w)) &&
        dim[stem(w)] === undefined
      )
        add(w, -1);
    }
    // "an hour costs us £38 each": for each of them, and for each hour
    const also = RATE_ONE.exec(front);
    if (kind === 'money' && per === '?' && also !== null) {
      const w = also[1]!.split(/\s+/).at(-1)!;
      if (measureOf(w) !== undefined) add(w, -1);
    }
    // "each customer pays £35 a month"
    if (kind === 'money' && per !== undefined && per in CALENDAR && also !== null && /\b(?:each|every)\s+\p{L}+\s+pays\s*$/iu.test(front))
      add(also[1]!.split(/\s+/).at(-1)!, -1);
    // "boxes hold 12 jars", "how many portions of 180 g"
    if (kind === 'number' && per === undefined && noun !== undefined) {
      const w =
        /(\p{L}{3,}s)\s+(?:hold|contain|carry|take|seat|fit|have)\s+(?:up to\s+|about\s+)?$/iu.exec(front)?.[1] ??
        (measureOf(thing ?? '') !== undefined ? /\bhow many\s+(\p{L}+)\s+of\s*$/iu.exec(front)?.[1] : undefined);
      if (w !== undefined && !PERSON.test(w) && !STOP.has(w.toLowerCase()) && dim[stem(w)] === undefined) {
        per = add(w, -1);
        perWord = stem(w);
      }
    }
    if (per === undefined || (kind === 'number' && Object.values(dim).every((x) => x > 0))) {
      const into =
        kind === 'number' && noun === undefined
          ? /^\s*(?:(?:people|of them)\s+)?(?:fit|go|get|sit|can sit)\s+(?:in|into|on|at|round)(?:to)?\s+(?:an?|one|each|every)\s+(\p{L}+)/iu.exec(
              t.slice(to),
            )
          : null;
      if (into !== null && per === undefined) {
        per = add(into[1]!, -1);
        perWord = stem(into[1]!);
        to += into[0].length;
      }
      const one = RATE_ONE.exec(front);
      const many = RATE_MANY.exec(front);
      const sold = RATE_SOLD.exec(front);
      const w = one !== null && pair !== 'by' && !(kind === 'money' && WHICH.test(front)) ? one[1]!.split(/\s+/).at(-1)! : undefined;
      if (w !== undefined && !STOP.has(w.toLowerCase()) && !(kind === 'number' && dim[stem(w)] !== undefined)) {
        per = add(w, -1);
        perWord = w.toLowerCase();
      } else if (RATE_EACH.test(front) || (kind === 'money' && WHICH.test(front))) {
        dim['?'] = (dim['?'] ?? 0) - 1;
        [per, perWord] = ['?', 'each'];
      } else if (kind === 'money' && many !== null && !SPENT.test(many[1]!) && !STOP.has(many[1]!.split(/\s+/).at(-1)!.toLowerCase())) {
        const x = many[1]!.split(/\s+/).at(-1)!;
        per = add(x, -1);
        perWord = stem(x);
      } else if (
        kind === 'money' &&
        prev !== undefined &&
        out.at(-1)?.kind === 'number' &&
        /^\s*(?:of\s+\p{L}+\s*)?(?:(?:a|an|per)\s+\p{L}+\s*)?(?:,?\s*(?:at|sold at|costing|priced at|which cost(?:\s+(?:us|me))?|that cost(?:\s+(?:us|me))?)|@)\s*$/iu.test(
          t.slice(out.at(-1)!.to, r.from),
        )
      ) {
        // "6 hours at £35", "220 lunches a week at £8.50"
        const p = out.at(-1)!;
        // "packs of 25 at £7.90": the pack has that price
        const pack = p.per !== undefined && COLLECTS.test(p.perWord ?? '');
        per = pack ? p.per! : (p.noun ?? '?');
        perWord = pack ? p.perWord! : p.thing === undefined ? 'each' : stem(p.thing.split(' ').at(-1)!);
        dim[per] = (dim[per] ?? 0) - 1;
        if (!pack && p.thing !== undefined && measureOf(p.thing) !== undefined) scale /= p.scale;
      } else if (kind === 'money' && sold !== null) {
        const x = sold[1]!.split(/\s+/).at(-1)!;
        if (!STOP.has(x.toLowerCase())) {
          per = add(x, -1);
          perWord = x.toLowerCase();
        }
      }
    }
    if (kind === 'money' && per === undefined) {
      const near = front.split(/[.;]\s/).at(-1)!;
      const w =
        // "a drink for each guest at £1.20", "every guest gets a bag that costs £2"
        /\b(?:for|to|per)\s+(?:each|every)\s+(\p{L}+)\s+(?:at|costs?|costing|is|for|@)?\s*$/iu.exec(near)?.[1] ??
        // "9 people paying £14"
        (out.at(-1)?.kind === 'number' &&
        out.at(-1)!.noun !== undefined &&
        PERSON.test(out.at(-1)!.noun!) &&
        /^\s*(?:(?:who\s+)?pay(?:s|ing)?\s*)?$/i.test(near)
          ? out.at(-1)!.noun
          : undefined);
      // "my hourly rate is £55", "a day rate of £320"
      const by =
        /\b(hour|dai|day|week|month|year)(?:ly|\s)\s*(?:rate|fee|wage|pay|price)\s*(?:is|are|of|:)?\s*$/i.exec(near)?.[1]?.toLowerCase() ??
        // "annual insurance is £780"
        /\b(annual|year|month|week|dai)(?:ly)?\s+\p{L}+(?:\s+\p{L}+)?\s*(?:is|are|costs?|of|:)?\s*$/iu.exec(near)?.[1]?.toLowerCase();
      if (by !== undefined && !/\b(?:a|per|each|every|the|this|next|last|one)\s+(?:year|month|week)\s+\p{L}+/iu.test(near.slice(-40))) {
        perWord = by === 'dai' ? 'day' : by === 'annual' ? 'year' : by;
        per = add(perWord, -1);
      } else if (w !== undefined && !STOP.has(w.toLowerCase())) {
        per = add(w, -1);
        perWord = stem(w);
      } else if (/\b(?:sell|sells|selling|sold|charge|charging)\s+them\s+(?:at|for)\s*$/i.test(near)) {
        // "I sell them at £2.20"
        dim['?'] = (dim['?'] ?? 0) - 1;
        [per, perWord] = ['?', 'each'];
      }
    }
    if (/\bfrom\s*$/i.test(front) && next !== undefined && /^[^.!?\n]{0,30}\bto\s*$/i.test(back)) pair = 'from';
    else if (out.at(-1)?.pair === 'from') pair = 'to';
    else if (kind === 'money' && /\bto\s*$/i.test(front) && next?.kind === 'money' && /^\s*from\s*$/i.test(back)) pair = 'to';
    else if (out.at(-1)?.pair === 'to' && kind === 'money' && /^\s*from\s*$/i.test(front)) pair = 'from';
    else if (next !== undefined && /\binstead of\s*(?:only\s+)?$/i.test(back) && !/[.!?]\s/.test(back)) pair = 'new';
    else if (out.at(-1)?.pair === 'new') pair = 'old';
    out.push({
      i: out.length,
      from: r.from,
      to,
      said: t
        .slice(r.from, to)
        .trim()
        .replace(/[.,;:]+$/, ''),
      v: r.v,
      kind,
      scale,
      dim: Object.fromEntries(Object.entries(dim).filter(([, n]) => n !== 0)),
      ...(thing !== undefined ? { thing } : {}),
      ...(noun !== undefined ? { noun } : {}),
      ...(per !== undefined ? { per } : {}),
      ...(perWord !== undefined ? { perWord } : {}),
      label: labelOf(front, t.slice(to)),
      before: front,
      after: t.slice(to, next?.from ?? t.length),
      sentence: sentenceOf(r.from),
      ...(pair !== undefined ? { pair } : {}),
      ...(kind === 'money' && (r.sign ?? sign) !== undefined ? { currency: r.sign ?? sign! } : {}),
    });
  });
  // "6 of 48 rooms": six rooms, and the forty-eight say of what
  for (let k = 0; k < out.length - 1; k += 1) {
    const [a, b] = [out[k]!, out[k + 1]!];
    if (
      a.kind === 'number' &&
      b.kind === 'number' &&
      a.noun === undefined &&
      b.noun !== undefined &&
      /^\s*(?:out\s+)?of\s+(?:the\s+|our\s+)?$/i.test(t.slice(a.to, b.from)) &&
      !/\bin\s*$/i.test(a.before)
    )
      out[k] = { ...a, dim: b.dim, noun: b.noun, ...(b.thing !== undefined ? { thing: b.thing } : {}), of: b.i };
  }
  // "9 litres per 100 km": the hundred is part of the rate
  // "solar panels cost €9,400", "£12 a walk": where nothing counts them, there is one of it
  const counted = (n: string, x: Term): boolean =>
    n === '?' ||
    out.some((y) => y !== x && y.kind === 'number' && (y.dim[n] ?? 0) !== 0) ||
    measureOf(n) !== undefined ||
    SOLD.test(n) ||
    // "each scarf … how many scarves"
    (t.match(/\p{L}+/gu) ?? []).filter((w) => stem(w) === n).length > 1 ||
    n === 'person' ||
    n === 'child' ||
    PERSON.test(n) ||
    new RegExp(`\\bhow many\\s+(?:\\p{L}+\\s+){0,2}${n}`, 'iu').test(t) ||
    /\bsell|\bsold\b/i.test(t);
  for (let k = 0; k < out.length; k += 1) {
    const x = out[k]!;
    if (
      x.kind === 'percent' ||
      x.per === undefined ||
      x.per in CALENDAR ||
      x.per === 'hour' ||
      (x.kind === 'number' && (x.said.includes(x.perWord ?? ' ') || COLLECTS.test(x.perWord ?? ''))) ||
      rules.every === true ||
      counted(x.per, x)
    )
      continue;
    const { [x.per]: _n, ...dim } = x.dim;
    const { per: _p, perWord: _w, ...rest } = x;
    out[k] = { ...rest, dim, ...((x.dim['?'] ?? 0) < 0 ? { per: '?', perWord: 'each' } : {}) };
  }
  for (let k = 0; k < out.length; k += 1) {
    const x = out[k]!;
    if (x.kind !== 'money' || x.per === undefined) continue;
    const y = out.filter((z) => z.kind === 'number' && z.noun !== undefined && z.per === undefined);
    // "£12 for cleaning each time", eighteen nights: each of them
    const time =
      x.per === '?' &&
      /^[^,.;?!]{0,30}\b(?:each|every) time\b|^\s*a time\b/i.test(t.slice(x.from + 1).replace(/^[\d.,]+/, '')) &&
      y.length === 1
        ? y[0]!
        : undefined;
    // "£21 a ticket" and ninety guests: one ticket for each
    const seat =
      SOLD.test(x.per) &&
      !out.some((z) => z !== x && z.kind === 'number' && (z.dim[x.per!] ?? 0) !== 0) &&
      !new RegExp(`\\bhow many\\s+(?:\\p{L}+\\s+){0,2}${x.per}`, 'iu').test(t)
        ? y.filter((z) => PERSON.test(z.noun!) || z.noun === 'person')
        : [];
    const to = time ?? (seat.length === 1 ? seat[0]! : undefined);
    if (to === undefined) continue;
    const { [x.per]: _n, ...dim } = x.dim;
    out[k] = {
      ...x,
      dim: { ...dim, [to.noun!]: (dim[to.noun!] ?? 0) - 1 },
      per: to.noun!,
      perWord: stem((to.thing ?? to.noun!).split(' ').at(-1)!),
    };
  }
  // "£10 for adults and £6 for kids; 40 adults and 25 kids came"
  for (let k = 0; k < out.length; k += 1) {
    const x = out[k]!;
    const w = x.kind === 'money' ? /^\s*for\s+(\p{L}+)\b/iu.exec(t.slice(x.to))?.[1] : undefined;
    const y = w === undefined ? undefined : out.find((z) => z.kind === 'number' && z.noun === stem(w) && z.per === undefined);
    if (y === undefined || (x.dim[y.noun!] ?? 0) !== 0 || !out.some((z) => z !== x && z.kind === 'money')) continue;
    const { [x.per ?? '']: _n, ...dim } = x.dim;
    out[k] = { ...x, dim: { ...(x.per === undefined || SOLD.test(x.per) ? dim : x.dim), [y.noun!]: -1 }, per: y.noun!, perWord: stem(w!) };
  }
  // "entrance is £7, we had 214 visitors": that much for each of them
  for (let k = 0; k < out.length; k += 1) {
    const x = out[k]!;
    if (
      x.kind !== 'money' ||
      x.per !== undefined ||
      !/\b(?:entrance|entry|admission|tickets?)\s*(?:fee\s*)?(?:is|was|costs?|at|:)?\s*$/i.test(x.before)
    )
      continue;
    const y = out.filter((z) => z.kind === 'number' && z.noun !== undefined && z.per === undefined && PERSON.test(z.noun));
    if (y.length === 1) out[k] = { ...x, dim: { ...x.dim, [y[0]!.noun!]: -1 }, per: y[0]!.noun!, perWord: y[0]!.noun! };
  }
  const kept = out.filter((x, k) => !(k > 0 && x.from < out[k - 1]!.to));
  return kept.map((x, i) => ({ ...x, i, ...(x.of !== undefined ? { of: kept.findIndex((y) => y.i === x.of) } : {}) }));
}
/** A thing people buy, sell or are, and no measure. */
export const isCount = (x: Term): boolean => x.kind === 'number' && x.noun !== undefined && x.pair !== 'by';
export { COLLECTS, SOLD };
