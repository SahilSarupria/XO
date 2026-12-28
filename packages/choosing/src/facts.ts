/**
 * ADR 0157 — an offer read piece by piece: what is paid, how often and whether tax is in it; and what else it says. It is the same reader for a paper, for a
 * block of text and for one line of it; each piece keeps the place where it stands.
 */
import {
  COVERED,
  EACH_ONE,
  EXTRA,
  GRADES,
  KNOWN,
  NOT_PAID,
  PAPERWORK,
  PRICE,
  SUBTOTAL,
  TAX,
  TAX_NAMES,
  TAX_WORDS,
  TOTAL,
  UNITS,
  WITH_IT,
} from './lexicon/names.js';
import type { Part, Per, Spot } from './model.js';
import {
  dayIn,
  isMissing,
  measured,
  moneyIn,
  numberOf,
  OFTEN,
  thingIn,
  perIn,
  persIn,
  readValue,
  taxIn,
  type ReadRules,
  type Said,
} from './values.js';

export interface OfferRules extends ReadRules {
  /** A paper has a sender, addresses and a greeting on it: a bare word there is no part of the offer. */
  readonly paper?: true;
}

export interface CellIn {
  readonly text: string;
  readonly at?: Spot;
}
export interface Fact {
  readonly label: string;
  readonly said: string;
  readonly value: Said | undefined;
  readonly at?: Spot;
}
export interface Offer {
  readonly facts: readonly Fact[];
  readonly parts: readonly Part[];
  readonly currency?: string;
  /** Sentences nothing was taken from. */
  readonly unread: readonly string[];
}
export const plain = (s: string): string =>
  s
    .toLowerCase()
    .replace(/\*\*|__|`/g, '')
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}%²/'& -]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export const knownAs = (label: string): (typeof KNOWN)[number] | undefined => {
  const p = plain(label).replace(/^(?:the|our|your|its|a|an)\s+/, '');
  return (
    KNOWN.find((k) => k.name.toLowerCase() === p) ??
    KNOWN.find((k) => k.says.test(p)) ??
    KNOWN.find((k) => k.says.test(p.replace(/\s+(?:in|on|at|near|by|for|from)\s+(?:the\s+)?\S+(?:\s+\S+)?$/, ''))) ??
    KNOWN.find((k) =>
      k.says.test(p.replace(/\s+(?:included|available|offered|provided|\(.*\)|in (?:minutes|months|days|weeks|hours))$/, '')),
    )
  );
};
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const GLUE =
  /^(?:(?:the|a|an|of|with|and|but|also|has|have|having|is|are|it|its|his|her|hers|their|they|we|you|get|gets|comes|come|offers?|includes?|including|there|for|to|in|at|on|by|only|just|plus|our|your|brings?|needs?|takes?|very|quite|really|own|from|up|which|that|i|s)\s+)+/i;
const TAIL =
  /(?:\s+(?:not|needed|required|asked for|the|a|an|of|with|and|but|is|are|for|to|in|at|on|by|only|just|too|also|each|away|from|included|available|provided|though|however|long|max|per|minimum))+$/i;
export const nameOf = (s: string): string =>
  upper(
    s
      .replace(/\*\*|__|`/g, '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,;:.–—•*-]+|[\s,;:.–—-]+$/g, '')
      .replace(GLUE, '')
      .replace(TAIL, '')
      .trim(),
  ).slice(0, 60);

const clauses = (s: string): string[] =>
  s
    .split(
      /\s*[;•·]\s*|\s*,\s+|\s+\+\s+(?=[£$€₹]\s?\d)|\s+with\s+(?=\p{L}+\s+(?:in|within)\s+\d)|\s+(?=(?:feeds|seats|holds|sleeps|serves|fits)\s+\d)|(?<=\d)\s+(?=[£$€₹]\s?\d)|\s+(?:and|but|plus)\s+(?=(?:it (?:has|is|comes)|they (?:have|are)|you can|no|has|have|with|without|is|are|brings?|includes?|takes?|comes?|needs?|offers?|holds?|seats?|sleeps|starts?|costs?|can|will|only|free|a|an|the|\d|£|\$|€|₹|\p{L}+\s+(?:included|is|are))\b|[£$€₹])|(?<=[\p{L})]{2})(?<!\b(?:inc|incl|excl|exc|ex|approx|min|max|no|co|ltd|st|dr|mr|mrs|ca|est))\.\s+(?=\p{Lu}|$)|\s+[–—]\s+/iu,
    )
    .map((x) => x.trim().replace(/[.]+$/, ''))
    .filter((x) => x !== '');

/** Something an offer has or has not, said without a number: "free parking", "no kitchen", "brings no plates", "very good reviews". */
export function featureIn(s: string): { readonly name: string; readonly value: Said } | undefined {
  const t = s
    .replace(/\*\*|__/g, '')
    .trim()
    .replace(/[.!]+$/, '');
  if (t.split(/\s+/).length > 7 || t.length < 3) return undefined;
  const low = t.toLowerCase();
  const yes = (name: string, v: boolean) => {
    const n = nameOf(name);
    return n.length < 3 || /^(?:it|this|that|they|we|you|one|yes|no|not)$/i.test(n)
      ? undefined
      : { name: n, value: { kind: 'yes', v, rest: '' } as Said };
  };
  let m =
    /^(?:.*?\b)?(?:no|without|not any|lacks?|has no|have no|doesn't (?:have|include|come with)|does not (?:have|include|come with)|brings no|excludes?)\s+(?:any\s+|own\s+|a\s+)?(.+)$/i.exec(
      t,
    );
  if (m !== null) return yes(m[1]!, false);
  m =
    /^(.+?)\s+(?:(?:is|are)\s+)?(?:not included|not available|not provided|extra|excluded|costs? extra|(?:is |are )?supplied by you|(?:is |are )?missing)$/i.exec(
      t,
    );
  if (m !== null) return yes(m[1]!, false);
  m = /^(.+?)\s+(?:(?:is|are)\s+)?(?:included|available|provided|on site|in the price|for free|possible)$/i.exec(t);
  if (m !== null) return yes(m[1]!, true);
  // "excellent support", "slow delivery": more or less of something
  for (const [re, v] of GRADES) {
    const g = new RegExp(re.source.replace(/^\^/, '^(?:has |with |a |an |the )*').replace(/\$$/, '\\s+(.+)$'), 'i').exec(low);
    if (g !== null && g.at(-1)!.split(' ').length <= 3) {
      const name = nameOf(g.at(-1)!);
      return name.length < 3
        ? undefined
        : { name, value: { kind: 'number', v, unit: 'grade', of: 'grade', times: 1, rest: '', grade: true } };
    }
  }
  m =
    /^(?:(?:it |they )?(?:has|have|includes?|comes? with|offers?|with|free|own|brings?|there is|there are|good|plenty of|lots of)\s+)+(?:a\s+|an\s+|its\s+|his\s+|her\s+|their\s+|own\s+)*(.+)$/i.exec(
      t,
    );
  if (m !== null) return yes(m[1]!, true);
  // a bare thing: "parking", "projector", "outdoor space"
  return t.split(/\s+/).length <= 3 && /^[\p{L}'’ -]+$/u.test(t) && !PAPERWORK.test(low) ? yes(t, true) : undefined;
}
/** One clause with a number in it that is no money: "14 hours battery", "seats 120", "4 weeks' notice", "10 min from the station". */
export function numberIn(s: string, c: ReadRules): Fact | undefined {
  const t = s.replace(/\*\*|__/g, '').trim();
  const day = dayIn(t, c);
  if (day !== undefined) {
    const rest = nameOf(`${t.slice(0, day.from)} ${t.slice(day.to)}`);
    if (/^(?:valid|good|expires?|quote|offer|dated?|estimate|stands?)/i.test(rest))
      return { label: 'Valid until', said: t, value: { kind: 'date', v: day.v, rest: '' } };
    return { label: rest === '' ? 'Start' : rest, said: t, value: { kind: 'date', v: day.v, rest: '' } };
  }
  const n = measured(t);
  if (n !== undefined && n.of === 'time' && /^old\b/i.test(n.rest)) return { label: 'Age', said: t, value: { ...n, rest: '' } };
  // what a car has done is not how far away it is
  if (n !== undefined && n.of === 'length' && (n.v as number) >= 500 && n.about === 'far')
    return { label: 'Mileage', said: t, value: { ...n, rest: '' } };
  if (n !== undefined) {
    const { from: _a, to: _b, ...value } = n;
    const rest = nameOf(n.rest.replace(/^(?:battery life)$/i, 'battery').replace(/\b(?:away|distance|in total|altogether)\b/gi, ' '));
    const about = n.about === undefined ? undefined : KNOWN.find((k) => k.id === n.about)?.name;
    // "10 min from the station", "5 minutes' walk": how far it is
    // "for 80 guests" says who comes, and not how many there is room for
    if (
      n.of === 'people' &&
      (/\bfor\s+(?:about\s+|up to\s+)?\S+\s+\p{L}+/iu.test(t) || (c as OfferRules).paper === true) &&
      !/\b(?:seats?|seated|capacity|holds?|fits?|room for|up to|maximum|sleeps|minimum)\b/i.test(t)
    )
      return undefined;
    if (n.of === 'time' && (n.unit === 'min' || n.unit === 'hours') && /\b(?:from|to|walk|drive|away|by (?:car|train|bus|foot))\b/i.test(t))
      return { label: 'Distance', said: t, value };
    if (n.of === 'time' && /\b(?:deliver\w*|ready|takes?|done|complete\w*|install\w*|turn ?around|lead)\b/i.test(t))
      return { label: 'Time needed', said: t, value };
    // "8 working days" is how long it takes, whoever says it of a price
    if (n.of === 'time' && rest === '' && /\b(?:working|business) days?\b/i.test(t)) return { label: 'Time needed', said: t, value };
    if (n.of === 'time' && /\b(?:to pay|payment|credit)\b/i.test(t)) return { label: 'Time to pay', said: t, value };
    if (n.of === 'time' && /\b(?:valid|good for|stands)\b/i.test(t))
      return { label: 'Valid until', said: t, value: { ...value, kind: 'words', rest: t } };
    const label =
      rest === '' || UNITS.some((u) => u.says.test(rest))
        ? (about ?? upper(n.unit === '' || n.unit === undefined ? 'Number' : n.unit))
        : about !== undefined && n.of === 'people'
          ? about
          : rest;
    return { label, said: t, value };
  }
  const star = /(\d(?:\.\d)?)\s*(?:\/|out of)\s*(?:5|10)\b|[★⭐]+/u.exec(t);
  if (star !== null) {
    const value = readValue(t.slice(star.index), c);
    if (value !== undefined) return { label: 'Rating', said: t, value };
  }
  const m = /^(.{2,40}?)\s*[:=]?\s+(\d+(?:[.,]\d+)*)\s*(%)?$/.exec(t);
  if (m !== null) {
    const v = numberOf(m[2]!);
    if (v !== undefined && nameOf(m[1]!) !== '')
      return {
        label: nameOf(m[1]!),
        said: t,
        value: { kind: 'number', v, ...(m[3] !== undefined ? { unit: '%', of: '%', times: 1 } : {}), rest: '' },
      };
  }
  const f = /^(\d+(?:[.,]\d+)*|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(%)?\s+(\p{L}[\p{L} -]{1,30})$/iu.exec(t);
  if (f !== null) {
    const v = numberOf(f[1]!);
    if (v !== undefined && nameOf(f[3]!) !== '')
      return {
        label: nameOf(f[3]!),
        said: t,
        value: { kind: 'number', v, ...(f[2] !== undefined ? { unit: '%', of: '%', times: 1 } : {}), rest: '' },
      };
  }
  return undefined;
}

interface Draft {
  facts: Fact[];
  parts: {
    label: string;
    amount: number;
    per?: Per;
    also?: Per;
    tax?: 'in' | 'out';
    rate?: number;
    currency?: string;
    said: string;
    at?: Spot;
    extra: boolean;
    qty?: number;
    thing?: string;
  }[];
  totals: { amount: number; sub: boolean; tax?: 'in' | 'out'; per?: Per; said: string; at?: Spot; label: string }[];
  tax?: 'in' | 'out';
  rate?: number;
  taxLine?: number;
  currency?: string;
  unread: string[];
}
const priceName = (s: string): string => {
  const n = nameOf(
    s
      .replace(new RegExp(OFTEN.source, 'giu'), ' ')
      .replace(TAX_WORDS, ' ')
      .replace(
        /(?:\b(?:per|a|an|each|every)\s|\/\s?)(?:calendar\s)?(?:head|person|guest|hour|day|night|week|month|year|annum|unit|item|user|seat|visit)\b/gi,
        ' ',
      )
      .replace(/\b(?:monthly|weekly|yearly|annual(?:ly)?|once|one[- ]off|costs?|charges?|at|for)\s*$/i, ' ')
      .replace(/\bper\s+\p{L}+/giu, ' ')
      .replace(TAX_NAMES, ' '),
  );
  return n === '' ||
    /\b(?:we|would|will|charge|you|your|they|asks?)\b/i.test(n) ||
    /^(?:price|cost|fee|total|amount|is|it|outright|front|flat|all|just)$/i.test(n)
    ? 'Price'
    : n;
};
/** What is said with money in it: a piece of the price, or an amount that is not paid for this. */
function money(d: Draft, text: string, label: string, at: Spot | undefined): boolean {
  const all = moneyIn(text);
  if (all.length === 0) return false;
  const whole = `${label} ${text}`;
  const m = all.at(-1)!;
  if (d.currency === undefined && m.currency !== undefined) d.currency = m.currency;
  const own = label === '' ? `${text.slice(0, m.from)} ${text.slice(m.to)}` : label;
  const each = EACH_ONE.test(whole);
  const { tax, rate } = taxIn(whole);
  if (TAX.test(own) && tax === undefined && !PRICE.test(own.replace(TAX, ' ')) && !TOTAL.test(own.trim())) {
    d.taxLine = m.v;
    const r = /(\d+(?:\.\d+)?)\s?%/.exec(whole)?.[1];
    if (r !== undefined) d.rate = Number(r);
    return true;
  }
  const k = knownAs(own);
  if (k !== undefined && ['cover', 'deposit', 'salary'].includes(k.id)) {
    d.facts.push({ label: k.name, said: text.trim(), value: { kind: 'money', v: m.v, rest: '' }, ...(at !== undefined ? { at } : {}) });
    return true;
  }
  // "Vegan option: +£1.50 per guest"
  const extra = EXTRA.test(whole) || /\+\s*$/.test(text.slice(0, m.from));
  if (NOT_PAID.test(whole) && !extra) {
    if (COVERED.says.test(whole))
      d.facts.push({
        label: COVERED.name,
        said: text.trim(),
        value: { kind: 'money', v: m.v, rest: '' },
        ...(at !== undefined ? { at } : {}),
      });
    else if (/\bdeposit\b/i.test(whole))
      d.facts.push({
        label: 'Deposit',
        said: text.trim(),
        value: { kind: 'money', v: m.v, rest: '' },
        ...(at !== undefined ? { at } : {}),
      });
    // "Excess: £250": a respect of its own, and no price
    else if (label !== '' && nameOf(label) !== '' && label.trim().split(/\s+/).length <= 3)
      d.facts.push({
        label: nameOf(label),
        said: text.trim(),
        value: { kind: 'money', v: m.v, rest: '' },
        ...(at !== undefined ? { at } : {}),
      });
    return true;
  }
  const about = `${own} ${text.slice(m.to, m.to + 40)} ${text.slice(Math.max(0, m.from - 24), m.from)}`;
  const pers = persIn(text.slice(m.to, m.to + 40));
  const [per, also] = pers.length > 0 ? pers : each ? (['unit'] as const) : persIn(about);
  const thing = thingIn(text.slice(m.to, m.to + 40)) ?? thingIn(own);
  if (TOTAL.test(own.trim().replace(/^[^\p{L}]+/u, ''))) {
    d.totals.push({
      amount: m.v,
      sub: SUBTOTAL.test(own.trim()),
      ...(tax !== undefined ? { tax } : {}),
      ...(per !== undefined ? { per } : {}),
      said: text.trim(),
      ...(at !== undefined ? { at } : {}),
      label: nameOf(own),
    });
    return true;
  }
  d.parts.push({
    label: priceName(own),
    amount: m.v,
    ...(per !== undefined ? { per } : {}),
    ...(also !== undefined ? { also } : {}),
    ...((per === 'unit' || also === 'unit') && thing !== undefined ? { thing } : {}),
    ...(tax !== undefined ? { tax } : {}),
    ...(rate !== undefined ? { rate } : {}),
    ...(m.currency !== undefined && m.currency !== d.currency ? { currency: m.currency } : {}),
    said: `${label === '' ? '' : `${label.trim()}: `}${text.trim()}`.slice(0, 160),
    ...(at !== undefined ? { at } : {}),
    extra,
  });
  return true;
}
function often(d: Draft, s: string, at: Spot | undefined): void {
  const m = OFTEN.exec(s);
  if (m === null || m[1] === undefined || m[2] === undefined || m[3]!.toLowerCase() !== 'week' || numberOf(m[1]) === undefined) return;
  d.facts.push({
    label: `${upper(m[2])} a week`,
    said: m[0],
    value: { kind: 'number', v: numberOf(m[1])!, rest: '' },
    ...(at !== undefined ? { at } : {}),
  });
}
/** "1,800 a month" is money though nobody wrote a sign, and so is "34k salary". */
export const signed = (s: string, sign = '£'): string =>
  moneyIn(s).length > 0
    ? s
    : s
        .replace(
          /(?<![\p{L}\d.,£$€₹/-])(\d[\d,]*(?:\.\d+)?k?)(?=\s*(?:(?:a|per|each)\s|\/\s?)(?:head|person|guest|hour|day|night|week|month|year|annum|user|unit)\b)/iu,
          `${sign}$1`,
        )
        // "0.52 per copy"
        .replace(/(?<![\p{L}\d.,£$€₹/-])(\d+\.\d+)(?=\s+per\s+(?!cent\b|second\b|minute\b)\p{L}{3,})/iu, `${sign}$1`)
        // "14.50 each", "160 all in"
        .replace(/(?<![\p{L}\d.,£$€₹/-])(\d[\d,]*(?:\.\d+)?)(?=\s+(?:each|apiece|all[- ]in|in total|altogether)\b)/iu, `${sign}$1`)
        .replace(/(?<![\p{L}\d.,£$€₹/-])(\d[\d,]*k?)(?=\s+(?:salary|basic|base pay)\b)/iu, `${sign}$1`);
/** "1.4% + 20p per payment", "2% commission": a share of the money that goes through it. */
const SHARE =
  /(\d+(?:\.\d+)?)\s?%(?=\s*(?:\+|plus\b|and\s+[£$€₹\d]|per\s+(?:transaction|payment|sale|order|booking)|of\s+(?:the\s+|each\s+|every\s+|all\s+)?(?:sales?|transactions?|payments?|turnover|takings|price|rent|amount|value|order|total|revenue|bookings?)|(?:transaction\s+|booking\s+|service\s+|card\s+|agent'?s?\s+|platform\s+)?(?:fee|commission|charge)\b|$))/i;
function shareIn(d: Draft, s: string, label: string, at: Spot | undefined): string {
  const m = SHARE.exec(s);
  if (
    m === null ||
    TAX.test(s) ||
    TAX.test(label) ||
    /\b(?:deposit|discount|off|renewable|uptime|cotton|weight|payment terms|recycled|up ?front)\b/i.test(`${label} ${s}`)
  )
    return s;
  const fee = /\b(?:fees?|commission|charge|rate|price|cost)\b/i;
  // a bare percentage is a share only where something says that it is paid
  if (/%\s*$/.test(s.trim()) && !fee.test(label)) return s;
  if (!/%\s*(?:\+|plus|and|per|of)/i.test(s) && !fee.test(`${label} ${s}`)) return s;
  d.parts.push({
    label: fee.test(label) ? nameOf(label) : 'Share',
    amount: Number(m[1]),
    per: 'share',
    said: s.trim().slice(0, 160),
    ...(at !== undefined ? { at } : {}),
    extra: false,
  });
  return `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length).replace(/^\s*(?:\+|plus\b|and\b|(?:per|of)\s+(?:the\s+|each\s+|every\s+|all\s+)?\p{L}+|(?:\p{L}+\s+)?(?:fee|commission|charge)\b)/iu, ' ')}`
    .replace(/\s+/g, ' ')
    .trim();
}
function clause(d: Draft, raw0: string, at: Spot | undefined, c: OfferRules, listed: boolean): boolean {
  const raw = shareIn(d, raw0, '', at);
  if (raw !== raw0 && raw === '') return true;
  const s = signed(raw, c.currency);
  if (s !== raw) {
    // a sign that was put there says nothing about the currency
    const was = d.currency;
    const did = money(d, s, '', at);
    if (was === undefined) delete d.currency;
    else d.currency = was;
    return did;
  }
  // "you can cancel monthly"
  const free = /\bcancel\w*\s+(?:it\s+)?(monthly|any ?time|whenever|at any time|every month|month by month)\b/i.exec(s);
  if (free !== null) {
    d.facts.push({
      label: 'Minimum term',
      said: s.trim(),
      value: { kind: 'number', v: /month/i.test(free[1]!) ? 1 : 0, unit: 'months', of: 'time', times: 43830, rest: '' },
      ...(at !== undefined ? { at } : {}),
    });
    return true;
  }
  // "once a month" speaks of what was named just before
  if (/^(?:once|twice|every \p{L}+|\d+ times|each) ?(?:a|per|every)? ?\p{L}*$/iu.test(s.trim())) return true;
  if (moneyIn(s).length > 0) {
    // "£2,100 incl. flooring": what is in the price
    const more = WITH_IT.exec(s);
    const name = more === null ? '' : nameOf(more[1]!);
    if (name.length > 2)
      d.facts.push({ label: name, said: s.trim(), value: { kind: 'yes', v: true, rest: '' }, ...(at !== undefined ? { at } : {}) });
    // "£15 a month for 36 months"
    const runs = /\b(?:for|over)\s+(\d{1,3})\s+(months?|years?)\b/i.exec(s);
    const often1 = perIn(s);
    if (runs !== null && often1 !== 'once' && often1 !== undefined) {
      const { from: _a, to: _b, ...value } = measured(`${runs[1]!} ${runs[2]!}`)!;
      d.facts.push({ label: 'Minimum term', said: s.trim(), value, ...(at !== undefined ? { at } : {}) });
      return money(d, s.replace(runs[0], ' '), '', at);
    }
    const did = money(d, s, '', at);
    // "75 sq ft at £120 a month": what stands beside the money, where it is a thing XO knows
    const m = moneyIn(s).at(-1)!;
    const beside = numberIn(
      `${s.slice(0, m.from)} ${s.slice(m.to).replace(/(?:\b(?:per|a|an|each|every)\s+|\/\s?)\p{L}+/giu, ' ')}`
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^(?:it\s+)?(?:is|has|are)\s+|(?:^|\s+)(?:at|for|with|from|costs?|is|and)$/gi, ''),
      c,
    );
    if (
      !EXTRA.test(s) &&
      !/\bnot\b/i.test(s) &&
      beside?.value?.unit !== undefined &&
      knownAs(beside.label) !== undefined &&
      (beside.value.of !== 'time' || /^(?:term|notice|warranty)$/.test(knownAs(beside.label)!.id))
    )
      d.facts.push({ ...beside, ...(at !== undefined ? { at } : {}) });
    return did;
  }
  const { tax, rate } = taxIn(s);
  if (tax !== undefined) {
    d.tax ??= tax;
    if (rate !== undefined) d.rate ??= rate;
    return true;
  }
  if (/^(?:there is |there's )?no (?:.+ )?(?:fees?|charges?|costs?|hidden .+)$/i.test(s.trim())) return true;
  const n = numberIn(s, c);
  if (n !== undefined) {
    if (c.paper === true && knownAs(n.label) === undefined && n.label !== 'Valid until' && (!listed || n.value?.unit === undefined))
      return false;
    if (c.paper === true && n.value?.kind === 'date' && nameOf(s.replace(/\d.*/, '')) === '') return false;
    if (!PAPERWORK.test(plain(n.label))) d.facts.push({ ...n, ...(at !== undefined ? { at } : {}) });
    return true;
  }
  const f = featureIn(s);
  if (f === undefined) return false;
  if (c.paper === true && !listed && !/\b(?:included|available|provided|extra|excluded|free|supplied by|in the price|not)\b/i.test(s))
    return false;
  if (!PAPERWORK.test(plain(f.name))) d.facts.push({ label: f.name, said: s.trim(), value: f.value, ...(at !== undefined ? { at } : {}) });
  return true;
}
/** "Contract length: no minimum, 4 weeks' notice": the value, and what else stands behind it. */
function labelled(d: Draft, label: string, value: string, at: Spot | undefined, c: OfferRules): void {
  const name = nameOf(label);
  const low = plain(label);
  // "7 Dock Street … Valid until 31 Jan": two things that only stand side by side
  if (c.paper === true && /\d/.test(label) && knownAs(label) === undefined && moneyIn(value).length === 0) {
    clause(d, value, at, c, false);
    return;
  }
  if (name === '' || (PAPERWORK.test(low) && !TAX.test(low))) return;
  // "Sparkle & Co … Estimate 88": whose paper it is
  if (c.paper === true && /^(?:(?:quote|quotation|estimate|proposal|offer|page|ref\w*|date)\b|no\.?\s*\d)/i.test(value.trim())) return;
  const k = knownAs(label);
  // "Delivery: free" speaks of money, "Delivery: 3 weeks" of time
  if (k?.id === 'lead' && !/\d|week|day|month|hour|immediate|now|today/i.test(value)) {
    if (/^(?:free|none|no charge|included|nil)\b/i.test(value.trim())) return;
    d.facts.push({
      label: 'How it comes',
      said: value.trim().slice(0, 160),
      value: readValue(value, c),
      ...(at !== undefined ? { at } : {}),
    });
    return;
  }
  const shared = shareIn(d, value, label, at);
  if (shared !== value) {
    if (moneyIn(shared).length > 0) money(d, shared, label, at);
    return;
  }
  if (moneyIn(value).length > 0) {
    // "Price: £640 a month plus £180 once": each is a piece
    const each =
      moneyIn(value).length > 1 ? value.split(/\s*(?:\+|,\s+|;|\bplus\b|\band\b)\s*/i).filter((x) => moneyIn(x).length > 0) : [value];
    if (each.length > 1) for (const [i, x] of each.entries()) money(d, x, i === 0 ? label : '', at);
    else money(d, value, label, at);
    const { tax, rate } = taxIn(value);
    if (tax === undefined && rate !== undefined) d.rate ??= rate;
    return;
  }
  const [head = '', ...rest] = value.split(/\s*[,;]\s+/);
  const v = readValue(head, c) ?? undefined;
  const none = /^(?:none|no\b.*|not? .*|cancel any ?time|any ?time|rolling|flexible|nil|zero)$/i.test(head.trim());
  // a fee there is none of costs nothing, which is no merit to be counted twice
  if (none && PRICE.test(name) && k === undefined) return;
  if (k?.id === 'term' && /^(?:monthly|month[- ]to[- ]month|month by month|rolling monthly|pay monthly)\b/i.test(head.trim())) {
    d.facts.push({
      label: k.name,
      said: value.trim(),
      value: { kind: 'number', v: 1, unit: 'months', of: 'time', times: 43830, rest: '' },
      ...(at !== undefined ? { at } : {}),
    });
    return;
  }
  if (k !== undefined && ['term', 'notice', 'deposit', 'lead'].includes(k.id) && none && !isMissing(head)) {
    d.facts.push({
      label: k.name,
      said: value.trim(),
      value:
        k.id === 'deposit'
          ? { kind: 'money', v: 0, rest: '' }
          : { kind: 'number', v: 0, unit: 'months', of: 'time', times: 43830, rest: '' },
      ...(at !== undefined ? { at } : {}),
    });
  } else
    d.facts.push({
      label: knownAs(name) === undefined ? (k?.name ?? name) : name,
      said: value.trim().slice(0, 160),
      value: v,
      ...(at !== undefined ? { at } : {}),
    });
  for (const x of rest) {
    const n = numberIn(x, c);
    if (n !== undefined && knownAs(n.label) !== undefined && knownAs(n.label)!.id !== k?.id)
      d.facts.push({ ...n, label: knownAs(n.label)!.name, ...(at !== undefined ? { at } : {}) });
    const { tax, rate } = taxIn(x);
    if (tax !== undefined) d.tax ??= tax;
    if (rate !== undefined) d.rate ??= rate;
  }
}
const QTY = /^(?:qty|quantity|no\.?|number|units?|hours?|days?|pcs)$/i;
const EACH = /^(?:unit (?:price|cost)|price(?: each| per unit)?|rate|each|per unit|cost each)$/i;

export function offerOf(rows: readonly (readonly CellIn[])[], c: OfferRules): Offer {
  const d: Draft = { facts: [], parts: [], totals: [], unread: [] };
  let head: readonly string[] | undefined;
  for (const row of rows) {
    const cells = row.map((x) => ({ ...x, text: x.text.replace(/\s+/g, ' ').trim() })).filter((x) => x.text !== '');
    if (cells.length === 0) continue;
    const texts = cells.map((x) => x.text);
    if (
      cells.length >= 3 &&
      texts.filter((x) => QTY.test(x) || EACH.test(x) || /^(?:amount|total|line total|price)\b/i.test(x)).length >= 2
    ) {
      head = texts;
      continue;
    }
    if (cells.length >= 2) {
      const last = cells.at(-1)!;
      const [name, ...more] = texts;
      // the heading of a table with two columns
      if (cells.length === 2 && /^(?:price|cost|amount|total|fee|details?|description|value|what|included\?)$/i.test(last.text)) continue;
      for (const x of texts) often(d, x, cells[0]!.at);
      if (moneyIn(last.text).length > 0) {
        const label = [name, ...more.slice(0, -1).filter((x) => !/^[\d.,\s£$€₹]+$/.test(x))].join(' ');
        const qty =
          head !== undefined && cells.length === head.length ? numberOf(texts[head.findIndex((h) => QTY.test(h))] ?? '') : undefined;
        money(d, last.text, label, last.at);
        if (qty !== undefined && d.parts.length > 0) {
          const p = d.parts.at(-1)!;
          p.qty = qty;
          p.per = 'once';
        }
        continue;
      }
      if (cells.length === 2 && name!.length <= 60 && !/[.!?]$/.test(name!)) {
        labelled(d, name!, last.text, last.at, c);
        continue;
      }
    }
    for (const x of cells) {
      const listed = /^[•·*▪◦●–—-]\s*/.test(x.text);
      // "Minimum contract: 12 months. Notice: 3 months." is two things
      for (const text of x.text.replace(/^[•·*▪◦●–—-]\s*/, '').split(/(?<=[^\s.]{2}\.)\s+(?=\p{Lu}[^:.]{1,32}:\s)/u)) {
        if (cells.length === 1) often(d, text, x.at);
        const m = /^([^:]{2,48}?)\s*:\s+(\S.*)$/.exec(text);
        if (m !== null && !/^(?:https?|note)$/i.test(m[1]!)) {
          // what stands behind the full stop is said of something else
          const [value = '', ...then] = m[2]!.split(/(?<=[\p{L}\d)%]{2})\.\s+(?=[\p{Lu}\d])/u);
          labelled(d, m[1]!, value.replace(/[.]$/, ''), x.at, c);
          for (const s of then) for (const part of clauses(s)) clause(d, part, x.at, c, listed || c.paper !== true);
          continue;
        }
        let any = false;
        for (const part of clauses(text)) any = clause(d, part, x.at, c, listed || c.paper !== true) || any;
        if (!any && text.split(' ').length > 3) d.unread.push(text.slice(0, 160));
      }
    }
  }
  return done(d);
}
/** Pieces and totals made one: a total is no further piece, and a price is not counted twice. */
function done(d: Draft): Offer {
  const whole = d.totals.find((t) => !t.sub) ?? d.totals[0];
  const sub = d.totals.find((t) => t.sub);
  // tax that stands on a line of its own comes on top of the lines before it
  const tax = d.tax ?? (d.taxLine === undefined ? undefined : d.taxLine > 0 ? 'out' : 'in');
  const plainSum = d.parts.filter((p) => !p.extra && p.per !== 'share').reduce((n, p) => n + p.amount, 0);
  let rate = d.rate;
  if (rate === undefined && d.taxLine !== undefined && d.taxLine > 0) {
    const base = sub?.amount ?? plainSum;
    if (base > 0) rate = Math.round((d.taxLine / base) * 1000) / 10;
  }
  let parts = d.parts;
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.02, b * 0.005);
  if (whole !== undefined) {
    const once = parts.filter((p) => !p.extra).every((p) => p.per === undefined || p.per === 'once');
    const fits = [whole.amount, sub?.amount ?? Number.NaN, whole.amount - (d.taxLine ?? 0)].some((t) => close(plainSum, t));
    if (parts.length === 0 || (once && !fits)) {
      const { sub: _s, amount, ...rest } = whole;
      const withTax = whole.tax ?? (d.taxLine !== undefined && (sub !== undefined || !close(plainSum, whole.amount)) ? 'in' : undefined);
      parts = [
        ...parts.filter((p) => p.extra),
        { ...rest, label: 'Total', amount, extra: false, ...(withTax !== undefined ? { tax: withTax } : {}) },
      ];
    }
  }
  // the same amount said twice, in the heading and in the text, is one price
  const seen = new Set<string>();
  const paid = parts.some((p) => p.amount > 0);
  const kept = parts.filter((p) => {
    if (paid && p.amount === 0) return false;
    const key = `${p.amount} ${p.per ?? 'once'} ${plain(p.label) === 'price' ? '' : plain(p.label)}`;
    if (
      seen.has(key) ||
      (plain(p.label) === 'price' &&
        parts.some((q) => q !== p && q.amount === p.amount && (q.per ?? 'once') === (p.per ?? 'once') && plain(q.label) !== 'price'))
    )
      return false;
    seen.add(key);
    return true;
  });
  // a meeting room by the hour beside a desk by the month: there for whoever wants it, and not counted until somebody does
  if (kept.some((p) => [p.per, p.also].some((x) => x === 'month' || x === 'week' || x === 'year')))
    for (const p of kept)
      if (
        (p.per === 'hour' || p.per === 'unit') &&
        p.also === undefined &&
        !/^price$/i.test(p.label) &&
        !d.facts.some((f) => /^(?:Hours|Visits) a week$/.test(f.label))
      )
        p.extra = true;
  // "£14 an hour, 4 hours a week" is £56 a week
  for (const p of kept) {
    const n = d.facts.find((f) => f.label === (p.per === 'hour' ? 'Hours a week' : p.per === 'day' ? 'Days a week' : 'Visits a week'))
      ?.value?.v;
    if ((p.per === 'hour' || p.per === 'day' || p.per === 'unit') && typeof n === 'number' && p.also === undefined) {
      p.amount = Math.round(p.amount * n * 100) / 100;
      p.per = 'week';
    }
  }
  // "£45 a month, 12 months": that is how long one is tied in
  const runs = kept.some((p) => p.per === 'month' || p.per === 'year' || p.per === 'week');
  const facts = d.facts.map((f) => (runs && /^(?:Months|Years)$/.test(f.label) ? { ...f, label: 'Minimum term' } : f));
  return {
    facts,
    parts: kept.map((p, i) => ({
      id: `p${i + 1}`,
      label: p.label,
      amount: p.amount,
      per: p.per ?? 'once',
      ...(p.also !== undefined ? { also: p.also as Exclude<Per, 'once'> } : {}),
      ...(p.thing !== undefined ? { thing: p.thing } : {}),
      tax: p.tax ?? tax ?? 'open',
      ...((p.rate ?? rate) !== undefined ? { rate: (p.rate ?? rate)! } : {}),
      ...(p.currency !== undefined ? { currency: p.currency } : {}),
      said: p.said,
      ...(p.at !== undefined ? { at: p.at } : {}),
      ...(p.extra ? { off: true as const } : {}),
    })),
    ...(d.currency !== undefined ? { currency: d.currency } : {}),
    unread: d.unread,
  };
}
