/**
 * What was agreed with each company, and whether the money follows it (ADR 0109). A term is a rate from a day on, with where it comes
 * from. Every line a ledger holds is held against the term in force on its day: what was asked for below the rate, what was paid
 * below it, and what was asked for above it. Where the day, the base or the term leaves room for doubt, it says so and counts nothing.
 *
 * Nothing here knows a trade: a rate is a per cent of a base, or an amount for each unit of it.
 */

/** Where a term comes from. How strong a letter that quotes it can be depends on it. */
export type Basis =
  /** Words in a document the business holds, checked to be there. */
  | { readonly kind: 'document'; readonly sourceId: string; readonly quote: string }
  /** What the ledger's own lines carried, which a person said is what was agreed. */
  | { readonly kind: 'history'; readonly lines: number; readonly of: number }
  /** A person's word. */
  | { readonly kind: 'said'; readonly note?: string };

export interface Term {
  readonly termId: string;
  readonly party: string;
  readonly rate: number;
  /** `percent`: of the line's base. `each`: for each unit of it. */
  readonly per: 'percent' | 'each';
  /** YYYY-MM-DD, the first day it holds. */
  readonly from: string;
  /** The last day it holds; without one, until the next term. */
  readonly until?: string;
  /** Holds only for lines whose reference starts so (one kind of work, one branch). */
  readonly startsWith?: string;
  readonly basis: Basis;
}

/** A line as a ledger has it. */
export interface Line {
  readonly id: string;
  readonly reference: string;
  readonly party: string;
  readonly amount: number;
  readonly base?: number;
  /** What came in for it, what the payer was entitled to take off included. */
  readonly got: number;
  /** The payment's own paper states another rate for it. */
  readonly paidAtOtherRate?: boolean;
  readonly period?: string;
  readonly dueDate?: string;
  /** Settled otherwise by a person (written off, reversed) or in dispute: not held against anything. */
  readonly aside?: string;
}

export type Finding =
  | 'as_agreed'
  /** It was recorded, and so asked for, below the agreed rate: money nobody asked for. */
  | 'asked_too_little'
  /** It was asked for as agreed and paid below it. */
  | 'paid_too_little'
  /** It was asked for above the agreed rate. */
  | 'asked_too_much'
  | 'cannot_tell';

export interface Held {
  readonly id: string;
  readonly reference: string;
  readonly party: string;
  readonly finding: Finding;
  readonly asked: number;
  readonly got: number;
  /** What the term makes of it. */
  readonly agreed?: number;
  readonly base?: number;
  readonly termId?: string;
  /** The rate the line itself comes to. */
  readonly lineRate?: number;
  /** Money the business is short by the agreement, beyond what is simply not paid yet. */
  readonly missing: number;
  /** What was asked for beyond the agreement. */
  readonly tooMuch: number;
  /** The month it belongs to, when known. */
  readonly month?: string;
  readonly why: string;
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const r4 = (n: number) => Math.round((n + Number.EPSILON) * 10_000) / 10_000;
export const partyKey = (s: string): string =>
  s
    .trim()
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const lastOf = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** Without a period, a due date only says about when the work was: a rate that changed this long before it leaves doubt. */
export const DOUBT_DAYS = 120;

const covers = (t: Term, l: Pick<Line, 'party' | 'reference'>) =>
  partyKey(t.party) === partyKey(l.party) &&
  (t.startsWith === undefined || l.reference.trim().toUpperCase().startsWith(t.startsWith.trim().toUpperCase()));

/** The term in force on a day: the one for the line's own kind before the general one, then the latest. */
export function termOn(terms: readonly Term[], line: Pick<Line, 'party' | 'reference'>, day: string): Term | undefined {
  return terms
    .filter((t) => covers(t, line) && t.from <= day && (t.until === undefined || day <= t.until))
    .sort(
      (a, b) =>
        (b.startsWith?.trim().length ?? 0) - (a.startsWith?.trim().length ?? 0) ||
        b.from.localeCompare(a.from) ||
        b.termId.localeCompare(a.termId),
    )[0];
}

/** The days a line can belong to: its whole month, or the time up to its due date. */
function daysOf(l: Line): { readonly first: string; readonly last: string; readonly how: 'period' | 'due' } | undefined {
  if (l.period !== undefined && /^\d{4}-\d{2}$/.test(l.period)) return { first: `${l.period}-01`, last: lastOf(l.period), how: 'period' };
  if (l.dueDate !== undefined && DAY.test(l.dueDate)) return { first: addDays(l.dueDate, -DOUBT_DAYS), last: l.dueDate, how: 'due' };
  return undefined;
}

const amountAt = (t: Term, base: number) => r2(t.per === 'percent' ? (base * t.rate) / 100 : base * t.rate);
const sameTerm = (a: Term | undefined, b: Term | undefined) => a?.termId === b?.termId || (a?.rate === b?.rate && a?.per === b?.per);
export const rateInWords = (t: Pick<Term, 'rate' | 'per'>): string => (t.per === 'percent' ? `${t.rate}%` : `${t.rate} each`);

/**
 * One line against the terms. `tolerance` is what still counts as the same amount; `paidRates` are the lower rates the company has
 * paid more than one line at (`holdAll` finds them): one short payment by itself may be a part of what is owed.
 */
export function hold(l: Line, terms: readonly Term[], tolerance = 1, paidRates: ReadonlySet<number> = new Set()): Held {
  const month = l.period ?? l.dueDate?.slice(0, 7);
  const base = {
    id: l.id,
    reference: l.reference,
    party: l.party,
    asked: r2(l.amount),
    got: r2(l.got),
    ...(l.base !== undefined ? { base: l.base } : {}),
    ...(month !== undefined ? { month } : {}),
    missing: 0,
    tooMuch: 0,
  };
  const doubt = (why: string): Held => ({ ...base, finding: 'cannot_tell', why });
  if (l.aside !== undefined) return doubt(l.aside);
  if (!terms.some((t) => covers(t, l))) return doubt('no rate is on record for this company');
  if (l.base === undefined || !(l.base > 0)) return doubt('the line does not say what its amount was worked out from');
  const days = daysOf(l);
  if (days === undefined) return doubt('the line has no month and no due date, so the rate in force is not known');
  // every change of term inside the days it can belong to must come to the same rate
  const cuts = [
    days.last,
    days.first,
    ...terms
      .flatMap((t) => [t.from, ...(t.until !== undefined ? [addDays(t.until, 1)] : [])])
      .filter((d) => d > days.first && d <= days.last),
  ];
  const inForce = cuts.map((d) => termOn(terms, l, d));
  const t = inForce[0];
  if (inForce.some((x) => !sameTerm(x, t)))
    return doubt(
      days.how === 'period' ? 'the rate changed inside its month' : 'the rate changed shortly before it was due, and the line has no month',
    );
  if (t === undefined) return doubt('no rate on record holds for its day');
  const agreed = amountAt(t, l.base);
  const lineRate = r4(t.per === 'percent' ? (l.amount / l.base) * 100 : l.amount / l.base);
  const about = { ...base, agreed, termId: t.termId, lineRate };
  if (l.amount > agreed + tolerance)
    return {
      ...about,
      finding: 'asked_too_much',
      tooMuch: r2(l.amount - agreed),
      why: `recorded at ${r2(lineRate)}${t.per === 'percent' ? '%' : ' each'}; ${rateInWords(t)} was agreed`,
    };
  if (l.got >= agreed - tolerance) return { ...about, finding: 'as_agreed', why: `came in at ${rateInWords(t)}, as agreed` };
  const paidRate = r4(t.per === 'percent' ? (l.got / l.base) * 100 : l.got / l.base);
  const at = t.per === 'percent' ? rateOf(l, tolerance) : undefined;
  const lower = l.got > 0 && l.got < l.amount - tolerance && (l.paidAtOtherRate === true || (at !== undefined && paidRates.has(at)));
  const unit = t.per === 'percent' ? '%' : ' each';
  const unasked = l.amount < agreed - tolerance ? agreed - l.amount : 0;
  const short = lower ? Math.min(l.amount, agreed) - l.got : 0;
  if (unasked > 0)
    return {
      ...about,
      finding: 'asked_too_little',
      missing: r2(unasked + short),
      why: `asked for at ${r2(lineRate)}${unit}${lower ? `, paid at ${r2(paidRate)}${unit}` : ''}; ${rateInWords(t)} was agreed`,
    };
  if (lower)
    return {
      ...about,
      finding: 'paid_too_little',
      missing: r2(short),
      why: `paid at ${r2(paidRate)}${unit}; ${rateInWords(t)} was agreed`,
    };
  if (l.got > 0 && l.got < l.amount - tolerance)
    return { ...about, finding: 'as_agreed', why: `asked for at ${rateInWords(t)}, as agreed; a part of it has come` };
  return { ...about, finding: 'as_agreed', why: `at ${rateInWords(t)}, as agreed` };
}

/**
 * The round rate (to a quarter of a per cent) a payment comes to, on a base large enough that this is no accident, and when it is not a
 * plain fraction (a half, a third) of the amount.
 */
function rateOf(l: Line, tolerance: number): number | undefined {
  if (l.base === undefined || !(l.got > 0)) return undefined;
  const step = (l.base * 0.25) / 100;
  if (step < tolerance * 20) return undefined;
  if ([1 / 2, 1 / 3, 2 / 3, 1 / 4, 3 / 4, 1 / 5].some((f) => Math.abs(l.got - l.amount * f) <= tolerance)) return undefined;
  const n = Math.round(l.got / step);
  return Math.abs(l.got - n * step) <= tolerance ? n * 0.25 : undefined;
}

export interface ByParty {
  readonly party: string;
  readonly lines: number;
  readonly missing: number;
  readonly missingLines: number;
  readonly tooMuch: number;
  readonly tooMuchLines: number;
  readonly cannotTell: number;
  /** Why it cannot tell, with how many lines, most first. */
  readonly doubts: readonly { readonly why: string; readonly lines: number }[];
}
export interface Holding {
  readonly held: readonly Held[];
  readonly parties: readonly ByParty[];
  readonly missing: number;
  readonly tooMuch: number;
}

/** Every line against the terms. */
export function holdAll(lines: readonly Line[], terms: readonly Term[], tolerance = 1): Holding {
  // a payer that uses another rate uses it again: seen on two lines or more (a line paid in full shows it too), it is a lower rate
  const times = new Map<string, Map<number, number>>();
  for (const l of lines) {
    const r = l.aside === undefined ? rateOf(l, tolerance) : undefined;
    if (r === undefined) continue;
    const mine = times.get(partyKey(l.party)) ?? new Map<number, number>();
    times.set(partyKey(l.party), mine.set(r, (mine.get(r) ?? 0) + 1));
  }
  const again = new Map([...times].map(([k, m]) => [k, new Set([...m].flatMap(([r, n]) => (n >= 2 ? [r] : [])))] as const));
  const held = lines.map((l) => hold(l, terms, tolerance, again.get(partyKey(l.party))));
  const by = new Map<string, Held[]>();
  for (const h of held) by.set(partyKey(h.party), [...(by.get(partyKey(h.party)) ?? []), h]);
  const sum = (xs: readonly Held[], k: 'missing' | 'tooMuch') => r2(xs.reduce((n, x) => n + x[k], 0));
  const parties = [...by.values()]
    .map((xs): ByParty => {
      const why = new Map<string, number>();
      for (const x of xs) if (x.finding === 'cannot_tell') why.set(x.why, (why.get(x.why) ?? 0) + 1);
      return {
        party: xs[0]!.party,
        lines: xs.length,
        missing: sum(xs, 'missing'),
        missingLines: xs.filter((x) => x.missing > 0).length,
        tooMuch: sum(xs, 'tooMuch'),
        tooMuchLines: xs.filter((x) => x.tooMuch > 0).length,
        cannotTell: xs.filter((x) => x.finding === 'cannot_tell').length,
        doubts: [...why].map(([w, n]) => ({ why: w, lines: n })).sort((a, b) => b.lines - a.lines || a.why.localeCompare(b.why)),
      };
    })
    .sort((a, b) => b.missing - a.missing || a.party.localeCompare(b.party));
  return { held, parties, missing: sum(held, 'missing'), tooMuch: sum(held, 'tooMuch') };
}

// ---- rates found in the business's own history ----------------------------------------------------------------------------------

export interface Suggestion {
  readonly party: string;
  readonly rate: number;
  readonly per: 'percent';
  readonly from: string;
  /** The last month it was seen, when a different rate follows. */
  readonly until?: string;
  /** Lines at this rate, of all the company's lines in that time. */
  readonly lines: number;
  readonly of: number;
}
export const SUGGEST = { minLines: 5, share: 0.8 } as const;

/**
 * The rate each company's lines mostly carry, month by month. It is what has been usual, never what was agreed: a rate that was wrong
 * from the start looks just like this. A person says which it is.
 */
export function suggestTerms(lines: readonly Line[], terms: readonly Term[], tolerance = 1): Suggestion[] {
  const by = new Map<string, Line[]>();
  for (const l of lines)
    if (l.base !== undefined && l.base > 0 && l.amount > 0 && l.aside === undefined && (l.period ?? l.dueDate) !== undefined)
      by.set(partyKey(l.party), [...(by.get(partyKey(l.party)) ?? []), l]);
  const out: Suggestion[] = [];
  for (const [k, mine] of by) {
    if (terms.some((t) => partyKey(t.party) === k)) continue;
    const months = new Map<string, Line[]>();
    for (const l of mine) {
      const m = (l.period ?? l.dueDate!).slice(0, 7);
      months.set(m, [...(months.get(m) ?? []), l]);
    }
    const at = (l: Line, rate: number) => Math.abs((l.base! * rate) / 100 - l.amount) <= tolerance;
    /** The rate most lines come to, tried to two decimals. */
    const usual = (xs: readonly Line[]): { rate: number; n: number } => {
      const tried = new Set(xs.map((l) => r2((l.amount / l.base!) * 100)));
      return [...tried].map((rate) => ({ rate, n: xs.filter((l) => at(l, rate)).length })).sort((a, b) => b.n - a.n || a.rate - b.rate)[0]!;
    };
    const runs: { rate: number; first: string; last: string; lines: Line[] }[] = [];
    for (const [m, xs] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
      const prev = runs.at(-1);
      const u = usual(xs);
      // a month that fits the rate before it is no change
      if (prev !== undefined && (u.rate === prev.rate || xs.filter((l) => at(l, prev.rate)).length >= u.n)) {
        prev.lines.push(...xs);
        prev.last = m;
      } else runs.push({ rate: u.rate, first: m, last: m, lines: [...xs] });
    }
    // a run too short or too mixed says nothing by itself: it does not become a rate, and the one before is not ended by it
    const sound = runs
      .map((r) => ({ ...r, n: r.lines.filter((l) => at(l, r.rate)).length }))
      .filter((r) => r.n >= SUGGEST.minLines && r.n / r.lines.length >= SUGGEST.share);
    sound.forEach((r, i) => {
      const next = sound[i + 1];
      out.push({
        party: mine[0]!.party,
        rate: r.rate,
        per: 'percent',
        from: `${r.first}-01`,
        ...(next !== undefined ? { until: addDays(`${next.first}-01`, -1) } : {}),
        lines: r.n,
        of: r.lines.length,
      });
    });
  }
  return out.sort((a, b) => a.party.localeCompare(b.party) || a.from.localeCompare(b.from));
}

// ---- rates in the business's own documents --------------------------------------------------------------------------------------

export interface RateSaid {
  readonly rate: number;
  readonly quote: string;
}
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Every per cent a document states, with the words around it, for a person to pick from. What each one is about is theirs to say. */
export function ratesSaid(text: string, max = 40): RateSaid[] {
  const flat = tidy(text);
  const out: RateSaid[] = [];
  const seen = new Set<string>();
  for (const m of flat.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{1,4})?)\s?(?:%|per\s?cent\b|percent\b)/giu)) {
    const from = Math.max(0, flat.lastIndexOf(' ', Math.max(0, m.index - 90)) + 1);
    const to = flat.indexOf(' ', Math.min(flat.length, m.index + m[0].length + 70));
    const quote = flat.slice(from, to < 0 ? undefined : to);
    const rate = Number(m[1]);
    if (rate <= 0 || rate > 100 || seen.has(`${rate}|${quote}`)) continue;
    seen.add(`${rate}|${quote}`);
    out.push({ rate, quote });
    if (out.length >= max) break;
  }
  return out;
}

/** Whether these words are in the document and state this rate: what stands behind a rate must say it. */
export function quoteHolds(text: string, quote: string, rate: number): 'yes' | 'not_in_document' | 'other_rate' {
  const q = tidy(quote);
  if (q.length < 3 || !tidy(text).toLowerCase().includes(q.toLowerCase())) return 'not_in_document';
  const numbers = [...q.matchAll(/\d+(?:,\d{2,3})*(?:\.\d+)?/g)].map((m) => Number(m[0].replaceAll(',', '')));
  return numbers.includes(rate) ? 'yes' : 'other_rate';
}

/** Two terms for the same lines that hold on the same day and differ: which one is right is a person's to say. */
export function clash(term: Omit<Term, 'termId'>, others: readonly Term[]): Term | undefined {
  return others.find(
    (o) =>
      partyKey(o.party) === partyKey(term.party) &&
      (o.startsWith?.trim().toUpperCase() ?? '') === (term.startsWith?.trim().toUpperCase() ?? '') &&
      o.from === term.from,
  );
}
