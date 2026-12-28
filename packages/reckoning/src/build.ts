/**
 * ADR 0161 — from the numbers and what is asked to a sum. Each way here is one kind of sum people do: what a job comes to, how many cover the costs, what one
 * must cost, what is left, how long it lasts, what a change does. A way that cannot place what it needs gives nothing, and the next one is tried.
 */
import type { Asked } from './ask.js';
import { chain, chainExpr, dimOf, type Chain } from './chain.js';
import { CUT, GROW, INSIDE, KEEP, LOSE, OFF, PERSON, SPENT, STAFF, TAX, TOP } from './lexicon/words.js';
import {
  allOf,
  less,
  lineOf,
  ln,
  minus,
  more,
  over,
  plus,
  power,
  q,
  share,
  times,
  up,
  type Expr,
  type Goal,
  type Kind,
  type Line,
  type Quantity,
  type Sum,
} from './model.js';
import { isThing, linked } from './linked.js';
import { budget, holds } from './packs.js';
import { clean } from './work.js';
import { between, CALENDAR, isCount, measureOf, ratioIn, SOLD, stem, type Dim, type Term } from './terms.js';

const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const low = (s: string): string => (/^\p{Lu}\p{Lu}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const one = (w: string): string => {
  const words = w.split(' ');
  return [...words.slice(0, -1), stem(words.at(-1)!)].join(' ');
};

/** A sum under way: each number becomes a quantity once, whatever uses it. */
export class Made {
  readonly quantities: Quantity[] = [];
  readonly lines: Line[] = [];
  private readonly ids = new Map<number, string>();
  constructor(
    readonly text: string,
    readonly terms: readonly Term[],
  ) {}
  private free(name: string, n = 1): string {
    const x = CAP(n === 1 ? name : `${name} ${n}`);
    return [...this.quantities, ...this.lines].some((y) => y.name.toLowerCase() === x.toLowerCase()) ? this.free(name, n + 1) : x;
  }
  has(x: Term): boolean {
    return this.ids.has(x.i);
  }
  /** The quantity a number is, made the first time it is needed. */
  take(x: Term, name?: string, o: Partial<Quantity> = {}): string {
    const old = this.ids.get(x.i);
    if (old !== undefined) return old;
    // "18 of them": of what the others are counted by
    if (name === undefined && x.kind === 'number' && x.noun === undefined) {
      const of = this.terms.find(
        (y) =>
          y !== x &&
          y.per !== undefined &&
          y.per !== '?' &&
          !(y.per in CALENDAR) &&
          measureOf(y.per) === undefined &&
          !this.terms.some((z) => z.noun === y.per),
      );
      if (of !== undefined) name = CAP(many(of.perWord!));
    }
    const per = x.perWord === undefined || x.perWord === 'each' ? undefined : one(x.perWord);
    const id = this.quantity({
      name: name ?? nameOf(x),
      kind: x.kind,
      ...(x.kind === 'number' && x.thing !== undefined ? { unit: x.thing } : {}),
      ...(per !== undefined ? { per } : x.perWord === 'each' ? { per: 'each' } : {}),
      value: x.v,
      said: x.said.slice(0, 160),
      ...(x.before.trim() !== '' ? { hint: x.before.trim().split(/\s+/).slice(-4).join(' ').slice(0, 60) } : {}),
      ...(x.kind === 'number' &&
      Number.isInteger(x.v) &&
      isCount(x) &&
      measureOf(x.thing!.split(' ').at(-1)!) === undefined &&
      !x.thing!.includes('²')
        ? { whole: true as const }
        : {}),
      ...o,
    });
    this.ids.set(x.i, id);
    return id;
  }
  /** "A band costs £600", where one band is all there is: it is paid once, and called the band. */
  once(x: Term): string {
    const id = this.take(x, x.label !== '' && !/^(?:price|cost)/i.test(x.label) ? x.label : CAP(one(x.perWord ?? 'cost')));
    const i = this.quantities.findIndex((y) => y.id === id);
    const { per: _p, ...rest } = this.quantities[i]!;
    this.quantities[i] = rest;
    return id;
  }
  /** Used up in saying what the others are: "of 48 rooms". */
  spend(x: Term): void {
    if (!this.ids.has(x.i)) this.ids.set(x.i, '');
  }
  quantity(x: Omit<Quantity, 'id'>): string {
    const id = `q${this.quantities.length + 1}`;
    this.quantities.push({ ...x, id, name: this.free(x.name === '' ? 'Amount' : x.name) });
    return id;
  }
  line(name: string, kind: Kind, expr: Expr, o: Partial<Line> = {}): string {
    const id = `l${this.lines.length + 1}`;
    this.lines.push({ ...o, id, name: this.free(name), kind, expr });
    return id;
  }
  chain(c: Chain, name?: (x: Term) => string | undefined): Expr {
    return chainExpr(c, (x) => this.take(x, name?.(x)));
  }
  private readonly heard = new Set<string>();
  /** A word that changes a sum was taken into account here. */
  hear(...w: readonly string[]): void {
    for (const x of w) this.heard.add(x);
  }
  done(answer: string, o: Partial<Sum> = {}): Sum {
    const of = new Set(this.terms.flatMap((x) => (x.of !== undefined && this.ids.has(x.i) ? [x.of] : [])));
    const unused = this.terms.filter((x) => !this.ids.has(x.i) && !of.has(x.i)).map((x) => x.said);
    // words that change a sum and that nothing here took into account
    for (const m of this.text.matchAll(
      /\b(?:(\p{L}+\s+){0,3}(double|twice|triple|half price|for free|already|except|unless|every other|every second)(\s+\p{L}+){0,2})/giu,
    ))
      if (!this.heard.has(m[2]!.toLowerCase())) unused.push(m[0].trim());
    // "15% don't renew": nothing here made anything of the "not"
    if (!this.heard.has('not')) {
      for (const x of this.terms) {
        const no =
          /^[^.?!,;\d]{0,40}?\b(?:don't|do not|doesn't|does not|won't|will not|didn't|did not|aren't|are not|isn't|is not|never)\b[^.?!,;]{0,20}/i.exec(
            this.text.slice(x.to),
          );
        if (no !== null && this.ids.has(x.i)) unused.push(no[0].trim());
      }
    }
    const currency = this.terms.find((x) => x.currency !== undefined)?.currency;
    return {
      name: '',
      ...(currency !== undefined ? { currency } : {}),
      quantities: this.quantities,
      lines: this.lines,
      answer,
      ...(unused.length > 0 ? { unused } : {}),
      ...o,
    };
  }
}
const many = (w: string): string => {
  const s = stem(w);
  return s === 'person'
    ? 'people'
    : s === 'child'
      ? 'children'
      : /(?:s|x|ch|sh)$/.test(s)
        ? `${s}es`
        : /[^aeiou]y$/.test(s)
          ? `${s.slice(0, -1)}ies`
          : `${s}s`;
};
const MEASURE_NAMES: Readonly<Record<string, string>> = {
  g: 'Grams',
  kg: 'Kilos',
  m: 'Metres',
  'm²': 'Square metres',
  cm: 'Centimetres',
  km: 'Kilometres',
  ml: 'Millilitres',
  cl: 'Centilitres',
  mm: 'Millimetres',
  lb: 'Pounds in weight',
  oz: 'Ounces',
};
/** What a number is called when nothing better is known: "Hall", "Price per ticket", "Hours". */
export function nameOf(x: Term): string {
  const per = x.perWord === undefined || x.perWord === 'each' ? '' : ` per ${one(x.perWord)}`;
  if (x.kind === 'percent') return x.label === '' ? 'Percent' : x.label;
  if (x.kind === 'number') {
    if (x.pair === 'by') return /^\s*(?:(?:m|cm|metres?|meters?)\s*)?(?:by|x|×)/i.test(x.after) ? 'Length' : 'Width';
    const thing = x.thing === undefined ? undefined : (MEASURE_NAMES[x.thing] ?? CAP(x.thing));
    return thing !== undefined
      ? measureOf(x.thing!) !== undefined || x.thing === 'm²'
        ? `${thing}${per}`
        : thing
      : x.label === '' || /^(?:them|it|these|those|all)$/i.test(x.label)
        ? 'Number'
        : x.label;
  }
  if (x.label === '' && x.per === undefined && /\bcosts?\s+(?:are|is|come to|of)\s*$/i.test(x.before)) return 'Costs';
  if (x.label !== '' && stem(x.label) !== x.per && !/^(?:them|it|these|those|all|each)$/i.test(x.label)) return x.label;
  if (isUnitCost(x)) return per === '' ? (x.per === '?' ? 'Cost of one' : 'Cost') : `Cost${per}`;
  return per === '' ? (x.label === '' ? (x.per === '?' ? 'For one' : 'Amount') : x.label) : `Price${per}`;
}

// ---- what each number is there for --------------------------------------------------------------------------------------------------------------

const near = (x: Term): string => `${x.before.slice(-60)} ${x.after.slice(0, 40)}`;
const COSTS_US =
  /\b(?:costs?\s+(?:us|me)|cost\s+(?:to make|us|me)|to make\b|to produce|buy(?:ing)?|bought|we pay|and pay|i pay|pay|paying|which cost|that cost|with [\w ]*cost|ingredients?|materials?|wax|food cost|cost)\b/i;
const isUnitCost = (x: Term): boolean => {
  const b = x.before.slice(-50);
  const a = x.after.slice(0, 30);
  if (/\b(?:sell|sells|selling|sold|charge|charging|price|entry|ticket|tickets)\b[^,;.]*$/i.test(b) && !/\bcosts?\s+(?:us|me)\b/i.test(b))
    return false;
  // "8 people pay £45 each", "9 people paying £14"
  if (PERSON.test(x.per ?? '-') && /^\s*(?:who\s+)?(?:each\s+)?pay(?:s|ing)?\s*$/i.test(x.before)) return false;
  if (PERSON.test(/(\p{L}+)\s+(?:each\s+)?pays?\s*$/iu.exec(b)?.[1] ?? '')) return false;
  if (/\bsold at|sell(?:s|ing)? (?:it |them )?(?:at|for)\s*$/i.test(b)) return false;
  return (
    COSTS_US.test(b) ||
    /^\s*(?:to make(?!\s*$)|to produce|of (?:ingredients?|materials?|food|cost)|in (?:ingredients?|materials?)|(?:ingredients?|materials?|costs?)\b)/i.test(
      a,
    ) ||
    /^\s*(?:each\s+)?(?:cost|to buy)\b(?!\s+(?:an?|the)\s*$)/i.test(a)
  );
};
/** What one wants to have at the end: "make £3,000 profit", "have £500 left", "to live on $3,200". */
const isWanted = (x: Term): boolean =>
  x.kind === 'money' &&
  (x.per === undefined || x.per in CALENDAR) &&
  /\b(?:to (?:make|earn|clear|keep)|make|earn|earning|live on|profit of|want|end up with|have)\s*(?:a\s+)?(?:profit of\s+)?(?:about\s+|at least\s+)?$/i.test(
    x.before,
  ) &&
  (/^\s*(?:(?:a|per)\s+\w+\s*)?(?:profit|left|clear|net|surplus|after|if|when|and can|out of|from|\?|\.|,|$|with|on it|on the|on top)/i.test(
    x.after,
  ) ||
    /\b(?:to (?:make|earn)|live on|like to earn)\s*$/i.test(x.before));
const tax = (x: Term): boolean => TAX.test(`${x.before.slice(-24)} ${x.after.slice(0, 24)}`);
type Role = 'top' | 'off' | 'inside' | 'keep' | 'cut' | 'lose' | 'grow' | 'share';
/** What a percentage does to what it is said of. */
export function roleOf(x: Term): Role {
  const b = x.before.slice(-40).toLowerCase();
  const a = x.after.slice(0, 40).toLowerCase();
  if (
    /^\s*(?:off|discount|reduction|rebate|cheaper|less|early payment)\b/.test(a) ||
    (/\b(?:less|minus|take|knock|discount of|down by|lower by|reduced by|cut by|drop by|give|gives|giving|another)\s*(?:a\s+|an\s+)?$/.test(
      b,
    ) &&
      !/^\s*(?:on top|vat|service|tax|extra|more|markup)/.test(a) &&
      !/\bloses?\s*$/.test(b) &&
      /\b(?:off|discount|less|take|another|minus|knock)\b/.test(`${b} ${a}`))
  )
    return 'off';
  if (/^\s*full\b/.test(a)) return 'share';
  // "£1,870 without the 20% VAT"
  if (/\bwithout\s+(?:the\s+)?$/.test(b)) return 'inside';
  if (/^\s*\p{L}+\s+on top\b/u.test(a) && !/^\s*(?:profit\s+)?margin\b/.test(a)) return 'top';
  if (/^\s*loss\b/.test(a) && /\ba\s*$/.test(b)) return 'off';
  if (/^\s*(?:of (?:that|it) )?(?:is |are )?included\b/.test(a)) return 'inside';
  if (/^\s*(?:off|discount)\b/.test(a) || /\bnet\s+\d/.test(x.said)) return 'off';
  if (/^\s*(?:profit\s+)?margin on top\b/.test(a)) return 'top';
  if (/\b(?:incl(?:uding|usive of|\.)?|included|contains)\s*$/.test(b)) return 'inside';
  // "VAT 20%", "plus tax at 20%"
  if (
    /(?:\bvat|(?:\bplus|\bwith|\band|[,.+])\s*(?:sales\s+)?(?:tax|service|tip))\s*(?:is\s+|at\s+|of\s+|:\s*)?$/.test(b) &&
    !/\b(?:after|includ\w*|minus|less)\s+(?:vat|tax)\s*(?:is |at |of )?$/.test(b) &&
    !/^\s*(?:goes|off|of)\b/.test(a)
  )
    return 'top';
  if (/^\s*(?:profit\s+)?margin\b/.test(a) && !/^\s*(?:profit\s+)?margin\s+on top/.test(a)) return 'keep';
  if (/\b(?:keep|keeping|we earn|i earn|margin of|margin is|stays?|of which we keep)\s*(?:a\s+|an\s+|about\s+)?$/.test(b)) return 'keep';
  if (
    /\b(?:after|platform (?:keeps|takes)|market takes|keeps|takes|commission(?: is| of)?|charges|goes to\w*|fee of|minus a fee of|pay (?:the|our) \w+)\s*(?:a\s+)?$/.test(
      b,
    )
  )
    return 'cut';
  if (/^\s*commission\b/.test(a) && /\b(?:i|we) (?:get|earn|receive|make|have)\s*(?:a\s+|an\s+)?$/.test(b)) return 'keep';
  if (/^\s*(?:commission|fee|cut|goes to|tax\s*(?:\?|$))/.test(a) && !/^\s*(?:on top|service)/.test(a))
    return /\bplus\b|\badd\b|\b(?:cost|costs|price|total|come to)\b[^,;]*\bwith\b/.test(b) ? 'top' : 'cut';
  if (/\b(?:lose|losing|lost|drops? by|falls? by|down)\s*(?:about\s+)?$/.test(b)) return 'lose';
  if (
    /^\s*(?:on top|extra|more|vat|v\.a\.t|tax|service|surcharge|markup|mark-up|tip|gratuity|higher|increase|raise|added|growth)\b/.test(
      a,
    ) ||
    /\b(?:add|adding|plus|raise\w*(?: [\w ]+)? by|up by|increase\w*(?: [\w ]+)? by|grow(?:s|n|ing)?(?: by)?|go(?:es)? up(?: by)?|rise\w* by|markup of|put up(?: [\w ]+)? by|with)\s*(?:a\s+|another\s+)?$/.test(
      b,
    )
  )
    return 'top';
  return 'share';
}
const nameForPercent = (x: Term, r: Role): string =>
  tax(x)
    ? 'Tax'
    : r === 'off'
      ? 'Discount'
      : r === 'keep'
        ? 'What you keep of it'
        : r === 'cut'
          ? 'Taken off'
          : r === 'lose'
            ? 'Lost'
            : /service/i.test(near(x))
              ? 'Service'
              : r === 'top'
                ? 'On top'
                : x.label || 'Share';

/** Money that is spent once or for as long as it is reckoned for, each as it is said or as a chain: 250 programmes at 85p. */
function addend(m: Made, x: Term, counts: readonly Term[], target: Dim = { $: 1 }): Expr | undefined {
  const dens = Object.entries(x.dim)
    .filter(([, n]) => n < 0)
    .map(([k]) => k);
  // "a stall costs £75" where there is one stall
  if (
    dens.length === 0 ||
    dens.every(
      (k) => k !== '?' && !(k in CALENDAR) && measureOf(k) === undefined && k !== 'hour' && !counts.some((c) => (c.dim[k] ?? 0) > 0),
    )
  )
    return q(dens.length === 0 ? m.take(x) : m.once(x));
  const c = chain(target, [x], mineOf(m, x, counts));
  return c === undefined ? undefined : m.chain(c);
}
/** Among several prices each goes with what it is said to be paid for, and with nothing else that is counted. */
const mineOf = (m: Made, x: Term, counts: readonly Term[]): readonly Term[] => {
  if (m.terms.filter((y) => y.kind === 'money').length < 2) return counts;
  const mine = counts.filter((c) => !isThing(c) || linked(m.text, x, c));
  // "£38 a head … 23 people": of the only thing there are several of
  const only = counts.filter(isThing);
  return x.per === '?' && only.length === 1 && !mine.includes(only[0]!) ? counts : mine;
};
/** "The school pays £600": what somebody else pays of it. */
const paidBy = (x: Term): string | undefined => {
  const w = /\b(?:the|our|a)\s+(?:\p{L}+\s+)?(\p{L}+)\s+(?:pays|gives us|covers|contributes|puts in|adds|will pay|chips in)\s*$/iu.exec(
    x.before,
  )?.[1];
  return w === undefined || PERSON.test(w) || STAFF.test(w) ? undefined : w.toLowerCase();
};
/** Every sum of money there is, put together; what goes on top or off comes after. */
function totalOf(m: Made, money: readonly Term[], counts: readonly Term[], target: Dim = { $: 1 }): Expr | undefined {
  const text = m.text;
  // two currencies are never added up
  if (new Set(money.flatMap((x) => (x.currency !== undefined ? [x.currency] : []))).size > 1) return undefined;
  const parts: Expr[] = [];
  const used = new Set<number>();
  for (const x of money) {
    const who = money.length > 1 && money[0] !== x && x.per === undefined ? paidBy(x) : undefined;
    if (who !== undefined) {
      parts.push(q(m.take(x, `The ${who} pays`)));
      continue;
    }
    // a number that another price is paid by belongs to that one
    const elsewhere = new Set(
      money.filter((y) => y !== x).flatMap((y) => Object.keys(y.dim).filter((k) => y.dim[k]! < 0 && k !== '?' && (x.dim[k] ?? 0) >= 0)),
    );
    const beside = counts.find((c) => c.i === x.i - 1 && /^\s*(?:at|@|for|×|x)?\s*$/i.test(text.slice(c.to, x.from)));
    // "3 hours at £65, 2 hours at £45": each its own hours
    const alike =
      beside?.noun !== undefined &&
      beside.noun === x.per &&
      counts.some((c) => c !== beside && c.noun === beside.noun && money.some((y) => y !== x && y.per === c.noun && y.i === c.i + 1));
    const pairOf = (x.per === '?' && beside?.noun === undefined) || alike ? beside : undefined;
    const own = counts.filter(
      (c) =>
        (pairOf === undefined ||
          c === pairOf ||
          (c.noun !== undefined && c.noun !== pairOf.noun && (c.noun in CALENDAR || c.noun === 'hour'))) &&
        c.pair !== 'from' &&
        c.of !== c.i &&
        !counts.some((y) => y.of === c.i) &&
        !(c.noun !== undefined && elsewhere.has(c.noun)),
    );
    const dens = Object.entries(x.dim)
      .filter(([k, n]) => n < 0 && !(k in target && target[k]! < 0))
      .map(([k]) => k);
    // "15% off £89 for 40 pieces": one price and how many of it
    if (dens.length === 0) {
      // "a dog walk is £13 and I do 6 a day, 5 days a week": as many times as it is done
      if (money.length === 1 && own.length > 0 && own.some((y) => y.per !== undefined && y.per in CALENDAR)) {
        const c = chain(target, [{ ...x, dim: { ...x.dim, '?': -1 } }], own);
        if (c !== undefined && c.up.length + c.down.length === own.length + 1) {
          for (const y of [...c.up, ...c.down]) used.add(y.i);
          parts.push(m.chain(c));
          continue;
        }
      }
      const c = own.find(
        (y) =>
          !used.has(y.i) &&
          y.kind === 'number' &&
          (money.length === 1 || (/\bat\s*$/i.test(x.before) && y.i === x.i + 1)) &&
          nextTo(x, y) &&
          byHand(text, x, y) &&
          Object.keys(y.dim).every((k) => !(k in CALENDAR)),
      );
      if (c !== undefined && Object.values(target).every((n) => n > 0)) {
        used.add(c.i);
        parts.push(times(q(m.take(c)), q(m.take(x, `Price for one ${one(c.thing ?? 'piece')}`))));
        continue;
      }
      parts.push(q(m.take(x)));
      continue;
    }
    const c = chain(target, [x], mineOf(m, x, own));
    if (c === undefined) return undefined;
    // "£1.20 for each extra item": the first is in the other price
    const first =
      /\b(?:extra|additional|further)\s+\p{L}+$/iu.test(x.said) && money.some((y) => y !== x && y.per === undefined)
        ? own.find((y) => y.noun === x.per)
        : undefined;
    if (first !== undefined && c.up.includes(first) && c.up.length === 2 && c.down.length === 0) {
      used.add(first.i);
      parts.push(times(minus(q(m.take(first)), 1), q(m.take(x))));
      continue;
    }
    for (const y of [...c.up, ...c.down]) used.add(y.i);
    parts.push(m.chain(c));
  }
  if (parts.length === 0) return undefined;
  // "minus a £150 deposit", "the school pays £600"
  const takes = money.map((x) => /\b(?:minus|less)\s+(?:an?\s+|the\s+|our\s+)?$/i.test(x.before) || paidBy(x) !== undefined);
  return parts.slice(1).reduce<Expr>((e, p, i) => (takes[i + 1] === true ? minus(e, p) : plus(e, p)), parts[0]!);
}
const nextTo = (a: Term, b: Term): boolean => Math.abs(a.i - b.i) === 1;
/** "£89 for 40 pieces", "40 × £89", "40 pieces at £89": so many of what has that price. */
const byHand = (text: string, x: Term, y: Term): boolean => {
  const gap = x.from < y.from ? text.slice(x.to, y.from) : text.slice(y.to, x.from);
  return x.from < y.from ? /^\s*(?:for|times|x|×|\*|by)\s*$/i.test(gap) : /^\s*(?:at|times|x|×|\*|@|of)\s*$/i.test(gap);
};
/** What goes on top and off, in the order it is said. */
function adjusted(m: Made, e: Expr, percents: readonly Term[]): Expr {
  let out = e;
  const gets = /\bwhat do (?:we|i) (?:get|keep|have left)\b|\bhow much do (?:we|i) (?:get|keep)\b/i.test(m.text);
  // "we pay the artist 60%, how much does she get?"
  const theirs =
    /\bhow much (?:does|do|will|would) (?:she|he|they|the \w+|it) (?:get|receive|earn|take|make)\b|\bwhat (?:does|do) (?:she|he|they|the \w+) (?:get|receive|earn)\b/i.test(
      m.text,
    );
  for (const p of percents) {
    const r =
      theirs && roleOf(p) === 'cut'
        ? 'share'
        : gets && roleOf(p) === 'top' && /\bfees?\b|\bcommission\b/i.test(near(p))
          ? 'cut'
          : roleOf(p);
    const id = q(m.take(p, nameForPercent(p, r)));
    out =
      r === 'top' || r === 'grow'
        ? more(out, id)
        : r === 'off' || r === 'cut' || r === 'lose'
          ? less(out, id)
          : r === 'inside'
            ? over(out, plus(1, share(id)))
            : r === 'keep'
              ? times(out, share(id))
              : times(out, share(id));
  }
  return out;
}

// ---- the ways ----------------------------------------------------------------------------------------------------------------------------------

type Way = (text: string, a: Asked, t: readonly Term[]) => Sum | undefined;
const parts = (t: readonly Term[]) => ({
  money: t.filter((x) => x.kind === 'money'),
  percents: t.filter((x) => x.kind === 'percent'),
  counts: t.filter((x) => x.kind === 'number'),
});

/** Shared out: by parts, or the same for each. */
const split: Way = (text, a, t) => {
  if (a.kind !== 'split') return undefined;
  const m = new Made(text, t);
  const r = ratioIn(text);
  const pot = t.find((x) => x.kind === 'money') ?? t.find((x) => x.kind === 'number');
  if (pot === undefined) return undefined;
  const id = m.take(pot, 'To share out');
  if (r !== undefined && r.parts.length >= 2) {
    const names = namesFor(text, r.parts.length);
    const people = t.find((x) => x !== pot && x.kind === 'number' && x.v === r.parts.length);
    if (people !== undefined) m.spend(people);
    const all = r.parts.map((n, i) =>
      m.quantity({ name: names === undefined ? `Part ${i + 1}` : `Parts for ${names[i]!}`, kind: 'number', value: n, said: r.said }),
    );
    const sum = allOf(
      all.map((x) => q(x)),
      plus,
    );
    const lines = all.map((x, i) =>
      m.line(
        names === undefined ? `Share ${i + 1}` : names[i]!,
        pot.kind,
        over(times(q(id), q(x)), sum),
        pot.thing !== undefined ? { unit: pot.thing } : {},
      ),
    );
    return m.done(lines[0]!);
  }
  const n = t.find((x) => x !== pot && x.kind === 'number');
  if (n === undefined) return undefined;
  const line = m.line('Each', pot.kind, over(q(id), q(m.take(n))), pot.thing !== undefined ? { unit: pot.thing } : {});
  return m.done(line);
};
function namesFor(text: string, n: number): readonly string[] | undefined {
  const x = /\bbetween\s+(.+?)(?:[.?!]|$)/i.exec(text)?.[1] ?? '';
  const names = x
    // "Mara, Jon and Lee 2:2:1"
    .replace(/[\s,]*\(?\b\d+(?:\s*[:/]\s*\d+)+\)?\s*$/, '')
    .split(/\s*,\s*|\s+and\s+/)
    .map((y) => y.trim())
    .filter((y) => /^\p{Lu}[\p{L} .'-]{0,24}$/u.test(y));
  return names.length === n ? names : undefined;
}

/** "£1,350 for 45 hours, what is that an hour?", "350 g cost £4.90, what is a kilo?" */
const rate: Way = (text, a, t) => {
  if (a.kind !== 'each' && a.kind !== 'left' && a.kind !== 'total') return undefined;
  const { money, percents, counts } = parts(t);
  if (money.length !== 1 || counts.length !== 1 || percents.length > 0) return undefined;
  const [x, n] = [money[0]!, counts[0]!];
  const said = /\b(?:per|for (?:a|one|each)|an?)\s+(\p{L}+)\b(?=[^\d£$€₹]*(?:$|\?|\bif\b|\bwhen\b|,))/iu.exec(
    text.slice(Math.max(0, text.search(/\b(?:what|how much)\b/i))),
  )?.[1];
  if (said === undefined || x.per !== undefined || Object.values(n.dim).some((v) => v < 0)) return undefined;
  const want = measureOf(said);
  const have = n.thing === undefined ? undefined : measureOf(n.thing);
  const key = want?.base ?? stem(said);
  if (n.noun !== key && !(want !== undefined && have !== undefined && want.base === have.base)) return undefined;
  const m = new Made(text, t);
  const k = want !== undefined && want.base === n.noun ? clean((want.scale ?? 1) / n.scale) : 1;
  const e = over(q(m.take(x)), q(m.take(n)));
  return m.done(m.line(`For one ${low(said)}`, 'money', k === 1 ? e : times(e, k)));
};

const average: Way = (text, a, t) => {
  if (a.kind !== 'average' || t.length < 2) return undefined;
  const [pot, n] = [t.find((x) => x.kind === 'money'), t.find((x) => x.kind === 'number')];
  if (t.length === 2 && pot !== undefined && n !== undefined) {
    const m = new Made(text, t);
    return m.done(m.line('Average', 'money', over(q(m.take(pot, 'All together')), q(m.take(n)))));
  }
  const kind = t[0]!.kind;
  const same = t.filter((x) => x.kind === kind);
  if (same.length < 2) return undefined;
  const m = new Made(text, t);
  const all = same.map((x, i) => q(m.take(x, `Number ${i + 1}`)));
  return m.done(m.line('Average', kind, over(allOf(all, plus), same.length)));
};

/** One number against another in percent: growth, a share, a margin, a markup. */
const percent: Way = (text, a, t) => {
  if (a.kind !== 'percent') return undefined;
  const { money, counts } = parts(t);
  const two = money.length >= 2 ? money : counts.length >= 2 ? counts : [...money, ...counts];
  if (two.length !== 2) return undefined;
  const m = new Made(text, t);
  const [x, y] = two as [Term, Term];
  if (a.of === 'margin' || a.of === 'markup') {
    const buy = [x, y].find((z) => /\b(?:buy|bought|cost|costs|pay|paid|purchase)\b[^,;]*$/i.test(z.before)) ?? (x.v < y.v ? x : y);
    const sell = buy === x ? y : x;
    const [b, s] = [q(m.take(buy, 'Buying price')), q(m.take(sell, 'Selling price'))];
    return m.done(m.line(a.of === 'margin' ? 'Margin' : 'Markup', 'percent', times(over(minus(s, b), a.of === 'margin' ? s : b), 100)));
  }
  if (
    a.of === 'growth' ||
    (a.of === 'share' && (x.pair === 'from' || /^\s*(?:\w+\s+){0,3}to\s*$/i.test(y.before)) && !/\bof\b/i.test(y.before))
  ) {
    const [f, g] = [q(m.take(x, 'Before')), q(m.take(y, 'After'))];
    return m.done(m.line('Change', 'percent', times(minus(over(g, f), 1), 100)));
  }
  // "640 of 2,000": the smaller of the larger
  const [part, all] = x.v <= y.v ? [x, y] : [y, x];
  const paid = a.of === 'left';
  const [p, w] = [q(m.take(part, paid ? 'So far' : 'Part')), q(m.take(all, 'All of it'))];
  return m.done(m.line(paid ? 'Still open' : 'Share', 'percent', paid ? times(over(minus(w, p), w), 100) : times(over(p, w), 100)));
};

/** Something taken with its percentages: raise, take off, without what is in it, so many percent of. */
const become: Way = (text, a, t) => {
  const { money, percents, counts } = parts(t);
  if (a.kind === 'each') return undefined;
  // "6% a year … in 3 years": again on what it has become
  const long =
    percents.length === 1
      ? counts.find(
          (x) =>
            x.noun !== undefined &&
            x.noun in CALENDAR &&
            Object.values(x.dim).every((n) => n === 1) &&
            (percents[0]!.per === x.noun ||
              new RegExp(
                `^[^£$€₹\\d]{0,24}\\b(?:a|per|each|every)\\s+${x.noun}\\b|^[^\\d]{0,40}\\d[\\d,]*\\s+\\w+\\s+(?:a|per|each|every)\\s+${x.noun}\\b`,
                'i',
              ).test(text.slice(percents[0]!.to))),
        )
      : undefined;
  const things = counts.filter((x) => x !== long);
  if (percents.length === 0) {
    const only = money.length === 1 && counts.length === 0 ? money[0]! : undefined;
    if (only === undefined || a.kind !== 'total' || a.every === undefined || only.per === undefined || !(only.per in CALENDAR))
      return undefined;
  }
  const base = money.length === 1 ? money[0]! : money.length === 0 && things.length === 1 ? things[0]! : undefined;
  if (base === undefined) return undefined;
  // "how much of it is tax?"
  if (a.kind === 'total' && a.within === true && percents.length === 1 && counts.length === 0) {
    const m = new Made(text, t);
    const [b, p] = [q(m.take(base, 'With it')), q(m.take(percents[0]!, 'Tax'))];
    const line = m.line('Without it', base.kind, over(b, plus(1, share(p))));
    return m.done(m.line('In it', base.kind, minus(b, ln(line))));
  }
  if (a.kind === 'total' && a.off === true && counts.length === 0 && percents.length > 0) {
    const m = new Made(text, t);
    const p = percents[0]!;
    let e: Expr = times(q(m.take(base)), share(q(m.take(p, nameForPercent(p, roleOf(p))))));
    const by = a.every === undefined ? undefined : stem(a.every);
    if (by !== undefined && by in CALENDAR && base.per !== undefined && base.per in CALENDAR && base.per !== by)
      e = CALENDAR[by]! > CALENDAR[base.per]! ? times(e, between(by, base.per)) : over(e, between(base.per, by));
    return m.done(m.line('Comes to', base.kind, e, base.thing !== undefined ? { unit: base.thing } : {}));
  }
  if (money.length === 1 && things.length > 0) return undefined;
  const m = new Made(text, t);
  const n = long === undefined ? undefined : q(m.take(long));
  const id = q(
    m.take(base, base.label !== '' && base.kind === 'money' ? undefined : base.thing !== undefined ? CAP(base.thing) : 'Amount'),
  );
  let e: Expr = id;
  const before =
    /\b(?:what|how much)\b[^?]*\b(?:before|originally|original price|full price|without the (?:discount|rise|increase))\b/i.test(text);
  for (const p of percents) {
    const r = roleOf(p);
    const x = q(m.take(p, nameForPercent(p, r)));
    if (r === 'inside') e = over(e, plus(1, share(x)));
    // "30% off, what did they cost before?"
    else if (before && n === undefined && r === 'off') e = over(e, minus(1, share(x)));
    else if (before && n === undefined && r === 'top') e = over(e, plus(1, share(x)));
    else if (r === 'off' || r === 'lose' || r === 'cut') e = n === undefined ? less(e, x) : times(e, power(minus(1, share(x)), n));
    else if (r === 'top' || r === 'grow') e = n === undefined ? more(e, x) : times(e, power(plus(1, share(x)), n));
    else e = times(e, share(x));
  }
  // "£240 a year, what is that a month?"
  const every = a.kind === 'total' || a.kind === 'become' ? (a.kind === 'total' ? a.every : undefined) : undefined;
  const by = every === undefined ? undefined : stem(every);
  if (by !== undefined && by in CALENDAR && base.per !== undefined && base.per in CALENDAR && base.per !== by)
    e = CALENDAR[by]! > CALENDAR[base.per]! ? times(e, between(by, base.per)) : over(e, between(base.per, by));
  const deposit = percents.length === 1 && roleOf(percents[0]!) === 'share' && /\b(?:still|left|rest|remain)/i.test(text);
  const line = m.line(
    deposit ? CAP(percents[0]!.label || 'This part') : 'Comes to',
    base.kind,
    e,
    base.thing !== undefined && base.kind === 'number' ? { unit: base.thing } : {},
  );
  if (deposit) {
    const open = m.line('Still to pay', base.kind, minus(id, ln(line)));
    if (/\b(?:how much|what)\b[^?]*\b(?:still|left|rest|remain\w*)\b/i.test(text) && !/\bhow much is (?:that|it)\b/i.test(text))
      return m.done(open);
  }
  return m.done(line);
};

/** How many of something, so that what comes in covers what goes out and what is wanted on top. */
const enough: Way = (text, a, t) => {
  if (a.kind !== 'count' && a.kind !== 'time' && !(a.kind === 'compare' && t.some((x) => x.pair === 'new'))) return undefined;
  if (a.kind === 'count' && a.more === true && t.some((x) => x.pair === 'from')) return undefined;
  const { money, percents, counts } = parts(t);
  const noun = a.kind === 'count' ? a.noun : '?';
  if (a.kind === 'time' && !/\bbreak[- ]?even\b/i.test(text)) return undefined;
  const wanted = money.filter(isWanted);
  const rest = money.filter((x) => !wanted.includes(x));
  const isFor = (x: Term): boolean =>
    (noun !== '?' && (x.dim[noun] ?? 0) < 0) ||
    ((x.dim['?'] ?? 0) < 0 && !counts.some((c) => nextTo(c, x) && c.i < x.i && /^\s*(?:at|for|@)?\s*$/i.test(x.before))) ||
    (noun === '?' && x.per !== undefined && x.per !== '?' && !(x.per in CALENDAR) && !counts.some((c) => c.noun === x.per)) ||
    (noun !== '?' &&
      x.per !== undefined &&
      x.per !== '?' &&
      x.per !== 'hour' &&
      !(x.per in CALENDAR) &&
      !counts.some((c) => c.noun === x.per) &&
      !rest.some((y) => y !== x && ((y.dim[noun] ?? 0) < 0 || (y.per !== undefined && !(y.per in CALENDAR))))) ||
    (noun !== '?' && x.per === undefined && stem(x.label.split(' ').at(-1) ?? '') === noun);
  const each = rest.filter(isFor);
  // "I buy plants for £3.20 and sell them for £7.50"
  const bought = (x: Term): boolean =>
    /\bbuy(?:ing)?\s+(?:\p{L}+\s+){1,3}(?:for|at)\s*$/iu.test(x.before) && !counts.some((c) => c.i === x.i - 1) && /\bsell\b/i.test(text);
  let prices = each.filter((x) => !isUnitCost(x) && !bought(x));
  const extra: Term[] = [];
  // "the caterer wants £16 a head and we charge £24"
  const charge = rest.find(
    (x) =>
      x.per === undefined &&
      /\b(?:we|i)\s+(?:only\s+)?(?:charge|ask|take|sell (?:it|them|each) (?:for|at)|get)\s*$|\b(?:tickets?|entry|entrance|admission)\s*(?:is|are|at|cost|:)?\s*$/i.test(
        x.before,
      ),
  );
  if (
    charge !== undefined &&
    prices.length > 0 &&
    prices.every((x) => !/\b(?:sell|sells|selling|sold|charge|charging|tickets?|entry|price)\b/i.test(x.before))
  ) {
    extra.push(...prices);
    prices = [charge];
  }
  if (prices.length > 1) {
    const sold = prices.filter((x) => /\b(?:sell|sells|selling|sold|charge|charging|price|tickets?|entry)\b/i.test(x.before));
    // "food £6.40 a head … tickets at £12": of two that are paid for one, the one that is not sold is what one costs
    if (sold.length === 1) {
      extra.push(...prices.filter((x) => x !== sold[0] && (x.per === '?' || x.per === noun || PERSON.test(x.perWord ?? ''))));
      prices = sold;
    }
  }
  // "a drink for each guest at £1.20", where tickets are what is sold: one guest for each
  const guests = rest.filter(
    (x) => !prices.includes(x) && !extra.includes(x) && PERSON.test(x.per ?? '-') && !counts.some((c) => c.noun === x.per),
  );
  if (prices.length === 1 && a.kind === 'count' && SOLD.test(noun)) extra.push(...guests);
  const unit = rest.filter(
    (x) => extra.includes(x) || bought(x) || (isUnitCost(x) && (each.includes(x) || /^\s*to (?:make|produce)\b/i.test(x.after))),
  );
  if (prices.length === 0) {
    // "members at £25 a month", "sold at £3"
    const p = rest.find(
      (x) =>
        !unit.includes(x) &&
        /\b(?:at|sells?|sold|charge|for)\s*$/i.test(x.before) &&
        (x.per === undefined || x.per in CALENDAR) &&
        (/\b(?:sells?|sold|charge)\b/i.test(x.before) ||
          new RegExp(`\\b${noun === '?' ? '\\w+' : noun}\\w*\\b[^£$€₹]{0,30}\\bat\\s*$`, 'i').test(x.before)),
    );
    if (p !== undefined) prices = [p];
  }
  // "14 people at £9" each time: what one of them brings in
  const heads =
    prices.length === 0
      ? rest.find((x) => x.per !== undefined && !unit.includes(x) && counts.some((c) => c.noun === x.per && c.i === x.i - 1))
      : undefined;
  if (heads !== undefined) prices = [heads];
  if (prices.length !== 1 || unit.length > 2) return undefined;
  const price = prices[0]!;
  const perTime =
    heads === undefined
      ? []
      : rest.filter((x) => x !== price && /^\s*(?:\w+\s+){0,3}(?:each time|every time|a time|per session|each session)\b/i.test(x.after));
  const fixed = rest.filter((x) => x !== price && !unit.includes(x) && !perTime.includes(x) && x.pair !== 'old');
  if (fixed.length === 0 && wanted.length === 0) return undefined;
  if (a.kind === 'count' && a.down === true) return undefined;
  const m = new Made(text, t);
  const thing =
    a.kind === 'count' && a.phrase !== ''
      ? a.phrase
      : price.per !== undefined && !(price.per in CALENDAR) && price.per !== '?'
        ? many(price.perWord!)
        : 'number to sell';
  const p = q(m.take(price, `Price per ${thing === 'number to sell' ? 'piece' : one(thing)}`));
  const costs: Expr[] = unit.map((x) =>
    q(
      m.take(
        x,
        x.label !== '' && !/^(?:price|cost)/i.test(x.label) && stem(x.label) !== noun
          ? x.label
          : `Cost per ${thing === 'number to sell' ? 'piece' : one(thing)}`,
      ),
    ),
  );
  // what is there already need not come in any more
  const there = fixed.filter(
    (x) =>
      /^\s*(?:\p{L}+\s+){0,2}already\b/iu.test(x.after) ||
      /\balready (?:has|have|got|raised|there)\s*(?:is\s*)?$/i.test(x.before) ||
      // "we raised £2,340 and need £5,000"
      (/\b(?:raised|saved|collected|put aside|have)\s*(?:about\s+|so far\s+)?$/i.test(x.before) &&
        rest.some(
          (y) =>
            y !== x && /\b(?:need|needs|needed|target|goal|want|after)\s*(?:is\s+|of\s+|to (?:raise|get|have|reach)\s+)?$/i.test(y.before),
        )),
  );
  if (there.length > 0) m.hear('already');
  // both by the month: each customer pays £35 a month, the rent is £2,400 a month
  const by = Object.keys(price.dim).find((d) => d in CALENDAR && price.dim[d]! < 0);
  const paid = [
    ...fixed
      .filter((x) => !there.includes(x))
      .map((x) => addend(m, x, counts, by !== undefined && x.dim[by] === -1 ? { $: 1, [by]: -1 } : { $: 1 })),
    ...there.map((x) => minus(0, q(m.take(x, 'There already')))),
  ];
  if (paid.some((x) => x === undefined)) return undefined;
  const want = wanted.map((x) => q(m.take(x, 'What you want to have')));
  let income: Expr = p;
  if (heads !== undefined) income = times(p, q(m.take(counts.find((c) => c.i === heads.i - 1)!)));
  for (const x of perTime) costs.push(q(m.take(x, 'Costs each time')));
  for (const c of percents) {
    const r = roleOf(c);
    const x = q(m.take(c, nameForPercent(c, r)));
    income = r === 'keep' ? times(income, share(x)) : r === 'top' ? more(income, x) : less(income, x);
  }
  const n = m.quantity({
    name: CAP(thing),
    kind: 'number',
    ...(thing !== 'number to sell' ? { unit: thing } : { unit: 'pieces' }),
    whole: true,
    ...(a.kind === 'count' && a.every !== undefined ? { per: a.every } : {}),
  });
  const comes = m.line('Comes in', 'money', times(q(n), income));
  const goes = m.line('Goes out', 'money', allOf([...(paid as Expr[]), ...costs.map((c) => times(q(n), c))], plus));
  const left = m.line('Left over', 'money', minus(ln(comes), ln(goes)));
  const at = want.length > 0 ? m.line('More than you want', 'money', minus(ln(left), allOf(want, plus))) : left;
  const goal: Goal = { line: at, op: 'least', value: 0 };
  const adds = { line: goes, each: n };
  const [now, old] = [t.find((x) => x.pair === 'new'), t.find((x) => x.pair === 'old')];
  if (now !== undefined && old !== undefined && m.has(now)) {
    m.spend(old);
    return m.done(n, { free: n, goal, adds, before: { [m.take(now)]: old.v } });
  }
  return m.done(n, { free: n, goal, adds });
};

/** How much has to be sold when a part of each sale stays. */
const sales: Way = (text, a, t) => {
  if (a.kind !== 'sales' && !(a.kind === 'total' && t.some((x) => x.kind === 'percent' && roleOf(x) === 'keep'))) return undefined;
  const { money, percents } = parts(t);
  const keep = percents.find((x) => ['keep', 'share', 'cut'].includes(roleOf(x)));
  const cents = money.find(
    (x) =>
      /^(?:dollar|pound|euro)$/i.test(x.per ?? '') ||
      /^\s*(?:on|of|from|in|out of)\s+(?:every|each|a|the)\s+(?:dollar|pound|euro)/i.test(x.after),
  );
  const costs = money.filter((x) => x !== cents);
  if ((keep === undefined && cents === undefined) || costs.length === 0) return undefined;
  const m = new Made(text, t);
  const out = allOf(
    costs.map((x) => q(m.take(x, isWanted(x) ? 'What you want to have' : undefined))),
    plus,
  );
  const part: Expr =
    keep !== undefined
      ? roleOf(keep) === 'cut'
        ? minus(1, share(q(m.take(keep, 'Taken off'))))
        : share(q(m.take(keep, 'What you keep of each sale')))
      : q(m.take(cents!, 'What you keep of each one'));
  const line = m.line(
    a.kind === 'sales' && a.more === true ? 'More to sell' : 'To sell',
    'money',
    over(out, part),
    costs[0]!.per !== undefined && costs[0]!.per in CALENDAR ? { per: costs[0]!.per } : {},
  );
  return m.done(line);
};

/** What one has to cost: what goes out and what is wanted, over how many there are; or the cost of one and a margin. */
const each: Way = (text, a, t) => {
  if (a.kind !== 'each' && a.kind !== 'total') return undefined;
  const { money, percents, counts } = parts(t);
  const keep = percents.find((x) => roleOf(x) === 'keep');
  const m = new Made(text, t);
  // "£900 a day, 12 of us, and a 35% margin": what one costs, and the margin on it
  if (
    a.kind === 'each' &&
    keep !== undefined &&
    money.length === 1 &&
    counts.length === 1 &&
    percents.length === 1 &&
    counts[0]!.per === undefined &&
    counts[0]!.noun !== undefined &&
    !(counts[0]!.noun in CALENDAR) &&
    counts[0]!.noun !== 'hour' &&
    /\bmargin\b/i.test(near(keep))
  ) {
    const c = m.line('Cost of one', 'money', over(q(m.take(money[0]!, 'What it costs you')), q(m.take(counts[0]!))));
    return m.done(m.line('Price', 'money', over(ln(c), minus(1, share(q(m.take(keep, 'Margin')))))));
  }
  if (keep !== undefined && money.length === 1 && counts.length === 0) {
    const c = q(m.take(money[0]!, 'What it costs you'));
    return m.done(m.line('Price', 'money', over(c, minus(1, share(q(m.take(keep, 'Margin')))))));
  }
  if (a.kind !== 'each') return undefined;
  if (/\bor\b/i.test(text) && money.length > 1) return undefined;
  const cuts = percents.filter((x) => roleOf(x) === 'cut');
  if (money.length === 1 && counts.length === 0 && isWanted(money[0]!) && cuts.length === 1 && percents.length === 1)
    return m.done(
      m.line(
        'To ask for',
        'money',
        over(q(m.take(money[0]!, 'What you want to have')), minus(1, share(q(m.take(cuts[0]!, tax(cuts[0]!) ? 'Tax' : 'Taken off'))))),
      ),
    );
  // "what does each pay?": the whole over however many there are
  const heads = counts.filter(
    (x) =>
      x.noun !== undefined && Object.values(x.dim).every((y) => y > 0) && !(x.noun in CALENDAR) && measureOf(x.thing ?? '') === undefined,
  );
  const missing = /\b(?:can't|cannot|won't|don't|do not|doesn't)\s+(?:pay|come|give)\b/i.test(text);
  if (
    a.per === undefined &&
    money.length > 0 &&
    heads.length >= 1 &&
    money.every((x) => Object.values(x.dim).every((y) => y > 0)) &&
    /\b(?:each|everybody|everyone)\b/i.test(text)
  ) {
    const e = totalOf(m, money, []);
    const n = heads[0]!;
    if (e !== undefined && (heads.length === 1 || (heads.length === 2 && missing))) {
      if (missing) m.hear('not');
      const many: Expr = heads.length === 1 ? q(m.take(n)) : minus(q(m.take(n)), q(m.take(heads[1]!, 'Who do not pay')));
      return m.done(m.line('For each', 'money', over(adjusted(m, e, percents), many)));
    }
  }
  // "I want to double my money"
  if (money.length === 1 && counts.length === 0 && percents.length === 0 && /\b(?:double|triple)\b/i.test(text) && a.sell === true) {
    m.hear('double', 'triple');
    const k = m.quantity({
      name: 'Times what it costs',
      kind: 'number',
      value: /\btriple\b/i.test(text) ? 3 : 2,
      said: /\btriple\b/i.test(text) ? 'triple' : 'double',
    });
    return m.done(m.line('Price', 'money', times(q(m.take(money[0]!, 'What it costs you')), q(k))));
  }
  const wanted = money.filter(isWanted);
  const rest = money.filter((x) => !wanted.includes(x));
  const by = a.per === undefined ? undefined : (measureOf(a.per)?.base ?? a.per);
  // "over how many": what is counted like the thing asked for, or the only number of things there is
  const things = counts.filter((x) => Object.values(x.dim).every((n) => n > 0));
  const n =
    things.find((x) => by !== undefined && x.noun === by) ??
    (things.length === 1 ? things[0] : undefined) ??
    things.find((x) => (x.dim['?'] ?? 0) > 0) ??
    (things.length === 1 ? things[0] : undefined);
  // "three friends, 4 nights at $165 and a $90 fee, how much each?"
  if (
    by === undefined &&
    heads.length === 1 &&
    wanted.length === 0 &&
    money.some((x) => x.per !== undefined) &&
    /\b(?:how much|what)\b[^?]*\b(?:each|everybody|everyone)\b/i.test(text)
  ) {
    const e = totalOf(
      m,
      money,
      counts.filter((x) => x !== heads[0]),
    );
    if (e !== undefined) return m.done(m.line('For each', 'money', over(adjusted(m, e, percents), q(m.take(heads[0]!)))));
  }
  // "a 3 hour class with 14 people, the room is £45 an hour, I want £150": those who come pay, they do not work
  const come =
    by === undefined && a.sell === true
      ? counts.filter((x) => x.noun === 'person' && x.per === undefined && /\b(?:with|there are|we are|if|when)\s*$/i.test(x.before))
      : [];
  if (come.length === 1 && (wanted.length > 0 || rest.length > 1)) {
    const e =
      rest.length === 0
        ? undefined
        : totalOf(
            m,
            rest,
            counts.filter((x) => x !== come[0]),
          );
    if (e !== undefined || rest.length === 0) {
      const all = m.line(
        'Together',
        'money',
        adjusted(m, allOf([...(e !== undefined ? [e] : []), ...wanted.map((x) => q(m.take(x, 'What you want to have')))], plus), percents),
      );
      return m.done(m.line('Price per person', 'money', over(ln(all), q(m.take(come[0]!)))));
    }
  }
  // "what do I charge for 40 scarves, if the wool cost £320 and I want £600?": all of them together, and one
  if (
    by === undefined &&
    a.sell === true &&
    n !== undefined &&
    things.length === 1 &&
    counts.length === 1 &&
    n.noun !== undefined &&
    n.noun !== 'hour' &&
    !(n.noun in CALENDAR) &&
    money.every((x) => x.per === undefined) &&
    (wanted.length > 0 || money.length > 1)
  ) {
    const all = m.line(
      'Together',
      'money',
      adjusted(m, allOf([...rest.map((x) => q(m.take(x))), ...wanted.map((x) => q(m.take(x, 'What you want to have')))], plus), percents),
    );
    return m.done(m.line(`Price per ${one(n.thing ?? 'piece')}`, 'money', over(ln(all), q(m.take(n)))));
  }
  const perOne = rest.filter((x) => (x.dim['?'] ?? 0) < 0 || (by !== undefined && (x.dim[by] ?? 0) < 0));
  const once = rest.filter((x) => !perOne.includes(x));
  if (
    by !== undefined &&
    once.length + wanted.length > 0 &&
    n !== undefined &&
    (wanted.length > 0 || perOne.length > 0 || rest.length > 1 || !counts.some((x) => x.dim[by ?? ''] === -1))
  ) {
    const others = counts.filter((x) => x !== n);
    const fixed = once.map((x) => addend(m, x, others));
    if (fixed.some((x) => x === undefined)) return undefined;
    const want = wanted.map((x) => q(m.take(x, 'What you want to have')));
    const over1 = over(
      allOf([...(fixed as Expr[]), ...want], plus),
      q(m.take(n, n.thing === undefined ? CAP(a.phrase ?? 'number') + 's' : undefined)),
    );
    const all = allOf([over1, ...perOne.map((x) => q(m.take(x)))], plus);
    const unit = a.phrase === undefined ? undefined : measureOf(a.phrase);
    const k = unit === undefined || unit.scale === n.scale ? 1 : clean(unit.scale / n.scale);
    return m.done(
      m.line(
        a.sell === true ? `Price per ${a.phrase ?? 'piece'}` : `Cost of one ${a.phrase ?? 'piece'}`,
        'money',
        adjusted(m, k === 1 ? all : times(all, k), percents),
      ),
    );
  }
  return undefined;
};

/** What is left: what comes in less what goes out. */
const left: Way = (text, a, t) => {
  if (a.kind !== 'left') return undefined;
  const { money, percents, counts } = parts(t);
  if (money.length === 0) return undefined;
  const paidTo = (x: Term): boolean =>
    STAFF.test(/(\p{L}+)\s+at\s*$/iu.exec(x.before)?.[1] ?? '') || STAFF.test(t[x.i - 1]?.thing?.split(' ').at(-1) ?? '');
  const ins = money.filter(
    (x) =>
      (!paidTo(x) &&
        /\b(?:sell|sells|selling|sold|(?<!\b(?:service|standing|cleaning|extra|late|a|the) )charge|pays?|paying|at|tickets?|entry|entrance|admission|comes in|takes?)\b[^£$€₹]*$/i.test(
          x.before,
        ) &&
        !isUnitCost(x)) ||
      /^\s*(?:comes in|coming in|in sales|of sales)\b/i.test(x.after),
  );
  if (ins.length === 0) {
    // "8 people pay £45 each", "I rent out a room for £55"
    const who = money.find(
      (x) =>
        (/^\s*(?:each\s+)?pays?\s*$/i.test(x.before) && (t[x.i - 1]?.noun === 'person' || PERSON.test(t[x.i - 1]?.thing ?? ''))) ||
        /\b(?:rent|let|hire)(?:ing)? (?:it |them )?out\b[^£$€₹]*$/i.test(x.before) ||
        // "I shoot weddings for £1,600", "we let a flat for £1,150"
        (x.i === 0 && /(?:^|[.!]\s)\s*(?:i|we)\s+(?!pay|buy|spend|bought|spent|need)\p{L}+\s+(?:\p{L}+\s+){1,3}for\s*$/iu.test(x.before)),
    );
    if (who !== undefined) ins.push(who);
  }
  // "how much is left of a £5,000 grant after …", "what do I keep of a £3.50 card?"
  const from = money.find((x) => /\b(?:left (?:of|from|out of)|out of)\s+(?:an?\s+|the\s+|my\s+|our\s+)?$/i.test(x.before));
  if (from !== undefined) ins.splice(0, ins.length, from);
  if (ins.length === 0) {
    const pot =
      money.find((x) =>
        /\b(?:left of|keep of|out of|of|from|have|got|with|budgeted|budget(?: is| was| of)?)\s+(?:an?\s+|the\s+|my\s+|our\s+)?$/i.test(
          x.before,
        ),
      ) ?? (money.length === 1 ? money[0] : undefined);
    if (pot !== undefined) ins.push(pot);
  }
  // "camp is £75 per child, 34 children, …": what is said first is what they pay
  if (ins.length === 0 && money.length > 1 && money[0]!.i === 0 && !isUnitCost(money[0]!) && counts.some((c) => c.noun === money[0]!.per))
    ins.push(money[0]!);
  if (ins.length === 0) return undefined;
  const first = ins[0]!;
  const outs = money.filter((x) => x !== first);
  const m = new Made(text, t);
  const target: Dim = { $: 1 };
  // "what do I keep per candle": of one, where nobody says how many
  const alone =
    first.per === undefined && money.some((x) => x !== first && x.per !== undefined && stem(first.label.split(' ').at(-1) ?? '') === x.per)
      ? stem(first.label.split(' ').at(-1)!)
      : first.per !== undefined &&
          !(first.per in CALENDAR) &&
          first.per !== 'hour' &&
          !counts.some((c) => Object.values(c.dim).some((n) => n > 0))
        ? first.per
        : undefined;
  const inside = alone !== undefined ? q(m.take(first)) : totalOf(m, [first], counts, timed(first, counts, target));
  if (inside === undefined) return undefined;
  const income = m.line(
    'Comes in',
    'money',
    adjusted(
      m,
      inside,
      percents.filter((x) => ['off', 'top', 'inside'].includes(roleOf(x))),
    ),
  );
  const cuts = percents.filter((x) => ['cut', 'keep', 'share', 'lose'].includes(roleOf(x)));
  const goes: Expr[] = [];
  const many = counts.filter((c) => (c.dim[first.per ?? ''] ?? 0) > 0 || (first.per === '?' && c.i === first.i - 1));
  for (const x of outs) {
    // "80 at £14 with £9 cost": what one of them costs
    if (
      alone === undefined &&
      x.per === undefined &&
      many.length === 1 &&
      isUnitCost(x) &&
      /^\s*(?:cost\b|to (?:make|produce|buy)|of (?:ingredients?|materials?))/i.test(x.after) &&
      x.i > first.i
    ) {
      goes.push(times(q(m.take(many[0]!)), q(m.take(x, 'Cost of one'))));
      continue;
    }
    // "60 shirts for £510": all of them
    const bought = counts.find((c) => c.i === x.i - 1 && /^\s*for\s*$/i.test(x.before));
    if (bought !== undefined && x.per === undefined) {
      m.spend(bought);
      goes.push(q(m.take(x, `${CAP(bought.thing ?? 'things')} bought`)));
      continue;
    }
    if (alone !== undefined && Object.values(x.dim).some((n) => n < 0) && x.per !== alone && x.per !== '?') return undefined;
    if (alone !== undefined) {
      goes.push(q(m.take(x)));
      continue;
    }
    const e = addend(m, x, counts, timed(x, counts, target)) ?? addend(m, x, counts);
    if (e === undefined) return undefined;
    goes.push(e);
  }
  for (const p of cuts)
    goes.push(
      roleOf(p) === 'keep'
        ? times(ln(income), minus(1, share(q(m.take(p, 'What you keep of it')))))
        : times(ln(income), share(q(m.take(p, 'Taken off')))),
    );
  if (goes.length === 0) return m.done(income);
  const out = m.line('Goes out', 'money', allOf(goes, plus));
  return m.done(m.line('Left over', 'money', minus(ln(income), ln(out))), {
    adds: { line: out, ...(many.length === 1 && m.has(many[0]!) ? { each: m.take(many[0]!) } : {}) },
  });
};
/** For as long as its own words say: what is paid by the week is left by the week. */
const timed = (x: Term, counts: readonly Term[], target: Dim): Dim => {
  const by =
    Object.keys(x.dim).find((k) => k in CALENDAR && x.dim[k]! < 0) ??
    counts.flatMap((c) => Object.keys(c.dim).filter((k) => k in CALENDAR && c.dim[k]! < 0))[0];
  return by === undefined || counts.some((c) => (c.dim[by] ?? 0) > 0) ? target : { ...target, [by]: -1 };
};

/** How long a pot lasts, how long it takes to save, when it has paid for itself. */
const lasts: Way = (text, a, t) => {
  if (a.kind !== 'time') return undefined;
  const { money, counts, percents } = parts(t);
  if (percents.length > 0) return undefined;
  const pots = money.filter((x) => Object.values(x.dim).every((n) => n > 0));
  const flows = money.filter((x) => Object.keys(x.dim).some((k) => k in CALENDAR && x.dim[k]! < 0));
  const m = new Made(text, t);
  // "£175 comes in and £430 goes out every month"
  const often = /\b(?:every|each|a|per)\s+(day|week|month|year)\b/i.exec(text)?.[1]?.toLowerCase();
  const goes = money.find((x) => /^\s*(?:goes|go|going)\s+out\b/i.test(x.after));
  const comes = money.find((x) => /^\s*(?:comes|come|coming)\s+in\b/i.test(x.after));
  if (often !== undefined && goes !== undefined && comes !== undefined && money.length === 3) {
    const pot = money.find((x) => x !== goes && x !== comes)!;
    const id = m.quantity({ name: CAP(`${often}s`), kind: 'number', unit: `${often}s` });
    const net = minus(q(m.take(goes, 'Goes out')), q(m.take(comes, 'Comes in')));
    const all = m.line('There', 'money', q(m.take(pot, 'In the pot')));
    const l = m.line('Still there', 'money', minus(ln(all), times(q(id), net)));
    return m.done(id, { free: id, goal: { line: l, op: 'least', value: 0 }, adds: { line: all } });
  }
  if (pots.length === 1 && flows.length === 2) {
    const inn =
      flows.find((x) => /\bcomes? in\b|\bearn|\bcoming in\b|\bin\s+and\b/i.test(near(x)) && !/\bgoes out\b/i.test(x.after.slice(0, 14))) ??
      flows[0]!;
    const out = flows.find((x) => x !== inn)!;
    const by = out.per!;
    const net = minus(q(m.take(out, 'Goes out')), q(m.take(inn, 'Comes in')));
    const id = m.quantity({ name: CAP(`${by}s`), kind: 'number', unit: `${by}s` });
    const l = m.line('Still there', 'money', minus(q(m.take(pots[0]!, 'In the pot')), times(q(id), net)));
    return m.done(id, { free: id, goal: { line: l, op: 'least', value: 0 } });
  }
  // "our savings are £6,500, we put in £150 a month, when do we have £10,000?"
  const start =
    pots.length === 2
      ? pots.find((x) => /\b(?:savings?|already|start|now|have|got|there is)\b/i.test(near(x)) && pots.every((y) => y === x || y.v > x.v))
      : undefined;
  if (start !== undefined) m.hear('already');
  if ((pots.length !== 1 && start === undefined) || flows.length > 1) return undefined;
  const pot = pots.find((x) => x !== start)!;
  const by =
    flows[0]?.per ??
    (a.unit !== undefined ? stem(a.unit) : counts.flatMap((c) => Object.keys(c.dim).filter((k) => k in CALENDAR && c.dim[k]! < 0))[0]);
  if (by === undefined || !(by in CALENDAR)) return undefined;
  const rate = chain({ $: 1, [by]: -1 }, [...money.filter((x) => x !== pot && x !== start)], counts);
  if (rate === undefined) return undefined;
  const pays =
    /\b(?:paid|pays?) for (?:itself|themselves)\b|\bpay (?:for itself|back)\b|\bbuying\b|\bcheaper\b|\bwins?\b|\b(?:buying|it|that|this)\s+(?:has\s+)?pays? off\b/i.test(
      text,
    );
  const saves =
    !pays &&
    /\b(?:save|savings?|need|owe|putting away|put away|pay back|paid back|pay off|paid off|can pay|loan|debt|borrow\w*|put in|raise|earn|make|collect)\b/i.test(
      text,
    ) &&
    !/\bspend|\blast\b|\bgo(?:ing|es)? out\b|\bcarry on\b|\brun out\b|\bempty\b/i.test(text);
  const id = m.quantity({ name: CAP(`${by}s`), kind: 'number', unit: `${by}s`, ...(pays || saves ? { whole: true as const } : {}) });
  const flow = m.chain(rate, (x) => (x === flows[0] ? (pays ? undefined : saves ? 'Put away' : 'Goes out') : undefined));
  const p = q(m.take(pot, pays ? undefined : saves ? 'What you need' : 'In the pot'));
  const sum = m.line(pays ? 'Brought in' : saves ? 'Saved' : 'Used', 'money', times(q(id), flow));
  const all = m.line(
    pays ? 'Costs' : saves ? 'Needed' : 'There',
    'money',
    start === undefined ? p : minus(p, q(m.take(start, 'There already'))),
  );
  const l = m.line(
    pays ? 'Ahead by' : saves ? 'More than you need' : 'Still there',
    'money',
    pays || saves ? minus(ln(sum), ln(all)) : minus(ln(all), ln(sum)),
  );
  return m.done(id, { free: id, goal: { line: l, op: 'least', value: 0 }, adds: { line: all } });
};

/** The same work with more or fewer hands. */
const hands: Way = (text, a, t) => {
  if (a.kind !== 'time' && a.kind !== 'count') return undefined;
  const people = t.filter(
    (x) =>
      x.kind === 'number' &&
      x.noun !== undefined &&
      !(x.noun in CALENDAR) &&
      measureOf(x.thing ?? '') === undefined &&
      Object.values(x.dim).every((n) => n > 0),
  );
  const time = t.filter(
    (x) =>
      x.kind === 'number' &&
      (x.dim['hour'] === 1 || Object.keys(x.dim).some((k) => k in CALENDAR && x.dim[k] === 1)) &&
      Object.values(x.dim).every((n) => n > 0),
  );
  if (people.length !== 2 || time.length !== 1 || t.length !== 3 || people[0]!.noun !== people[1]!.noun) return undefined;
  const m = new Made(text, t);
  const [p, h, n] = [q(m.take(people[0]!, 'Hands before')), q(m.take(time[0]!, 'Time it took')), q(m.take(people[1]!, 'Hands now'))];
  return m.done(m.line('Time it takes', 'number', over(times(p, h), n), { unit: time[0]!.thing! }));
};

/** How many of one thing, by what each number is counted in: litres for a wall, buses for children, hours for deliveries. */
const howMany: Way = (text, a, t) => {
  if (a.kind !== 'count' && a.kind !== 'time') return undefined;
  const { percents, counts, money } = parts(t);
  const m = new Made(text, t);
  if (a.kind === 'time') {
    const units = a.unit !== undefined ? [stem(a.unit)] : ['hour', 'day', 'week', 'month', 'year'];
    let best: { readonly c: Chain; readonly u: string } | undefined;
    // "3 people, 1,800 boxes, each packs 150 a day"
    const own = counts.find(
      (x) => /\beach\s+\p{L}+\s*$/iu.test(x.before) && x.per !== undefined && (x.per in CALENDAR || x.per === 'hour'),
    );
    const hands0 = own === undefined ? undefined : counts.find((x) => x !== own && x.noun === 'person' && x.per === undefined);
    const work =
      own === undefined || hands0 === undefined || counts.length !== 3 || t.length !== 3
        ? undefined
        : counts.find((x) => x !== own && x !== hands0);
    if (own !== undefined && hands0 !== undefined && work !== undefined && (a.unit === undefined || stem(a.unit) === own.per))
      return m.done(
        m.line(
          CAP(`${own.per!}s`),
          'number',
          over(
            q(m.take(work)),
            times(q(m.take(hands0)), q(m.take(own, `What each does in ${own.per === 'hour' ? 'an hour' : `a ${own.per!}`}`))),
          ),
          { unit: `${own.per!}s` },
        ),
      );
    for (const u of units) {
      const c = chain(
        dimOf(u),
        [],
        t.filter((x) => x.kind !== 'percent'),
        2.5,
      );
      if (c !== undefined && c.up.length + c.down.length >= 2 && (best === undefined || c.score > best.c.score + 1e-9)) best = { c, u };
    }
    if (best === undefined) return undefined;
    // where only minutes were said, the answer is in minutes
    if (best.u === 'hour' && a.unit === undefined && /\bminutes?\b/i.test(text) && !/\bhours?\b/i.test(text))
      return m.done(m.line('Minutes', 'number', m.chain({ ...best.c, factor: clean(best.c.factor * 60) }), { unit: 'minutes' }));
    return m.done(m.line(CAP(`${best.u}s`), 'number', m.chain(best.c), { unit: `${best.u}s` }));
  }
  const thing = a.phrase;
  const packs =
    a.down !== true &&
    money.length === 1 &&
    (/\b(?:and|,)\s+(?:what|how much)\b[^?]*\b(?:cost|come|pay|total)/i.test(text) ||
      (/\bat\s*$/i.test(money[0]!.before) && Object.values(money[0]!.dim).every((n) => n > 0 || n === -1)))
      ? money[0]
      : undefined;
  if (money.length > 0 && a.down !== true && packs === undefined) return undefined;
  if (percents.length > 0) {
    // "40% of the 260 guests"
    const base = counts.length === 1 ? counts[0]! : undefined;
    if (base === undefined) return undefined;
    // "15% don't renew, how many stay?", "two thirds are taken, how many are free?"
    const p = percents[0]!;
    if (
      a.noun !== '?' &&
      base.noun !== a.noun &&
      percents.length === 1 &&
      /\b(?:want|need|get|have)\b/i.test(`${base.before.slice(-30)}`) &&
      /^\s*of\b/i.test(text.slice(p.to))
    )
      return m.done(
        m.line(CAP(thing === '' ? 'Number' : thing), 'number', up(over(q(m.take(base)), share(q(m.take(p))))), {
          unit: thing,
          whole: true,
        }),
      );
    const gone =
      /^[^.?!]{0,60}?\b(?:don't|do not|doesn't|won't|didn't|aren't|are not|(?:are|is|were) (?:\w+ )?(?:taken|sold|gone|booked|reserved|used|full|broken|missing|ill|away|eaten)|cancel\w*|leaves?|left|drop out|no[- ]shows?|fails?|failed|quit|stay away)\b/i.exec(
        text.slice(p.to).split(/\bhow many\b/i)[0]!,
      );
    const rest =
      gone !== null &&
      percents.length === 1 &&
      roleOf(p) === 'share' &&
      !/\b(?:don't|do not|won't|cancel\w*|leave|taken|sold|gone|booked|missing|broken|fail\w*)\b/i.test(
        text.slice(text.search(/\bhow many\b/i)),
      );
    if (rest) {
      m.hear('not');
      return m.done(
        m.line(CAP(thing === '' ? 'Number' : thing), 'number', less(q(m.take(base)), q(m.take(p, 'Not among them'))), {
          unit: base.thing ?? thing,
        }),
      );
    }
    return m.done(
      m.line(CAP(thing === '' ? 'Comes to' : thing), 'number', adjusted(m, q(m.take(base)), percents), { unit: base.thing ?? thing }),
    );
  }
  // of what is measured: "how much paint" in litres, "how many packs"
  const own = { ...a.dim };
  const by = a.every !== undefined && stem(a.every) in CALENDAR ? stem(a.every) : undefined;
  const targets: Dim[] = by !== undefined ? [{ ...own, [by]: -1 }, own] : [own];
  if (a.dim['?'] === undefined && !counts.some((x) => x.dim[a.noun] !== undefined)) {
    for (const x of counts) for (const k of Object.keys(x.dim)) if (x.dim[k] === -1 && !(k in CALENDAR)) targets.push({ [k]: 1 });
  }
  // "how much rice": in grams, where grams are said
  for (const k of ['gram', 'litre', 'metre'])
    if (counts.some((x) => x.dim[k] === 1) && a.dim['?'] === undefined && measureOf(a.noun) === undefined && /\bhow much\b/i.test(text))
      targets.push({ [k]: 1 });
  // "5 fit in one car" says what one holds, and not how many there may be at most
  // "tables of 8", "a bag fills 6 pots": what one of them holds; "a bag takes 0.8 m" is what one of them uses up
  const holds =
    a.noun !== '?' &&
    counts.some(
      (x) =>
        x.dim[a.noun] === -1 &&
        x.noun !== undefined &&
        !/\b(?:takes?|needs?|uses?|requires?)\s*(?:about\s+|up\s+)?$/i.test(x.before) &&
        measureOf(x.thing?.split(' ').at(-1) ?? '') === undefined,
    );
  const has =
    (a.down === true && !/\bhow many\b[^?]*\b(?:do|will|must|should) (?:we|i) need\b/i.test(text)) ||
    (!holds && /\b(?:i|we)(?:'ve| have) (?:got )?(?:\d|only)/i.test(text)) ||
    /\bout of\b/i.test(text);
  // "8 stewards for every 250 guests, how many for 1,100?"
  if (a.dim['?'] !== undefined)
    for (const x of counts) if (x.noun !== undefined && x.per !== undefined && !(x.per in CALENDAR)) targets.push({ [x.noun]: 1 });
  for (const target of targets) {
    const c = chain(target, a.down === true ? money : [], counts, 2.5);
    if (c === undefined || c.up.length + c.down.length < 2) continue;
    const base = Object.keys(target)[0]!;
    const unit = t.find((x) => x.per === base)?.perWord;
    // in what was asked for: kilometres and not metres
    const asked = measureOf(a.noun === base ? (thing.split(' ').at(-1) ?? '') : '');
    const e0 = m.chain(asked === undefined || asked.scale === 1 ? c : { ...c, factor: c.factor / asked.scale });
    const e = e0;
    const whole = !['hour', 'gram', 'litre', 'metre', 'day', 'week', 'month', 'year'].includes(base) && !/^(?:drops?|hours?)$/i.test(thing);
    const k =
      asked !== undefined
        ? asked.shown
        : base in { hour: 1, gram: 1, litre: 1, metre: 1 }
          ? { hour: 'hours', gram: 'g', litre: 'litres', metre: 'm' }[base as 'hour']
          : base in CALENDAR
            ? `${base}s`
            : thing || (unit !== undefined ? `${unit}s` : 'pieces');
    const line = m.line(CAP(thing === '' ? 'Number' : thing), 'number', whole && (c.down.length > 0 || c.factor !== 1) ? up(e) : e, {
      unit: k,
      ...(whole ? { whole: true as const } : {}),
    });
    if (packs !== undefined) m.line('Comes to', 'money', times(ln(line), q(m.take(packs, `Price per ${one(thing || 'piece')}`))));
    if (has && whole) {
      // whole ones that can be paid for: rounded down
      const x = lineOf({ lines: m.lines }, line)!;
      m.lines[m.lines.indexOf(x)] = { ...x, expr: minus(times(-1, up(times(-1, e))), 0) };
    }
    return m.done(line);
  }
  return undefined;
};

/** From one price to another, a few customers fewer: what that does, and how many one could lose. */
const change: Way = (text, a, t) => {
  if (a.kind !== 'compare' && a.kind !== 'total' && a.kind !== 'left') return undefined;
  const { money, percents, counts } = parts(t);
  const from = t.find((x) => x.pair === 'from');
  const to = t.find((x) => x.pair === 'to');
  if (from !== undefined && to !== undefined && from.kind === 'money' && a.kind === 'compare') {
    const m = new Made(text, t);
    const costly =
      /\b(?:costs?|ingredients?|rent|wages?|materials?|fee|fees)\b/i.test(from.before) ||
      /\b(?:costs?|ingredients?|rent|wages?)\b/i.test(near(from));
    const others = money.filter((x) => x !== from && x !== to);
    const [f, g] = [m.take(from, costly ? 'Cost before' : 'Price before'), m.take(to, costly ? 'Cost now' : 'Price now')];
    const lose = percents.find((x) => ['lose', 'off', 'share'].includes(roleOf(x)));
    // "if 3 stop coming"
    const gone = counts.find(
      (x) =>
        /^\s*(?:stop|leave|drop|quit|don't|do not|won't|fewer|less|people stop|of them (?:stop|leave))\b/i.test(x.after) ||
        /\b(?:stop|leave|fewer|drop)\b/i.test(x.said) ||
        /\b(?:lose|losing|lost)\s*$/i.test(x.before),
    );
    const n = counts.find((x) => x !== gone && Object.values(x.dim).some((y) => y > 0));
    if (gone !== undefined && n === undefined) return undefined;
    if (n === undefined) {
      if (others.length > 0) return undefined;
      const kept: Expr = lose === undefined ? 1 : minus(1, share(q(m.take(lose, 'Customers you lose'))));
      const l = m.line(costly ? 'Costs change by' : 'Takings change by', 'percent', times(minus(times(over(q(g), q(f)), kept), 1), 100));
      if (!costly) m.line('You could lose', 'percent', times(minus(1, over(q(f), q(g))), 100));
      return m.done(l);
    }
    const many = q(m.take(n));
    const now: Expr =
      gone !== undefined
        ? minus(many, q(m.take(gone, 'Who stop coming')))
        : lose === undefined
          ? many
          : less(many, q(m.take(lose, 'Customers you lose')));
    const cost = others.find((x) => isUnitCost(x)) ?? undefined;
    const price = others.find((x) => x !== cost);
    if (costly) {
      if (price !== undefined) m.spend(price);
      const l = m.line(
        'Changes what is left by',
        'money',
        times(times(minus(q(g), q(f)), now), -1),
        n.per !== undefined && n.per in CALENDAR ? { per: n.per } : {},
      );
      return m.done(l);
    }
    const c: Expr = cost === undefined ? 0 : q(m.take(cost, 'Cost of one'));
    const one1 = (x: string): Expr => (c === 0 ? q(x) : minus(q(x), c));
    const b = m.line('Left before', 'money', times(many, one1(f)));
    const w = m.line('Left now', 'money', times(now, one1(g)));
    return m.done(m.line('Difference', 'money', minus(ln(w), ln(b))));
  }
  // "10% off and 30% more sold"
  if (money.length === 0 && counts.length === 0 && percents.length === 2 && a.kind === 'compare') {
    const m = new Made(text, t);
    let e: Expr = 1;
    for (const p of percents) {
      const r = roleOf(p);
      const sold = /\b(?:sell|sold|sales|customers?|buy)\b/i.test(near(p));
      const id = q(
        m.take(
          p,
          r === 'top' || r === 'grow' ? (sold ? 'More sold' : 'More for each') : sold && r !== 'off' ? 'Fewer sold' : 'Less for each',
        ),
      );
      e = r === 'top' || r === 'grow' ? more(e, id) : less(e, id);
    }
    return m.done(m.line('Takings change by', 'percent', times(minus(e, 1), 100)));
  }
  return undefined;
};

/** A difference over time: "from £1,850 to £2,020 a month, how much is that a year?" */
const difference: Way = (text, a, t) => {
  if (a.kind !== 'total') return undefined;
  const { money, percents, counts } = parts(t);
  const from = t.find((x) => x.pair === 'from');
  const to = from === undefined ? undefined : t[from.i + 1];
  if (percents.length > 0 || from === undefined || to === undefined || money.length !== 2) return undefined;
  const m = new Made(text, t);
  let e: Expr = minus(q(m.take(to, 'After')), q(m.take(from, 'Before')));
  const per = to.per ?? from.per;
  if (per !== undefined && per in CALENDAR && a.every !== undefined && stem(a.every) in CALENDAR) {
    const w = stem(a.every);
    if (w !== per) e = times(e, CALENDAR[w]! > CALENDAR[per]! ? between(w, per) : 1 / between(per, w));
  } else if (counts.length === 1) e = times(e, q(m.take(counts[0]!)));
  return m.done(m.line('Difference', 'money', e, a.every !== undefined ? { per: a.every } : {}));
};

/** What it all comes to. */
const total: Way = (text, a, t) => {
  if (a.kind !== 'total' && a.kind !== 'each' && a.kind !== 'become') return undefined;
  const { money, percents, counts } = parts(t);
  const m = new Made(text, t);
  const target: Dim =
    a.kind === 'total' &&
    a.every !== undefined &&
    !counts.some((c) => (c.dim[stem(a.every!)] ?? 0) > 0 && Object.values(c.dim).every((n) => n > 0))
      ? { $: 1, [stem(a.every)]: -1 }
      : { $: 1 };
  if (money.length === 0) return undefined;
  // two that are held against each other are no one sum
  if (/\bthan\b/i.test(text) && [text.search(/\bthan\b/i)].some((i) => money.some((x) => x.to <= i) && money.some((x) => x.from >= i)))
    return undefined;
  // "£12,000 has to last 8 months, what can we spend a month?"
  const span =
    a.kind === 'total' && a.every !== undefined
      ? counts.find((c) => c.noun === stem(a.every!) && Object.values(c.dim).every((n) => n > 0))
      : undefined;
  const far =
    span === undefined &&
    a.kind === 'total' &&
    a.every !== undefined &&
    stem(a.every) in CALENDAR &&
    counts.length === 1 &&
    money.length === 1 &&
    money[0]!.per === undefined &&
    counts[0]!.noun !== undefined &&
    counts[0]!.noun in CALENDAR &&
    CALENDAR[counts[0]!.noun]! > CALENDAR[stem(a.every)]!
      ? counts[0]
      : undefined;
  if (far !== undefined)
    return m.done(
      m.line(
        `For one ${stem(a.kind === 'total' ? a.every! : '')}`,
        'money',
        over(q(m.take(money[0]!)), times(q(m.take(far)), between(far.noun!, stem(a.kind === 'total' ? a.every! : '')))),
        { per: stem(a.kind === 'total' ? a.every! : '') },
      ),
    );
  if (
    span !== undefined &&
    money.length === 1 &&
    counts.length === 1 &&
    (money[0]!.per === undefined || (span.noun === 'hour' && money[0]!.per in CALENDAR))
  )
    return m.done(
      m.line(`For one ${span.noun!}`, 'money', adjusted(m, over(q(m.take(money[0]!)), q(m.take(span))), percents), { per: span.noun! }),
    );
  // "22 days a month, and I want £3,300: what must I make a day?"
  const days =
    a.kind === 'total' &&
    a.every !== undefined &&
    money.length === 1 &&
    counts.length === 1 &&
    counts[0]!.noun === stem(a.every) &&
    counts[0]!.per !== undefined &&
    counts[0]!.per in CALENDAR &&
    (money[0]!.per === undefined || money[0]!.per === counts[0]!.per)
      ? counts[0]
      : undefined;
  if (days !== undefined)
    return m.done(
      m.line(
        `For one ${days.noun!}`,
        'money',
        adjusted(
          m,
          over(
            q(m.take(money[0]!, isWanted(money[0]!) || /\bwant\s*$/i.test(money[0]!.before) ? 'What you want to have' : undefined)),
            q(m.take(days)),
          ),
          percents,
        ),
        { per: days.noun! },
      ),
    );
  if (
    /\bor\b/i.test(text) &&
    money.length > 1 &&
    [...text.matchAll(/\bor\b/gi)].some((o) => money.some((x) => x.to <= o.index) && money.some((x) => x.from >= o.index))
  )
    return undefined;
  if (a.kind === 'each' && a.per !== undefined) {
    // what is paid once is not paid again for whatever else is counted
    const by = measureOf(a.per)?.base ?? a.per;
    const mine = counts.filter(
      (x) =>
        (x.dim[by] ?? 0) !== 0 ||
        Object.keys(money[0]!.dim).some((k) => k !== '$' && (x.dim[k] ?? 0) !== 0) ||
        (counts.length > 1 &&
          Object.keys(x.dim).some((k) => counts.some((y) => y !== x && (y.dim[k] ?? 0) !== 0) || ['gram', 'litre', 'metre'].includes(k))),
    );
    const c = chain({ $: 1, [by]: -1 }, money, mine, 3);
    if (c !== undefined && money.length === 1)
      return m.done(m.line(`Cost of one ${a.phrase ?? a.per}`, 'money', adjusted(m, m.chain(c), percents)));
  }
  if (a.kind === 'total' && a.every === 'year' && counts.length === 0 && money.every((x) => x.per === undefined)) {
    // rent, power and phone are paid by the month; that is taken for granted and said
    const all = allOf(
      money.map((x) => q(m.take(x))),
      plus,
    );
    const n = m.quantity({ name: 'Months', kind: 'number', unit: 'months', value: 12, guess: 'These are taken as a month each.' });
    const line = m.line('A month', 'money', all);
    return m.done(m.line('Comes to', 'money', adjusted(m, times(ln(line), q(n)), percents), { per: 'year' }), { adds: { line } });
  }
  // "300 visitors, 60% buy a drink at £3"
  const some =
    percents.length === 1 &&
    counts.length === 1 &&
    money.length === 1 &&
    Object.values(counts[0]!.dim).every((n) => n > 0) &&
    (money[0]!.per === undefined || money[0]!.per === '?') &&
    /^\s*(?:of (?:them|these|those|people|the \p{L}+)\s+)?(?:buy|take|order|book|come|want|pay|paid|need|eat|choose|turn up|join|have|will)\b/iu.test(
      text.slice(percents[0]!.to),
    )
      ? percents[0]
      : undefined;
  if (some !== undefined) {
    const n = m.line('Of them', 'number', times(q(m.take(counts[0]!)), share(q(m.take(some, 'Who do')))), {
      unit: counts[0]!.thing ?? 'of them',
    });
    return m.done(m.line('Comes to', 'money', times(ln(n), q(m.take(money[0]!, 'Price for one')))));
  }
  // "a £150 deposit already paid, what is still to pay?"
  const owed = /\b(?:still|left) (?:to pay|open|owe)|\bowe\b|\bbalance\b|\bwhat is still\b/i.test(
    text.slice(Math.max(0, text.search(/\b(?:what|how much)\b/i))),
  );
  const paid = owed
    ? money.filter(
        (x) =>
          /^\s*(?:\w+\s+){0,2}(?:already|deposit|paid|in advance)\b/i.test(x.after) ||
          /\b(?:already paid|have paid|deposit of|paid)\s*(?:a\s+)?$/i.test(x.before),
      )
    : [];
  if (paid.length > 0 && paid.length < money.length) {
    m.hear('already');
    const all = totalOf(
      m,
      money.filter((x) => !paid.includes(x)),
      counts,
      target,
    );
    if (all === undefined) return undefined;
    const line = m.line('Together', 'money', adjusted(m, all, percents));
    return m.done(
      m.line(
        'Still to pay',
        'money',
        minus(
          ln(line),
          allOf(
            paid.map((x) => q(m.take(x, 'Paid already'))),
            plus,
          ),
        ),
      ),
      { adds: { line } },
    );
  }
  const e = totalOf(m, money, counts, target) ?? (Object.keys(target).length > 1 ? totalOf(new Made(text, t), money, counts) : undefined);
  if (e === undefined) return undefined;
  const off = a.kind === 'total' && a.off === true ? percents.find((x) => roleOf(x) === 'off' || roleOf(x) === 'share') : undefined;
  if (off !== undefined) return m.done(m.line('Comes to', 'money', times(e, share(q(m.take(off, 'Discount'))))));
  const o = a.kind === 'total' && a.every !== undefined && Object.keys(target).length > 1 ? { per: a.every } : {};
  // "what must we charge for 34 children?", "we expect 60 people: what must the ticket be?"
  if (a.kind === 'each' && a.per === undefined && money.length > 1) {
    const who = counts.filter(
      (c) =>
        (!m.has(c) || (/\bfor\s*$/i.test(c.before) && c.sentence === t.at(-1)!.sentence)) &&
        (c.noun === 'person' || PERSON.test(c.noun ?? '-')) &&
        !STAFF.test(c.thing?.split(' ').at(-1) ?? '') &&
        Object.values(c.dim).every((n) => n > 0),
    );
    if (who.length === 1) {
      const all = m.line('Together', 'money', percents.length === 0 ? e : adjusted(m, e, percents));
      return m.done(m.line('For each', 'money', over(ln(all), q(m.take(who[0]!)))), { adds: { line: all } });
    }
  }
  if (percents.length === 0) {
    const line = m.line('Comes to', 'money', e, o);
    return m.done(line, { adds: { line } });
  }
  const line = m.line('Together', 'money', e);
  return m.done(m.line('Comes to', 'money', adjusted(m, ln(line), percents), o), { adds: { line } });
};

/** "150 g make 10 cups, how much for 65?": the same again for more of it. */
const three: Way = (text, a, t) => {
  if (a.kind === 'split' || a.kind === 'percent' || t.length !== 3 || t.some((x) => x.kind === 'percent')) return undefined;
  const plain = t.filter((x) => Object.entries(x.dim).every(([k, n]) => n > 0 || k in CALENDAR));
  if (plain.length !== 3) return undefined;
  const pairOf = t.flatMap((x, i) =>
    t
      .slice(i + 1)
      .flatMap((y) =>
        x.kind === 'number' &&
        y.kind === 'number' &&
        (x.noun !== undefined || (x.i === 0 && y.i === 2)) &&
        (x.noun === y.noun ||
          (y.noun === undefined && y.i === 2 && !t.some((z) => z !== x && z !== y && z.kind === 'number' && z.noun === undefined)))
          ? [[x, y] as const]
          : [],
      ),
  );
  if (pairOf.length !== 1) return undefined;
  // "what should 2 kg cost, if 500 g is £4.20?"
  const turned = /\bif\s*(?:an?\s+|the\s+)?$/i.test(pairOf[0]![1].before);
  const [then, now] = turned ? [pairOf[0]![1], pairOf[0]![0]] : pairOf[0]!;
  const other = t.find((x) => x !== then && x !== now)!;
  // both of the first said in one breath, and the third asked for
  if (
    other.sentence !== then.sentence ||
    (!turned &&
      (now.i !== 2 ||
        (now.sentence === then.sentence && !/\bhow (?:much|many|long)\b/i.test(text.slice(Math.max(then.to, other.to), now.from)))))
  )
    return undefined;
  // more hands take less time
  if (other.dim['hour'] === 1 && then.noun === 'person') return undefined;
  const m = new Made(text, t);
  const [o, b, n] = [q(m.take(other)), q(m.take(then)), q(m.take(now, `${CAP(then.thing ?? 'Number')} now`))];
  const k = then.scale === now.scale ? 1 : clean(now.scale / then.scale);
  return m.done(
    m.line(
      other.thing !== undefined ? CAP(other.thing) : 'Comes to',
      other.kind,
      over(times(o, k === 1 ? n : times(n, k)), b),
      other.thing !== undefined ? { unit: other.thing } : {},
    ),
  );
};

/** "1.17 dollars to the euro, what is €2,400 in dollars?" */
const exchange: Way = (text, a, t) => {
  void a;
  const SIGN: Readonly<Record<string, string>> = { pound: '£', euro: '€', dollar: '$', rupee: '₹' };
  const { money } = parts(t);
  const m0 =
    /\bto (?:the|a|one)\s+(pound|euro|dollar|rupee)\b/i.exec(text) ??
    /\b(?:a|the|one|1)\s+(pound|euro|dollar|rupee)\s+(?:is|=|buys|gets)\b/i.exec(text);
  // "if £1 is $1.27"
  const m1 = /([£€$₹])\s?1(?![\d.,])\s*(?:is|=|buys|gets)\s*[£€$₹]/.exec(text);
  if (m1 !== null && m0 === null && money.length === 3 && t.length === 3) {
    const [unit, k, n] = [
      money.find((x) => x.v === 1 && x.currency === m1[1]),
      money.find((x) => x.v !== 1 && x.i === 1),
      money.find((x) => x.i === 2),
    ];
    if (unit === undefined || k === undefined || n === undefined || (n.currency !== m1[1] && n.currency !== k.currency)) return undefined;
    const m = new Made(text, t);
    const word = (c?: string) => `${Object.keys(SIGN).find((x) => SIGN[x] === c) ?? 'dollar'}s`;
    m.spend(unit);
    const [a1, b1] = [
      q(m.take(k, `One ${word(m1[1]).slice(0, -1)}`, { kind: 'number' })),
      q(m.take(n, 'Amount', { kind: 'number', unit: word(n.currency) })),
    ];
    const { currency: _c, ...rest } = m.done(
      n.currency === m1[1]
        ? m.line('Comes to', 'number', times(b1, a1), { unit: word(k.currency) })
        : m.line('Comes to', 'number', over(b1, a1), { unit: word(m1[1]) }),
    );
    return rest;
  }
  if (m0 === null || t.length !== 2 || money.length !== 2) return undefined;
  const of = SIGN[m0[1]!.toLowerCase()]!;
  const rate = money.find((x) => x.v < 200 && x.currency !== of);
  const sum = money.find((x) => x !== rate);
  if (rate === undefined || sum === undefined) return undefined;
  const m = new Made(text, t);
  const [k, n] = [
    q(m.take(rate, `One ${m0[1]!.toLowerCase()}`, { kind: 'number' })),
    q(m.take(sum, 'Amount', { kind: 'number', unit: `${m0[1]!.toLowerCase()}s` })),
  ];
  const into = Object.keys(SIGN).find((x) => SIGN[x] === rate.currency) ?? 'dollar';
  const done = m.done(
    sum.currency === of
      ? m.line('Comes to', 'number', times(n, k), { unit: `${into}s` })
      : m.line('Comes to', 'number', over(n, k), { unit: `${m0[1]!.toLowerCase()}s` }),
  );
  const { currency: _c, ...rest } = done;
  return rest;
};

/** "4 days a week instead of 5 on £34,000": the same share of it. */
const instead: Way = (text, a, t) => {
  if (a.kind === 'split' || a.kind === 'percent') return undefined;
  const [now, old] = [t.find((x) => x.pair === 'new'), t.find((x) => x.pair === 'old')];
  const rest = t.filter((x) => x !== now && x !== old);
  if (now === undefined || old === undefined || now.kind !== 'number' || rest.length !== 1 || rest[0]!.kind !== 'money') return undefined;
  const m = new Made(text, t);
  const [b, n, o] = [
    q(m.take(rest[0]!, 'Before')),
    q(m.take(now, `${CAP(now.thing ?? 'Number')} now`)),
    q(m.take(old, `${CAP(now.thing ?? 'Number')} before`)),
  ];
  return m.done(
    m.line('Now', 'money', over(times(b, n), o), rest[0]!.per !== undefined && rest[0]!.per in CALENDAR ? { per: rest[0]!.per } : {}),
  );
};

/** One against another: "how much more do 30 chairs at £24 cost than 30 at £19.50?", "£1.20 a card for 400 or a flat £390?". */
const against: Way = (text, a, t) => {
  if (a.kind !== 'total' && a.kind !== 'compare' && a.kind !== 'each') return undefined;
  const cut = /\b(?:than|or|versus|vs\.?|but|the other(?: one)?|against)\b/gi;
  for (const c of text.matchAll(cut)) {
    const [one1, two] = [t.filter((x) => x.to <= c.index), t.filter((x) => x.from >= c.index)];
    if (!one1.some((x) => x.kind === 'money') || !two.some((x) => x.kind === 'money')) continue;
    if (!/\b(?:more|less|cheaper|better|save|difference|compared|dearer|or)\b/i.test(text)) return undefined;
    const m = new Made(text, t);
    const side = (x: readonly Term[]): Expr | undefined => {
      const p = parts(x);
      if (p.money.length === 1 && p.counts.length === 0 && p.money[0]!.per !== undefined && p.money[0]!.per in CALENDAR)
        return adjusted(m, q(m.take(p.money[0]!)), p.percents);
      // what one side leaves out holds for both: how many, for how long
      const shared = p.counts.length > 0 ? p.counts : t.filter((y) => y.kind === 'number' && Object.values(y.dim).every((n) => n > 0));
      const e =
        p.money.length === 1 && p.counts.length > 0 && p.money[0]!.per === undefined
          ? undefined
          : totalOf(m, p.money, p.money.some((y) => y.per !== undefined) ? shared : p.counts);
      return e === undefined ? undefined : adjusted(m, e, p.percents);
    };
    // "£34 an hour than £27.50": the same measure for both
    const [m1, m2] = [one1.filter((z) => z.kind === 'money'), two.filter((z) => z.kind === 'money')];
    if (
      m1.length === 1 &&
      m2.length === 1 &&
      m1[0]!.per !== undefined &&
      m2[0]!.per === undefined &&
      (m1[0]!.per === 'hour' || m1[0]!.per! in CALENDAR) &&
      !/\b(?:flat|fixed|once|all in|in all|total)\b/i.test(near(m2[0]!))
    )
      two.splice(two.indexOf(m2[0]!), 1, { ...m2[0]!, dim: m1[0]!.dim, scale: m1[0]!.scale, per: m1[0]!.per!, perWord: m1[0]!.perWord! });
    let [x, y] = [side(one1), side(two)];
    const per = (z: readonly Term[]) => z.find((k) => k.kind === 'money' && k.per !== undefined && k.per in CALENDAR)?.per;
    const [p1, p2] = [per(one1), per(two)];
    if (x !== undefined && y !== undefined && p1 !== undefined && p2 !== undefined && p1 !== p2) {
      // a month against a year: both for the longer of the two
      if (CALENDAR[p1]! < CALENDAR[p2]!) x = times(x, between(p2, p1));
      else y = times(y, between(p1, p2));
    }
    // "3 for £10": what one of them comes to
    const deal =
      one1.length === 2 &&
      one1[0]!.kind === 'number' &&
      one1[1]!.kind === 'money' &&
      /^\s*for\s*$/i.test(text.slice(one1[0]!.to, one1[1]!.from)) &&
      two.length === 1 &&
      two[0]!.per === '?';
    if (deal) [x, y] = [over(q(m.take(one1[1]!, 'Price together')), q(m.take(one1[0]!, 'How many'))), q(m.take(two[0]!, 'Price for one'))];
    if (x === undefined || y === undefined) return undefined;
    const [f, g] = [m.line('The first', 'money', x), m.line('The second', 'money', y)];
    return m.done(m.line('Difference', 'money', minus(ln(f), ln(g))));
  }
  return undefined;
};

/** "If I go down from £60 to £54, how many more do I have to sell to earn the same?" */
const same: Way = (text, a, t) => {
  if (a.kind !== 'count' || !/\b(?:the same|as much|make up|no worse)\b/i.test(text)) return undefined;
  const from = t.find((x) => x.pair === 'from');
  const to = from === undefined ? undefined : t[from.i + 1];
  if (from?.kind !== 'money' || to === undefined) return undefined;
  const rest = t.filter((x) => x !== from && x !== to);
  const cost = rest.find((x) => x.kind === 'money' && isUnitCost(x));
  const n = rest.find((x) => x.kind === 'number');
  if (n === undefined) return undefined;
  const m = new Made(text, t);
  const [f, g, k] = [q(m.take(from, 'Price before')), q(m.take(to, 'Price now')), q(m.take(n, 'Sold now', { whole: true }))];
  const c: Expr = cost === undefined ? 0 : q(m.take(cost, 'Cost of one'));
  const earns = (p: Expr): Expr => (c === 0 ? p : minus(p, c));
  const id = m.quantity({ name: a.more === true ? 'More to sell' : 'To sell', kind: 'number', unit: a.phrase || 'pieces', whole: true });
  const before = m.line('Left before', 'money', times(k, earns(f)));
  const now = m.line('Left now', 'money', times(a.more === true ? plus(k, q(id)) : q(id), earns(g)));
  const l = m.line('Difference', 'money', minus(ln(now), ln(before)));
  return m.done(id, { free: id, goal: { line: l, op: 'least', value: 0 } });
};

/** "What do we have to take in a day, if we open 26 days?": what goes out, over the days. */
const takings: Way = (text, a, t) => {
  if (a.kind !== 'sales') return undefined;
  const { money, percents, counts } = parts(t);
  const by = counts.find((x) => x.noun !== undefined && x.noun in CALENDAR && Object.values(x.dim).every((n) => n > 0));
  if (percents.length > 0 || by === undefined || money.length === 0) return undefined;
  const m = new Made(text, t);
  const all = money.map((x) => q(m.take(x)));
  return m.done(
    m.line(`To take in a ${by.noun!}`, 'money', over(allOf(all, plus), q(m.take(by, `Open ${by.thing ?? 'days'}`))), { per: by.noun! }),
  );
};

/** "1 in 8 enquiries becomes a booking". */
const oneIn: Way = (text, a, t) => {
  const r = /\b(\d+|one|two|three)\s+(?:in|out of)\s+(?:every\s+)?(\d+|two|three|four|five|six|ten)\s+(\p{L}+)/iu.exec(text);
  if (r === null || a.kind !== 'count') return undefined;
  const inside = t.filter((x) => x.from >= r.index && x.from < r.index + r[0].length);
  const rest = t.filter((x) => !inside.includes(x));
  if (rest.length !== 1 || rest[0]!.kind !== 'number') return undefined;
  const w = (x: string) => ({ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10 })[x.toLowerCase() as 'one'] ?? Number(x);
  const m = new Made(text, t);
  for (const x of inside) m.spend(x);
  const [k, n] = [
    q(m.quantity({ name: 'Of so many', kind: 'number', value: w(r[1]!), said: r[0] })),
    q(m.quantity({ name: CAP(r[3]!), kind: 'number', value: w(r[2]!), said: r[0] })),
  ];
  const b = q(m.take(rest[0]!));
  // asked for what there have to be at first, or for what comes of them
  const back = stem(r[3]!) === a.noun;
  return m.done(
    m.line(CAP(a.phrase || 'Comes to'), 'number', back ? up(over(times(b, n), k)) : over(times(b, k), n), { unit: a.phrase, whole: true }),
  );
};

const mix: Way = (text, a, t) => {
  const r = ratioIn(text);
  if (r === undefined || r.parts.length !== 2 || a.kind === 'split') return undefined;
  const whole = t.find((x) => x.kind === 'number');
  if (whole === undefined) return undefined;
  const m = new Made(text, t);
  const [x, y] = r.parts.map((n, i) =>
    q(m.quantity({ name: i === 0 ? 'Parts of the one' : 'Parts of the other', kind: 'number', value: n, said: r.said })),
  ) as [Expr, Expr];
  return m.done(
    m.line(
      a.kind === 'count' && a.phrase !== '' ? CAP(a.phrase) : 'Of the one',
      'number',
      over(times(q(m.take(whole, 'All together')), x), plus(x, y)),
      whole.thing !== undefined ? { unit: whole.thing } : {},
    ),
  );
};

export const WAYS: readonly (readonly [string, Way])[] = [
  ['split', split],
  ['average', average],
  ['rate', rate],
  ['mix', mix],
  ['one in', oneIn],
  ['percent', percent],
  ['exchange', exchange],
  ['same', same],
  ['change', change],
  ['instead', instead],
  ['budget', budget],
  ['enough', enough],
  ['takings', takings],
  ['sales', sales],
  ['hands', hands],
  ['holds', holds],
  ['three', three],
  ['lasts', lasts],
  ['many', howMany],
  ['each', each],
  ['left', left],
  ['difference', difference],
  ['against', against],
  ['become', become],
  ['total', total],
];
export { GROW, INSIDE, KEEP, LOSE, OFF, SPENT, TOP, CUT };
