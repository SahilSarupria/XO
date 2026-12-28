/** ADR 0161 — what is asked for in a sum: how many of something, how long, what one of them costs, what is left, what share it is. */
import { BILLED, TAX_OUT, TAX_WITHIN } from './lexicon/words.js';
import { measureOf, stem, type Dim } from './terms.js';
import { dimOf } from './chain.js';

export type Asked =
  | {
      readonly kind: 'count';
      readonly noun: string;
      readonly phrase: string;
      readonly dim: Dim;
      readonly more?: true;
      readonly down?: true;
      readonly every?: string;
    }
  | { readonly kind: 'time'; readonly unit?: string }
  | { readonly kind: 'percent'; readonly of?: 'margin' | 'markup' | 'growth' | 'left' | 'share' }
  | { readonly kind: 'each'; readonly per?: string; readonly phrase?: string; readonly sell?: true }
  | { readonly kind: 'left'; readonly every?: string }
  | { readonly kind: 'sales'; readonly more?: true }
  | { readonly kind: 'total'; readonly every?: string; readonly off?: true; readonly within?: true }
  | { readonly kind: 'split' }
  | { readonly kind: 'compare' }
  | { readonly kind: 'average' }
  | { readonly kind: 'become' };

const TIME = '(?:hours?|minutes?|days?|weeks?|months?|years?)';
const NOT_THING = /^(?:much|more|many|of|is|are|does|do|times|percent)$/i;
const every = (said: string): string | undefined => {
  // "£42 a night" says what a night costs, and not what is asked for a night
  const t = said
    .replace(/[£$€₹]?\s?\d[\d.,]*\s*(?:p|%|euros?|pounds?|dollars?)?\s*(?:[\p{L}]+\s+)?(?:a|an|per|each|every)\s+[\p{L}]+/giu, ' ')
    // and "for a week" says for how long
    .replace(/\bfor\s+(?:a|one|the whole|a whole)\s+[\p{L}]+/giu, ' ');
  const m = /\b(?:a|per|each|every)\s+(hour|day|night|week|month|year)\b(?!\s*(?:at|for)\b)/i.exec(t);
  return m === null ? undefined : m[1]!.toLowerCase();
};
/** The part that asks: the last question, or what it is told to do. */
export function questionOf(text: string): string {
  const parts = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.trim())
    .filter((x) => x !== '');
  const asks = parts.filter((x) => /\?\s*$/.test(x));
  if (asks.length > 0) return asks.at(-1)!;
  return parts.find((x) => /\b(?:how (?:much|many|long)|what|when|which|split|divide|total|price|work out|calculate)\b/i.test(x)) ?? text;
}
/** Something is asked, or told to be worked out: a statement with numbers in it is no sum. */
const ASKS =
  /\?|^(?:please\s+)?(?:split|divide|share|take|add|knock|put|calculate|work out|price|turn|convert|raise|mix|what|how|if)\b|\b(?:how (?:much|many|long)|calculate|work (?:it )?out|what (?:do|does|is|are|would|must|should|will))\b/i;
export function askedIn(text: string): Asked | undefined {
  const whole = text.replace(/\s+/g, ' ').trim();
  if (!ASKS.test(whole) || /\b(?:what|which) (?:time|date)\b/i.test(whole) || /\|.*\|/.test(text) || /[{};]\s|=>|\$\{/.test(text))
    return undefined;
  const x = questionOf(whole).replace(/^.*?\b(?=(?:how (?:much|many|long|often)|what|when|from how many|which)\b)/i, (m) =>
    m.length < 200 ? m : '',
  );
  const front = (/\b(?:how (?:much|many|long)|what|when|from (?:how many|what)|which)\b.*/i.exec(x)?.[0] ?? x).replace(
    /\bhow much (?:bigger|higher|larger|greater|longer|heavier|dearer)\b/i,
    'how much more',
  );
  if (
    /\b(?:split|divide|share out|share)\b.{1,60}\b(?:between|among|by|into|\d+\s?[/:]\s?\d+)/i.test(whole) &&
    !/\bhow (?:many|long)\b/i.test(whole)
  )
    return { kind: 'split' };
  if (/\baverage\b|\bon average\b/i.test(front)) return { kind: 'average' };
  if (/\bmark[- ]?up\b/i.test(front) && /\b(?:what|which|how much)\b/i.test(front) && !/\d\s?%/.test(whole))
    return { kind: 'percent', of: 'markup' };
  if (/\b(?:what|which|how much)\b[^?]*\bmargin\b/i.test(front) && !/\d\s?%/.test(whole)) return { kind: 'percent', of: 'margin' };
  if (
    /\bgrowth\b|\b(?:go(?:ne)?|went|did (?:it|they|that|sales|we|\p{L}+)) (?:up|down|rise|fall|grow|drop|increase|change)\b[^?]*\b(?:in|as a) per ?cent(?:age)?\b|\b(?:by )?(?:what|how many) (?:percentage|percent|per cent) (?:did|have|has|is|was|are|were)\b[^?]*\b(?:up|down|risen?|rose|higher|lower|increased?|decreased?)\b|\bpercent (?:did|have|has|do|does)\b.{0,20}\b(?:grow|grown|gone up|gone down|fall|fallen|drop|dropped|change|changed)\b|\bhow much (?:did|have|has|do|does).{0,30}\b(?:grow|grown|fall|fallen|drop|dropped)\b/iu.test(
      front,
    ) &&
    !/\d\s?%/.test(whole)
  )
    return { kind: 'percent', of: 'growth' };
  if (/\bwhat (?:percentage|percent|share)\b|\bhow many per ?cent\b|\bin per ?cent\b|\bas a percentage\b|\bwhat proportion\b/i.test(front))
    return { kind: 'percent', of: /\b(?:left|open|remain\w*|outstanding|unpaid|missing|still)\b/i.test(whole) ? 'left' : 'share' };
  let m = /\b(?:from|after)\s+how many\s+([\p{L}]+)/iu.exec(front);
  if (m !== null)
    return measureOf(m[1]!) !== undefined
      ? { kind: 'time', unit: m[1]!.toLowerCase() }
      : { kind: 'count', noun: stem(m[1]!), phrase: m[1]!, dim: dimOf(m[1]!) };
  if (
    /\bhow long\b|\bwhen (?:has|have|does|do|did|will|is|are|would|can)\b|\bwhen am i\b/i.test(front) &&
    !/\bwhen (?:do|does|will|would|are|can|is) (?:we|i|it|this|that)?\s*(?:break|start(?:ing)? to (?:earn|make))\b/i.test(front)
  )
    return { kind: 'time' };
  if (
    /\bcan (?:we|i)\s+(?:break even|cover (?:it|the|our|all))\b[^?]*\b(?:with|from)\s+\d/i.test(front) ||
    /\bcan (?:we|i)\s+(?:break even|cover (?:it|the|our|all))\b[^?]*\bwith\s+\d/i.test(x)
  )
    return { kind: 'left' };
  if (
    /\bwhat (?:must|should|does|do|would|will)\b[^?]*\b(?:cost|charge|ask)\b[^?]*\bbreak[- ]?even\b/i.test(front) === false &&
    /\bbreak[- ]?even\b|\bget (?:my|our|the) money back\b|\bin profit\b|\bcover (?:my|our|the|all) costs\b/i.test(front) &&
    !/\bhow many\b/i.test(front)
  )
    return { kind: 'count', noun: '?', phrase: '', dim: { '?': 1 } };
  if (
    /\bhow many\s+(?:are|is|will be|would be|do we have|remain)\b[^?]*\b(?:left|remain\w*|over)?/i.test(front) &&
    /\bleft\b|\bremain/i.test(front)
  )
    return { kind: 'left' };
  if (/\bhow many\s+(?:more\s+)?(?:to|for|before|until|do|does|must|should|would|will|can|could|have)\b/i.test(front))
    return {
      kind: 'count',
      noun: '?',
      phrase: '',
      dim: { '?': 1 },
      ...(/\bhow many more\b/i.test(front) ? { more: true as const } : {}),
      // "I've got £250 … how many can I get?"
      ...(/\bhow many (?:can|could) (?:i|we) (?:get|buy|afford|order|have|print|pay)\b/i.test(front) ? { down: true as const } : {}),
    };
  m =
    /\bhow many\s+(more\s+|extra\s+|other\s+)?((?:[\p{L}'’²-]+\s+){0,2}?[\p{L}'’²-]+)(?=\s+(?:do|does|did|can|could|must|should|would|will|until|to|for|before|is|are|we|i|you|at|a|an|per|each|if|in|when|have|has|of|and|come|need|fit|ate|were|was|with|from|out|it|they|there|more|get|pay|cover|come)\b|\s*[?.,]|$)/iu.exec(
      front,
    );
  if (m !== null) {
    const words = m[2]!.trim().split(/\s+/);
    const cut = words.findIndex((w) => /^(?:do|does|can|must|should|would|will|to|for|is|are|we|i|at|if|in|have|a)$/i.test(w));
    const phrase = (cut < 0 ? words : words.slice(0, cut)).join(' ');
    const noun = phrase.split(' ').at(-1) ?? '';
    const more = m[1] !== undefined ? { more: true as const } : {};
    if ((phrase === '' || NOT_THING.test(noun)) && /\b(?:left|remain\w*|over)\b/i.test(front)) return { kind: 'left' };
    if (phrase === '' || NOT_THING.test(noun)) return { kind: 'count', noun: '?', phrase: '', dim: { '?': 1 }, ...more };
    const rest = front.slice(m.index + m[0].length);
    const e = every(rest) ?? every(front.slice(0, m.index));
    const down =
      /\b(?:can|could)\s+(?:i|we)\s+(?:pay|afford|buy|hire|get|make|fit|take|have|invite|feed)\b/i.test(front) ||
      /\bhow many\b[^?]*\b(?:can i|can we|fit)\b/i.test(front) ||
      /\bhow many\b[^?]*\b(?:do|would|will) (?:i|we) get\b[^?]*\b(?:for|with)\s+[£$€₹]/i.test(front);
    if (new RegExp(`^${TIME}$`, 'i').test(noun) && !/^hours?$|^minutes?$/i.test(noun)) return { kind: 'time', unit: noun.toLowerCase() };
    return {
      kind: 'count',
      noun: measureOf(noun)?.base ?? stem(noun),
      phrase,
      dim: dimOf(noun),
      ...more,
      ...(down ? { down: true as const } : {}),
      ...(e !== undefined ? { every: e } : {}),
    };
  }
  if (
    /\b(?:better off|worse off|better or worse|earn more|make more|worth it|cheaper|which (?:one )?is (?:less|more|better|cheaper)|come out ahead|does it pay)\b/i.test(
      x,
    ) &&
    !/\bhow many\b|\bhow much\b/i.test(front)
  )
    return { kind: 'compare' };
  if (/\bhow much more\b/i.test(front) && /\bfrom\b[^?]*\bto\b/i.test(whole) && every(front) === undefined) return { kind: 'compare' };
  if (/\bhow much more\b[^?]*\b(?:sell|take in|turn over|earn|sales)\b/i.test(front)) return { kind: 'sales', more: true };
  if (/\bhow much\b[^?]*\b(?:do|must|should|have) (?:i|we)\b[^?]*\b(?:sell|take in|turn over)\b/i.test(front)) return { kind: 'sales' };
  if (/\bwhat happens? (?:to|with|if)\b|^what if\b|\bwhat if\b/i.test(x)) return { kind: 'compare' };
  if (TAX_WITHIN.test(front)) return { kind: 'total', within: true };
  // "how much paint", "how much juice": so much of a thing that is measured
  if (/\bhow much (?:came|comes|has come|have come|did come) in\b/i.test(front)) return { kind: 'total' };
  m = /\bhow much\s+(?!for\b)([\p{L}]+)\b/iu.exec(front);
  if (
    m !== null &&
    !/^(?:do|does|did|is|are|would|will|can|could|must|should|to|for|more|less|it|we|i|you|money|cost|costs|each|per|a|the|did|has|have|was|were|profit|income|rent|tax|time)$/i.test(
      m[1]!,
    )
  ) {
    const unit = /\bhow much\b/i.test(front) ? undefined : undefined;
    return { kind: 'count', noun: stem(m[1]!), phrase: m[1]!, dim: { [stem(m[1]!)]: 1 }, ...(unit !== undefined ? { every: unit } : {}) };
  }
  if (
    /\bhow much (?:would|does|will|do) (?:an? )?(?:extra |another )?[\d.]+\s?%\s+(?:more|extra|less|higher|rise|raise|increase)\b/i.test(
      front,
    )
  )
    return { kind: 'total', off: true };
  // "at what price do I have to sell it?"
  if (/\bat what price\b|\bwhat price do (?:i|we)\b/i.test(front)) return { kind: 'each', sell: true };
  if (
    /\bwhat (?:must|should|does|do|would|will)\s+(?:my|our|the)\s+(?:\p{L}+\s+)?(hour|day|hourly|daily|weekly|monthly)\s*(?:rate|price|fee)\b|\b(?:what|which) (?:hourly|daily|hour|day) rate\b/iu.test(
      front,
    )
  )
    return {
      kind: 'total',
      every: /\b(?:day|daily)\b/i.test(front) ? 'day' : /\bweekly\b/i.test(front) ? 'week' : /\bmonthly\b/i.test(front) ? 'month' : 'hour',
    };
  if (/\bwhat(?:'s| is) my (?:new )?(?:salary|pay|wage)\b/i.test(front)) return { kind: 'total' };
  if (
    /\bwhat does (?:it|that|this|£?[\d.,]+) become\b|\bbecomes?\s*\?|\bturn\b.{1,40}\binto\b|^(?:take|knock|add|put)\b[^?]*\d\s?%/i.test(
      x,
    ) ||
    /\b(?:become)\b/i.test(front) ||
    TAX_OUT.test(front)
  )
    return { kind: 'become' };
  if (
    /\bhow much (?:do|did|will|would) (?:i|we) (?:make|earn|raise|clear|take home|have left)\b/i.test(front) &&
    !/\bhave to (?:make|earn)\b/i.test(front)
  )
    return { kind: 'left', ...(every(front) !== undefined ? { every: every(front)! } : {}) };
  if (
    /\bwhat(?:'s| is| was| would be| will be| do i have| do we have| remains?| stays?)?\b[^?]{0,20}\bleft\b|\bleft over\b|\bwhat do (?:i|we) (?:keep|make|earn|have left)\b|\bwhat (?:do|did|will|would) (?:i|we) (?:make|earn|raise|clear|take home)\b|\bprofit\b|\b(?:do|did|will|would) (?:i|we) make money\b|\bhow much (?:is|do i have|do we have|would be|will be) left\b|\bmoney (?:is |do we have )?left\b/i.test(
      whole.length < 400 ? front : x,
    )
  )
    return { kind: 'left', ...(every(front) !== undefined ? { every: every(front)! } : {}) };
  const two =
    /\bper\s+(hour|lesson|mile|kilometre|km)\b/iu.exec(front) ??
    /\bper\s+\p{L}+\s+(place|seat|ticket|person|head|piece|hour|day|session|guest|item)\b/iu.exec(front);
  const per =
    two ??
    /\b(?:per|for (?:one|each|a|an)|an?)\s+(hour|person|head|place|day|night|week|month|piece|unit|item|ticket|guest|[\p{L}]+)\s*(?:[,?.]|$|with\b|if\b|for\b|in\b)/iu.exec(
      front,
    );
  if (
    /\bwhat (?:do|should|must|would|can|could) (?:i|we)\s+(?:have to\s+|need to\s+)?(?:charge|ask|sell|price)\b|\bselling price\b|\bwhat (?:must|should|does|did|would|will) (?:a|an|one|each|every)\s+[\p{L}]+\s+(?:cost|be|sell for)\b|\bwhat (?:must|should|does|would|will) (?:the|our) (?:ticket|entry|price|entrance|seat|place)(?: price| fee)?\s+(?:cost|be)\b|\bwhat (?:must|should|do|would) (?:we|i) (?:have to )?charge\b|\bprice (?:a|the|one)\b|\bwhat does (?:each|one|everybody|everyone)\b|\bhow much (?:should|must|does|do|would|will) (?:each|everybody|everyone)\b|\bhow much (?:each|per\s+[\p{L}]+|is (?:one|each)|does (?:one|each))\b|\bper (?:item|piece|person|head|unit)\b|\b(?:cost|come to) each\b/iu.test(
      front,
    ) ||
    BILLED.test(front)
  ) {
    const one =
      /\b(?:must|should|does|did|would|will)\s+(?:an?|one|each|every)\s+(\p{L}+(?:\s+\p{L}+)?)\s+(?:cost|be|sell|pay)\b/iu.exec(front) ??
      /\beach of (?:the|our|my)\s+\d+\s+(\p{L}+)\b/iu.exec(front);
    const flour = /\b(?:in|for|of|does|will|would) one\s+(\p{L}+)\b/iu.exec(front);
    const w = one?.[1] ?? flour?.[1] ?? (per !== null && !/^(?:job|client|the|my|our)$/i.test(per[1]!) ? per[1] : undefined);
    const sell = /\b(?:charge|sell|selling|ask|price)\b/i.test(front) || BILLED.test(front) || /\bmust\b/i.test(front);
    return {
      kind: 'each',
      ...(w !== undefined ? { per: stem(w.split(' ').at(-1)!), phrase: w } : {}),
      ...(sell ? { sell: true as const } : {}),
    };
  }
  // "what does it cost per guest?", "how much is that per job?"
  const of = /\bper\s+(?:\p{L}+\s+)?(\p{L}+)\s*(?:\?|$|if\b|with\b|for\b|when\b)/iu.exec(front);
  if (
    of !== null &&
    measureOf(of[1]!) === undefined &&
    !/^(?:night|month|week|year|day|cent)$/i.test(of[1]!) &&
    /\b(?:how much|what)\b/i.test(front)
  )
    return { kind: 'each', per: stem(of[1]!), phrase: of[1]! };
  const forOne = /\b(?:in|for|of) one\s+(\p{L}+)\b[^?]*\bcosts?\b/iu.exec(front);
  if (forOne !== null) return { kind: 'each', per: stem(forOne[1]!), phrase: forOne[1]! };
  const inOne = /\bin one\s+(\p{L}+)\b/iu.exec(front);
  if (inOne !== null) return { kind: 'each', per: stem(inOne[1]!), phrase: inOne[1]! };
  if (/\b(?:do|will|would) (?:we|i) (?:still )?(?:earn|make) more\b|\bless or more\b/i.test(front)) return { kind: 'compare' };
  if (/\b(?:how much|what|total|altogether|in all|price a|work out|calculate|can (?:we|i) afford)\b/i.test(x))
    return {
      kind: 'total',
      ...(every(front) !== undefined ? { every: every(front)! } : {}),
      ...(/\b(?:save|discount|reduction|off)\b[^?]{0,60}\b(?:save|cost us|worth|come to|give)\b|\bwhat (?:do|would|will|could|can) (?:i|we) save\b|\bwhat does an? [\d.]+\s?% (?:discount|reduction)\b|\bhow much (?:do|does|would) (?:i|we|it) save\b|\bwhat (?:will|would|do) (?:i|we) (?:have|get|earn) (?:more|extra)\b|\bhow much (?:more|extra) (?:will|would|do) (?:i|we) (?:have|get)\b/i.test(
        whole,
      )
        ? { off: true as const }
        : {}),
    };
  return undefined;
}
