/** ADR 0139 — the words of a request as the columns and values of a list say them. */
import { stemsOf } from '@xo/ways';
import type { Col, List } from './list.js';
import { fold, spaced } from './values.js';

const CANON: Readonly<Record<string, string>> = Object.fromEntries(
  'email:emails mail|phone:telephone tel mobile cell whatsapp phones mobiles telephones|no:num nr|number:numbers|hour:hrs hr hours|city:cities|town:towns|qty:quantity quantities|amt:amount amounts|date:dates|name:names|price:prices|postcode:zip zipcode postal|address:addresses|cost:costs|day:days|company:companies|country:countries|dept:department departments|taken:took|salary:salaries wage wages|id:ids'
    .split('|')
    .flatMap((x) => {
      const [to, from] = x.split(':') as [string, string];
      return [to, ...from.split(' ')].map((f) => [f, to] as const);
    }),
);
export const FIRST_HEAD = /^(?:first|given|fore)[\s_-]*(?:names?)?$/i;
export const LAST_HEAD = /^(?:last|family|sur)[\s_-]*(?:names?)?$/i;
export interface Tok {
  readonly raw: string;
  readonly w: string;
  readonly from: number;
  readonly to: number;
}
const stem1 = (w: string): string => CANON[w] ?? stemsOf(w)[0] ?? w;
export const tokensOf = (s: string): Tok[] =>
  [
    ...s
      .toLowerCase()
      .replace(/e-mail/g, 'email ')
      .matchAll(/[\p{L}\p{N}]+(?:'s\b)?/gu),
  ].map((m) => {
    const raw = m[0].replace(/'s$/, '');
    return { raw, w: stem1(raw), from: m.index, to: m.index + m[0].length };
  });
const EMPTY_WORDS = new Set('the a an of in on for to per is are and or'.split(' '));
export const headTokens = (h: string): string[] => {
  const t = tokensOf(h.replace(/\(.*?\)|[£$€₹%]/g, ' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')).map((x) => x.w);
  const own = t.filter((w) => !EMPTY_WORDS.has(w));
  return own.length > 0 ? own : t;
};

export type Mention =
  /** A column, or all of one kind: "the dates". */
  | { readonly k: 'c'; readonly columns: readonly string[] }
  /** What the rows are, by a heading in the plural: "players", "orders". */
  | { readonly k: 'p'; readonly columns: readonly string[] }
  /** Values of a column; `no`: none of them. */
  | { readonly k: 'v'; readonly column: string; readonly values: readonly string[]; readonly no?: true; readonly said?: true }
  /** Filled in, or not: "returned", "not finished". */
  | { readonly k: 'f'; readonly column: string; readonly no?: true }
  | { readonly k: 'n'; readonly n: number; readonly money?: true; readonly pct?: true }
  | { readonly k: 'd'; readonly y?: number; readonly m?: number; readonly day?: number }
  | { readonly k: 'q'; readonly text: string }
  | { readonly k: 't' };
export interface Abstract {
  /** The sentence in small letters, each mention as ⟨c0⟩, ⟨v1⟩, ⟨n2⟩ … */
  readonly s: string;
  readonly m: readonly Mention[];
  /** What was said there. */
  readonly raw: readonly string[];
}

const MONTHS =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const monthNo = (w: string): number => 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(w.toLowerCase().slice(0, 3));
const NUMBERS: Readonly<Record<string, number>> = {
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  fifty: 50,
  hundred: 100,
};
const THINGS = /^(?:rows?|lines?|records?|entry|entries|people|persons?|everyone|everybody|anyone|anybody|ones|items?|things?)$/;
const ALWAYS_COLUMN =
  /^(?:names?|emails?|mails?|phones?|numbers?|address(?:es)?|dates?|prices?|amounts?|costs?|hours|days|notes?|comments?|remarks?|status|total|totals|surnames?|telephones?|mobiles?)$/;
const YES = /^(?:yes|y|x|true|✓|✔|1|done|ja|si|oui)$/i;
const NO = /^(?:no|n|false|0|-|nein|non)$/i;

const saidKnown = new WeakMap<List['rows'], Map<number, string[]>>();
const said = (l: List, k: number): string[] => {
  const of = saidKnown.get(l.rows) ?? new Map<number, string[]>();
  saidKnown.set(l.rows, of);
  const have = of.get(k);
  if (have !== undefined) return have;
  const out = [
    ...new Set(
      l.rows
        .filter((r) => r.no === undefined)
        .map((r) => spaced(r.cells[k] ?? ''))
        .filter((v) => v !== ''),
    ),
  ];
  of.set(k, out);
  return out;
};
/** Columns that say yes or no, with the ways they say yes. */
export function yesOf(l: List, c: Col): readonly string[] | undefined {
  if (c.is !== 'words' && c.is !== 'text' && c.is !== 'id') return undefined;
  const vs = said(l, c.k);
  const yes = vs.filter((v) => YES.test(v));
  // "Y", "N" and now and then "Deposit" still says yes or no
  const other = vs.filter((v) => !YES.test(v) && !NO.test(v));
  if (vs.length > 8 || yes.length === 0 || other.length > (vs.some((v) => NO.test(v)) ? 2 : 0)) return undefined;
  return yes;
}
const KIND: readonly (readonly [RegExp, Col['is']])[] = [
  [/^email$/, 'email'],
  [/^phone$/, 'phone'],
  [/^date$/, 'day'],
  [/^name$/, 'person'],
  [/^(?:price|amt|money|cost)$/, 'amount'],
];

/** A sentence with every column, value, number and day in it found first, so that what is left are the words of asking. */
export function abstract(p: string, l: List, cols: readonly Col[]): Abstract {
  const toks = tokensOf(p);
  const spans: { from: number; to: number; m: Mention }[] = [];
  /** "Order by", "60 days": words of asking and of measure, whatever a heading says. */
  const asks = (i: number) =>
    (toks[i]!.raw === 'leave' && /^(?:out|off|only|just)$/.test(toks[i + 1]?.raw ?? '')) ||
    (/^(?:order|sort|group|split)$/.test(toks[i]!.raw) && toks[i + 1]?.raw === 'by') ||
    (/^(?:day|week|month|year)s?$/.test(toks[i]!.raw) &&
      (/^\d+$/.test(toks[i - 1]?.raw ?? '') || NUMBERS[toks[i - 1]?.raw ?? ''] !== undefined));
  const free = (a: number, b: number) => !spans.some((x) => a < x.to && b > x.from);
  const put = (from: number, to: number, m: Mention) => {
    if (free(from, to)) spans.push({ from, to, m });
  };
  const listStems = new Set(
    stemsOf(l.name).filter((w) => w.length > 2 && !/^(?:\d+|lists?|files?|sheets?|tables?|data|copy|export)$/.test(w)),
  );

  for (const m of p.matchAll(/["“]([^"”]{1,80})["”]|(?<![\p{L}\p{N}])['‘]([^'’]{1,80})['’](?![\p{L}\p{N}])/gu))
    put(m.index, m.index + m[0].length, { k: 'q', text: (m[1] ?? m[2])!.trim() });

  // headings and values, the longest first: "Under 12" of a team is no number, "Fee due" is no day
  const things: {
    readonly t: readonly string[];
    readonly raw: boolean;
    readonly flag?: boolean;
    readonly make: (i: number, end: number) => { m: Mention; extra?: number } | undefined;
  }[] = [];
  const flags = new Map(
    cols.flatMap((c) => {
      const y = yesOf(l, c);
      return y === undefined ? [] : [[c.name, y] as const];
    }),
  );
  const before = (i: number) => p.slice(0, toks[i]!.from).toLowerCase();
  const nextIsThing = (i: number) => {
    const n = toks[i + 1];
    return (
      n !== undefined &&
      (THINGS.test(n.raw) || listStems.has(n.w) || (/s$/.test(n.raw) && cols.some((c) => headTokens(c.name).includes(n.w))))
    );
  };
  /** Said of the rows, "paid orders", "has not paid", and not the name of a column: "the paid column". */
  const state = (i: number, last: number): 'yes' | 'no' | undefined => {
    if (/^\s*(?:column|field|heading|status)\b/i.test(p.slice(toks[last]!.to))) return undefined;
    const b = before(i);
    if (
      /(?:\bnot|n't|\bnever|\bwithout|\bno|\byet\s+to\s+be|\bstill\s+to\s+be)\s+(?:been\s+|be\s+|have\s+|got\s+|yet\s+|an?\s+|any\s+|their\s+)*$/.test(
        b,
      )
    )
      return 'no';
    if (nextIsThing(last) && !/\b(?:rename|sort|order|by|and|,)\s*$/.test(b)) return 'yes';
    if (
      /\b(?:is|are|was|were|been|has|have|had|got|with|who|that|already|only|all|the)\s+(?:been\s+|already\s+|an?\s+|their\s+)*$/.test(b) &&
      /\b(?:who|that|which|is|are|been|has|have|with|already|everyone|anyone)\b/.test(b)
    )
      return 'yes';
    return undefined;
  };
  for (const c of cols) {
    const t = headTokens(c.name);
    const twin = cols.some((x) => x !== c && !flags.has(x.name) && headTokens(x.name).join(' ') === t.join(' '));
    const make = (i: number, lastTok: number) => {
      const flag = flags.get(c.name);
      const st =
        flag !== undefined || (c.is === 'day' && /(?:ed|en|id|ut)$/i.test(t[0]! + (/ed\b/i.test(c.name) ? 'ed' : '')))
          ? state(i, lastTok)
          : undefined;
      // "Paid?" beside "Paid (EUR)": the one that says yes or no where it is said of somebody, the other everywhere else
      if (flag !== undefined && twin && st === undefined) return undefined;
      const after = p.slice(toks[lastTok]!.to);
      if (flag !== undefined && st !== undefined)
        return { m: { k: 'v' as const, column: c.name, values: flag, ...(st === 'no' ? { no: true as const, said: true as const } : {}) } };
      if (c.is === 'day' && st !== undefined && !/^\s*(?:in|on|after|before|since|between|during|by|from|until|to)\b/i.test(after))
        return { m: { k: 'f' as const, column: c.name, ...(st === 'no' ? { no: true as const } : {}) } };
      // "team names" are what the teams are called; "due date" is Due
      const n = toks[lastTok + 1];
      const extra =
        n !== undefined &&
        /^(?:name|date|day|number|no|amt|column|field|value)$/.test(n.w) &&
        n.from - toks[lastTok]!.to <= 1 &&
        !cols.some((x) => headTokens(x.name).join(' ') === `${t.join(' ')} ${n.w}`)
          ? 1
          : 0;
      const rawLast = toks[lastTok]!.raw;
      const plural =
        /s$/.test(rawLast) &&
        !/ss$/.test(rawLast) &&
        !ALWAYS_COLUMN.test(rawLast) &&
        extra === 0 &&
        (c.is === 'id' || c.is === 'person' || c.is === 'text');
      const isList = listStems.has(toks[lastTok]!.w) && /s$/.test(rawLast) && !tokensOf(c.name).some((y) => y.raw === rawLast);
      return { m: isList ? { k: 't' as const } : { k: plural ? ('p' as const) : ('c' as const), columns: [c.name] }, extra };
    };
    things.push({ t, raw: false, flag: flags.has(c.name), make });
    // "who took the order" is Taken by
    if (/\bby\s*$/i.test(c.name) && t.length > 0) things.push({ t: [stem1('who'), ...t.filter((w) => w !== 'by')], raw: false, make });
    // "Member number" for "Member no.", "Contact" for "Contact person"
    if (t.length > 1 && (t[t.length - 1] === 'no' || t[t.length - 1] === 'number'))
      things.push({ t: [...t.slice(0, -1), t[t.length - 1] === 'no' ? 'number' : 'no'], raw: false, make });
  }
  const values: { t: string[]; v: string; column: string }[] = [];
  for (const c of cols) {
    if (c.is !== 'words' && !(c.is === 'text' && c.distinct <= 30)) continue;
    for (const v of said(l, c.k).slice(0, 120)) {
      const t = fold(v)
        .split(' ')
        .filter((w) => w !== '');
      if (flags.has(c.name) && (YES.test(v) || NO.test(v))) continue;
      if (t.length > 0 && t.length <= 6 && /\p{L}/u.test(v)) values.push({ t, v, column: c.name });
    }
  }
  const order = [
    ...things.map((x) => ({ n: x.t.length, x, v: undefined as undefined | (typeof values)[number] })),
    ...values.map((v) => ({ n: v.t.length + (v.t.length > 1 ? 0.5 : -0.5), x: undefined, v })),
  ].sort((a, b) => b.n - a.n || Number(b.x?.flag ?? false) - Number(a.x?.flag ?? false));
  const single = order.filter((o) => o.n < 1);
  /** Where these words end, said one after the other with nothing but "of", "the" or "in" between them. */
  const matchAt = (i: number, t: readonly string[], same: (tok: Tok, w: string, last: boolean) => boolean): number => {
    let j = i;
    for (const [k, w] of t.entries()) {
      while (k > 0 && j < toks.length && EMPTY_WORDS.has(toks[j]!.raw) && !same(toks[j]!, w, k === t.length - 1)) j++;
      if (j >= toks.length || !same(toks[j]!, w, k === t.length - 1)) return -1;
      j++;
    }
    return j - 1;
  };
  const pass = (list: typeof order, loose: boolean) => {
    for (const o of list) {
      for (let i = 0; i < toks.length; i++) {
        if (o.x !== undefined) {
          const end = matchAt(i, o.x.t, (tok, w) => tok.w === w);
          if (end < 0 || !free(toks[i]!.from, toks[end]!.to)) continue;
          if (
            /^(?:each|every)$/.test(toks[i]!.raw) &&
            i === end &&
            /^\s+[\p{L}]/u.test(p.slice(toks[i]!.to)) &&
            !/^\s+(?:for|on|by|x|times|column)\b/i.test(p.slice(toks[i]!.to))
          )
            continue;
          // "order by date" asks, and is no column called Order
          if (i === end && asks(i)) continue;
          const r = o.x.make(i, end);
          if (r === undefined) continue;
          put(toks[i]!.from, toks[Math.min(toks.length - 1, end + (r.extra ?? 0))]!.to, r.m);
        } else {
          const v = o.v!;
          const end = matchAt(
            i,
            v.t,
            (tok, w, last) =>
              tok.raw === w || (loose && last && (tok.raw === `${w}s` || tok.raw === `${w}es` || (w.length > 3 && `${tok.raw}s` === w))),
          );
          if (end < 0) continue;
          const [from, to] = [toks[i]!.from, toks[end]!.to];
          if (!free(from, to)) continue;
          // "UK", "NO": two letters are a value only as they are written there
          if (v.t.length === 1 && v.t[0]!.length < 3 && p.slice(from, to) !== v.v) continue;
          if (THINGS.test(p.slice(from, to))) continue;
          // "high priority": a word of asking is a value beside the name of its column
          const beside = [toks[i - 1]?.w, toks[end + 1]?.w].some((w) => w !== undefined && headTokens(v.column).includes(w));
          if (v.t.length === 1 && ASKING_ONLY.has(v.t[0]!) && p.slice(from, to) !== v.v && !beside) continue;
          put(from, to, { k: 'v', column: v.column, values: [v.v] });
        }
      }
    }
  };
  // a word as the list has it, before one that only differs by an "s"
  const run = (list: typeof order) => {
    pass(list, false);
    pass(list, true);
  };
  run(order.filter((o) => o.n > 1));
  // two or three words that only one heading has together: "the new January price" is Price from January
  for (const size of [3, 2])
    for (let i = 0; i + size <= toks.length; i++) {
      const w = toks.slice(i, i + size);
      if (!free(w[0]!.from, w[size - 1]!.to) || w.some((t) => EMPTY_WORDS.has(t.raw) || THINGS.test(t.raw))) continue;
      if (/[,;.:=×*+/]/.test(p.slice(w[0]!.from, w[size - 1]!.to)) || new Set(w.map((t) => t.w)).size < size) continue;
      const hits = cols.filter((c) => {
        const h = headTokens(c.name);
        return w.every((t) => h.includes(t.w));
      });
      if (hits.length === 1) put(w[0]!.from, w[size - 1]!.to, { k: 'c', columns: [hits[0]!.name] });
    }

  // days and months
  for (const m of p.matchAll(
    new RegExp(
      `\\b(?:(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTHS})\\b\\.?(?:,?\\s+(\\d{4}))?|(${MONTHS})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?)`,
      'gi',
    ),
  )) {
    const [d, mo, y] = m[1] !== undefined ? [m[1], m[2]!, m[3]] : [m[5]!, m[4]!, m[6]];
    put(m.index, m.index + m[0].length, { k: 'd', day: Number(d), m: monthNo(mo), ...(y !== undefined ? { y: Number(y) } : {}) });
  }
  for (const m of p.matchAll(new RegExp(`\\b(${MONTHS})\\b\\.?(?:\\s+(\\d{4}))?`, 'gi'))) {
    // "may" and "march" are also words
    if (
      /^(?:may|march|mar)$/i.test(m[1]!) &&
      !/^[A-Z]/.test(m[1]!) &&
      !/\b(?:in|of|for|since|after|before|during|from|until|to|by|and|or)\s+$/i.test(p.slice(0, m.index)) &&
      !new RegExp(`^\\s*(?:and|or|to|until|-)\\s*(?:${MONTHS})\\b|^\\s+(?:only|ones|rows)\\b`, 'i').test(p.slice(m.index + m[0].length))
    )
      continue;
    put(m.index, m.index + m[0].length, { k: 'd', m: monthNo(m[1]!), ...(m[2] !== undefined ? { y: Number(m[2]) } : {}) });
  }
  for (const m of p.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g))
    put(
      m.index,
      m.index + m[0].length,
      m[1] !== undefined ? { k: 'd', y: +m[1], m: +m[2]! - 1, day: +m[3]! } : { k: 'd', y: +m[6]!, m: +m[5]! - 1, day: +m[4]! },
    );
  for (const m of p.matchAll(/\b(in|since|after|before|during|of|for|from|until)\s+((?:19|20)\d\d)\b/gi))
    put(m.index + m[0].length - 4, m.index + m[0].length, { k: 'd', y: Number(m[2]) });
  // numbers
  for (const m of p.matchAll(/([£$€₹]\s?)?(?<![\p{L}\d.,/-])(\d[\d,]*(?:\.\d+)?)\s*(k\b|%|per\s?cent\b)?/giu)) {
    const n = Number(m[2]!.replace(/,(?=\d{3})/g, '').replace(/,/g, '')) * (m[3]?.toLowerCase() === 'k' ? 1000 : 1);
    if (Number.isFinite(n))
      put(m.index, m.index + m[0].trimEnd().length, {
        k: 'n',
        n,
        ...(m[1] !== undefined ? { money: true as const } : {}),
        ...(m[3] !== undefined && m[3].toLowerCase() !== 'k' ? { pct: true as const } : {}),
      });
  }
  for (const t of toks) if (NUMBERS[t.raw] !== undefined) put(t.from, t.to, { k: 'n', n: NUMBERS[t.raw]! });

  run(order.filter((o) => o.n === 1));
  // "unpaid": the column that says paid, and does not
  for (const [i, t] of toks.entries()) {
    if (!/^un\p{L}{3,}/u.test(t.raw) || !free(t.from, t.to)) continue;
    const w = stem1(t.raw.slice(2));
    const c = cols.find((x) => headTokens(x.name).includes(w) && (flags.has(x.name) || x.is === 'day'));
    if (c === undefined) continue;
    const y = flags.get(c.name);
    put(t.from, t.to, y !== undefined ? { k: 'v', column: c.name, values: y, no: true } : { k: 'f', column: c.name, no: true });
    void i;
  }
  // "name", where a list has first and last names apart
  const halves = [cols.find((c) => FIRST_HEAD.test(c.name)), cols.find((c) => LAST_HEAD.test(c.name))];
  if (halves[0] !== undefined && halves[1] !== undefined && !cols.some((c) => /^(?:full\s+)?names?$/i.test(c.name)))
    for (const [i, t] of toks.entries())
      if (free(t.from, t.to) && /^names?$/.test(t.raw) && !/^(?:first|last|given|family|sur|user|file)$/.test(toks[i - 1]?.raw ?? ''))
        put(t.from, t.to, { k: 'c', columns: [halves[0].name, halves[1].name] });
  // a part of a heading, where only one has it
  for (const [i, t] of toks.entries()) {
    if (
      !free(t.from, t.to) ||
      asks(i) ||
      (t.w.length < 3 && t.w !== 'id') ||
      ASKING_ONLY.has(t.raw) ||
      (listStems.has(t.w) && /s$/.test(t.raw))
    )
      continue;
    const part = (like: (h: string) => boolean, loose = false) =>
      cols.filter((c) => {
        const h = headTokens(c.name);
        return (h.length > 1 || loose) && h.some(like);
      });
    // "collection date" is Collect on
    let hits = part((h) => h === t.w);
    if (hits.length === 0 && t.w.length > 5) hits = part((h) => h.length > 4 && (t.w.startsWith(h) || h.startsWith(t.w)), true);
    if (hits.length === 0) continue;
    const kind = KIND.find(([re]) => re.test(t.w))?.[1];
    const same = hits.filter((c) => c.is === kind);
    if (hits.length > 1 && same.length === 0 && kind !== undefined) continue;
    const pick =
      hits.length === 1 ? hits : same.length > 0 ? same : [hits.sort((a, b) => headTokens(a.name).length - headTokens(b.name).length)[0]!];
    const flag = pick.length === 1 ? flags.get(pick[0]!.name) : undefined;
    const st = flag !== undefined ? state(i, i) : undefined;
    if (flag !== undefined && st !== undefined) {
      put(t.from, t.to, {
        k: 'v',
        column: pick[0]!.name,
        values: flag,
        ...(st === 'no' ? { no: true as const, said: true as const } : {}),
      });
      continue;
    }
    const one = pick.length === 1 ? pick[0]! : undefined;
    const plural =
      one !== undefined && /s$/.test(t.raw) && !ALWAYS_COLUMN.test(t.raw) && (one.is === 'id' || one.is === 'person' || one.is === 'text');
    const n = toks[i + 1];
    const extra =
      n !== undefined && /^(?:name|date|number|no|column|field|value)$/.test(n.w) && n.from - t.to <= 1 && free(n.from, n.to) ? n.to : t.to;
    put(t.from, extra, { k: plural ? 'p' : 'c', columns: pick.map((c) => c.name) });
  }
  run(single);
  // "per person", "for each customer": the column of who it is
  const people = cols.filter((c) => c.is === 'person');
  for (const [i, t] of toks.entries())
    if (
      free(t.from, t.to) &&
      people.length === 1 &&
      /^(?:person|people|customer|client|member|employee|guest|player|student|pupil|patient|staff|user|contact|name)$/.test(t.raw) &&
      /^(?:per|each|every|by)$/.test(toks[i - 1]?.raw ?? '')
    )
      put(t.from, t.to, { k: 'c', columns: [people[0]!.name] });
  for (const t of toks) {
    if (!free(t.from, t.to)) continue;
    const kind = KIND.find(([re]) => re.test(t.w))?.[1];
    const hits = kind === undefined ? [] : cols.filter((c) => c.is === kind);
    if (hits.length > 0 && !(kind === 'amount' && hits.length > 1 && !/s$/.test(t.raw)))
      put(t.from, t.to, { k: 'c', columns: hits.map((c) => c.name) });
    else if ((listStems.has(t.w) || THINGS.test(t.raw)) && !asks(toks.indexOf(t))) put(t.from, t.to, { k: 't' });
  }

  // several values of one column, with "or", "and", "/" or a comma between them, are any of them
  const sorted = spans.sort((a, b) => a.from - b.from);
  const merged: typeof spans = [];
  for (const x of sorted) {
    const last = merged[merged.length - 1];
    if (
      last !== undefined &&
      last.m.k === 'v' &&
      x.m.k === 'v' &&
      last.m.column === x.m.column &&
      last.m.no === undefined &&
      x.m.no === undefined &&
      /^\s*(?:,|or|and|\/|&|,\s*or|,\s*and|or\s+the|and\s+the)?\s*$/i.test(p.slice(last.to, x.from))
    ) {
      last.m = { ...last.m, values: [...new Set([...last.m.values, ...x.m.values])] };
      last.to = x.to;
    } else merged.push({ ...x });
  }
  let s = '';
  let at = 0;
  const m: Mention[] = [];
  const raw: string[] = [];
  for (const x of merged) {
    s += p.slice(at, x.from).toLowerCase();
    s += `⟨${x.m.k}${m.length}⟩`;
    m.push(x.m);
    raw.push(p.slice(x.from, x.to));
    at = x.to;
  }
  s += p.slice(at).toLowerCase();
  return {
    s: s
      .replace(/⟩(?:'s|s)(?=\s|$|,)/g, '⟩')
      .replace(/\s+/g, ' ')
      .trim(),
    m,
    raw,
  };
}
/** Words that ask and are no value, whatever a list may say. */
const ASKING_ONLY = new Set(
  'all any new old top last first next each every one two both same other only just the and for not sort order list show find keep move add put set make take open total sum average count number high low full empty blank missing right left before after end start front back sheet table file column row name date day'.split(
    ' ',
  ),
);

const at = (words: readonly string[], re: RegExp) => words.findIndex((w) => re.test(w));
/** The list a phrase means: "the second one", "the old file", or by the words of its name. */
export function listIn(phrase: string, lists: readonly List[]): number | undefined {
  const t = fold(phrase);
  const words = t.split(' ');
  const own = lists.map((l) =>
    stemsOf(l.name).filter((w) => (w.length > 2 || /^\d+$/.test(w)) && !/^(?:list|file|sheet|csv|xlsx|copy|export|data|new|old)$/.test(w)),
  );
  const spoken = stemsOf(t);
  const hits = own
    .map((o, i) => ({ i, n: o.filter((w) => spoken.includes(w) && !own.some((p, j) => j !== i && p.includes(w))).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  if (hits.length > 0 && (hits.length === 1 || hits[0]!.n > hits[1]!.n)) return hits[0]!.i;
  if (/\bfile\s*[12]\b/.test(t)) return /\bfile\s*2\b/.test(t) ? 1 : 0;
  const [older, newer] = inTime(lists);
  if (at(words, /^(?:old|older|previous|earlier|past)$/) >= 0) return older;
  if (at(words, /^(?:new|newer|latest|current)$/) >= 0) return newer;
  if (at(words, /^(?:first|1st)$/) >= 0) return 0;
  if (at(words, /^(?:second|2nd|other)$/) >= 0) return 1;
  if (at(words, /^(?:third|3rd)$/) >= 0) return lists.length > 2 ? 2 : undefined;
  return undefined;
}
/** Which of two lists came first: by the year, the month or the word in their names, or as they were given. */
export function inTime(lists: readonly List[]): readonly [number, number] {
  const when = lists.slice(0, 2).map((l) => {
    const y = /(?:19|20)\d\d/.exec(l.name)?.[0];
    const m = new RegExp(`\\b(${MONTHS})\\b`, 'i').exec(l.name)?.[1];
    const w = /\b(?:old|previous|before|last)\b/i.test(l.name) ? -1 : /\b(?:new|current|latest|updated|now)\b/i.test(l.name) ? 1 : 0;
    const n = /\b(\d{1,3})\b(?!.*\d)/.exec(l.name)?.[1];
    return {
      y: y === undefined ? undefined : Number(y),
      m: m === undefined ? undefined : monthNo(m),
      w,
      n: y === undefined && n !== undefined ? Number(n) : undefined,
    };
  });
  const [a, b] = [when[0]!, when[1]!];
  const now = new Date().getUTCFullYear();
  const back = (x: typeof a, z: typeof a): boolean =>
    x.w !== z.w
      ? x.w > z.w
      : (x.y ?? now) !== (z.y ?? now)
        ? (x.y ?? now) > (z.y ?? now)
        : x.m !== undefined && z.m !== undefined && x.m !== z.m
          ? x.m > z.m
          : x.n !== undefined && z.n !== undefined && x.n > z.n;
  return back(a, b) ? [1, 0] : [0, 1];
}
