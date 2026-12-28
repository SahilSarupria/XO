/**
 * ADR 0157 — what is said while somebody chooses: "parking is a must", "the price matters most", "we are 60", "the Old Mill came down to £900", "why not the
 * gym?", "we take Harbour Hall because it is close". Each part of a message is read for itself; what names an option or a respect and is not understood is
 * given back in its own words.
 */
import { Finder, stretchIn } from '@xo/roads';
import { keyOf } from './align.js';
import { lookAt } from './look.js';
import { COUNTS, LITTLE, MEANT, MOST, MUST, NONE } from './lexicon/wishes.js';
import { TAX, TAX_AT, TAX_OFF, TAX_ON, TAX_STAYS } from './lexicon/names.js';
import { knownAs, nameOf, offerOf, type Offer } from './facts.js';
import { COST, type Aspect, type Choice, type Level, type Must, type Need, type Per, type Value } from './model.js';
import { dayIn, measured, moneyIn, numberOf, persIn, readValue, taxIn, type ReadRules } from './values.js';

export type Change =
  | { readonly kind: 'undo' | 'first' | 'turns' | 'gaps' | 'tell' }
  | { readonly kind: 'why' | 'cost'; readonly option?: string }
  | { readonly kind: 'between'; readonly a: string; readonly b?: string }
  | { readonly kind: 'write'; readonly option: string; readonly about?: string }
  | { readonly kind: 'counts'; readonly aspect: string; readonly level: Level }
  | { readonly kind: 'only'; readonly aspects: readonly string[] }
  /** One counts more than another. */
  | { readonly kind: 'order'; readonly more: string; readonly less: string }
  | { readonly kind: 'must'; readonly aspect: string; readonly must: Must }
  | { readonly kind: 'may' | 'drop'; readonly aspect: string }
  | { readonly kind: 'better'; readonly aspect: string; readonly better: 'less' | 'more' }
  | { readonly kind: 'need'; readonly need: Partial<Need> }
  | { readonly kind: 'value'; readonly option: string; readonly aspect: string; readonly value: Value | null }
  | { readonly kind: 'price'; readonly option: string; readonly amount: number; readonly per?: Per; readonly tax?: 'in' | 'out' }
  | { readonly kind: 'tax'; readonly option: string; readonly tax: 'in' | 'out' }
  /** A piece of the price that is not paid, or is after all. */
  | { readonly kind: 'part'; readonly option: string; readonly part: string; readonly off: boolean }
  | { readonly kind: 'add'; readonly name: string; readonly offer: Offer }
  | { readonly kind: 'aside' | 'back'; readonly options: readonly string[] }
  | { readonly kind: 'aspect'; readonly name: string; readonly level: Level }
  | { readonly kind: 'rather'; readonly win: string; readonly lose: string }
  | { readonly kind: 'take'; readonly option: string; readonly why?: string }
  | { readonly kind: 'look'; readonly on: string }
  /** "Which one has the longest guarantee?": asked of one respect, and nothing changes. */
  | { readonly kind: 'best'; readonly aspect: string; readonly way: 'more' | 'less' }
  | { readonly kind: 'rename'; readonly name: string };
export interface Heard {
  readonly changes: readonly Change[];
  readonly missed: readonly string[];
}
const tidy = (s: string): string =>
  s
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:please|ok(?:ay)?|and|also|so|well|hi|hey|oh|now|then|but|actually|sorry|hm+|right)\b[,:!]?\s*)+/i, '');

/** Finds options and respects by the words people use for them. */
export class Words {
  private readonly options: Finder;
  constructor(private readonly c: Choice) {
    this.options = new Finder(c.options.map((o) => ({ id: o.id, title: o.name })));
  }
  /** Options that are named, the first named first. */
  optionsIn(s: string): string[] {
    const low = s.toLowerCase();
    const at = (id: string) => {
      const name = this.c.options.find((o) => o.id === id)!.name.toLowerCase();
      const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1);
      const spots = [name, ...words].map((w) => low.indexOf(w)).filter((i) => i >= 0);
      return spots.length === 0 ? 999 : Math.min(...spots);
    };
    const short = this.c.options
      .filter((o) => o.name.length <= 2 && new RegExp(`(?<![\\p{L}\\d'])${o.name}(?:'s)?(?![\\p{L}\\d'])`, 'u').test(s))
      .map((o) => o.id);
    if (short.length > 0) return short.sort((a, b) => at(a) - at(b));
    const whole = this.c.options.filter((o) => o.name.length > 2 && low.includes(o.name.toLowerCase())).map((o) => o.id);
    const nth = /\bthe\s+(first|second|third|fourth|last)(?:\s+(?:one|option|offer|quote))\b/i.exec(s);
    if (nth !== null && whole.length === 0) {
      const i = { first: 0, second: 1, third: 2, fourth: 3, last: this.c.options.length - 1 }[nth[1]!.toLowerCase() as 'first']!;
      return this.c.options[i] === undefined ? [] : [this.c.options[i]!.id];
    }
    // "BrightClean" for "BrightClean Services Ltd": a word only one of them has
    const own = this.c.options
      .filter((o) => !whole.includes(o.id))
      .flatMap((o) => {
        const words = o.name
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(
            (w) =>
              w.length > 2 && !/^(?:the|and|for|ltd|limited|gmbh|inc|llc|company|services?|group|option|move|stay|buy|lease|rent)$/.test(w),
          );
        return words.some(
          (w) =>
            new RegExp(`(?<![\\p{L}\\d])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s)?(?![\\p{L}\\d])`, 'iu').test(s) &&
            this.c.options.every((x) => x === o || !x.name.toLowerCase().includes(w)),
        )
          ? [o.id]
          : [];
      });
    const found = [...whole, ...own];
    if (found.length === 0)
      found.push(
        ...this.options
          .in(s)
          .slice(0, 2)
          .filter((id) => at(id) < 999),
      );
    return [...new Set(found)].sort((a, b) => at(a) - at(b));
  }
  /** Respects that are meant, the one that is named most plainly first. */
  aspectsIn(s: string): string[] {
    const low = ` ${s.toLowerCase().replace(/[^\p{L}\p{N}'%/ -]+/gu, ' ')} `;
    const out: { id: string; n: number }[] = [];
    for (const a of this.c.aspects) {
      const name = a.name.toLowerCase();
      if (a.id !== COST && low.includes(` ${name} `)) out.push({ id: a.id, n: 10 + name.length });
      else {
        const key = keyOf(a.name);
        const words = low.split(/[^\p{L}\p{N}']+/u).filter((w) => w.length > 2);
        const mine = key.split(' ').filter((w) => w.length > 2);
        if (a.id !== COST && (knownAs(a.name) === undefined || knownAs(a.name)!.each === true) && mine.length > 0) {
          const got = mine.filter((k) => words.some((w) => keyOf(w) === k)).length;
          if (got > 0 && got >= mine.length / 2) out.push({ id: a.id, n: 4 + got });
        }
      }
    }
    for (const [re, id] of MEANT) {
      const m = re.exec(low);
      if (m === null) continue;
      const of = this.c.aspects.filter((x) => (id === COST ? x.id === COST : x.id !== COST && knownAs(x.name)?.id === id));
      // "quality" where design and comfort are told apart means neither of them for sure
      const a = of.length > 1 && knownAs(of[0]!.name)?.each === true ? undefined : of[0];
      if (a !== undefined && !out.some((x) => x.id === a.id)) out.push({ id: a.id, n: 3 });
    }
    return out.sort((x, y) => y.n - x.n).map((x) => x.id);
  }
  aspect(id: string): Aspect {
    return this.c.aspects.find((a) => a.id === id)!;
  }
}

// ---- how many, how long ------------------------------------------------------------------------------------------------------------------------

const N = '(\\d{1,3}(?:,\\d{3})+|\\d{1,6}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|thirty|fifty|a|an)';
const HEADS =
  'people|persons?|guests|of us|users?|staff|employees|colleagues|children|kids|students|pupils|delegates|attendees|participants|visitors|adults|members|heads|players|team members';
export function needIn(s: string, c: Pick<Choice, 'options'>): Partial<Need> {
  const t = tidy(s);
  const out: { -readonly [K in keyof Need]?: Need[K] } = {};
  const num = (x: string) => (/^an?$/i.test(x) ? 1 : numberOf(x));
  const paidBy = (per: Per) => c.options.some((o) => (o.parts ?? []).some((p) => p.per === per || p.also === per));
  let m =
    new RegExp(
      `\\b(?:we(?:'re| are| will be|'ll be)|there (?:are|will be)|it(?:'s| is) for|for|with|around|about|about|has|have|hosting|expecting|invite|inviting|seat|hold|fit)\\s+(?:about |around |up to |some |roughly |only |just )?${N}(?:\\s+(?:${HEADS}))\\b`,
      'i',
    ).exec(t) ??
    new RegExp(
      `\\b(?:party|team|group|staff|crew|class|meeting|event|office|wedding|dinner|family|club) (?:of|for|with) (?:about |around |up to )?${N}\\b`,
      'i',
    ).exec(t) ??
    new RegExp(`\\b${N}\\s+(?:${HEADS})\\b`, 'i').exec(t) ??
    new RegExp(
      `\\bwe(?:'re| are)\\s+(?:about |around |only |just |now )?(\\d{1,5})(?=\\s*(?:[.,!?]|$|now\\b|today\\b|instead\\b|in total\\b|then\\b|and\\b|not\\b))`,
      'iu',
    ).exec(t);
  if (m !== null && num(m[1]!) !== undefined && num(m[1]!)! > 0) out.head = num(m[1]!)!;
  m =
    new RegExp(
      `\\b(?:for|over|across|commit(?:ted)? (?:for|to)|stay (?:for)?|keep it (?:for)?|within|in)\\s+(?:the next |at least |about |around |a period of |all )?${N}\\s+(months?|years?)\\b`,
      'i',
    ).exec(t) ?? new RegExp(`\\b(?!an?\\b)${N}[- ](month|year)s?\\b(?!\\s+(?:contract|guarantee|warranty|old|notice))`, 'i').exec(t);
  if (m !== null && num(m[1]!) !== undefined) out.month = num(m[1]!)! * (/^y/i.test(m[2]!) ? 12 : 1);
  if (paidBy('hour')) {
    m = new RegExp(`\\b${N}\\s+hours?\\b(?!\\s+(?:a|per|each|every))`, 'i').exec(t);
    if (m !== null && num(m[1]!) !== undefined) out.hour = num(m[1]!)!;
  }
  if (paidBy('day')) {
    m = new RegExp(`\\b${N}\\s+(?:days?|nights?)\\b(?!\\s+(?:a|per|each|every|notice))`, 'i').exec(t);
    if (m !== null && num(m[1]!) !== undefined) out.day = num(m[1]!)!;
  }
  if (paidBy('unit')) {
    // "24,000 words", "9,000 kWh a year", where words or kWh are paid for
    const things = [
      ...new Set(c.options.flatMap((o) => (o.parts ?? []).flatMap((p) => (p.thing !== undefined ? [p.thing.replace(/[²2]$/, '.')] : [])))),
    ];
    m =
      (things.length === 0
        ? null
        : new RegExp(`\\b(\\d{1,3}(?:,\\d{3})+|\\d{1,7})\\s+(?:${things.join('|')})s?\\b(.{0,10}\\byear\\b)?`, 'i').exec(t)) ??
      new RegExp(
        `\\b(?:need|want|order(?:ing)?(?: of)?|buy(?:ing)?|print(?:ing)?|take|get|make|for|quantity(?: is| of)?|about|run of)\\s+(?:about |around |some )?${N}(?:\\s+(?:of them|copies|units|pieces|items|boxes|of these|ones|in total|[a-z]+s))?(?=[\\s,.?!]|$)(?!\\s*(?:people|guests|months?|years?|hours?|days?|nights?|weeks?|%|minutes?))`,
        'i',
      ).exec(t) ??
      new RegExp(`\\b${N}\\s+(?:copies|units|pieces|items|boxes)\\b`, 'i').exec(t);
    if (m !== null && num(m[1]!) !== undefined) out.unit = num(m[1]!)!;
    // what is used in a year is held against what a year of days costs
    const often =
      out.unit === undefined
        ? null
        : new RegExp(`${m![0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.{0,24}?\\b(?:a|per|each|every)\\s+(month|year)\\b`, 'i').exec(t);
    if (often !== null && paidBy('day') && /year/i.test(often[1]!)) out.day ??= 365;
    else if (often !== null) out.each = often[1]!.toLowerCase() as 'month' | 'year';
  }
  // "we take about £5,000 a month", where a share of it is paid
  if (paidBy('share') && !/\bbudget\b|\bmore than\b/i.test(t)) {
    const sum = moneyIn(t)[0];
    if (sum !== undefined && c.options.every((o) => !(o.parts ?? []).some((p) => p.amount === sum.v))) {
      out.sum = sum.v;
      const often = /\b(?:a|per|each|every)\s+(month|year)\b/i.exec(t.slice(sum.to))?.[1];
      if (often !== undefined) {
        const each = often.toLowerCase() as 'month' | 'year';
        if (out.each !== undefined && out.each !== each && out.unit !== undefined)
          out.unit = each === 'year' ? out.unit * 12 : out.unit / 12;
        out.each = each;
      }
    }
  }
  // "we need 6 of them": each is paid for
  m =
    /\b(?:need|want|take|taking|buy|buying|order|ordering|get|getting)\s+(\d{1,5}|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty)\s+(?:of\s+(?:them|these|those|each|it)|each|in\s+all)\b/i.exec(
      t,
    );
  if (m !== null && num(m[1]!) !== undefined) out.unit = num(m[1]!)!;
  if (TAX.test(t)) {
    if (TAX_OFF.test(t) && !TAX_STAYS.test(t)) out.tax = 'without';
    else if (TAX_ON.test(t)) out.tax = 'with';
    const r = TAX_AT[0].exec(t) ?? TAX_AT[1].exec(t);
    if (r !== null) out.rate = Number(r[1]);
  }
  return out;
}

// ---- what has to be ----------------------------------------------------------------------------------------------------------------------------

function inUnit(
  a: Aspect,
  v: { readonly v?: number | string | boolean; readonly unit?: string; readonly times?: number; readonly of?: string },
): number | undefined {
  if (typeof v.v !== 'number') return undefined;
  if (a.unit === undefined || v.unit === undefined || a.unit === v.unit) return v.v;
  const mine = measured(`1 ${a.unit}`);
  if (mine === undefined || mine.of !== v.of) return undefined;
  return Math.round(((v.v * (v.times ?? 1)) / mine.times!) * 100) / 100;
}
function mustIn(said: string, w: Words, c: Choice, rules: ReadRules): Change | undefined {
  // "we do not want to be tied in for more than 6 months" is "at most 6 months"
  const t = said
    .replace(
      /\b(?:not?|never|nobody|no one|none of (?:us|them)|(?:do|does|can|will|should|must)(?:n't| not)|can't|won't|cannot)\b(.{0,40}?)\b(?:more|longer|further|farther|later|over|higher|bigger)\s+than\b/gi,
      '$1 at most',
    )
    .replace(
      /\b(?:not?|never|nobody|no one|none of (?:us|them)|(?:do|does|can|will|should|must)(?:n't| not)|can't|won't|cannot)\b(.{0,40}?)\b(?:less|fewer|smaller|shorter|lower)\s+than\b/gi,
      '$1 at least',
    );
  const lower =
    /\b(?:at least|minimum(?: of)?|no (?:less|fewer) than|not (?:less|fewer) than|or more|(?:must|has to|have to|needs? to|should) (?:hold|seat|fit|have room for|be able to (?:hold|seat|take))|more than|over|above)\b/i.test(
      t,
    );
  const upperly =
    /\b(?:at most|no more than|not more than|maximum(?: of)?|max\.?|up to|under|below|less than|within|budget|limit|ceiling|can(?:'t|not) (?:spend|go over|be more than)|(?:we |i )?(?:only )?have|or less|by|before|no later than|latest|afford|spend)\b/i.test(
      t,
    );
  const named = w.aspectsIn(t);
  const money = moneyIn(t)[0];
  if (money !== undefined && (upperly || /\b(?:budget|limit|ceiling)\b/i.test(t))) {
    const cost = c.aspects.find((a) => a.id === COST);
    return cost === undefined ? undefined : { kind: 'must', aspect: COST, must: { op: 'most', value: money.v } };
  }
  const day = dayIn(t, rules);
  if (day !== undefined) {
    const a =
      named.map((id) => w.aspect(id)).find((x) => x.kind === 'date') ?? c.aspects.find((x) => x.kind === 'date' && x.better === 'less');
    return a === undefined || !(upperly || MUST.test(t)) ? undefined : { kind: 'must', aspect: a.id, must: { op: 'most', value: day.v } };
  }
  const n = measured(t);
  if (n !== undefined && (lower || upperly || MUST.test(t))) {
    const fits = c.aspects.filter(
      (a) => a.kind === 'number' && inUnit(a, n) !== undefined && (a.unit !== undefined || named.includes(a.id)),
    );
    const a = fits.find((x) => named.includes(x.id)) ?? (fits.length === 1 ? fits[0] : undefined);
    if (a !== undefined)
      return {
        kind: 'must',
        aspect: a.id,
        must: {
          op: lower && !upperly ? 'least' : upperly && !lower ? 'most' : a.better === 'more' ? 'least' : 'most',
          value: inUnit(a, n)!,
        },
      };
  }
  const plain = /(?<![\d.,])(\d+(?:[.,]\d+)?)\b/.exec(t);
  const first = named.map((id) => w.aspect(id)).find((a) => a.kind === 'number');
  if (plain !== null && first !== undefined && (lower || upperly))
    return { kind: 'must', aspect: first.id, must: { op: lower ? 'least' : 'most', value: numberOf(plain[1]!)! } };
  if (!MUST.test(t) || /\b(?:don't|do not|doesn't|does not|needn't) (?:need|have)\b/i.test(t)) return undefined;
  // "it has to be quiet": a word one of them has there
  for (const a of named.map((id) => w.aspect(id)).filter((x) => x.kind === 'number' && x.unit === undefined && x.better !== 'open')) {
    const has = c.options
      .flatMap((o) => (o.values[a.id]?.v !== undefined ? [o.values[a.id]!] : []))
      .find((v) => /^\p{L}[\p{L} ]{2,20}$/u.test(v.said) && t.toLowerCase().includes(v.said.toLowerCase()));
    if (has !== undefined && typeof has.v === 'number')
      return { kind: 'must', aspect: a.id, must: { op: a.better === 'more' ? 'least' : 'most', value: has.v } };
  }
  const yes = named.map((id) => w.aspect(id)).find((a) => a.kind === 'yes');
  if (yes !== undefined)
    return {
      kind: 'must',
      aspect: yes.id,
      must: { op: 'is', value: !/\b(?:no|not have|without|never)\s+(?!.*\b(?:useless|no use|out)\b)/i.test(t) },
    };
  return undefined;
}

// ---- one part of a message ---------------------------------------------------------------------------------------------------------------------

const TAKE =
  /^(?:(?:we|i|let's|lets|we'll|i'll|we'd|the team|everybody|everyone)\s+)?(?:(?:have |has |had |will |are going to |want to |would like to |decided to |agreed to |'ve )*)(?:take|taking|took|(?<=(?:we'll|i'll|let's|lets|we will|i will)\s)have|go(?:ing)?\s+(?:with|for)|went\s+(?:with|for)|choose|chose|chosen|pick|picked|book|booked|hire|hired|decide[ds]?\s+(?:on|for)|settled?\s+(?:on|for)|sign(?:ed)?\s+(?:with|for)|buy|bought|order(?:ed)?)\s+(.+)$/i;
const BECAUSE = /\s*(?:,|–|—|-)?\s*\b(?:because|since|as|for|due to|thanks to)\b\s+(.+)$/i;

function one(text: string, c: Choice, w: Words, rules: ReadRules, start: boolean): Change | undefined {
  const t = tidy(text).replace(/[.!\s]+$/, '');
  if (t === '') return undefined;
  const asks = /\?\s*$/.test(t) || /^(?:what|which|why|how|is|are|does|do|would|could|can|should|who|when)\b/i.test(t);
  const opts = w.optionsIn(t);
  const asp = w.aspectsIn(t);
  if (!start) {
    if (
      /^(?:undo(?:\s+(?:that|it|this))?|(?:go\s+|put\s+it\s+)?back(?:\s+(?:to\s+)?(?:how|as)\s+it\s+was)?|never\s*mind|take\s+(?:that|it)\s+back)$/i.test(
        t,
      )
    )
      return { kind: 'undo' };
    if (
      /^(?:ask|check with|get)\s+(?:the\s+|my\s+|our\s+)?(?:others|team|everyone|everybody|them all|colleagues?|co-?workers?|partners?|board|family|wife|husband|boss|all of them|the rest)\b|\bwhat\s+(?:do|does|would)\s+(?:the\s+)?(?:others|team|everyone|everybody)\s+(?:think|say|want|prefer|choose)\b|\blet\s+(?:the\s+)?(?:others|team|everyone|everybody)\s+(?:vote|say|choose|decide|have a say)\b/i.test(
        t,
      )
    )
      return { kind: 'tell' };
    if (
      /\bwhat\s+(?:would|could|might|does it take to)\s+(?:have\s+to\s+)?(?:change|happen|tip|turn)\b|\bhow\s+(?:sure|safe|close|robust|solid)\b|\b(?:could|can|might|would)\s+(?:.{2,40}\s+)?(?:still\s+)?(?:win|come\s+first|be\s+first|make\s+it)\b|\bwhat\s+(?:would|has)\s+to\s+(?:change|happen)\b|\bwhen\s+would\b.*\b(?:win|be\s+(?:better|first|cheaper))\b/i.test(
        t,
      )
    )
      return { kind: 'turns' };
    if (
      /\bwhat(?:'s|\s+is|\s+are|\s+do\s+(?:we|i))?\b.*\b(?:missing|unknown|not\s+(?:know|said|clear|stated)|don't\s+(?:we\s+)?know|still\s+(?:open|need\s+to\s+(?:know|ask)))\b|\bwhat\s+(?:should|do|must)\s+(?:we|i)\s+(?:still\s+)?(?:ask|find\s+out|check)\b/i.test(
        t,
      )
    )
      return { kind: 'gaps' };
    if (opts.length > 0 && /^(?:write\s+to|ask|e-?mail|message|contact|check\s+with)\b/i.test(t))
      return { kind: 'write', option: opts[0]!, ...(asp.length > 0 ? { about: asp[0]! } : {}) };
    if (/^how\s+(?:did|do|does)\s+(?:you|we|xo|it)\s+(?:get|come|arrive|work)\b/i.test(t))
      return { kind: 'why', ...(opts.length === 1 ? { option: opts[0]! } : {}) };
    if (/^why\b/i.test(t))
      return /\bwhy\s+not\b|\bwhy\b.*\bnot\b/i.test(t) && opts.length > 0
        ? { kind: 'between', a: opts[0]! }
        : { kind: 'why', ...(opts.length === 1 ? { option: opts[0]! } : {}) };
    if (
      /\b(?:how\s+much|what\s+(?:does|do|would|will|is|'s))\b.*\b(?:cost|costs|pay|price|total|come\s+to|in\s+total|altogether)\b/i.test(
        t,
      ) &&
      opts.length <= 1
    )
      return { kind: 'cost', ...(opts.length === 1 ? { option: opts[0]! } : {}) };
    if (opts.length === 1 && /^how\s+(?:much|expensive)\b/i.test(t)) return { kind: 'cost', option: opts[0]! };
    if (opts.length === 2 && (/\b(?:or|vs\.?|versus|difference|compared?\s+(?:to|with)|against)\b/i.test(t) || asks))
      return { kind: 'between', a: opts[0]!, b: opts[1]! };
    const most = asp.length > 0 && opts.length === 0 ? wayIn(t, w.aspect(asp[0]!)) : undefined;
    if (
      most !== undefined &&
      /^(?:and\s+)?(?:which|who|what)\b/i.test(t) &&
      !/\b(?:should|would|take|choose|pick|go\s+(?:with|for))\b/i.test(t)
    )
      return { kind: 'best', aspect: asp[0]!, way: most };
    // "what about the Orso?"
    if (opts.length === 1 && asks && /^(?:and\s+)?(?:what|how)\s+about\b/i.test(t) && moneyIn(t).length === 0)
      return { kind: 'why', option: opts[0]! };
    if (
      /\b(?:which|what)\b.*\b(?:best|first|better|should|recommend|take|choose|pick|go\s+(?:with|for)|winner|wins|ahead|leads|cheapest|good)\b|\bwho(?:'s|\s+is)\s+(?:first|ahead|leading|winning|in\s+front|the\s+best)\b|\bwho\s+(?:wins|leads)\b|\bwhat\s+(?:do\s+you\s+think|would\s+you\s+(?:do|take|pick|choose))\b/i.test(
        t,
      )
    )
      return { kind: 'first' };
    const call = /^(?:call|name|rename)\s+(?:it|this|the\s+(?:choice|decision))\s+(?:to\s+)?["“']?(.{2,60}?)["”']?$/i.exec(t);
    if (call !== null) return { kind: 'rename', name: call[1]! };
    // "look at it again in a year", "remind us on 1 June"
    if (
      /\b(?:look\s+(?:at\s+(?:it|this|that)\s+)?again|remind\s+(?:me|us)|review\s+(?:it|this)|come\s+back\s+to\s+(?:it|this)|check\s+(?:it|this)?\s*again|revisit|reconsider|decide\s+again)\b/i.test(
        t,
      )
    ) {
      const on = laterDay(t, rules);
      if (on !== undefined) return { kind: 'look', on };
    }
    const rather =
      /\b(?:i|we)(?:'d|\s+would)?\s+(?:rather\s+(?:have\s+|take\s+)?|prefer\s+|like\s+|choose\s+|take\s+|pick\s+)(.+?)\s+(?:than|to|over|rather\s+than|instead\s+of|more\s+than|before)\s+(.+)$/i.exec(
        t,
      ) ?? /^(.+?)\s+(?:is\s+better\s+than|beats|over|before)\s+(.+)$/i.exec(t);
    if (rather !== null && !asks) {
      const [a, b] = [w.optionsIn(rather[1]!)[0], w.optionsIn(rather[2]!)[0]];
      if (a !== undefined && b !== undefined && a !== b) return { kind: 'rather', win: a, lose: b };
    }
    // "I'd rather have the Finch": than the one that comes first, or the only other
    const only =
      /\b(?:i|we)(?:'d|\s+would)?\s+(?:rather|prefer|like)\b/i.test(t) && !asks && opts.length === 1 && asp.length === 0
        ? opts[0]!
        : undefined;
    if (only !== undefined) {
      const live = c.options.filter((o) => o.id !== only && o.aside !== true).map((o) => o.id);
      const first = live.length === 1 ? live[0] : lookAt(c).first;
      if (first !== undefined && first !== only) return { kind: 'rather', win: only, lose: first };
    }
    // "take out the Lodge", "leave Stratus out of it"
    if (
      !asks &&
      opts.length > 0 &&
      /^take\s+(?:out|off|away)\b|^take\s+.+\s+(?:out|off)(?:\s+of\s+(?:it|this|the\s+\p{L}+))?$|\bleave\s+.+\s+out\b/iu.test(t)
    )
      return { kind: 'aside', options: opts };
    // "let's not take the Kafmatic"
    if (
      !asks &&
      opts.length > 0 &&
      /^(?:(?:let's|let us|we|i|we'd|i'd|please)\s+)?(?:(?:will|would|are|am|is|do|can)\s+)?(?:not|won't|don't|wouldn't|aren't|can't)\s+(?:(?:want|going|like)(?:\s+to)?\s+)?(?:take|go\s+(?:with|for)|have|use|consider|want|book|hire|buy|pick|choose)?\s*(?:the\s+)?/i.exec(
        t,
      )?.[0].length ===
        t.toLowerCase().indexOf(
          c.options
            .find((o) => o.id === opts[0])!
            .name.toLowerCase()
            .split(/\s+/)
            .find((x) => t.toLowerCase().includes(x)) ?? '\u0000',
        )
    )
      return { kind: 'aside', options: opts };
    // "OK, FibreFirst it is"
    if (!asks && opts.length === 1 && /\bit\s+is(?:\s+then)?$|\bit(?:'s|\s+is)\s+going\s+to\s+be\b/i.test(t))
      return { kind: 'take', option: opts[0]! };
    const take = asks ? null : TAKE.exec(t);
    if (take !== null && !/\bnot\b|\bdon't\b/i.test(t)) {
      const why = BECAUSE.exec(take[1]!) ?? /,\s+((?:\S+\s+){2,}\S+)$/.exec(take[1]!);
      const what = why === null ? take[1]! : take[1]!.slice(0, why.index);
      const o = w.optionsIn(what);
      if (o.length === 1) return { kind: 'take', option: o[0]!, ...(why !== null ? { why: why[1]!.trim().slice(0, 300) } : {}) };
    }
    if (
      /^(?:add|include|there(?:'s|\s+is)\s+also|also\s+consider|what\s+about|how\s+about|another\s+(?:option|one)(?:\s+is)?|we\s+also\s+(?:have|got)|new\s+(?:option|offer|quote))\b/i.test(
        t,
      )
    ) {
      const rest = t
        .replace(
          /^(?:add|include|there(?:'s|\s+is)\s+also|also\s+consider|what\s+about|how\s+about|another\s+(?:option|one)(?:\s+is)?|we\s+also\s+(?:have|got)|new\s+(?:option|offer|quote))\b\s*:?\s*/i,
          '',
        )
        .replace(/\?$/, '');
      const m = /^(.{2,60}?)\s*(?::|,|\s-|–|—|\(|\s+(?:at|for|costs?|with|is|has)\s)\s*(.*\S.*)$/.exec(rest);
      const name = nameOf((m?.[1] ?? rest).replace(/^(?:the|a|an)\s+/i, ''));
      const known = w.optionsIn(name);
      const respect = w.aspectsIn(name);
      if (name.length >= 2 && known.length === 0 && (m !== null || respect.length === 0))
        return {
          kind: 'add',
          name,
          offer: m === null ? { facts: [], parts: [], unread: [] } : offerOf([[{ text: m[2]!.replace(/\)$/, '') }]], rules),
        };
    }
    if (opts.length > 0 && !asks) {
      if (
        /^(?:leave\s+out|drop|skip|remove|forget(?:\s+about)?|rule\s+out|cross\s+off|take\s+out|delete|not|no\s+to|exclude|scrap)\b/i.test(
          t,
        ) ||
        /\b(?:drop|forget|leave|scrap|skip|ditch|cut|cross|rule)\s+(?:it|them|that one|those)(?:\s+(?:out|off|aside))?$/i.test(t) ||
        /\b(?:is|are)\s+(?:out|gone|off\s+the\s+(?:list|table)|no\s+longer\s+(?:an\s+option|available|possible)|taken|not\s+an\s+option)$/i.test(
          t,
        )
      )
        return { kind: 'aside', options: opts };
      if (/\b(?:put|bring|take|add)\b.*\bback\b|\bafter\s+all\b/i.test(t)) {
        const out = opts.filter((id) => c.options.find((o) => o.id === id)?.aside === true);
        if (out.length > 0) return { kind: 'back', options: out };
        if (/\bback\b/i.test(t)) return { kind: 'back', options: opts };
      }
    }
    if (opts.length === 1 && !asks) {
      const said = saidOf(t, opts[0]!, c, w, rules);
      if (said !== undefined) return said;
    }
  }
  // "what if weight did not matter?" is tried, and taken back with one tap
  const tried = /^(?:and\s+)?what\s+if\b/i.test(t) && asp.length > 0 && opts.length === 0;
  if (asks && !start && !tried) return undefined;
  // "the more references the better"
  const most =
    /\bthe\s+(more|less|fewer|bigger|smaller|longer|shorter|higher|lower|closer|earlier|later|sooner|lighter|cheaper|faster)\b(.*?)\bthe\s+better\b/i.exec(
      t,
    );
  if (most !== null && asp[0] !== undefined)
    return { kind: 'better', aspect: asp[0], better: /^(?:more|bigger|longer|higher|later|faster)$/i.test(most[1]!) ? 'more' : 'less' };
  const need = needIn(t, c);
  const about = asp[0];
  // "we'll stay at least three years" says for how long, and not how long one has to be tied in
  if (
    need.month !== undefined &&
    /\b(?:we|i)(?:'ll|\s+will|\s+want\s+to|\s+plan\s+to)?\s+(?:stay|keep|use|need|have|commit|be\s+there)\b/i.test(t) &&
    asp.length === 0
  )
    return { kind: 'need', need };
  // "200 Mbps would be enough"
  const enough = /\b(?:(?:is|are|would\s+be|will\s+be|'s)\s+(?:enough|plenty|sufficient|fine)|will\s+do|does\s+it)\b/i.test(t)
    ? measured(t)
    : undefined;
  if (enough !== undefined) {
    const fits = c.aspects.filter(
      (a) => a.kind === 'number' && a.unit !== undefined && a.better !== 'open' && inUnit(a, enough) !== undefined,
    );
    const a = fits.find((x) => asp.includes(x.id)) ?? (fits.length === 1 ? fits[0] : undefined);
    if (a !== undefined)
      return { kind: 'must', aspect: a.id, must: { op: a.better === 'more' ? 'least' : 'most', value: inUnit(a, enough)! } };
  }
  // "it does not matter how far it is"
  if (about !== undefined && NONE.test(t) && !LITTLE.test(t)) return { kind: 'counts', aspect: about, level: 0 };
  if (
    /\bonly\b.*\b(?:matters?|counts?|important)\b|\ball\s+that\s+(?:matters|counts)\b|\bnothing\s+but\b|^(?:just|only)\s+(?:the\s+)?\S+(?:\s+\S+)?$/i.test(
      t,
    ) &&
    asp.length > 0
  )
    return { kind: 'only', aspects: asp.slice(0, 3) };
  const must = LITTLE.test(t) ? undefined : mustIn(t, w, c, rules);
  if (must !== undefined) return must;
  if (
    about !== undefined &&
    !LITTLE.test(t) &&
    /\b(?:no|not a)\s+(?:longer\s+a\s+)?must\b|\bdoesn't\s+have\s+to\b|\bdon't\s+need\b|\bdo\s+not\s+need\b|\bneedn't\b/i.test(t)
  )
    return w.aspect(about).must === undefined && /\bneed(?:n't)?\b/i.test(t)
      ? { kind: 'counts', aspect: about, level: 0 }
      : { kind: 'may', aspect: about };
  if (Object.keys(need).length > 0) return { kind: 'need', need };
  // "price matters less than the distance"
  const than = /^(.+?)\s+(?:is|are|matters?|counts?)\s+(more|less)(?:\s+important)?\s+(?:to\s+\S+\s+)?than\s+(.+)$/i.exec(t);
  if (than !== null) {
    const [a, b] = [w.aspectsIn(than[1]!)[0], w.aspectsIn(than[3]!)[0]];
    if (a !== undefined && b !== undefined && a !== b)
      return { kind: 'order', more: than[2]!.toLowerCase() === 'more' ? a : b, less: than[2]!.toLowerCase() === 'more' ? b : a };
  }
  if (about !== undefined) {
    const way =
      /\b(?:more|higher|bigger|longer|larger|later)\s+is\s+(better|worse)\b|\b(?:less|lower|smaller|shorter|sooner|fewer|earlier)\s+is\s+(better|worse)\b/i.exec(
        t,
      );
    if (way !== null)
      return {
        kind: 'better',
        aspect: about,
        better:
          (way[1] ?? '') !== ''
            ? way[1]!.toLowerCase() === 'better'
              ? 'more'
              : 'less'
            : way[2]!.toLowerCase() === 'better'
              ? 'less'
              : 'more',
      };
    if (LITTLE.test(t)) return { kind: 'counts', aspect: about, level: 1 };
    if (MOST.test(t)) return { kind: 'counts', aspect: about, level: 3 };
    if (COUNTS.test(t)) return { kind: 'counts', aspect: about, level: /\bmore\b/i.test(t) ? 3 : 2 };
    if (start && /\b(?:close|near|cheap|fast|quick|soon|big|light)\w*\b/i.test(t)) return { kind: 'counts', aspect: about, level: 2 };
  }
  // "also look at how easy they are to clean"
  const too =
    start || asp.length > 0 || opts.length > 0
      ? null
      : /^(?:please\s+)?(?:also\s+)?(?:look\s+at|consider|think\s+(?:about|of)|keep\s+in\s+mind|take\s+into\s+account|bear\s+in\s+mind)\s+(?:also\s+)?(.{3,60})$/i.exec(
          t,
        );
  if (too !== null) {
    const name = nameOf(
      too[1]!
        .replace(/^how\s+(\p{L}+)\s+(?:they|it|each(?:\s+one)?|the\s+\p{L}+)\s+(?:are|is)\b/iu, '$1')
        .replace(/\b(?:too|as well)$/i, ''),
    );
    if (name.length > 2 && name.split(' ').length <= 6) return { kind: 'aspect', name, level: 2 };
  }
  // something that counts and is not here yet: "friendly people matter too"
  if (!start && (MOST.test(t) || COUNTS.test(t) || LITTLE.test(t)) && asp.length === 0 && opts.length === 0) {
    const name = nameOf(
      t.replace(
        /\b(?:matters?|counts?|(?:is|are)\s+(?:very\s+|really\s+|also\s+|quite\s+)?important|too|as well|also|most|a lot|a little|more|(?:i|we)\s+(?:also\s+)?(?:care about|want|like|prefer|look for|value)|to (?:me|us)|really|very)\b/gi,
        ' ',
      ),
    );
    if (name.length > 2 && name.split(' ').length <= 5 && !/^(?:it|that|this|what|nothing|everything)$/i.test(name))
      return { kind: 'aspect', name, level: MOST.test(t) ? 3 : LITTLE.test(t) ? 1 : 2 };
  }
  return undefined;
}
/** "The longest", "the cheapest": more of it or less. */
function wayIn(t: string, a: Aspect): 'more' | 'less' | undefined {
  // the fastest takes the least time, and has the highest speed
  if (/\b(?:fastest|quickest|best|better)\b/i.test(t)) return a.better === 'open' ? undefined : a.better;
  if (/\b(?:slowest|worst)\b/i.test(t)) return a.better === 'open' ? undefined : a.better === 'more' ? 'less' : 'more';
  if (/\b(?:longest|biggest|largest|highest|most|latest|farthest|furthest|heaviest|widest|strongest|loudest|greatest|newest)\b/i.test(t))
    return 'more';
  if (
    /\b(?:shortest|smallest|lowest|least|fewest|earliest|soonest|closest|nearest|cheapest|lightest|quietest|cheaper|closer|nearer)\b/i.test(
      t,
    )
  )
    return 'less';
  return undefined;
}
/** "In a year", "on 1 June", "next autumn": a day that is still to come. */
export function laterDay(t: string, rules: ReadRules): string | undefined {
  const m =
    /\bin\s+(?:about\s+)?(an?|one|two|three|four|six|nine|twelve|eighteen|\d{1,2})\s+(days?|weeks?|months?|years?)\b/i.exec(t) ??
    /\bnext\s+(week|month|year)\b/i.exec(t);
  const d = new Date(`${rules.today}T00:00:00Z`);
  if (m !== null) {
    const next = m.length === 2 || m[2] === undefined;
    const n = next ? 1 : /^an?$/i.test(m[1]!) ? 1 : (numberOf(m[1]!) ?? { nine: 9, eighteen: 18 }[m[1]!.toLowerCase() as 'nine'] ?? 1);
    const u = (next ? m[1]! : m[2]!).toLowerCase();
    if (u.startsWith('day')) d.setUTCDate(d.getUTCDate() + n);
    else if (u.startsWith('week')) d.setUTCDate(d.getUTCDate() + 7 * n);
    else {
      const day = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + n * (u.startsWith('year') ? 12 : 1));
      d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
    }
    return d.toISOString().slice(0, 10);
  }
  const on = dayIn(t, rules)?.v;
  if (on !== undefined && on > rules.today) return on;
  const s = stretchIn(t, { today: rules.today });
  const at = s?.from ?? s?.to;
  return at !== undefined && at > rules.today ? at : undefined;
}
/** Something said of one option: its price, whether tax is in it, or one of its respects. */
function saidOf(t: string, option: string, c: Choice, w: Words, rules: ReadRules): Change | undefined {
  const name = c.options.find((o) => o.id === option)!.name;
  let rest = t;
  for (const x of [name, ...name.split(/\s+/).filter((y) => y.length > 2)])
    rest = rest.replace(
      new RegExp(`(?<![\\p{L}\\d])(?:the\\s+)?${x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:'s)?(?![\\p{L}\\d])`, 'giu'),
      ' ',
    );
  rest = rest
    .replace(/\s+/g, ' ')
    .replace(/^[\s,:–—-]+/, '')
    .trim();
  const money = moneyIn(rest)[0];
  const { tax } = taxIn(rest);
  // "they would drop the set-up fee"
  if (
    money === undefined &&
    /\b(?:drops?|dropped|waives?|waived|no longer charges?|(?:do|does|would|will)(?:n't| not) charge|leaves? out|left out|for free|free of charge|throws? in)\b/i.test(
      rest,
    )
  ) {
    const words = new Set(keyOf(rest).split(' '));
    const parts = (c.options.find((o) => o.id === option)!.parts ?? []).filter((p) =>
      keyOf(p.label)
        .split(' ')
        .some((k) => k.length > 2 && words.has(k)),
    );
    if (parts.length === 1) return { kind: 'part', option, part: parts[0]!.id, off: true };
  }
  const asp = w.aspectsIn(rest);
  // "they would do it for 520"
  const bare =
    money === undefined
      ? /\b(?:(?:would|will|can|could|'ll|'d)\s+(?:now\s+)?(?:do|give|offer|sell)\s+(?:it|this|that|us)?\s*(?:to\s+us\s+)?(?:for\s+)?|(?:(?:came|come|went|gone|goes|is|are)\s+(?:down|up)|dropped|raised|lowered|now\s+(?:asks?|wants?|costs?))\s+(?:it\s+)?(?:to\s+|for\s+)?)(\d[\d,.]*)(?![\d,.])(?!\s*(?:%|\p{L}))/iu.exec(
          rest,
        )
      : null;
  if (bare !== null && numberOf(bare[1]!.replace(/[.,]$/, '')) !== undefined)
    return { kind: 'price', option, amount: numberOf(bare[1]!.replace(/[.,]$/, ''))! };
  // "10% off"
  const off = /(\d{1,2}(?:\.\d+)?)\s?%\s+(?:off|discount|less|cheaper)\b|\b(?:discount|reduction)\s+of\s+(\d{1,2}(?:\.\d+)?)\s?%/i.exec(
    rest,
  );
  if (off !== null) {
    const main = [...(c.options.find((o) => o.id === option)!.parts ?? [])]
      .filter((p) => p.off !== true && p.per !== 'share')
      .sort((x, y) => y.amount - x.amount)[0];
    if (main !== undefined)
      return {
        kind: 'price',
        option,
        amount: Math.round(main.amount * (100 - Number(off[1] ?? off[2]))) / 100,
        ...(main.per !== 'once' ? { per: main.per } : {}),
      };
  }
  if (money !== undefined) {
    const about = asp.map((id) => w.aspect(id)).find((a) => a.kind === 'money' && a.id !== COST);
    if (about !== undefined) return { kind: 'value', option, aspect: about.id, value: { v: money.v, said: rest, by: 'person' } };
    const per = persIn(rest)[0];
    return { kind: 'price', option, amount: money.v, ...(per !== undefined ? { per } : {}), ...(tax !== undefined ? { tax } : {}) };
  }
  if (TAX.test(rest)) {
    const out = /\b(?:not|n't|without|excl\w*|on top|extra|plus|before)\b/i.test(rest);
    return { kind: 'tax', option, tax: tax ?? (out ? 'out' : 'in') };
  }
  if (/^(?:is|was|has been)\s+(?:cancelled|sold|gone|taken)\b/i.test(rest)) return { kind: 'aside', options: [option] };
  const a = asp.map((id) => w.aspect(id)).find((x) => x.id !== COST);
  const n = measured(rest);
  const day = dayIn(rest, rules);
  const byKind =
    day !== undefined
      ? c.aspects.filter((x) => x.kind === 'date' && x.better !== 'open')
      : n !== undefined
        ? c.aspects.filter((x) => x.kind === 'number' && x.unit !== undefined && inUnit(x, n) !== undefined)
        : [];
  const hit = a !== undefined && (a.kind === 'date' ? day !== undefined : true) ? a : byKind.length === 1 ? byKind[0] : undefined;
  if (hit === undefined) return undefined;
  const put = (v: number | string | boolean): Change => ({
    kind: 'value',
    option,
    aspect: hit.id,
    value: { v, said: rest.slice(0, 160), by: 'person' },
  });
  if (hit.kind === 'date') return day === undefined ? undefined : put(day.v);
  if (hit.kind === 'number') {
    const v = n === undefined ? undefined : inUnit(hit, n);
    const plain = /(?<![\d.,])(\d+(?:[.,]\d+)?)\b/.exec(rest);
    return v !== undefined
      ? put(v)
      : plain !== null
        ? put(numberOf(plain[1]!)!)
        : /\b(?:no|none|without|hasn't|doesn't)\b/i.test(rest)
          ? put(0)
          : undefined;
  }
  if (hit.kind === 'yes') {
    const no = /\b(?:no|not|n't|without|lacks?|hasn't|doesn't|isn't|excludes?|extra|never)\b/i.test(rest);
    return put(!no);
  }
  const like = /\b(?:great|good|best|excellent|love|nice|friendly|strong|perfect|super)\b/i.test(rest)
    ? 2
    : /\b(?:ok(?:ay)?|fine|average|so-so|alright)\b/i.test(rest)
      ? 1
      : /\b(?:bad|poor|weak|awful|worst|terrible|rude)\b/i.test(rest)
        ? 0
        : undefined;
  const read = readValue(rest, rules);
  return like === undefined
    ? read === undefined
      ? undefined
      : { kind: 'value', option, aspect: hit.id, value: { said: rest.slice(0, 160), by: 'person' } }
    : { kind: 'value', option, aspect: hit.id, value: { like, said: rest.slice(0, 160), by: 'person' } };
}

const apart = (t: string): string[] =>
  t
    .split(
      /\n+|\s*;\s+|(?<=[\p{L}\d)%])[.!]\s+|(?<=\?)\s+|\s*,\s+(?=(?:and|but|we|it|i|the|a|no|not|at|under|also)\b)|\s+(?:but|while|whereas|though|although|however)\s+|\s+and\s+(?=(?:we|it|i|the|a|at least|under|must|has to|have to|needs?|no|there|also|with)\b)/iu,
    )
    .map((x) => x.trim())
    .filter((x) => x !== '');

/** All that a message says of a choice; `start` where it is the text the choice came in, of which only what counts and for how many is wanted. */
export function readChanges(text: string, c: Choice, rules: ReadRules, start = false): Heard {
  const w = new Words(c);
  const t = text.replace(/\r/g, '').trim();
  if (t === '' || t.length > 4_000) return { changes: [], missed: [] };
  // "everything counts the same"
  if (
    !start &&
    /\b(?:every\s?thing|all(?:\s+(?:of\s+(?:it|them|that)|things?))?|they\s+all)\b.{0,24}\b(?:the\s+same|equal(?:ly)?|as\s+much)\b/i.test(t)
  )
    return { changes: c.aspects.filter((a) => a.counts > 0).map((a): Change => ({ kind: 'counts', aspect: a.id, level: 2 })), missed: [] };
  if (!start) {
    const whole = t.includes('\n') ? undefined : one(t, c, w, rules, false);
    // what stands behind "because" belongs to the decision
    if (
      whole !== undefined &&
      ['take', 'undo', 'rather', 'between', 'why', 'cost', 'write', 'tell', 'turns', 'gaps', 'first', 'look', 'rename', 'add'].includes(
        whole.kind,
      )
    )
      return { changes: [whole], missed: [] };
  }
  // "light is good but not a must" is one thing said
  const parts = /\bbut\s+(?:it(?:'s|\s+is)\s+)?not\s+(?:a\s+must|needed|necessary|essential|crucial)\b/i.test(t) ? [t] : apart(t);
  const changes: Change[] = [];
  const missed: string[] = [];
  const put = (x: Change) => {
    if (x.kind === 'need') {
      const i = changes.findIndex((y) => y.kind === 'need');
      if (i >= 0) {
        changes[i] = { kind: 'need', need: { ...(changes[i] as { need: Partial<Need> }).need, ...x.need } };
        return;
      }
    }
    if (!changes.some((y) => JSON.stringify(y) === JSON.stringify(x))) changes.push(x);
  };
  for (const p of parts.slice(0, 40)) {
    const x = one(p, c, w, rules, start);
    if (x === undefined) {
      if (!start && (w.optionsIn(p).length > 0 || w.aspectsIn(p).length > 0)) missed.push(p);
      continue;
    }
    if (
      ['undo', 'first', 'turns', 'gaps', 'tell', 'why', 'cost', 'between', 'write', 'take', 'look', 'rename'].includes(x.kind) &&
      (start || changes.length > 0)
    )
      continue;
    put(x);
    // "weight and battery matter most": all that were named
    if (x.kind === 'counts' || (x.kind === 'must' && x.must.op === 'is')) {
      const more = w.aspectsIn(p).slice(1, 5);
      const joined = /\band\b|,|&|\bor\b/.test(p);
      if (joined)
        for (const id of more)
          if (x.kind === 'counts') put({ ...x, aspect: id });
          else if (w.aspect(id).kind === 'yes') put({ ...x, aspect: id });
    }
    // "for 100 people" says how many places there have to be, too
    const head = x.kind === 'need' ? x.need.head : undefined;
    const seats = c.aspects.find((a) => a.kind === 'number' && knownAs(a.name)?.id === 'seats');
    if (head !== undefined && seats !== undefined && seats.must === undefined)
      put({ kind: 'must', aspect: seats.id, must: { op: 'least', value: head } });
    if (x.kind === 'must') {
      const need = needIn(p, c);
      if (need.head !== undefined && aspectSeats(c, x.aspect)) put({ kind: 'need', need: { head: need.head } });
    }
  }
  // "only the price matters" puts the others to nothing; what else was said in the same breath holds
  return { changes, missed };
}
const aspectSeats = (c: Choice, id: string): boolean => knownAs(c.aspects.find((a) => a.id === id)?.name ?? '')?.id === 'seats';
