/**
 * ADR 0161 — what is said about a sum that stands there: another number, one more cost, something left out, how it comes out the other way round. What is
 * understood changes that and nothing else; what is not is given back in its own words.
 */
import { askedIn } from './ask.js';
import { PERSON, SPENT, TAX } from './lexicon/words.js';
import {
  allOf,
  lineOf,
  ln,
  minus,
  more,
  less,
  plus,
  q,
  quantityOf,
  times,
  type Expr,
  type Goal,
  type Line,
  type Quantity,
  type Sum,
  LIMITS,
} from './model.js';
import { CALENDAR, measureOf, stem, termsIn, type Term } from './terms.js';
import { clean, valueOf, worked } from './work.js';

export type Change =
  | { readonly kind: 'set'; readonly id: string; readonly value: number }
  | { readonly kind: 'add'; readonly name: string; readonly value: number; readonly each?: true; readonly said?: string }
  /** So many percent on top of it all, or off. */
  | { readonly kind: 'percent'; readonly name: string; readonly value: number; readonly off?: true; readonly said?: string }
  | { readonly kind: 'off'; readonly id: string }
  | { readonly kind: 'on'; readonly id: string }
  /** What the goal comes to: £500 left over. */
  | { readonly kind: 'goal'; readonly value: number }
  /** This one is to be found, and the one that was found is what it is given as, or stays as it came out. */
  | { readonly kind: 'turn'; readonly id: string; readonly given?: number; readonly value?: number }
  /** Back to being worked out from the front. */
  | { readonly kind: 'plain' }
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'keep'; readonly name?: string }
  | { readonly kind: 'undo' }
  | { readonly kind: 'most' }
  | { readonly kind: 'why' };
export interface Heard {
  readonly changes: readonly Change[];
  readonly missed: readonly string[];
}

const words = (s: string): readonly string[] =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%²]+/gu, ' ')
    .split(' ')
    .filter(
      (w) =>
        w.length > 1 &&
        !/^(?:the|per|for|of|an|and|what|you|to|it|one|on|in|at|is|are|be|our|my|we|if|with|cost|price|costs|each|number|amount|how|many|much)$/.test(
          w,
        ),
    )
    .map(stem);
/** The quantities a piece of text names, the one that is named most plainly first. */
export function namedIn(text: string, s: Sum): readonly string[] {
  const low = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}%²]+/gu, ' ')} `;
  const own = new Set(words(text));
  const wants = { price: /\b(?:price|charge|ticket|sell|fee)\b/i.test(text), cost: /\b(?:costs?|costs us)\b/i.test(text) };
  return s.quantities
    .map((x) => {
      const name = x.name.toLowerCase();
      if (low.includes(` ${name} `)) return { id: x.id, n: 20 + name.length };
      const hint = x.hint === undefined ? 0 : words(x.hint).filter((w) => own.has(w) && !/^(?:how|have|has|sell|for)$/.test(w)).length;
      const mine = [
        ...new Set([
          ...words(x.name),
          ...(x.unit !== undefined ? words(x.unit) : []),
          ...(x.per !== undefined && x.per !== 'each' && !(x.per in CALENDAR) ? words(x.per) : []),
        ]),
      ];
      const hits = mine.filter((w) => own.has(w)).length;
      const kind =
        (/^price/i.test(x.name) && wants.price ? (/\bprices?\b/i.test(text) ? 3 : 1.5) : 0) +
        (/^cost/i.test(x.name) && wants.cost ? 1.5 : 0) +
        (/^(?:tax|on top)/i.test(x.name) && TAX.test(text) ? 5 : 0) +
        (/^discount/i.test(x.name) && /\b(?:discount|off)\b/i.test(text) ? 5 : 0) +
        (/margin|keep/i.test(x.name) && /\b(?:margin|keep)\b/i.test(text) ? 5 : 0);
      return {
        id: x.id,
        n:
          hint * 2.5 +
          hits * 4 -
          (mine.length - hits) * 0.5 +
          kind +
          (hits > 0 && x.unit !== undefined && words(x.unit).some((w) => own.has(w)) ? 0.5 : 0),
      };
    })
    .filter((x) => x.n >= 1.4)
    .sort((a, b) => b.n - a.n)
    .map((x) => x.id);
}
/** The quantity a number is meant for: one that is named, or the only one of its kind that is counted like it. */
function meant(x: Term, clause: string, s: Sum, front = ''): string | undefined {
  // "travel 45" is as good as "travel £45"
  const bare = x.kind === 'number' && x.noun === undefined;
  const fits = (y: Quantity): boolean => y.kind === x.kind || (bare && y.kind === 'money');
  const first = namedIn(front, s)
    .map((id) => quantityOf(s, id)!)
    .filter(fits);
  const named =
    first.length > 0
      ? first
      : namedIn(clause, s)
          .map((id) => quantityOf(s, id)!)
          .filter(fits);
  // "and if we went to £3.60?"
  if (x.kind === 'money' && /\bto\s*$/i.test(x.before) && first.length === 0) {
    const now = s.quantities.find((y) => /^(?:price|cost) now$/i.test(y.name));
    if (now !== undefined) return now.id;
    // "ingredients go up to £3.40", where one cost for each of them is all there is
    const each = s.quantities.filter((y) => y.kind === 'money' && /^cost (?:of one|per)\b/i.test(y.name));
    if (each.length === 1 && SPENT.test(front) && /\b(?:up|down)\s+to\s*$/i.test(x.before)) return each[0]!.id;
  }
  // "the rate goes up to £60", "we cut spending to £2,000"
  if (x.kind === 'money' && first.length === 0) {
    const by = /\brate\b/i.test(front)
      ? s.quantities.filter((y) => y.kind === 'money' && y.per !== undefined)
      : /\b(?:spend|spending|outgoings|costs)\b/i.test(front)
        ? s.quantities.filter((y) => y.name === 'Goes out')
        : [];
    if (by.length === 1) return by[0]!.id;
  }
  // "if we sell 40"
  if (
    (bare && named.length === 0 && /\b(?:sell|sold|come|comes|came|buy|make|have|get|with)\s*$/i.test(x.before)) ||
    (bare && named.length === 0 && /^\s*(?:come|came|turn up|show up|sign up|attend|are coming|book|join|buy|are sold)\b/i.test(x.after))
  ) {
    const n = s.free !== undefined && quantityOf(s, s.free)?.kind === 'number' ? s.free : s.quantities.find((y) => y.whole === true)?.id;
    if (n !== undefined) return n;
  }
  // "charge £40"
  if (x.kind === 'money' && named.length === 0 && /\b(?:charge|ask|sell (?:it|them) (?:for|at))\s*$/i.test(x.before)) {
    const p = s.quantities.filter((y) => /^price per\b/i.test(y.name));
    if (p.length === 1) return p[0]!.id;
  }
  // "£18 a ticket" is the price of a ticket, "120 tickets" how many
  const per = x.per === undefined || x.per === '?' ? undefined : x.per;
  if (per !== undefined) {
    const y = s.quantities.filter(fits).find((z) => z.per !== undefined && stem(z.per) === per);
    if (y !== undefined && (named.length === 0 || named.includes(y))) return y.id;
    // "6 rooms at £60", where it is called "Price per room"
    const z = s.quantities.filter(fits).filter((w) => words(w.name).includes(per));
    if (z.length === 1) return z[0]!.id;
  }
  if (x.kind === 'number' && x.noun !== undefined) {
    const y = s.quantities
      .filter(fits)
      .filter((z) => z.unit !== undefined && stem(z.unit.split(' ').at(-1)!) === stem((x.thing ?? '').split(' ').at(-1)!));
    if (y.length === 1) return y[0]!.id;
    if (y.length > 1) return named.find((z) => y.includes(z))?.id;
  }
  if (named.length > 0) return named[0]!.id;
  if (per !== undefined || (x.kind === 'number' && x.noun !== undefined && x.noun !== 'person')) return undefined;
  const all = s.quantities.filter((z) => fits(z) && z.off !== true);
  return all.length === 1 ? all[0]!.id : undefined;
}
const LEFT = /\b(?:left(?: over)?|profit|over|surplus|to keep|for (?:us|me|myself)|clear)\b/i;
const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

function one(text: string, s: Sum, rules: { readonly currency?: string }): readonly Change[] | undefined {
  const t = text
    .trim()
    .replace(/^(?:(?:ok(?:ay)?|and|so|now|then|please|but|actually)[,\s]+|no,\s+)+/i, '')
    .replace(/[.!\s]+$/, '');
  if (t === '') return [];
  if (/^(?:undo|take (?:that|it) back|(?:go )?back|as it was|never ?mind)\b/i.test(t) && t.length < 40) return [{ kind: 'undo' }];
  if (
    /\b(?:what|which)\b.*\b(?:moves?|matters?|changes?|counts?|makes)\b.*\b(?:most|biggest|difference)\b|\bbiggest (?:lever|difference|effect)\b|\bwhere (?:can|should) (?:i|we) (?:save|start)\b/i.test(
      t,
    )
  )
    return [{ kind: 'most' }];
  if (
    /^(?:why|how (?:did|do) you (?:get|work)|show (?:me )?(?:the |how )|how is (?:that|it) worked out|explain)\b/i.test(t) &&
    !/\d/.test(t)
  )
    return [{ kind: 'why' }];
  const called = /^(?:call|name|rename)\s+(?:it|this|the (?:sum|calculation|calculator))\s+(?:to\s+)?["“']?(.{2,60}?)["”']?$/i.exec(t);
  if (called !== null) return [{ kind: 'name', name: called[1]! }];
  const kept =
    /^(?:keep|save|store|remember)\s+(?:it|this|that|the (?:sum|calculation|calculator))(?:\s+(?:as|under|called)\s+["“']?(.{2,60}?)["”']?)?$/i.exec(
      t,
    );
  if (kept !== null) return [{ kind: 'keep', ...(kept[1] !== undefined ? { name: kept[1] } : {}) }];
  const terms = termsIn(t.replace(/^(an?|one)\s+(?=(?:hour|day|week|month|person|night)\s+(?:less|more|longer|shorter)\b)/i, '1 '), {
    ...rules,
    every: true,
  });
  const named = namedIn(t, s);
  if (terms.length === 0) {
    if (/\b(?:nobody|no one|none)\b.*\b(?:leaves?|goes|stops?|lost|minds?)\b/i.test(t)) {
      const gone = s.quantities.find((y) => /\blose\b|\bstop\b|\blost\b/i.test(y.name));
      return gone === undefined ? undefined : [{ kind: 'set', id: gone.id, value: 0 }];
    }
    if (
      /\b(?:without|leave out|drop|remove|skip|take out|take off|forget|no)\b|\b(?:leave|take) .+ (?:out|off)\b/i.test(t) &&
      named.length > 0
    )
      return [{ kind: 'off', id: named[0]! }];
    if (/\b(?:put|bring|take|add)\b.*\bback\b|\bwith the\b.*\bagain\b/i.test(t)) {
      const id = named.find((x) => quantityOf(s, x)?.off === true) ?? named[0];
      if (id !== undefined) return [{ kind: 'on', id }];
    }
    const turn = turned(t, s, undefined);
    if (turn !== undefined) return [turn];
    // "twice as many", "double the materials", "half the price"
    const k = /\b(half|twice|double|doubles?|triple)\b/i.exec(t)?.[1]?.toLowerCase();
    const many = /\bas many\b/i.test(t)
      ? (s.quantities.find((y) => y.whole === true && y.id !== s.free)?.id ?? s.free)
      : named.length > 0
        ? named[0]
        : undefined;
    if (k === undefined || many === undefined) return undefined;
    const now = worked(s).values.get(many) ?? valueOf(quantityOf(s, many)!);
    return now === undefined ? undefined : [{ kind: 'set', id: many, value: clean(now * (k === 'half' ? 0.5 : k === 'triple' ? 3 : 2)) }];
  }
  const asked = askedIn(t);
  const x = terms[0]!;
  // "leave out the £800 for the band"
  if (/^(?:leave out|drop|remove|skip|take out|forget|without)\b/i.test(t)) {
    const id = named[0] ?? s.quantities.find((y) => y.value === x.v && y.kind === x.kind)?.id;
    return id === undefined ? undefined : [{ kind: 'off', id }];
  }
  // "we only have £6,000": what there is to begin with
  const pot = s.quantities.find((y) => y.name === 'In the pot');
  if (
    pot !== undefined &&
    terms.length === 1 &&
    x.kind === 'money' &&
    /\b(?:we|i)(?:\s+(?:only|just))?(?:\s+(?:have|had|got)|'ve got)\s*(?:only\s+|just\s+)?$/i.test(x.before)
  )
    return [{ kind: 'set', id: pot.id, value: x.v }];
  const wants = terms.find(
    (y) =>
      y.kind === 'money' &&
      (LEFT.test(`${y.after.slice(0, 40)}`) || /\b(?:make|earn|profit of|clear|keep|have|left with|end up with)\s*$/i.test(y.before)) &&
      !/\b(?:costs?|pay|add)\b/i.test(y.before),
  );
  if (wants !== undefined && (s.goal !== undefined || s.lines.some((l) => l.name === 'Left over')) && !/\bback\b/i.test(t)) {
    const rest = terms.filter((y) => y !== wants);
    const how = asked !== undefined && rest.length === 0 ? turned(t, s, undefined, wants.v) : undefined;
    if (how !== undefined) return [how];
    if (rest.length === 0) return [{ kind: 'goal', value: wants.v }];
  }
  // "at 100 tickets, what price?", "how many hours for £500?"
  if (asked !== undefined && !/^what if\b/i.test(t)) {
    const turn = turned(t, s, terms);
    if (turn !== undefined) return [turn];
  }
  // "give 5% off" beside a tax that is there already
  if (x.kind === 'percent' && terms.length === 1 && /\b(?:off|discount)\b/i.test(t)) {
    const have = s.quantities.find((y) => /^discount/i.test(y.name));
    return [
      have !== undefined
        ? { kind: 'set', id: have.id, value: x.v }
        : { kind: 'percent', name: 'Discount', value: x.v, off: true, said: x.said },
    ];
  }
  // "what if a pizza costs us £3 to make?"
  if (
    x.kind === 'money' &&
    terms.length === 1 &&
    s.adds?.each !== undefined &&
    /\bcosts?\s+(?:us|me)\b|\bto make\b/i.test(t) &&
    x.per !== undefined &&
    !(x.per in CALENDAR)
  ) {
    const have = s.quantities.find((y) => y.kind === 'money' && /^cost (?:per|of one)/i.test(y.name));
    if (have !== undefined) return [{ kind: 'set', id: have.id, value: x.v }];
    // "food costs us £3 for each" is the food; "a pizza costs us £3 to make" is the pizza itself
    const own =
      x.label !== '' &&
      !/^(?:it|that|this|costs?|one|each)$/i.test(x.label) &&
      stem(x.label.split(' ').at(-1)!) !== (x.per ?? '') &&
      !s.quantities.some((y) => y.unit !== undefined && stem(y.unit.split(' ').at(-1)!) === stem(x.label.split(' ').at(-1)!));
    return [{ kind: 'add', name: own ? CAP(x.label) : 'Cost of one', value: x.v, each: true, said: x.said }];
  }
  // "10% more hours", "raise the price by 5%", "£2 cheaper"
  const by = nudge(t, s, terms);
  if (by !== undefined) return by;
  if (x.kind === 'percent' && /\bcheaper\b/i.test(t)) return undefined;
  // one more cost, a tax on top
  if (
    /^(?:add|plus|also|and|there(?:'s| is| are) also|we also|with|include|count in|on top|then there)\b/i.test(t) ||
    /\b(?:as well|too|also|extra|on top)\b/i.test(t) ||
    /\banother\s*$/i.test(x.before) ||
    (named.length === 0 &&
      x.kind === 'money' &&
      terms.length === 1 &&
      x.label !== '' &&
      !/\bto\s*$/i.test(x.before) &&
      !/^(?:it|that|we|they|this|if)\b/i.test(t))
  ) {
    if (x.kind === 'percent') {
      const have = s.quantities.find((y) => y.kind === 'percent' && (TAX.test(t) ? /tax/i.test(y.name) : namedIn(t, s).includes(y.id)));
      if (have !== undefined) return [{ kind: 'set', id: have.id, value: x.v }];
      const off = /\b(?:off|discount|less)\b/i.test(t);
      return [
        {
          kind: 'percent',
          name: TAX.test(t) ? 'Tax' : off ? 'Discount' : x.label !== '' && !/^top$/i.test(x.label) ? x.label : 'On top',
          value: x.v,
          ...(off ? { off: true as const } : {}),
          said: x.said,
        },
      ];
    }
    if (x.kind === 'money' && terms.length === 1) {
      const known = namedIn(t, s)
        .map((id) => quantityOf(s, id)!)
        .find((y) => y.kind === 'money' && y.name.toLowerCase() === x.label.toLowerCase());
      if (known !== undefined && !/^(?:add|plus)\b/i.test(t)) return [{ kind: 'set', id: known.id, value: x.v }];
      const each = x.per !== undefined && !(x.per in CALENDAR) && x.per !== 'hour';
      const name =
        x.label !== '' && !/^(?:add|plus|costs?|also)$/i.test(x.label)
          ? x.label.replace(/^(?:Add|Plus|Also)\s+/, '')
          : each
            ? 'Cost of one'
            : 'One more cost';
      return [{ kind: 'add', name: CAP(name), value: x.v, ...(each ? { each: true as const } : {}), said: x.said }];
    }
  }
  // each number to what it is meant for
  const out: Change[] = [];
  const taken = new Set<string>();
  for (const y of terms) {
    // "£12 instead of £15": the first is the new one
    if (y.pair === 'old' || y.pair === 'from') continue;
    const clause = `${y.before} ${y.said} ${y.after}`;
    const id = meant(y, clause, s, y.before) ?? (terms.length === 1 ? meant(y, t, s) : undefined);
    if (id === undefined || taken.has(id)) return undefined;
    taken.add(id);
    out.push({ kind: 'set', id, value: y.v });
  }
  return out.length === 0 ? undefined : out;
}
/** "10% more hours", "£2 cheaper", "twice as many". */
function nudge(t: string, s: Sum, terms: readonly Term[]): readonly Change[] | undefined {
  if (terms.length !== 1) return undefined;
  const x = terms[0]!;
  const rises = /\b(?:more|higher|dearer|raise|raised|increase|increases?|up|longer|extra|rises?|goes up|go up|add)\b/i.test(t);
  const falls = /\b(?:less|fewer|lower|cheaper|cut|reduce|reduced|down|shorter|drop|drops|lose|falls?)\b/i.test(t);
  if (rises === falls || /\bto\s*$/i.test(x.before) || /^(?:add|plus)\b/i.test(t)) return undefined;
  const named = namedIn(t, s)
    .map((id) => quantityOf(s, id)!)
    .filter((y) => (x.kind === 'percent' ? y.kind !== 'percent' : y.kind === x.kind));
  const w = worked(s);
  // "the room is 20% cheaper" is the room, and "20% cheaper" the price
  const plain = named.find((z) => z.kind === 'money' && words(z.name).some((w) => words(t).includes(w)));
  const y =
    plain ??
    (/\b(?:cheaper|dearer)\b/i.test(t)
      ? (named.find((z) => z.kind === 'money' && /^price/i.test(z.name)) ?? s.quantities.find((z) => /^price/i.test(z.name)))
      : undefined) ??
    named[0] ??
    (x.kind === 'money' ? s.quantities.find((z) => /^price/i.test(z.name)) : undefined);
  const now = y === undefined ? undefined : (w.values.get(y.id) ?? valueOf(y));
  if (
    y === undefined ||
    now === undefined ||
    (x.kind === 'money' && !/\b(?:cheaper|dearer|more|less|raise|lower|by|down|up|cut|drop|higher|increase|reduce)\b/i.test(t))
  )
    return undefined;
  const k = rises ? 1 : -1;
  const v = x.kind === 'percent' ? now * (1 + (k * x.v) / 100) : now + k * x.v;
  return v < 0 ? undefined : [{ kind: 'set', id: y.id, value: clean(y.whole === true ? Math.round(v) : Number(v.toFixed(6))) }];
}
/** Which one is asked for now, and what the one that was found is given as. */
function turned(t: string, s: Sum, terms: readonly Term[] | undefined, value?: number): Change | undefined {
  const a = askedIn(/\?\s*$/.test(t) ? t : `${t}?`);
  const price =
    /\b(?:what|which) (?:price|rate|ticket price|fee)\b|\bwhat (?:must|should|would|do|does|can)\b[^?]*\b(?:charge|cost|ask|price|be)\b|\bhow (?:much|expensive|cheap)\b[^?]*\b(?:charge|cost|ticket|ask|be)\b|\bprice\s*\?*$/i.test(
      t,
    );
  let to: Quantity | undefined;
  // "what can we spend if it should last 18 months?"
  if (/\b(?:what|how much)\b[^?]*\bspend\b/i.test(t)) to = s.quantities.find((x) => x.name === 'Goes out');
  if (to === undefined && price) {
    const named = namedIn(t, s)
      .map((id) => quantityOf(s, id)!)
      .filter((x) => x.kind === 'money');
    if (/\bhow much\b/i.test(t) && named.length > 0 && !/\bprice|charge|ask\b/i.test(t)) to = named[0];
    else
      to =
        named.find((x) => /^price/i.test(x.name)) ??
        named[0] ??
        s.quantities.find((x) => x.kind === 'money' && /^price/i.test(x.name)) ??
        undefined;
  }
  // "how much would it have to save to be paid off in 24 months?"
  if (to === undefined && /\bhow much\b/i.test(t))
    to = namedIn(t, s)
      .map((id) => quantityOf(s, id)!)
      .find((x) => x.kind === 'money' && x.id !== s.free);
  // "how much a month, if it has to be there in 10 months?"
  const often = /\bhow much\s+(?:\p{L}+\s+){0,5}?(?:a|per|each|every)\s+(day|week|month|year)\b/iu.exec(t)?.[1]?.toLowerCase();
  if (to === undefined && often !== undefined) {
    const all = s.quantities.filter((x) => x.kind === 'money' && x.id !== s.free && x.per !== undefined && stem(x.per) === often);
    if (all.length === 1) to = all[0];
  }
  if (to === undefined && (a?.kind === 'count' || a?.kind === 'time')) {
    const n = a.kind === 'count' ? a.noun : a.unit !== undefined ? stem(a.unit) : undefined;
    to =
      s.quantities.find(
        (x) =>
          x.kind === 'number' &&
          x.unit !== undefined &&
          n !== undefined &&
          (stem(x.unit.split(' ').at(-1)!) === n || measureOf(x.unit)?.base === n),
      ) ??
      (a.kind === 'time'
        ? s.quantities.find((x) => x.kind === 'number' && x.unit !== undefined && measureOf(x.unit) !== undefined)
        : undefined);
  }
  if (to === undefined && a?.kind === 'count' && a.noun === '?' && s.free === undefined && s.adds?.each !== undefined)
    to = quantityOf(s, s.adds.each);
  if (to === undefined) return undefined;
  if (to.id === s.free) return value === undefined ? undefined : { kind: 'goal', value };
  let given: number | undefined;
  let want = value;
  for (const x of terms ?? []) {
    // two of a kind are more than this one number can be given as: it is another question
    if (x.kind === 'money' && s.free === undefined) {
      if (want !== undefined) return undefined;
      want = x.v;
    } else if (x.kind === 'number' || (s.free !== undefined && quantityOf(s, s.free)?.kind === x.kind)) {
      if (given !== undefined) return undefined;
      given = x.v;
    } else return undefined;
  }
  // of what is left over one can ask what covers it; of what something comes to, only with what it should be
  if (s.free === undefined && want === undefined && !/^(?:Left over|More than you want)$/.test(lineOf(s, s.answer)?.name ?? ''))
    return undefined;
  return { kind: 'turn', id: to.id, ...(given !== undefined ? { given } : {}), ...(want !== undefined ? { value: want } : {}) };
}

/**
 * "Wax gets 40p dearer", where nothing here is called wax, is about something else than the price; and what comes in is no other number for what goes out.
 */
function about(t: string, changes: readonly Change[], s: Sum): boolean {
  const to = changes.flatMap((c) => (c.kind === 'set' ? [quantityOf(s, c.id)!] : []));
  if (to.some((x) => x.name === 'Goes out') && /\b(?:comes? in|coming in|we (?:get|receive)|gives? us)\b/i.test(t)) return false;
  const who =
    /^(?:(?:what if|if|and|but|suppose|say|then|now|so)\s+)*(?:the\s+|our\s+|my\s+)?(\p{L}+)\s+(?:gets?|goes|go|went|rises?|rose|falls?|fell|drops?|becomes?)\b/iu.exec(
      t,
    )?.[1];
  if (
    who === undefined ||
    /^(?:it|that|this|they|we|i|you|one|each|there|prices?|rates?|costs?|fees?|wages|sales|spending|outgoings|charge|number|tax|vat)$/i.test(
      who,
    )
  )
    return true;
  const w = stem(who);
  return (
    w === 'person' ||
    PERSON.test(who) ||
    s.quantities.some((x) =>
      [x.name, x.unit ?? '', x.per ?? '', x.hint ?? ''].some((y) =>
        y
          .toLowerCase()
          .split(/\s+/)
          .some((z) => stem(z) === w),
      ),
    )
  );
}
/** One message can say several things: "ticket £18, and the band wants £900". */
export function heardOf(text: string, s: Sum, rules: { readonly currency?: string } = {}): Heard {
  const r = { ...(s.currency !== undefined ? { currency: s.currency } : {}), ...rules };
  const whole = text.replace(/\s+/g, ' ').trim();
  const hear = (x: string): readonly Change[] | undefined => {
    const c = one(x, s, r);
    // what this sum has no place for was not understood, and is not said to be done
    if (c !== undefined && c.length > 0 && c.every((y) => y.kind === 'set') && !about(x, c, s)) return undefined;
    return c?.some((y) => ['add', 'percent', 'turn', 'goal'].includes(y.kind) && changed(s, y) === s) === true ? undefined : c;
  };
  const all = hear(whole);
  const parts = whole
    .split(
      /\s*(?:;|(?<=[.!?])\s+|,\s+(?:and\s+)?(?=[\p{L}])|\s+and\s+(?=(?:the|a|an|add|leave|drop|with|without|we|it|make|keep|call)\b))\s*/u,
    )
    .filter((x) => x.trim() !== '');
  if (parts.length > 1 && (all === undefined || (all.length === 1 && all[0]!.kind !== 'turn' && all[0]!.kind !== 'goal'))) {
    const each = parts.map((p) => ({ p, c: hear(p) }));
    const got = each.flatMap((x) => x.c ?? []);
    if (got.length > 0 && (all === undefined || got.length > all.length))
      return { changes: got, missed: each.filter((x) => x.c === undefined).map((x) => x.p) };
  }
  return all === undefined ? { changes: [], missed: [whole] } : { changes: all, missed: [] };
}

// ---- what a change does ------------------------------------------------------------------------------------------------------------------------

const on = (s: Sum, id: string, f: (x: Quantity) => Quantity): Sum => ({
  ...s,
  quantities: s.quantities.map((x) => (x.id === id ? f(x) : x)),
});
const nextId = (all: readonly { readonly id: string }[], letter: string): string =>
  `${letter}${Math.max(0, ...all.map((x) => Number(x.id.slice(1)) || 0)) + 1}`;
const free = (s: Sum, name: string): string => {
  const has = (n: string) => [...s.quantities, ...s.lines].some((x) => x.name.toLowerCase() === n.toLowerCase());
  let n = 1;
  while (has(n === 1 ? name : `${name} ${n}`)) n += 1;
  return n === 1 ? name : `${name} ${n}`;
};
/** Nothing of a cost is nothing; a percentage left out is none; how many of something left out is one of it. */
const noneOf = (x: Quantity): number => (x.kind === 'number' ? 1 : 0);
const without = ({ off: _o, none: _n, ...x }: Quantity): Quantity => x;

/** One more cost among those that are shared out: (hall + this) ÷ guests. */
function shared(e: Expr, x: Expr): Expr | undefined {
  if (typeof e !== 'object' || !('op' in e)) return undefined;
  if (e.op === '/') return typeof e.b === 'object' && 'q' in e.b ? { ...e, a: plus(e.a, x) } : undefined;
  if (e.op !== '+') return undefined;
  const a = shared(e.a, x);
  if (a !== undefined) return { ...e, a };
  const b = shared(e.b, x);
  return b === undefined ? undefined : { ...e, b };
}
export function changed(s: Sum, c: Change): Sum {
  switch (c.kind) {
    case 'set': {
      const { guess: _g, from: _f, ...old } = quantityOf(s, c.id) ?? { guess: undefined, from: undefined };
      if (quantityOf(s, c.id) === undefined || !Number.isFinite(c.value)) return s;
      const x = without(old as Quantity);
      const next = on(s, c.id, () => ({ ...x, value: c.value }));
      // what was to be found is said now: then what comes of it is the answer
      if (c.id !== s.free) return next;
      const { free: _free, goal, ...rest } = next;
      const line = goal?.line ?? s.answer;
      const base = lineOf(s, line);
      return { ...rest, answer: base === undefined ? s.answer : base.name === 'More than you want' ? line : line };
    }
    case 'add': {
      const at = s.adds;
      const line = at === undefined ? undefined : lineOf(s, at.line);
      if (s.quantities.length >= LIMITS.quantities) return s;
      const id = nextId(s.quantities, 'q');
      const x: Quantity = {
        id,
        name: free(s, c.name.slice(0, LIMITS.name)),
        kind: 'money',
        value: c.value,
        ...(c.each === true ? { per: 'each' } : {}),
        ...(c.said !== undefined ? { said: c.said } : {}),
      };
      if (at === undefined || line === undefined) {
        // what one of them costs: more for each stands beside it, and more once is shared out like the rest
        const a = lineOf(s, s.answer);
        if (a === undefined || a.kind !== 'money' || !/^(?:price per|price|cost of one|for each)/i.test(a.name)) return s;
        const e = c.each === true ? plus(a.expr, q(id)) : shared(a.expr, q(id));
        return e === undefined
          ? s
          : { ...s, quantities: [...s.quantities, x], lines: s.lines.map((l) => (l.id === a.id ? { ...l, expr: e } : l)) };
      }
      // "coffee is £2 a head as well", where thirty people are counted
      const heads = s.quantities.filter(
        (y) => y.kind === 'number' && y.id !== s.free && (stem(y.unit ?? '') === 'person' || PERSON.test(y.unit ?? '')),
      );
      const each = at.each ?? (heads.length === 1 ? heads[0]!.id : undefined);
      if (c.each === true && each === undefined) return s;
      const e: Expr = c.each === true ? times(q(each!), q(id)) : q(id);
      return {
        ...s,
        quantities: [...s.quantities, x],
        lines: s.lines.map((l) => (l.id === line.id ? { ...l, expr: l.expr === 0 ? e : plus(l.expr, e) } : l)),
      };
    }
    case 'percent': {
      const a = lineOf(s, s.answer);
      if (a === undefined || a.kind !== 'money' || s.quantities.length >= LIMITS.quantities) return s;
      const id = nextId(s.quantities, 'q');
      const l = nextId(s.lines, 'l');
      const x: Quantity = { id, name: free(s, c.name), kind: 'percent', value: c.value, ...(c.said !== undefined ? { said: c.said } : {}) };
      // the first sum gets the name of what it is now: the whole before it
      const lines: Line[] = s.lines.map((y) => (y.id === a.id && y.name === 'Comes to' ? { ...y, name: free(s, 'Together') } : y));
      return {
        ...s,
        quantities: [...s.quantities, x],
        lines: [
          ...lines,
          {
            id: l,
            name: a.name === 'Comes to' ? 'Comes to' : free(s, c.off === true ? 'After it' : 'With it'),
            kind: 'money',
            ...(a.per !== undefined ? { per: a.per } : {}),
            expr: c.off === true ? less(ln(a.id), q(id)) : more(ln(a.id), q(id)),
          },
        ],
        answer: l,
      };
    }
    case 'off':
      return on(s, c.id, (x) => ({ ...x, off: true, none: noneOf(x) }));
    case 'on':
      return on(s, c.id, without);
    case 'goal': {
      const line = s.goal?.line ?? s.lines.find((l) => l.name === 'Left over')?.id;
      if (line === undefined) return s;
      const wanted = s.quantities.find((x) => x.name === 'What you want to have');
      if (wanted !== undefined) return on(s, wanted.id, (x) => ({ ...x, value: c.value }));
      if (s.free !== undefined && s.goal !== undefined) return { ...s, goal: { ...s.goal, value: c.value } };
      return s;
    }
    case 'turn': {
      const x = quantityOf(s, c.id);
      if (x === undefined) return s;
      const w = worked(s);
      let next: Sum = s;
      let goal: Goal;
      if (s.free !== undefined && s.goal !== undefined) {
        const was = c.given ?? w.values.get(s.free);
        if (was === undefined) return s;
        next = on(s, s.free, (y) => ({ ...without(y), value: was }));
        goal = { ...s.goal, ...(c.value !== undefined ? { value: c.value } : {}) };
      } else {
        const v = c.value ?? w.values.get(s.answer);
        if (v === undefined || lineOf(s, s.answer) === undefined) return s;
        const over = /^(?:Left over|More than you want)$/.test(lineOf(s, s.answer)!.name);
        // "only 90 come, what must a ticket cost?": what covers it, and not what leaves one as short as before
        goal = {
          line: s.answer,
          op: over ? 'least' : 'is',
          value: over && c.value === undefined ? 0 : v,
        };
        if (c.given !== undefined) {
          const y = s.quantities.find((z) => z.id !== c.id && z.kind === 'number');
          if (y !== undefined) next = on(next, y.id, (z) => ({ ...z, value: c.given! }));
        }
      }
      return { ...next, free: c.id, answer: c.id, goal };
    }
    case 'plain': {
      if (s.free === undefined || s.goal === undefined) return s;
      const w = worked(s);
      const v = w.values.get(s.free);
      const { free: id, goal, ...rest } = s;
      return { ...(v === undefined ? rest : on(rest, id, (y) => ({ ...y, value: v }))), answer: goal.line };
    }
    case 'name':
      return { ...s, name: c.name.slice(0, LIMITS.name) };
    default:
      return s;
  }
}
export { allOf, minus };
