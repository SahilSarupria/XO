/** ADR 0139 — one part of a request, with its columns, values, numbers and days already found, as steps. */
import { columnFacts, groupDatasets, type Dataset } from '@xo/understanding';
import { conditionsIn, type Cond } from '@xo/ways';
import type { Tidy } from './ask.js';
import { columnsOf, type Col, type List } from './list.js';
import type { About } from './look.js';
import type { Differ, Op, Step } from './steps.js';
import { abstract, FIRST_HEAD, LAST_HEAD, yesOf, type Abstract, type Mention } from './words.js';
import { fold, monthAt, readAmount, readDay, spaced, writeDay, type DayForm } from './values.js';

export interface Part {
  readonly steps?: readonly Step[];
  readonly tidy?: readonly Tidy[];
  readonly look?: true;
  readonly file?: 'xlsx' | 'csv';
  /** The column "it" means in what comes next. */
  readonly last?: string;
  /** What was said here and is in no step. */
  readonly unread?: string;
}
export const FIRST = /\b(?:first|given|fore)[\s_-]*name\b/i;
export const LAST = /\b(?:last|family|sur)[\s_-]*name\b/i;
const FEET = '(?:the |a |an |their |its |all |every |each |just |only |also |by |of )*';
/** `{c}` a column, `{a}` a column however it is said, `{cs}` a run of them, `{v}` values, `{f}` filled in, `{n}` a number, `{d}` a day, `{t}` the rows, `{q}` in quotes. */
const re = (src: string): RegExp =>
  new RegExp(
    src
      .replace(
        /\{cs\}/g,
        `((?:⟨[cp]\\d+⟩)(?:\\s*(?:,|/|\\+|&|\\band\\b|\\bor\\b|\\bthen\\b|\\bby\\b|,\\s*and\\b|,\\s*then\\b)+(?:\\s*(?:then|by|and|also|the|their|its))*\\s*⟨[cp]\\d+⟩)*)`,
      )
      .replace(/\{c\}/g, `${FEET}⟨c(\\d+)⟩`)
      .replace(/\{a\}/g, `${FEET}⟨[cp](\\d+)⟩`)
      .replace(/\{v\}/g, `${FEET}⟨v(\\d+)⟩`)
      .replace(/\{f\}/g, `${FEET}⟨f(\\d+)⟩`)
      .replace(/\{n\}/g, '⟨n(\\d+)⟩')
      .replace(/\{d\}/g, `${FEET}⟨d(\\d+)⟩`)
      .replace(/\{q\}/g, '⟨q(\\d+)⟩')
      .replace(/\{t\}/g, `${FEET}(?:⟨[tp]\\d+⟩|rows?|ones?|people)`),
    'iu',
  );
const cap = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
export const clean = (s: string): string =>
  spaced(s)
    .replace(/^(?:the|a|an|it|is|be|to)\s+/i, '')
    .replace(/["“”'‘’.?!,;:]+$/g, '')
    .replace(/^["“”'‘’]+/, '')
    .trim();

const DROP =
  /\b(?:remove|delete|take\s+(?:out|away|off)|leave\s+out|drop|exclude|get\s+rid\s+of|clear(?:\s+out)?|strip(?:\s+out)?|cut\s+out|ignore|throw\s+(?:out|away)|hide|omit|skip|lose|kick\s+out)\b/i;
const DOUBLES =
  /\bduplicat\w*|\bde-?dup\w*|\bdoubles?\b|\bdoubled\b|\btwice\b|\brepeat(?:s|ed)?\b|\bmore\s+than\s+once\b|\bsame\s+(?:person|people|entry|thing|⟨[tp]\d+⟩)(?:\s+twice)?\b|\blisted\s+(?:two|several)\s+times\b/i;
const DAY_SAID: readonly (readonly [RegExp, DayForm])[] = [
  [/\bdd\/mm(?:\/yy(?:yy)?)?\b|\b(?:uk|british|indian|european)\b/i, 'dd/mm/yyyy'],
  [/\bmm\/dd(?:\/yy(?:yy)?)?\b|\b(?:us|american)\s+(?:date|format|way|style)/i, 'mm/dd/yyyy'],
  [/\byyyy-mm-dd\b|\biso\b|\byear\s+first\b|\b\d{4}-\d{2}-\d{2}\b/i, 'yyyy-mm-dd'],
  [/\bdd-mm(?:-yy(?:yy)?)?\b|\b\d{1,2}-\d{1,2}-\d{4}\b/i, 'dd-mm-yyyy'],
  [/\bdd\.mm(?:\.yy(?:yy)?)?\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b/i, 'dd.mm.yyyy'],
  [
    /\b\d{1,2}\s+(?:january|february|march|april|june|july|august|september|october|november|december)\s+\d{4}\b|\bmonth\s+(?:written\s+)?(?:out|in\s+full|in\s+words)\b/i,
    'd mmmm yyyy',
  ],
  [/\b\d{1,2}\s+[a-z]{3}\s+\d{4}\b|\bd+\s*mmm\s*y+\b/i, 'd mmm yyyy'],
  [/\b\d{1,2}\/\d{1,2}\/\d{4}\b/, 'dd/mm/yyyy'],
];
const FIXING =
  /\b(?:fix|make|put|clean|tidy|sort\s+out|standardi[sz]e|normali[sz]e|format|reformat|same|consistent(?:ly)?|different(?:ly)?|spell\w*|spelt|typos?|wrong|right|correct|messy|mess|mixed|all\s+over|change|convert|turn|one\s+(?:way|format|style)|neat|uniform|write|proper(?:ly)?|should\s+be|digits?|look|everywhere|shows?\s+up|trim|unify|match(?:es|ing)?|harmoni[sz]e|line\s+up)\b/i;

/** What was due and what was paid, where a list holds one of each. */
export function owedIn(cols: readonly Col[]): { readonly due: string; readonly paid: string } | undefined {
  const amounts = cols.filter((c) => c.is === 'amount');
  const paid = amounts.filter((c) => /\b(?:paid|received|settled|deposit|advance)\b/i.test(c.name));
  const due = amounts.filter((c) => !paid.includes(c) && /\b(?:due|total|fee|price|amount|billed|charge|cost|rent|value)\b/i.test(c.name));
  return paid.length === 1 && due.length === 1 ? { due: due[0]!.name, paid: paid[0]!.name } : undefined;
}
/** The amount a list is about, where nobody says which: a total before a tax. */
export function mainAmount(cols: readonly Col[]): Col | undefined {
  const amounts = cols.filter((c) => c.is === 'amount');
  const rank = [
    /\b(?:grand\s+)?total\b|\bgross\b/i,
    /\bamount\b|\bnet\b|\bvalue\b|\brevenue\b|\bsales\b|\btakings\b/i,
    /\bprice\b|\bcost\b|\bfee\b|\brent\b|\bsalary\b|\bbalance\b|\bpaid\b|\bfine\b|\bscore\b|\bpoints?\b/i,
  ];
  for (const r of rank) {
    const c = amounts.find((x) => r.test(x.name));
    if (c !== undefined) return c;
  }
  return amounts.find((c) => !/\b(?:vat|tax|discount)\b/i.test(c.name)) ?? amounts[0];
}
/** What "-est" is said of: the tallest by height, the oldest by age or by a day. */
const EST: readonly (readonly [RegExp, RegExp, boolean])[] = [
  [/^tallest|^highest$/, /height/i, true],
  [/^shortest|^smallest$/, /height|length|size/i, false],
  [/^heaviest$/, /weight/i, true],
  [/^lightest$/, /weight/i, false],
  [/^longest$/, /length|duration|time|days|nights|weeks|months|minutes|hours|distance/i, true],
  [/^widest$/, /width|girth/i, true],
  [/^(?:furthest|farthest)$/, /distance|miles|km/i, true],
  [/^nearest|^closest$/, /distance|miles|km/i, false],
  [/^(?:cheapest|least expensive)$/, /price|cost|rate|fee|amount/i, false],
  [/^(?:most expensive|dearest|priciest)$/, /price|cost|rate|fee|amount/i, true],
  [/^(?:busiest|fullest)$/, /./, true],
];
const UP =
  'top|biggest|largest|highest|most expensive|dearest|priciest|most valuable|best|newest|latest|most recent|tallest|heaviest|longest|widest|furthest|farthest|busiest';
const DOWN = 'bottom|smallest|lowest|cheapest|least expensive|worst|oldest|earliest|shortest|lightest|nearest|closest|youngest';
function byEst(
  word: string,
  cols: readonly Col[],
  named: readonly string[],
): { readonly column: string; readonly down?: true } | undefined {
  const w = word.toLowerCase().replace(/\s+/g, ' ');
  const down = new RegExp(`^(?:${UP})$`).test(w);
  const give = (c: Col | undefined, d = down) => (c === undefined ? undefined : { column: c.name, ...(d ? { down: true as const } : {}) });
  const own = cols.find((c) => named.includes(c.name) && (c.is === 'amount' || c.is === 'day'));
  const birth = cols.find((c) => c.is === 'day' && /birth|dob|born/i.test(c.name));
  if (own !== undefined) return give(own);
  if (/^(?:youngest|oldest)$/.test(w) && birth !== undefined && !cols.some((c) => c.is === 'day' && c !== birth))
    return give(birth, w === 'youngest');
  if (/^(?:newest|latest|most recent|oldest|earliest)$/.test(w)) return give(cols.find((c) => c.is === 'day'));
  if (w === 'youngest')
    return give(
      cols.find((c) => c.is === 'amount' && /\bage\b/i.test(c.name)),
      false,
    );
  for (const [a, h, d] of EST)
    if (a.test(w)) {
      const c = cols.find((x) => x.is === 'amount' && h.test(x.name));
      if (c !== undefined) return give(c, d);
    }
  // a price before a count of something
  const money = cols.filter((c) => c.is === 'amount' && c.money === true);
  if (/^(?:cheapest|least expensive|most expensive|dearest|priciest)$/.test(w) && money.length > 0) return give(mainAmount(money));
  return give(mainAmount(cols));
}

const datasetOf = (l: List): Dataset | undefined => {
  const cols = columnsOf(l);
  const plain = (v: string, k: number): string => {
    const c = cols[k]!;
    if (c.is === 'amount') return String(readAmount(v)?.n ?? spaced(v));
    if (c.is === 'day') {
      const n = readDay(v, c.order === 'mdy' ? 'mdy' : 'dmy')?.n;
      return n === undefined ? spaced(v) : writeDay(n, 'yyyy-mm-dd');
    }
    return spaced(v);
  };
  const rows = [l.head, ...l.rows.filter((r) => r.no === undefined).map((r) => l.head.map((_, k) => plain(r.cells[k] ?? '', k)))];
  return groupDatasets([{ sourceId: 's', filename: l.file, rows } as unknown as Parameters<typeof groupDatasets>[0][number]])[0];
};
export const factsOf = (l: List) => {
  const d = datasetOf(l);
  return d === undefined ? [] : columnFacts(d);
};

const DAY_MS = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** A day, a month or a year as its first and last day; a year that was not said is the last one the column has it in. */
function spanOf(d: Extract<Mention, { k: 'd' }>, l: List, c: Col): readonly [number, number] | undefined {
  const order = c.order === 'mdy' ? 'mdy' : 'dmy';
  const days = l.rows.flatMap((r) => {
    const n = readDay(r.cells[c.k] ?? '', order)?.n;
    return n === undefined ? [] : [new Date(n * DAY_MS)];
  });
  if (d.m === undefined) return d.y === undefined ? undefined : [Date.UTC(d.y, 0, 1), Date.UTC(d.y, 11, 31)];
  // the year most rows are of, the later of two that are as usual: one day typed wrong decides nothing
  const usual = (ts: readonly Date[]): number | undefined => {
    const n = new Map<number, number>();
    for (const t of ts) n.set(t.getUTCFullYear(), (n.get(t.getUTCFullYear()) ?? 0) + 1);
    return [...n].sort((x, z) => z[1] - x[1] || z[0] - x[0])[0]?.[0];
  };
  const y = d.y ?? usual(days.filter((t) => t.getUTCMonth() === d.m)) ?? usual(days);
  if (y === undefined) return undefined;
  return d.day !== undefined ? [Date.UTC(y, d.m, d.day), Date.UTC(y, d.m, d.day)] : [Date.UTC(y, d.m, 1), Date.UTC(y, d.m + 1, 0)];
}

interface Rows {
  readonly where: readonly Cond[];
  /** The sentence without them. */
  readonly s: string;
}
const OVER = '(?:more than|over|above|greater than|bigger than|higher than|exceeding|upwards of|>|older than|longer than)';
const UNDER = '(?:less than|under|below|lower than|fewer than|smaller than|cheaper than|<|younger than|shorter than)';
const NONE =
  "(?:without|with no|has no|have no|having no|got no|no|missing|lacking|blank|empty|(?:do|does|did)(?:n't| not) have|(?:has|have)(?:n't| not) got|(?:did|do|does)(?:n't| not) (?:give|leave|say))";
/** The conditions of a sentence: gaps, amounts, days, values, and what is overdue or owed. */
function rowsIn(a: Abstract, p: string, l: List, cols: readonly Col[], today: string | undefined): Rows {
  let s = a.s;
  const where: Cond[] = [];
  const col = (n: string) => cols.find((c) => c.name === n)!;
  const one = (i: string) => (a.m[Number(i)] as Extract<Mention, { k: 'c' }>).columns[0]!;
  const num = (i: string) => (a.m[Number(i)] as Extract<Mention, { k: 'n' }>).n;
  const take = (r: string, f: (m: RegExpExecArray) => Cond | readonly Cond[] | undefined) => {
    for (let k = 0; k < 6; k++) {
      const m = re(r).exec(s);
      if (m === null) return;
      const c = f(m);
      if (c === undefined) return;
      where.push(...(Array.isArray(c) ? (c as readonly Cond[]) : [c as Cond]));
      s = `${s.slice(0, m.index)}${/^of\b/.test(m[0]) ? ' of' : ''} ⟨w⟩ ${s.slice(m.index + m[0].length)}`;
    }
  };
  const amount = (c: string) => col(c).is === 'amount';
  const only = (i: number | undefined): string | undefined => {
    if (i !== undefined) return undefined;
    // "paying less than 700", "more than £100": the one amount, or the one the list is about
    return mainAmount(cols)?.name;
  };
  const than = (c: string, test: Cond['test'], i: string): Cond | undefined => (amount(c) ? { column: c, test, value: num(i) } : undefined);

  // what is owed: "who still owes", "has not paid", where a list says what was due and what was paid
  const owe = owedIn(cols);
  const owes =
    /\b(?:still\s+)?owes?\b|\bowing\b|\bin\s+arrears\b|\bunpaid\b|\boutstanding\b|\b(?:has|have|had|is|are|did|do|does)(?:n't|\s+not)\s+(?:fully\s+|yet\s+|been\s+)*(?:paid|pay|settled)\b|\bstill\s+(?:has\s+|have\s+)?to\s+pay\b/i;
  if (owe !== undefined && owes.test(p) && !a.m.some((x) => x.k === 'v' && /paid|settled/i.test(x.column))) {
    where.push({ column: owe.paid, test: 'below', than: owe.due });
    s = `${s.replace(/\b(?:still )?owes?(?: (?:us |me )?(?:money|anything))?\b|\bowing\b|\bin arrears\b|\bunpaid\b|\boutstanding\b|\b(?:has|have|had|is|are|did|do|does)(?:n't| not)(?: fully| yet| been)* (?:paid|pay|settled|⟨[cv]\d+⟩)(?: (?:yet|in full|up))?|\bstill (?:has |have )?to pay\b/, ' ⟨w⟩ ')}`;
  }
  // "have not paid any advance", "is not returned"
  take(
    "\\b(?:has|have|had|is|are|was|were|did|do|does)(?:n't| not) (?:yet |been |any |got )*{c}(?: (?:any |a |the |their )?{c})?(?! ?(?:⟨n|and|,|or))",
    (m) => {
      const c = one(m[2] ?? m[1]!);
      if (amount(c)) return { column: c, test: 'at_most', value: 0 };
      const yes = yesOf(l, col(c));
      return yes !== undefined
        ? { column: c, test: 'not_equals', value: yes[0]!, ...(yes.length > 1 ? { or: yes } : {}) }
        : { column: c, test: 'empty' };
    },
  );

  // against a number, the column before it or after it
  take(`{c}(?: (?:is|are|was|were|of|that is|which is|costs?))? ${OVER} {n}`, (m) => than(one(m[1]!), 'above', m[2]!));
  take(`{c}(?: (?:is|are|was|were|of|that is|which is))? ${UNDER} {n}`, (m) => than(one(m[1]!), 'below', m[2]!));
  take('{c}(?: (?:is|are|was|were|of))? (?:at least|minimum|from|>=|not less than) {n}', (m) => than(one(m[1]!), 'at_least', m[2]!));
  take('{c}(?: (?:is|are|was|were|of))? (?:at most|maximum|up to|<=|not more than|no more than) {n}', (m) =>
    than(one(m[1]!), 'at_most', m[2]!),
  );
  take('{c}(?: (?:is|are|was|were|of))? {n} or (?:more|over|above|higher)', (m) => than(one(m[1]!), 'at_least', m[2]!));
  take('{c}(?: (?:is|are|was|were|of))? {n} or (?:less|under|below|fewer)', (m) => than(one(m[1]!), 'at_most', m[2]!));
  take(`${OVER} {n} {a}`, (m) => than(one(m[2]!), 'above', m[1]!));
  take(`${UNDER} {n} {a}`, (m) => than(one(m[2]!), 'below', m[1]!));
  take('(?:at least|minimum) {n} {a}|{n} or more {a}', (m) => than(one(m[2] ?? m[4]!), 'at_least', m[1] ?? m[3]!));
  take('(?:at most|up to|maximum|no more than) {n} {a}', (m) => than(one(m[2]!), 'at_most', m[1]!));
  take('{c}(?: (?:is|are|was|were|of|=|equals|equal to|exactly))+ {n}', (m) => than(one(m[1]!), 'equals', m[2]!));
  take('{c}(?: (?:is|are|was|were))? (?:between|from) {n} (?:and|to|-) {n}', (m) => {
    const c = one(m[1]!);
    return amount(c)
      ? [
          { column: c, test: 'at_least' as const, value: Math.min(num(m[2]!), num(m[3]!)) },
          { column: c, test: 'at_most' as const, value: Math.max(num(m[2]!), num(m[3]!)) },
        ]
      : undefined;
  });
  // days
  const dayCol = (i: string | undefined): Col | undefined => {
    const c = i === undefined ? undefined : col(one(i));
    return c?.is === 'day' ? c : cols.find((x) => x.is === 'day');
  };
  const span = (i: string, c: Col | undefined, f: (from: number, to: number) => readonly Cond[]): readonly Cond[] | undefined => {
    if (c === undefined) return undefined;
    const x = spanOf(a.m[Number(i)] as Extract<Mention, { k: 'd' }>, l, c);
    return x === undefined ? undefined : f(x[0], x[1]);
  };
  const after = (c: Col, t: number): Cond => ({ column: c.name, test: 'date_after', value: iso(t) });
  const until = (c: Col, t: number): Cond => ({ column: c.name, test: 'date_before', value: iso(t) });
  take('(?:{c} )?(?:is |are |was |were )?between {d} and {d}', (m) => {
    const c = dayCol(m[1]);
    const [x, y] = [span(m[2]!, c, (f) => [after(c!, f - DAY_MS)]), span(m[3]!, c, (_f, t) => [until(c!, t + DAY_MS)])];
    return x === undefined || y === undefined ? undefined : [...x, ...y];
  });
  take('(?:{c} )?(?:is |are |was |were )?(?:after|later than|past) {d}', (m) => {
    const c = dayCol(m[1]);
    return span(m[2]!, c, (_f, t) => [after(c!, t)]);
  });
  take('(?:{c} )?(?:is |are |was |were )?(?:since|from|on or after|starting) {d}(?: on(?:wards)?)?', (m) => {
    const c = dayCol(m[1]);
    return span(m[2]!, c, (f) => [after(c!, f - DAY_MS)]);
  });
  take('(?:{c} )?(?:is |are |was |were )?(?:before|earlier than) {d}', (m) => {
    const c = dayCol(m[1]);
    return span(m[2]!, c, (f) => [until(c!, f)]);
  });
  take('(?:{c} )?(?:is |are |was |were )?(?:until|up to|by|no later than) {d}', (m) => {
    const c = dayCol(m[1]);
    return span(m[2]!, c, (_f, t) => [until(c!, t + DAY_MS)]);
  });
  take('(?:{c} )?(?:is |are |was |were )?(?:in|on|during|for|of|dated) {d}', (m) => {
    const c = dayCol(m[1]);
    return span(m[2]!, c, (f, t) => [after(c!, f - DAY_MS), until(c!, t + DAY_MS)]);
  });
  // "march and april only"
  take('^(?:just |only )?{d}(?:(?: ?(?:and|to|-|or|until) ?){d})?(?: only| ⟨t\\d+⟩| please)*$', (m) => {
    const c = dayCol(undefined);
    const [x, y] = [span(m[1]!, c, (f) => [after(c!, f - DAY_MS)]), span(m[2] ?? m[1]!, c, (_f, t) => [until(c!, t + DAY_MS)])];
    return x === undefined || y === undefined ? undefined : [...x, ...y];
  });
  // nothing there, or something
  const gap =
    (test: 'empty' | 'not_empty') =>
    (m: RegExpExecArray): Cond | undefined => {
      const c = one((m[1] ?? m[2] ?? m[3])!);
      if (amount(c)) return test === 'empty' ? { column: c, test: 'at_most', value: 0 } : { column: c, test: 'above', value: 0 };
      const yes = yesOf(l, col(c));
      return yes !== undefined
        ? { column: c, test: test === 'empty' ? 'not_equals' : 'equals', value: yes[0]!, ...(yes.length > 1 ? { or: yes } : {}) }
        : { column: c, test };
    };
  take(`${NONE} (?:an? |any |their |valid |own )*{c}(?! (?:and|,|or) ⟨c)`, gap('empty'));
  take('{c} (?:is |are )?(?:missing|blank|empty|not (?:filled in|there|given|known))', gap('empty'));
  take(
    '(?:with|has|have|having|got|who left|who gave) (?:an? |any |some )+⟨c(\\d+)⟩(?! (?:and|,|or) ⟨c)|(?:who|that|which) (?:has|have) ⟨c(\\d+)⟩$|^⟨[tp]\\d+⟩ with ⟨c(\\d+)⟩$',
    gap('not_empty'),
  );
  // "anybody called Aiko"
  const who = cols.filter((c) => c.is === 'person');
  if (who.length > 0) {
    const m = /\b(?:called|named|(?:whose )?(?:first |last )?name is|with the name)\s+(.+)$/i.exec(p);
    const w = m === null ? '' : clean(m[1]!);
    if (m !== null && w.length > 1 && w.split(' ').length <= 3) {
      const c = who.find((y) => l.rows.some((r) => ` ${fold(r.cells[y.k] ?? '')} `.includes(` ${fold(w)} `)));
      if (c !== undefined) {
        where.push({ column: c.name, test: 'contains', value: w });
        s = s.replace(/\b(?:called|named|(?:whose )?(?:first |last )?name is|with the name)\s+.+$/, ' ⟨w⟩ ');
      }
    }
  }
  // values and what is done
  take('{f}', (m) => {
    const f = a.m[Number(m[1])] as Extract<Mention, { k: 'f' }>;
    return { column: f.column, test: f.no === true ? 'empty' : 'not_empty' };
  });
  take(
    "(?:(not|n't|never|(?:everyone|everybody|everything|anyone|all(?: of them)?|⟨[tp]\\d+⟩) but|except(?: for)?|other than|excluding|but not|apart from|aside from) (?:the |in |from |a |an )?)?{v}",
    (m) => {
      const v = a.m[Number(m[2])] as Extract<Mention, { k: 'v' }>;
      // in "has not paid" the "not" is already in what was read; "not unpaid" says it twice
      const again = v.said === true && /^(?:not|n't|never)$/.test(m[1] ?? '');
      const no = (m[1] !== undefined && !again) !== (v.no === true);
      return {
        column: v.column,
        test: no ? 'not_equals' : 'equals',
        value: v.values[0]!,
        ...(v.values.length > 1 ? { or: v.values } : {}),
      };
    },
  );
  // "10 or more" of what the list counts
  const counts = cols.filter((c) => c.is === 'amount' && c.money !== true);
  if (counts.length === 1) take('{n} or (?:more|over|above)', (m) => than(counts[0]!.name, 'at_least', m[1]!));
  // "contracts ending in the next 60 days"
  take('(?:⟨[cp](\\d+)⟩ )?(?:is |are |due |coming |ending )*(?:in|within|over|during) the (?:next|coming) {n} (day|week|month)s?', (m) => {
    const c = m[1] === undefined ? undefined : col(one(m[1]));
    const to = c?.is === 'day' ? c : cols.find((x) => x.is === 'day' && /due|end|expir|renew|until|by/i.test(x.name));
    return to === undefined
      ? undefined
      : { column: to.name, test: 'date_within', value: num(m[2]!) * { day: 1, week: 7, month: 30 }[m[3]! as 'day'] };
  });
  // money with no column named
  take(
    `(?:(?:paid|paying|pays?|spent|worth|costs?|costing|earning|earns?) )?${OVER} {n}(?! ?(?!only\\b|please\\b|and\\b|or\\b|in\\b|at\\b|for\\b|of\\b|first\\b|with\\b|euros?\\b|pounds?\\b|dollars?\\b|rupees?\\b|a (?:month|year|week)\\b|per\\b|each\\b|sorted?\\b)[a-z]{3,})`,
    (m) => {
      const c = only(undefined);
      return c === undefined ? undefined : than(c, 'above', m[1]!);
    },
  );
  take(
    `(?:(?:paid|paying|pays?|spent|worth|costs?|costing|earning|earns?) )?${UNDER} {n}(?! ?(?!only\\b|please\\b|and\\b|or\\b|in\\b|at\\b|for\\b|of\\b|first\\b|with\\b|euros?\\b|pounds?\\b|dollars?\\b|rupees?\\b|a (?:month|year|week)\\b|per\\b|each\\b|sorted?\\b)[a-z]{3,})`,
    (m) => {
      const c = only(undefined);
      return c === undefined ? undefined : than(c, 'below', m[1]!);
    },
  );
  // what is late
  if (/\b(?:overdue|past due|late|expired|lapsed)\b/.test(s)) {
    const due = cols.find((c) => c.is === 'day' && /\b(?:due|deadline|by|until|expir\w*|ends?|renew\w*|valid)\b/i.test(c.name));
    const done =
      cols.find((c) => yesOf(l, c) !== undefined && /\b(?:paid|done|returned|completed?|finished|settled|closed)\b/i.test(c.name)) ??
      cols.find((c) => c.is === 'day' && /\b(?:paid|done|returned|completed?|finished|settled|closed)\b/i.test(c.name));
    if (due !== undefined) {
      take('\\b(?:overdue|past due|late|expired|lapsed)\\b', () => [
        { column: due.name, test: 'date_past' as const },
        ...(done === undefined || where.some((w) => w.column === done.name)
          ? []
          : done.is === 'day'
            ? [{ column: done.name, test: 'empty' as const }]
            : [{ column: done.name, test: 'not_equals' as const, value: yesOf(l, done)![0]!, or: yesOf(l, done)! }]),
      ]);
    }
  }
  // "this week", "in the last 30 days", "not seen for a month": as requests on a list are read (ADR 0133)
  if (
    /\b(?:this|last|next|past)\s+(?:⟨n\d+⟩\s+)?(?:day|week|month|year)s?\b|\bago\b|\btoday\b|\btomorrow\b|\bdue\s+(?:in|within|soon)\b|\bolder\s+than\b/.test(
      s,
    )
  ) {
    const d = datasetOf(l);
    if (d !== undefined) {
      const c = conditionsIn(p, d, ...(today !== undefined ? [today] : [])).where.filter(
        (x) => x.test.startsWith('date_') && !where.some((w) => w.column === x.column),
      );
      if (c.length > 0) {
        where.push(...c);
        s = s.replace(
          /\b(?:(?:in|for|over|within|during)\s+)?(?:the\s+)?(?:this|last|next|past)\s+(?:⟨n\d+⟩\s+)?(?:day|week|month|year)s?\b|(?:more than\s+)?⟨n\d+⟩\s+(?:day|week|month|year)s?\s+ago\b|\btoday\b|\btomorrow\b/,
          ' ⟨w⟩ ',
        );
      }
    }
  }
  // two values of one column are any of them, unless it says that it is not one of them
  const joined: Cond[] = [];
  for (const c of where) {
    const k = joined.findIndex((x) => x.test === 'equals' && c.test === 'equals' && x.column === c.column && typeof x.value === 'string');
    if (k < 0) joined.push(c);
    else {
      const x = joined[k]!;
      const or = [...new Set([...(x.or ?? [String(x.value)]), ...(c.or ?? [String(c.value)])])];
      joined[k] = { ...x, ...(or.length > 1 ? { or } : {}) };
    }
  }
  return { where: joined, s: s.replace(/\s+/g, ' ').trim() };
}

const OPS: readonly (readonly [string, Op])[] = [
  ['(?:times|multiplied (?:by|with)|×|\\*|x)', 'times'],
  ['(?:divided by|÷|/|over)', 'over'],
  ['(?:minus|less|−|-|take away|without)', 'minus'],
  ['(?:plus|\\+|and|&|added to)', 'plus'],
];
const NEUTRAL = new Set(
  "hide omit skip lose the a an and or of in on for to my our it is me us i we please with from this that these their out off away only just keep remove delete take leave drop exclude give show need want list get rid column columns field fields all nothing but else file sheet table no not detail details everything cut strip clear extract pull have whole entire both part parts new thanks other others rest so then now mailing one down into reduce shrink narrow limit bit information info stuff things which i'd like you can could would see be contain version copy simple short shorter smaller".split(
    ' ',
  ),
);
/** Nothing is left of the sentence but its columns and words of asking. */
const bare = (s: string): boolean => (s.replace(/⟨\w+⟩/g, ' ').match(/[\p{L}']+/gu) ?? []).every((w) => NEUTRAL.has(w));

export function partOf(
  p: string,
  l: List,
  cols: readonly Col[],
  last: string | undefined,
  today: string | undefined,
  alone: boolean,
): Part | undefined {
  const a = abstract(p, l, cols);
  const { s, m } = a;
  const col = (n: string) => cols.find((c) => c.name === n)!;
  const colsAt = (i: string): readonly string[] => {
    const x = m[Number(i)]!;
    return x.k === 'c' || x.k === 'p' ? x.columns : [];
  };
  const at = (i: string | undefined): string | undefined => (i === undefined ? undefined : colsAt(i)[0]);
  const run = (g: string | undefined): string[] => [...new Set([...(g ?? '').matchAll(/⟨[cp](\d+)⟩/g)].flatMap((x) => colsAt(x[1]!)))];
  const num = (i: string): number => (m[Number(i)] as Extract<Mention, { k: 'n' }>).n;
  const text = (g: string): string =>
    // the words as they were typed, with their capitals
    clean(
      g.replace(/⟨\w(\d+)⟩/g, (_, i: string) => {
        const x = m[Number(i)]!;
        return x.k === 'q' ? x.text : a.raw[Number(i)]!;
      }),
    );
  const typed = (g: string): string => {
    const t = text(g);
    const k = p.toLowerCase().indexOf(t.toLowerCase());
    return k >= 0 ? p.slice(k, k + t.length) : t;
  };
  const all = run(s);
  const it = all[0] ?? (/\b(?:it|that|them|those)\b/.test(s) ? last : undefined);
  const does = (steps: readonly Step[], of?: string): Part => ({ steps, ...(of !== undefined ? { last: of } : {}) });
  const test = (src: string): RegExpExecArray | null => re(src).exec(s);
  const dropping = DROP.test(s);
  let x: RegExpExecArray | null;

  // ---- doubles
  if (DOUBLES.test(s) && !/\bone sheet\b/.test(s)) {
    if (/\b(?:clean|tidy|neaten)\b/.test(s)) return { tidy: [{}] };
    const by = run(/\b(?:by|based on|using|on|with the same|same|per|in the|in)\s+(.+)$/.exec(s)?.[1]);
    const differ: Differ | undefined = /\b(?:newest|latest|most recent)\b/.test(s)
      ? 'newest'
      : /\bkeep(?:ing)? (?:only )?(?:the )?last\b/.test(s)
        ? 'last'
        : /\bkeep(?:ing)? (?:only )?(?:the )?first\b/.test(s)
          ? 'first'
          : undefined;
    const day = cols.find((c) => c.is === 'day')?.name;
    return by.length > 0
      ? does([{ do: 'doubles', by, differ: differ ?? 'ask', ...(day !== undefined ? { day } : {}) }])
      : { tidy: [{ about: ['doubles'], ...(differ !== undefined ? { differ } : {}) }] };
  }
  // ---- is anything wrong
  if (
    /\b(?:anything|something|what(?:'s| is)?)\s+(?:is\s+|looks?\s+|seems?\s+)?(?:wrong|off|odd|strange|weird|not right)\b|\bcheck\s+(?:this|the|my|it|for|over)\b|\b(?:any|find|spot|look for|highlight|flag)\s+(?:the\s+|any\s+|all\s+)?(?:errors?|mistakes?|problems?|issues?|typos?|anything odd)\b|\b(?:is|are)\s+(?:this|it|these|the|my)\s+(?:[\p{L}⟨⟩\d]+\s+){0,2}(?:ok|okay|right|clean|correct|good|tidy|complete)\b|\blook\s+(?:at|over|through)\s+(?:this|it|the)\b/iu.test(
      s,
    ) &&
    !/\bfix\b/.test(s)
  )
    return { look: true };

  // ---- a heading by another name, one or several
  if (/\brename\b|\bcall\b|\bheading|\bheader|\brelabel\b/.test(s)) {
    const pairs = [
      ...s.matchAll(
        new RegExp(
          `⟨[cpt](\\d+)⟩(?:\\s+column)?\\s+(?:to|as|into|→|->|=)\\s+(.+?)(?=\\s*(?:,|\\band\\b|;)\\s*(?:the\\s+|also\\s+|rename\\s+)*⟨[cpt]\\d+⟩(?:\\s+column)?\\s+(?:to|as|into|→|->|=)|$)`,
          'g',
        ),
      ),
    ];
    const steps = pairs.flatMap((g): Step[] => {
      const from = at(g[1]) ?? cols.find((c) => fold(c.name) === fold(a.raw[Number(g[1])]!))?.name;
      const to = cap(typed(g[2]!));
      return from !== undefined && to !== '' && to.length <= 60 ? [{ do: 'rename', column: from, to }] : [];
    });
    if (steps.length > 0) return does(steps, (steps[steps.length - 1] as Extract<Step, { do: 'rename' }>).to);
    if ((x = test('\\bcall {c}(?: column)? (.+)$')) !== null)
      return does([{ do: 'rename', column: at(x[1])!, to: cap(typed(x[2]!)) }], cap(typed(x[2]!)));
    if ((x = /^(?:call|name|rename)\s+(?:it|that)\s+(?:to\s+)?(.+)$/.exec(s)) !== null && last !== undefined)
      return does([{ do: 'rename', column: last, to: cap(typed(x[1]!)) }], cap(typed(x[1]!)));
  }
  // ---- where a column stands
  if (
    (x = test(
      '(?:^|\\b(?:move|put|bring|place|have|want)\\b) ?{a}(?: column)? (?:to |at |in |as )?(?:very )?(?:the )?(?:very )?(front|start|beginning|end|back|left|right|first(?: column)?|last(?: column)?)$',
    )) !== null &&
    at(x[1]) !== undefined &&
    !/\bsort|order\b/.test(s)
  )
    return does([{ do: 'place', column: at(x[1])!, at: /end|last|back|right/.test(x[2]!) ? 'last' : 'first' }], at(x[1]));
  if (
    (x = /^(?:move|put|bring)?\s*(?:it|that)\s+(?:to|at)\s+the\s+(front|start|beginning|end|back)$/.exec(s)) !== null &&
    last !== undefined
  )
    return does([{ do: 'place', column: last, at: /end|back/.test(x[1]!) ? 'last' : 'first' }], last);
  if (
    (x = test(
      '(?:move|put|place) {a}(?: column)? (?:right |just |directly |straight )?(before|after|next to|beside|behind|in front of) {a}',
    )) !== null &&
    at(x[1]) !== undefined &&
    at(x[3]) !== undefined &&
    at(x[1]) !== at(x[3])
  )
    return does([{ do: 'place', column: at(x[1])!, at: /before|in front/.test(x[2]!) ? 'before' : 'after', of: at(x[3])! }], at(x[1]));

  // ---- an empty column to write in: "add a blank column called Notes"
  if (
    (x =
      /\b(?:add|insert|make|create|put in|need|want)\s+(?:an?\s+|another\s+|one\s+)?(?:new\s+|extra\s+|empty\s+|blank\s+)*(?:column|field)\s+(?:called|named|titled|for|with\s+the\s+(?:name|heading))\s+(.+?)(?:\s+(?:at|on|to)\s+the\s+(?:end|right|start|front|left))?$/.exec(
        s,
      ) ??
      /\b(?:add|insert|make|create|put in|need|want)\s+(?:an?\s+|another\s+)?(?:new\s+|extra\s+)*(?:empty|blank)\s+(.+?)\s+(?:column|field)\b/.exec(
        s,
      )) !== null &&
    !/\bwith\b|\bfrom\b|=|\bthat\b|\btimes\b|\bminus\b|\bplus\b/.test(x[1]!) &&
    run(x[1]).length === 0
  ) {
    const to = cap(typed(x[1]!));
    const first = /\b(?:start|front|left)$/.test(s);
    if (to !== '' && to.length <= 60)
      return does([{ do: 'blank', to }, ...(first ? [{ do: 'place' as const, column: to, at: 'first' as const }] : [])], to);
  }
  // ---- "Yes or No instead of Y and N"
  if (
    (x =
      /^(?:put|use|write|say|show|have|i want)?\s*(?:an?\s+)?(.+?)\s+(?:(?:for|in|under|as)\s+(?:the\s+)?⟨[cp](\d+)⟩\s+)?(?:instead\s+of|rather\s+than|not)\s+(.+)$/.exec(
        s,
      )) !== null &&
    /\binstead\b|\brather\b/.test(s)
  ) {
    const words = (g: string) =>
      typed(g)
        .split(/\s*(?:,|\/|\band\b|\bor\b)\s*/i)
        .map(clean)
        .filter((w) => w !== '');
    const [now, was] = [words(x[1]!), words(x[3]!)];
    const inside = at(x[2]);
    const c = cols.filter(
      (y) => (inside === undefined || y.name === inside) && was.some((w) => l.rows.some((r) => fold(r.cells[y.k] ?? '') === fold(w))),
    );
    if (now.length === was.length && now.length > 0 && c.length === 1)
      return does(
        now.map((w, i) => ({ do: 'replace' as const, column: c[0]!.name, of: was[i]!, say: w })),
        c[0]!.name,
      );
  }
  // ---- gaps filled with something that is said
  const say = (g: string): string => ({ zero: '0', nothing: '', blank: '' })[g.trim()] ?? cap2(typed(g));
  const cap2 = (t: string) => t;
  if (
    (x = test(
      '(?:blank|empty|missing|no) {c}(?: (?:cells?|values?|ones|fields?))? ?(?:=|is|are|means?|should (?:be|say|read)|counts? as|to be|as|to|with|becomes?) (.+)$',
    )) !== null
  )
    return does([{ do: 'fill', column: at(x[1])!, say: say(x[2]!) }], at(x[1]));
  if (
    (x = test(
      '\\b(?:replace|change|turn|swap|set|put|fill)(?: in)? (?:all |any |the )*(?:blanks?|empty|missing|gaps?)(?: (?:cells?|values?|ones|entries|fields?))?(?: (?:in|of|for) {cs})? (?:with|to|into|as|by) (?:an? )?(.+)$',
    )) !== null &&
    !/\babove|previous\b/.test(x[2]!)
  ) {
    const on = run(x[1]);
    const to =
      on.length > 0
        ? on
        : cols.filter((c) => c.filled > 0 && c.filled < l.rows.filter((r) => r.no === undefined).length).map((c) => c.name);
    if (to.length > 0)
      return does(
        to.slice(0, 8).map((column) => ({ do: 'fill' as const, column, say: say(x![2]!) })),
        to[0],
      );
  }
  if (/\bfill\b|\bcopy\s+down\b/.test(s) && it !== undefined) {
    if (/\b(?:above|previous|before|down|last one)\b/.test(s)) return does([{ do: 'fill', column: it }], it);
    if ((x = /\bwith\s+(?:the\s+(?:word|text|value)\s+)?(.+)$/.exec(s)) !== null && !/\bfrom\b/.test(x[1]!))
      return does([{ do: 'fill', column: it, say: say(x[1]!) }], it);
  }
  // ---- plain numbers
  if (all.length > 0 || /[£$€₹]|\b(?:amounts?|numbers?|prices?|figures?|money|currency)\b/.test(s)) {
    const plain =
      /\b(?:plain|just|only|real|proper|pure|as|be|to)\s+(?:\w+\s+)?(?:numbers?|figures?|digits)\b|[£$€₹]\s*(?:signs?|symbols?)?\s*(?:off|out|away|gone)\b|\bno\s+(?:currency|pound|dollar|euro|rupee|units?|cm|mm|kg|km|m|g|commas?)\b|\b(?:remove|drop|without|strip|take\s+(?:off|out)|get\s+rid\s+of|lose)\s+(?:the\s+)?(?:currency|commas?|units?|[£$€₹]|pounds?|dollars?|euros?|rupees?|cm|mm|kg|km)\b/.test(
        s,
      );
    const on = (all.length > 0 ? all : cols.map((c) => c.name)).filter((n) => col(n).is === 'amount');
    if (plain && on.length > 0)
      return does(
        on.map((column) => ({ do: 'amounts' as const, column, plain: true as const })),
        on[0],
      );
  }
  // ---- only these words in a column: "consent should just be Yes or No", "paid: yes/no only"
  const few =
    test(
      '{a}(?: column)?,? (?:should|must|can|needs? to|has to|ought to)(?: only| just)* (?:be|say|have|read|contain)(?: only| just| either)* (.+)$',
    ) ??
    test('{a}(?: column)? ?(?::|=|to be|as)(?: just| only)? (.+?)(?: only| please)*$') ??
    test('make {a}(?: column)? (?:just |only |say |be )*(.+?)(?: only)?$');
  if (few !== null && at(few[1]) !== undefined) {
    const c = at(few[1])!;
    const words = typed(few[2]!)
      .split(/\s*(?:,|\bor\b|\band\b|\/)\s*/i)
      .map(clean)
      .filter((w) => w !== '');
    const says = [
      ...new Set(
        l.rows
          .filter((r) => r.no === undefined)
          .map((r) => spaced(r.cells[l.head.indexOf(c)] ?? ''))
          .filter((v) => v !== ''),
      ),
    ];
    const near = (v: string) =>
      words.filter(
        (w) =>
          fold(w) !== fold(v) &&
          (fold(w).startsWith(fold(v)) ||
            fold(v).startsWith(fold(w)) ||
            (/^(?:true|x|1)$/i.test(v) && /^yes$/i.test(w)) ||
            (/^(?:false|0)$/i.test(v) && /^no$/i.test(w))),
      );
    const map = says.flatMap((v) => (words.some((w) => fold(w) === fold(v)) || near(v).length !== 1 ? [] : [{ from: v, to: near(v)[0]! }]));
    if (
      words.length >= 2 &&
      words.length <= 12 &&
      words.every((w) => w.length <= 40) &&
      says.length <= 40 &&
      says.some((v) => words.some((w) => fold(w) === fold(v)) || near(v).length === 1)
    )
      return does([{ do: 'one_way', column: c, known: words.map(cap), map: map.map((y) => ({ from: y.from, to: cap(y.to) })) }], c);
  }
  // ---- "Printmaking and Print making are the same"
  if (/\b(?:are|is|mean)\s+(?:all\s+|really\s+)?(?:the\s+)?(?:same|one)(?:\s+thing)?$/.test(s)) {
    const v = m.filter((y): y is Extract<Mention, { k: 'v' }> => y.k === 'v');
    const of = [...new Set(v.flatMap((y) => y.values))];
    if (of.length >= 2 && new Set(v.map((y) => y.column)).size === 1) {
      const k = l.head.indexOf(v[0]!.column);
      const n = (w: string) => l.rows.filter((q) => spaced(q.cells[k] ?? '') === w).length;
      const [to, ...rest] = [...of].sort((x1, y1) => n(y1) - n(x1));
      return does(
        rest.map((w) => ({ do: 'replace' as const, column: v[0]!.column, of: w, say: to! })),
        v[0]!.column,
      );
    }
  }
  // ---- "DE should be Germany", "n/a means empty"
  if (
    (x =
      /^(?:all |every |the |any )*(.+?) (?:should(?: all)? (?:be|say|read)|(?:is|are) (?:really|the same as|to be)|means?|must be|needs? to be|=|->|→) (?:an? |the )?(.+)$/.exec(
        s,
      )) !== null &&
    run(x[1]).length === 0
  ) {
    const into = typed(x[2]!);
    const said = /^⟨v(\d+)⟩$/.exec(x[1]!);
    const olds =
      said !== null ? [...(m[Number(said[1])] as Extract<Mention, { k: 'v' }>).values] : typed(x[1]!).split(/\s*(?:,|\band\b|\bor\b)\s*/i);
    const say2 = /^(?:empty|blank|nothing|left out|gone)$/i.test(into) ? '' : into;
    const hit = olds.filter((w) => w !== '' && l.rows.some((r) => r.cells.some((c) => spaced(c).toLowerCase() === w.toLowerCase())));
    if (hit.length === olds.length && hit.length > 0 && into.length <= 60 && !/⟨c/.test(x[2]!)) {
      const on = said !== null ? (m[Number(said[1])] as Extract<Mention, { k: 'v' }>).column : undefined;
      const now = say2 === '' || !/^\p{Ll}/u.test(say2) || !hit.some((w) => /^\p{Lu}/u.test(w)) ? say2 : cap(say2);
      return does(
        hit.filter((w) => w !== now).map((of) => ({ do: 'replace' as const, ...(on !== undefined ? { column: on } : {}), of, say: now })),
        on,
      );
    }
  }
  // ---- one word for another
  if (
    (x =
      /\b(?:replace|change|swap|turn)\s+(?:all\s+(?:the\s+)?|every\s+|the\s+(?:word|value)\s+)*(.+?)\s+(?:with|to|into|for|by)\s+(.+?)(?:\s+(?:in|for)\s+(?:the\s+)?⟨c(\d+)⟩(?:\s+column)?)?$/.exec(
        s,
      )) !== null
  ) {
    const of = typed(x[1]!);
    const into = typed(x[2]!);
    const inside = at(x[3]);
    const hits = cols.filter(
      (c) => (inside === undefined || c.name === inside) && l.rows.some((r) => fold(r.cells[c.k] ?? '') === fold(of) && fold(of) !== ''),
    );
    if (hits.length > 0 && into !== '' && !cols.some((c) => fold(c.name) === fold(of))) {
      const now = /^\p{Lu}/u.test(of) && /^\p{Ll}/u.test(into) ? cap(into) : into;
      return does([{ do: 'replace', ...(hits.length === 1 ? { column: hits[0]!.name } : {}), of, say: now }], hits[0]!.name);
    }
  }

  // ---- names in one column or in two
  const half = (r: RegExp, h: RegExp) => cols.find((c) => r.test(c.name)) ?? cols.find((c) => h.test(c.name) && c.is !== 'day');
  const [firstName, lastName] = [half(FIRST, FIRST_HEAD), half(LAST, LAST_HEAD)];
  const whole = cols.find((c) => c.is === 'person' && !FIRST.test(c.name) && !LAST.test(c.name));
  if (
    firstName !== undefined &&
    lastName !== undefined &&
    /\bnames?\b|⟨c/.test(s) &&
    /\b(?:full|whole|one|single|together|combine|join|merge)\b/.test(p.toLowerCase()) &&
    /\bnames?\b/i.test(p) &&
    !dropping
  ) {
    const to = /\bfull\b/i.test(p) ? 'Full name' : 'Name';
    return does([{ do: 'join', columns: [firstName.name, lastName.name], to, with: ' ' }], to);
  }
  if (
    whole !== undefined &&
    firstName === undefined &&
    /\b(?:first|last|sur|family|given)\s*names?\b|\bfirst\s+and\s+last\b/i.test(p) &&
    /\b(?:own|separate(?:ly)?|split|different|extra|new|its|two|divide|break)\b/i.test(p) &&
    !/\b(?:sort|order)\b/i.test(p)
  )
    return does([{ do: 'split', column: whole.name, into: ['First name', 'Last name'], by: 'name' }], 'First name');
  // ---- one column in two
  if (
    (x = test(
      '\\b(?:split|separate|break|divide)(?: up)? {a}(?: column)?(?: (?:up )?(?:in(?:to)?|to|as) (.+?))?(?: (?:at|by|on|using) (?:the |a )?(comma|space|dash|hyphen|slash|semicolon|colon|⟨q\\d+⟩))?$',
    )) !== null &&
    at(x[1]) !== undefined &&
    !/\b(?:sheets?|tabs?|files?)\b/.test(s)
  ) {
    const c = at(x[1])!;
    const mark =
      x[3] === undefined
        ? undefined
        : ({ comma: ',', space: ' ', dash: '-', hyphen: '-', slash: '/', semicolon: ';', colon: ':' }[x[3]] ?? text(x[3]));
    const by = mark ?? (col(c).is === 'person' ? 'name' : usualBreak(l, c));
    const into = typed((x[2] ?? '').replace(/\b(?:two|three|separate|different|its|own|the)\b|\bcolumns?\b/g, ' '))
      .split(/,|\band\b|&|\//i)
      .map((w) => cap(clean(w)))
      .filter((w) => w.length > 1);
    const names =
      into.length >= 2
        ? into.slice(0, 6).map((w) => (/^(?:first|last|given|family)$/i.test(w) && by === 'name' ? `${w} name` : w))
        : by === 'name'
          ? ['First name', 'Last name']
          : [`${c} 1`, `${c} 2`];
    if (by !== undefined) return does([{ do: 'split', column: c, into: names, by }], names[0]);
  }
  // ---- two in one
  if (
    (x = test(
      '\\b(?:combine|join|merge|put|make|glue|concatenate|connect) {cs}(?: columns?)?(?: together)?(?: (?:in(?:to)?|as|to) (.+))?$',
    )) !== null
  ) {
    const of = run(x[1]);
    if (of.length >= 2 && of.length <= 6 && /\b(?:combine|join|merge|together|one|single|full|glue|concatenate|connect)\b/.test(s)) {
      const named =
        x[2] === undefined ? '' : cap(typed(x[2].replace(/\b(?:one|a single|a new|single|new|column|called|named|field)\b/g, ' ')));
      const to = named.length > 1 ? named : of.every((c) => col(c).is === 'person') ? 'Name' : of.join(' and ');
      return does(
        [
          {
            do: 'join',
            columns: of,
            to: l.head.includes(to) && !of.includes(to) ? `${to} (2)` : to,
            with: of.every((c) => col(c).is === 'person') ? ' ' : /\baddress\b/i.test(to) ? ', ' : ' ',
          },
        ],
        to,
      );
    }
  }

  // ---- a column worked out
  const made = workedOut(a, p, l, cols, typed);
  if (made !== undefined) return does([made], made.to);

  // ---- capitals and spaces, one or both
  const letters = /\b(?:lower\s*-?case|small letters)\b/.test(s)
    ? 'lower'
    : /\b(?:upper\s*-?case|all caps|capital letters|capitals|block letters)\b/.test(s) && !/\b(?:not|no|out of|remove|fix|proper)\b/.test(s)
      ? 'upper'
      : /\b(?:title\s*-?case|proper\s*-?case|capitali[sz]e|first letter)\b/.test(s)
        ? 'title'
        : undefined;
  if (letters !== undefined && it !== undefined) {
    const on = all.length > 0 ? all : [it];
    return does(
      on.map((column) =>
        letters === 'title' && col(column)?.is === 'person'
          ? { do: 'names' as const, column }
          : { do: 'case' as const, column, as: letters },
      ),
      on[0],
    );
  }

  // ---- one value before the others: "high priority first"
  if (/\bfirst\b|\bbefore\b|\bat the top\b|\bon top\b/.test(s) && !new RegExp(`\\b(?:${UP}|${DOWN})\\b`).test(s)) {
    const v = m.filter((y): y is Extract<Mention, { k: 'v' }> => y.k === 'v');
    if (v.length >= 1 && new Set(v.map((y) => y.column)).size === 1) {
      const of = v.flatMap((y) => y.values);
      // "unpaid first": everything that is not paid
      const others = v.some((y) => y.no === true)
        ? [...new Set(l.rows.map((q) => spaced(q.cells[l.head.indexOf(v[0]!.column)] ?? '')))].filter((x) => x !== '' && !of.includes(x))
        : of;
      if (others.length > 0) return does([{ do: 'order', by: [{ column: v[0]!.column, first: others }] }], v[0]!.column);
    }
  }

  // "no salary", said by itself, is a column to leave out
  if (!alone && (x = test('^(?:no|without|minus|not) {c}$')) !== null) return does([{ do: 'without', columns: colsAt(x[1]!) }]);

  // ---- which rows, taken out of the sentence before anything is made of the rest
  const rows = rowsIn(a, p, l, cols, today);
  const r = rows.s;
  const testR = (src: string): RegExpExecArray | null => re(src).exec(r);
  const keep = (more: readonly Step[], of?: string): Part =>
    does(
      [
        ...(rows.where.length > 0
          ? [{ do: dropping && !/\b(?:only|keep|just)\b/.test(r) ? ('leave' as const) : ('keep' as const), where: rows.where }]
          : []),
        ...more,
      ],
      of,
    );
  const named = run(r);
  const adding =
    /\b(?:totals?|sum(?:mary|s)?|add up|counts?|head\s?count|tally|averages?|mean|number of|income|revenue|takings|sales|earnings|turnover|spend(?:ing)?|pivot|how many|how much|subtotals?|breakdown)\b/.test(
      r,
    );

  // ---- one sheet for each
  const sheet =
    testR('\\b(?:sheets?|tabs?|files?|workbooks?|lists?)(?: each)? (?:for|per|by) (?:each |every |all )?{a}') ??
    testR('{a} (?:in |on |to |into )?(?:its|their|his|her|an?)(?: own| separate| different)+ (?:sheets?|tabs?|files?|lists?)\\b') ??
    testR(
      '\\b(?:split|separate|divide|break)(?: (?:it|this|them|⟨t\\d+⟩|(?:the |this |my )?(?:list|file|sheet|data|spreadsheet|table)))?(?: up| out)?(?: into (?:sheets?|tabs?|files?|lists?))? by {a}',
    ) ??
    testR('{a}[ -]?wise (?:separate |different )?(?:sheets?|tabs?|files?)');
  if (
    sheet !== null &&
    !adding &&
    at(sheet[1]) !== undefined &&
    (/\b(?:separate|own|split|different|each|every|one|per|divide|break|wise|for)\b/.test(r) || alone)
  )
    return keep([{ do: 'sheets', by: at(sheet[1])! }], at(sheet[1]));
  // "Mo, Kit and Ana each get their own sheet"
  if (rows.where.length > 0 && /\b(?:own|separate|different)\b.*\b(?:sheets?|tabs?|files?|lists?)\b/.test(r)) {
    const on = [...new Set(rows.where.map((w) => w.column))];
    if (on.length === 1 && rows.where.every((w) => w.test === 'equals'))
      return does(
        [...(rows.where[0]!.or === undefined ? [] : [{ do: 'keep' as const, where: rows.where }]), { do: 'sheets', by: on[0]! }],
        on[0],
      );
  }
  // ---- totals for each
  const per = testR('\\b(?:per|by|for each|for every|for all|each|every|in each|in every) {cs}') ?? testR('{cs}[ -]?wise');
  if (per !== null && adding) {
    const by = run(per[1]).filter((c) => col(c).is !== 'amount');
    if (by.length > 0) {
      const of = run(r).filter((c) => col(c).is === 'amount');
      const as = /\b(?:average|mean)\b/.test(r) ? ('average' as const) : ('sum' as const);
      const counting = /\b(?:counts?|head\s?count|tally|number of|how many)\b/.test(r);
      const main = mainAmount(cols);
      // money was asked for, and no column says any
      const money = /\b(?:how much|spend(?:ing)?|spent|income|revenue|takings|earnings|turnover)\b/.test(r);
      if (money && of.length === 0 && main?.money !== true) return undefined;
      const what = of.length > 0 ? of : counting || main === undefined ? [] : [main.name];
      return keep([
        {
          do: 'sum_up',
          by: by.slice(0, 2),
          of: [
            ...(counting && of.length === 0
              ? [{ as: 'count' as const, to: 'How many' }]
              : what.length === 0
                ? [{ as: 'count' as const, to: 'How many' }]
                : []),
            ...what.slice(0, 5).map((c) => ({ as, column: c, to: as === 'sum' ? c : `Average ${c.toLowerCase()}` })),
          ],
        },
      ]);
    }
  }
  // "the highest lead at each site"
  const high = new RegExp(`\\b(${UP}|${DOWN})\\b`).exec(r);
  if (per !== null && high !== null && !/⟨n/.test(r)) {
    const by = run(per[1]).filter((c) => col(c).is !== 'amount');
    const of = run(r).filter((c) => col(c).is === 'amount');
    if (by.length > 0 && of.length > 0) {
      const as = new RegExp(`^(?:${UP})$`).test(high[1]!) ? ('most' as const) : ('least' as const);
      return keep([{ do: 'sum_up', by: by.slice(0, 2), of: of.slice(0, 5).map((c) => ({ as, column: c, to: `${cap(high[1]!)} ${c}` })) }]);
    }
  }
  // ---- the first so many
  if ((x = testR(`\\b(${UP}|${DOWN}) {n}`) ?? testR(`{n} (${UP}|${DOWN})\\b`)) !== null) {
    const swap = /⟨n/.test(x[0].slice(0, 4));
    const est = byEst(swap ? x[2]! : x[1]!, cols, named);
    const n = num(swap ? x[1]! : x[2]!);
    if (est !== undefined && n > 0)
      return keep([
        { do: 'order', by: [est] },
        { do: 'top', n },
      ]);
  }
  if (
    (x =
      testR('\\bfirst {n} (?:rows?|lines?|⟨[tp]\\d+⟩|of (?:them|these))') ??
      /^(?:just\s+|only\s+)?(?:the\s+)?first\s+⟨n(\d+)⟩$/.exec(r) ??
      /\b(?:shorten|cut|limit|reduce|trim|sample)\b.*?⟨n(\d+)⟩\s+(?:⟨t\d+⟩|rows?|lines?)/.exec(r)) !== null
  )
    return keep([{ do: 'top', n: num(x[1]!) }]);
  // ---- in order
  const est = new RegExp(`\\b(${UP}|${DOWN})\\b(?=.*\\b(?:first|at the top|on top|to|down)\\b)`).exec(r);
  if (
    /\b(?:sort(?:ed)?|order(?:ed)?|arrange[d]?|rank(?:ed)?|alphabetical(?:ly)?|a\s*(?:-|to)\s*z|z\s*(?:-|to)\s*a|chronological(?:ly)?|descending|ascending)\b/.test(
      r,
    ) &&
    !/\bsort (?:out|this out|it out)\b/.test(r)
  ) {
    const by =
      named.length > 0
        ? named
        : est !== null
          ? []
          : /\bchronological|\bdate\b/.test(r)
            ? cols
                .filter((c) => c.is === 'day')
                .slice(0, 1)
                .map((c) => c.name)
            : /\balphabetical|a\s*(?:-|to)\s*z|z\s*(?:-|to)\s*a|\bname\b/.test(r)
              ? [cols.find((c) => c.is === 'person')?.name ?? l.head[0]!]
              : [];
    const word = est === null ? undefined : byEst(est[1]!, cols, named);
    if (by.length === 0 && word !== undefined) return keep([{ do: 'order', by: [word] }], word.column);
    if (by.length > 0) {
      const down =
        /\b(?:descending|desc|z\s*(?:-|to)\s*a|reverse|high(?:est)? to low|new(?:est)? to old|big(?:gest)? to small)\b/.test(r) ||
        (est !== null && new RegExp(`^(?:${UP})$`).test(est[1]!));
      const surname = /\b(?:surname|last\s+name|family\s+name)\b/i.test(p);
      return keep(
        [
          {
            do: 'order',
            by: by.slice(0, 3).map((column, i) => ({
              column,
              ...(down && (i === 0 || by.length === 1) ? { down: true as const } : {}),
              ...(surname && col(column).is === 'person' && !/\b(?:last|family|sur)/i.test(column) ? { part: 'last' as const } : {}),
            })),
          },
        ],
        by[0],
      );
    }
  }
  if (est !== null) {
    const by = byEst(est[1]!, cols, named);
    if (by !== undefined) return keep([{ do: 'order', by: [by] }], by.column);
  }
  if (
    (x = testR('{a}[ -]?wise\\b|\\bgroup(?:ed)?(?: \\w+| ⟨t\\d+⟩)? by (?:who |what |which |when )?{a}')) !== null &&
    at(x[1] ?? x[2]) !== undefined
  )
    return keep([{ do: 'order', by: [{ column: at(x[1] ?? x[2])! }] }], at(x[1] ?? x[2]));

  // ---- rows and columns that hold nothing, totals, headings once more
  const none: About[] = [];
  if (/\b(?:empty|blank)\s+(?:⟨t\d+⟩|rows?|lines?)/.test(s)) none.push('empty');
  if (
    /\b(?:sub|grand\s+)?totals?\s+(?:⟨t\d+⟩|rows?|lines?)|(?:⟨t\d+⟩|rows?|lines?)\s+(?:with|of)\s+(?:the\s+)?totals?\b/.test(s) &&
    dropping
  )
    none.push('totals');
  if (/\b(?:repeated|extra|second)\s+head(?:er|ing)s?\b/.test(s)) none.push('heads');
  if (none.length > 0) return { tidy: [{ about: none }] };
  if (/\b(?:empty|blank|unused)\s+columns?\b/.test(s)) {
    const nothing = cols.filter((c) => c.is === 'nothing').map((c) => c.name);
    if (nothing.length > 0) return does([{ do: 'without', columns: nothing }]);
  }

  // ---- "dates like 05/11/2026", "all dates yyyy-mm-dd"
  const form = DAY_SAID.find(([d]) => d.test(p))?.[1];
  const dated = all.filter((n) => col(n).is === 'day');
  if (
    form !== undefined &&
    !dropping &&
    (dated.length > 0 || /\bdates?\b/.test(s)) &&
    (/\b(?:like|as|format|style|in|to|way|written)\b/.test(s) || /\b(?:dd|mm|yyyy|iso)\b/i.test(p))
  ) {
    const on = cols.filter((c) => c.is === 'day' && (dated.length === 0 || dated.includes(c.name)));
    return does(
      on.map((c) => ({
        do: 'days' as const,
        column: c.name,
        as: form,
        ...(c.order === 'dmy' || c.order === 'mdy' ? { order: c.order } : {}),
      })),
      on[0]?.name,
    );
  }
  // ---- which columns: a run of them and nothing else but words of asking
  const cs = /⟨w⟩/.test(r) ? null : testR('{cs}');
  if (cs !== null && named.length > 0 && bare(r)) {
    const every = run(r);
    if (dropping) return does([{ do: 'without', columns: every }]);
    if (every.length >= 2 || /\b(?:only|just|nothing but|keep|extract|pull out)\b/.test(r)) return does([{ do: 'only', columns: every }]);
  }
  // ---- rows by themselves, and with the columns that are wanted of them
  if (rows.where.length > 0) {
    const listed = testR('{cs}');
    const some = listed === null || dropping ? [] : run(listed[1]);
    const asked =
      some.length >= 2 ||
      (some.length === 1 && /⟨c\d+⟩\s+(?:address(?:es)?\s+|numbers?\s+)?(?:of|for)\b|\bjust\s+(?:the\s+|their\s+)?⟨c/.test(r));
    const own = new Set(rows.where.flatMap((c) => [c.column]));
    const only = asked ? some : [];
    const left = named.filter((n) => !only.includes(n) && !own.has(n));
    return {
      ...keep(only.length > 0 ? [{ do: 'only', columns: only }] : []),
      ...(left.length > 0 && only.length === 0 && /\bwith\b.*⟨c/.test(r) ? {} : {}),
    };
  }

  // ---- what a list needs, all of it or a part
  const day = DAY_SAID.find(([d]) => d.test(p))?.[1];
  const about = new Set<About>();
  const kinds = new Set(all.map((n) => col(n).is));
  if (/\b(?:extra|trailing|leading|double|unnecessary)\s+(?:white\s*)?spaces?\b|\bwhite\s*space\b|\btrim\b/.test(s)) about.add('spaces');
  if (
    /\bspell\w*|\bspelt\b|\btypos?\b|\bwritten\s+(?:in\s+)?(?:⟨n\d+⟩\s+)?different|\b(?:two|⟨n\d+⟩|different|several|many|various|more than one)\s+(?:different\s+)?(?:names|ways|spellings|versions)\b/.test(
      s,
    )
  )
    about.add('one_way');
  if (FIXING.test(s)) {
    if (kinds.has('day') || /\bdates?\b/.test(s)) about.add('days');
    if (kinds.has('phone')) about.add('phones');
    if (kinds.has('person') && !about.has('one_way')) about.add('names').add('spaces');
    if (kinds.has('amount')) about.add('amounts');
    if (kinds.has('email')) about.add('case').add('spaces');
    if (kinds.has('words')) about.add('one_way').add('spaces');
    if (kinds.has('text')) about.add('spaces');
  }
  if (about.size > 0) {
    const on = all.filter((n) => col(n).is !== 'nothing');
    const words = about.has('one_way') && on.length === 0 ? cols.filter((c) => c.is === 'words').map((c) => c.name) : on;
    if (about.has('days') && day !== undefined && cols.some((c) => c.is === 'day')) {
      const days = cols.filter((c) => c.is === 'day' && (on.length === 0 || on.includes(c.name) || !on.some((n) => col(n).is === 'day')));
      const more = [...about].filter((y) => y !== 'days');
      return {
        ...does(
          days.map((c) => ({
            do: 'days' as const,
            column: c.name,
            as: day,
            ...(c.order === 'dmy' || c.order === 'mdy' ? { order: c.order } : {}),
          })),
          days[0]?.name,
        ),
        ...(more.length > 0 ? { tidy: [{ about: more, columns: on }] } : {}),
      };
    }
    return {
      tidy: [
        {
          about: [...about],
          ...(words.length > 0 && !(about.size === 1 && about.has('spaces')) ? { columns: words } : {}),
          ...(about.has('one_way') ? { alike: true as const } : {}),
        },
      ],
      ...(on[0] !== undefined ? { last: on[0] } : {}),
    };
  }
  if (
    /\b(?:clean(?:ed|ing)?(?:\s*-?\s*up)?|tidy(?:\s+up)?|tidied|sort (?:this|it|out)\b.*|put (?:this|it|everything) right|neat(?:en|er)?|standardi[sz]e|normali[sz]e|organi[sz]ed?|consistent|mess(?:y)?|usable|fix|presentable|professional|better|nice(?:r)?|decent|in shape)\b/.test(
      s,
    ) &&
    all.length === 0
  )
    return { tidy: [{}] };
  // ---- "samples taken by Ortiz": a word that only one column has
  const word = [...p.matchAll(/(?<=^|\s)(\p{Lu}[\p{L}-]+(?:\s\p{Lu}[\p{L}-]+)*)(?='s\b|\b)/gu)]
    .map((y) => y[1]!)
    .filter((w) => !cols.some((c) => fold(c.name).split(' ').includes(fold(w))));
  if (word.length === 1) {
    const w = fold(word[0]!);
    const c = cols.filter(
      (y) =>
        y.is !== 'amount' &&
        y.is !== 'day' &&
        l.rows.some((q) =>
          fold(q.cells[y.k] ?? '')
            .split(' ')
            .includes(w),
        ),
    );
    const best = c.length === 1 ? c[0] : c.find((y) => y.is === 'person');
    if (best !== undefined)
      return does([{ do: dropping ? 'leave' : 'keep', where: [{ column: best.name, test: 'contains', value: word[0]! }] }], best.name);
  }
  // ---- only another kind of file
  const kind = /\b(?:excel|xlsx?|spreadsheet|workbook)\b/.test(s) ? 'xlsx' : /\bcsv\b/.test(s) ? 'csv' : undefined;
  if (kind !== undefined) return { file: kind };
  return undefined;
}

/** "Qty times unit price", "price plus 20%", "the days between start and end", "gross (net + vat)", "height in feet (x 3.28)". */
function workedOut(
  a: Abstract,
  p: string,
  l: List,
  cols: readonly Col[],
  typed: (s: string) => string,
): Extract<Step, { do: 'work_out' }> | undefined {
  const { s, m } = a;
  const col = (n: string) => cols.find((c) => c.name === n)!;
  const at = (i: string): string | undefined => {
    const x = m[Number(i)]!;
    return x.k === 'c' || x.k === 'p' ? (x.columns.find((c) => col(c).is === 'amount') ?? x.columns[0]) : undefined;
  };
  const isAmount = (c: string | undefined): c is string => c !== undefined && col(c).is === 'amount';
  const isDay = (c: string | undefined): c is string => c !== undefined && col(c).is === 'day';
  const num = (i: string) => (m[Number(i)] as Extract<Mention, { k: 'n' }>).n;
  // what it is to be called
  const called = /\b(?:called|named|titled|new column|as)\s+(?!⟨)(.+?)(?=\s*(?:$|[(:,=]|\bwith\b|\bwhich\b|\bthat\b|\bfrom\b))/.exec(s);
  const equals =
    /^(?:.*?\b(?:add|make|create|calculate|work out|insert|show|give me|put in)\s+)?(?:an?\s+|the\s+|new\s+|column\s+)*([\p{L}⟨][\p{L}\d⟩\s]{1,40}?)\s*=\s*(.+)$/u.exec(
      s,
    );
  const column =
    /\b(?:add|make|create|insert|show|give me|put in|calculate|work out)\s+(?:an?\s+|the\s+|new\s+)*([\p{L}][\p{L}\s]{1,30}?)\s+(?:column|field)\b/u.exec(
      s,
    );
  const own = (g: string) => typed(g).replace(/^(?:extra|another|new|separate)\s+(?=\S)/i, '');
  const name =
    called !== null
      ? own(called[1]!)
      : equals !== null
        ? own(equals[1]!)
        : column !== null && !/^(?:extra|another|new|separate)$/.test(column[1]!)
          ? own(column[1]!)
          : undefined;
  const title = name === undefined || name === '' ? undefined : `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  const t = equals !== null ? equals[2]! : s;
  const get = (src: string) => re(src).exec(t);
  let x: RegExpExecArray | null;

  // days
  if (
    (x = get('\\b(?:days|time|how long|duration)(?: \\w+){0,3}? (?:between|from) {a} (?:and|to|until|till) {a}')) !== null &&
    isDay(at(x[1]!)) &&
    isDay(at(x[2]!))
  )
    return { do: 'work_out', to: title ?? 'Days', a: at(x[1]!)!, op: 'days', b: at(x[2]!)! };
  if ((x = get('\\bdays (?:since|from) {a}|\\bhow (?:long|many days) (?:ago |since )+{a}')) !== null && isDay(at((x[1] ?? x[2])!)))
    return { do: 'work_out', to: title ?? 'Days', a: at((x[1] ?? x[2])!)!, op: 'days', b: 0 };
  if (/\bdays\s+(?:overdue|late)\b|\bhow\s+(?:late|overdue|many\s+days\s+(?:late|overdue))\b/.test(t)) {
    const due = cols.find((c) => c.is === 'day' && /\b(?:due|deadline|by|until|expir\w*|ends?)\b/i.test(c.name));
    if (due !== undefined) return { do: 'work_out', to: title ?? 'Days overdue', a: due.name, op: 'late', b: 0 };
  }
  // per cent
  const pct = m.findIndex((y) => y.k === 'n' && y.pct === true);
  if (pct >= 0) {
    const c =
      [...t.matchAll(/⟨[cp](\d+)⟩/g)].map((y) => at(y[1]!)).find(isAmount) ??
      ((f) => (f.length === 1 ? f[0]!.name : undefined))(
        cols.filter((y) => y.is === 'amount' && (y.money === true || !cols.some((z) => z.money === true))),
      );
    const n = (m[pct] as Extract<Mention, { k: 'n' }>).n;
    if (c !== undefined) {
      if (new RegExp(`⟨n${pct}⟩\\s+of\\b`).test(t))
        return { do: 'work_out', to: title ?? `${n}% of ${c.toLowerCase()}`, a: c, op: 'times', b: n / 100 };
      const less = /\b(?:minus|less|off|discount|reduce\w*|lower|cut|take off|decrease)\b/.test(t);
      if (less || /\b(?:plus|add|added|more|on top|with|increase|raise|rise|uplift|up|including|vat|tax|on|to)\b|\+/.test(t))
        return { do: 'work_out', to: title ?? `${c} ${less ? 'less' : 'with'} ${n}%`, a: c, op: less ? 'less' : 'more', b: n };
    }
  }
  // what is still owed
  const owe = owedIn(cols);
  if (
    owe !== undefined &&
    /\b(?:owes?|owed|owing|outstanding|(?:left|still|remaining)\s+to\s+pay|balance|remaining)\b/.test(t) &&
    /\b(?:work out|calculate|add|what|how much|show|column|amount|make|put)\b/.test(t) &&
    !/\b(?:who|those)\b|⟨w⟩|\bevery(?:one|body)\b/.test(t)
  )
    return { do: 'work_out', to: title ?? 'Still owed', a: owe.due, op: 'minus', b: owe.paid };
  const pair = (i: string, op: Op, j: string): Extract<Step, { do: 'work_out' }> | undefined => {
    const [c, d] = [at(i), at(j)];
    return isAmount(c) && isAmount(d) && c !== d ? { do: 'work_out', to: title ?? newName(p, op, c, d), a: c, op, b: d } : undefined;
  };
  if ((x = get('\\bmultiply {a} (?:by|with|and) {a}')) !== null) return pair(x[1]!, 'times', x[2]!);
  if ((x = get('\\bsubtract {a} from {a}')) !== null) return pair(x[2]!, 'minus', x[1]!);
  if ((x = get('\\bdivide {a} by {a}')) !== null) return pair(x[1]!, 'over', x[2]!);
  if ((x = get('\\bdifference between {a} and {a}')) !== null) return pair(x[1]!, 'minus', x[2]!);
  if (
    (x = get('\\badd (?:up |together )?{a} (?:and|to|\\+) {a}(?: together| up)?(?: (?:as|in|into|called)\\b.*)?$')) !== null &&
    isAmount(at(x[1]!)) &&
    isAmount(at(x[2]!))
  )
    return pair(x[1]!, 'plus', x[2]!);
  for (const [w, op] of OPS) {
    if (
      (x = get(`{a} ?${w} ?{a}`)) !== null &&
      (op !== 'plus' ||
        title !== undefined ||
        /\+|\bplus\b/.test(t) ||
        (/\btotal\b|\bsum\b/.test(t) && !/\b(?:per|by|each|every)\b/.test(t)))
    ) {
      const r = pair(x[1]!, op, x[2]!);
      if (r !== undefined) return r;
    }
    if (op !== 'plus' || /\+|\bplus\b/.test(t)) {
      x = op === 'over' && !/\bdivided\b|÷|\//.test(t) ? null : get(`{a}(?: .{0,24}?)? ?\\(?${w} ?{n}`);
      if (x !== null && isAmount(at(x[1]!)) && (op !== 'minus' || /\bminus\b|\bless\b|[−-]/.test(x[0])))
        return {
          do: 'work_out',
          to: title ?? unitName(p, at(x[1]!)!) ?? newName(p, op, at(x[1]!)!, String(num(x[2]!))),
          a: at(x[1]!)!,
          op,
          b: num(x[2]!),
        };
    }
  }
  return undefined;
}
/** "Height in feet". */
const unitName = (p: string, c: string): string | undefined => {
  const u =
    /\bin\s+(feet|ft|inches|metres|meters|miles|km|kg|pounds|lbs|stone|dollars|euros|pounds|usd|eur|gbp|inr|hours|minutes|days|weeks|thousands?)\b/i.exec(
      p,
    )?.[1];
  return u === undefined ? undefined : `${c.replace(/\s*\(.*\)$|\s+(?:m|cm|mm|km|kg|g|ft)$/i, '')} in ${u.toLowerCase()}`;
};
const SIGNS: Readonly<Record<Op, string>> = {
  times: '×',
  plus: '+',
  minus: '−',
  over: '÷',
  share: '% of',
  more: '+%',
  less: '−%',
  days: 'to',
  late: 'late',
};
function newName(p: string, op: Op, a: string, b: string): string {
  const word =
    /\b(?:a|the|new|for|with|add)\s+(?:column\s+(?:for|with)\s+(?:the\s+)?)?(total(?:\s+(?:price|cost|value|amount))?|profit|margin|difference|sum|value|balance|discount|vat|tax|commission|net|gross|line\s+total)\b/i.exec(
      p,
    )?.[1];
  return word !== undefined ? cap(word.toLowerCase()) : op === 'times' && !/^\d/.test(b) ? 'Total' : `${a} ${SIGNS[op]} ${b}`;
}
/** What parts the cells of a column are usually made of: "Leeds, LS1", "red / large". */
function usualBreak(l: List, column: string): string | undefined {
  const k = l.head.indexOf(column);
  const cells = l.rows
    .filter((r) => r.no === undefined)
    .map((r) => r.cells[k] ?? '')
    .filter((c) => c.trim() !== '');
  return [',', ';', ' - ', '/', '|', ':', '-', ' '].find((s) => cells.filter((c) => c.includes(s)).length >= cells.length * 0.6);
}
export { monthAt };
