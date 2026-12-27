/**
 * ADR 0133 — what a person wants, as parts they can see and change: what it is about (a list the business keeps), which of its rows,
 * what is to be done, what is to be said and when. Read from their words; every part is held against the list, and what was said and
 * not used is named, never passed over.
 */
import {
  columnFacts,
  datasetWords,
  emailColumn,
  FILTER_TESTS,
  resolveEntityType,
  scheduleIn,
  scheduleProblem,
  wordsOfGoal,
  type ColumnFact,
  type Dataset,
  type FilterTest,
  type PlanWorkspace,
  type Schedule,
} from '@xo/understanding';
import { conditionsIn, CONDITIONS, has, isDate, isNumber, sorts, stem, stemsOf, type Cond } from './conditions.js';
import { personColumn } from './plan.js';
import { actsIn, bare, DOING, GLUE, withNumbers, type Act, type Channel } from './words.js';

export type { Cond } from './conditions.js';
export { stem } from './conditions.js';

export type When =
  | { readonly kind: 'now' }
  | { readonly kind: 'every'; readonly schedule: Schedule }
  /** Whenever the list changes. */
  | { readonly kind: 'new' };
export interface Want {
  /** The list it is about. */
  readonly about: string;
  readonly where: readonly Cond[];
  readonly act: Act;
  readonly when: When;
  /** What is to be said, in the person's words. */
  readonly say?: string;
  readonly direction?: 'down' | 'up';
  /** Only the first so many, by a number: "the ten biggest". */
  readonly top?: {
    readonly column: string;
    readonly n: number;
    readonly least?: true;
    /** By a day: the newest or the oldest. */ readonly day?: true;
  };
}
export const WANT_LIMITS = { conditions: CONDITIONS, say: 600, value: 200 } as const;

export interface ReadWant {
  readonly want?: Want;
  /** Lists it could be about, when the words name none, or several as well. */
  readonly about?: readonly { readonly id: string; readonly name: string }[];
  /** What the words ask for, the most likely first. */
  readonly acts: readonly Act[];
  readonly channel?: Channel;
  /** Said, and used for nothing: shown to the person. */
  readonly unused: readonly string[];
  /** A "not" that could not be held against anything: the rows are more than were meant, and nobody is written to on it. */
  readonly lost?: true;
  /** A word of doing XO has no way for: it says so, and offers what it has. */
  readonly gap?: string;
  /** Somebody named to be written to, whose address the list does not hold: "tell Lee what he has on", where the addresses are the customers'. */
  readonly noAddress?: string;
  /** The list was named, or one of its conditions fits, and no other list fits as well. */
  readonly sure?: true;
}

/** What is to be said to them: "that …", "to say …", "asking for …", "about …". */
const SAY =
  /\b(?:to\s+say(?:\s+that)?|saying(?:\s+that)?|telling\s+them(?:\s+that)?|to\s+tell\s+them(?:\s+that)?|asking(?:\s+them)?(?:\s+for|\s+to)?|to\s+ask(?:\s+them)?(?:\s+for|\s+to)?|(?<!\bso\s)that\s+(?=(?:they|it|their|we|our|the|you|his|her|he|she|i|there|this|your)\b)|about\s+)(.{3,})$/i;
/** "invite … to a lunch", "ask … to call", "ask … what went wrong", "remind … that class starts at 7": told by the verb it begins with. */
const INVITE = /^invite\b.+?\s(to\s+)((?:the|an?|our|my|their)\s+.+)$/i;
const PLEASE =
  /^(?:remind|ask|tell|e-?mail|message|nudge|text|get)\b.+?(?<!\b(?:want|wants|need|needs|have|has|had|due|going|able|yet|got|used|like|wish|how|still))\s(to\s+)(?!(?:the|an?|our|my|their|say|tell|ask|see|find)\b)(\p{L}+\b.*)$/iu;
const WHAT = /^ask\b.+?\s((?:what|whether|if|how|why|when|which)\s+.+)$/i;
const THAT =
  /^(?:remind|tell|inform|let|notify)\b.+\s(that\s+)(?!(?:is|are|was|were|has|have|had|did|do|does|will|can|need|needs|owe|owes|bought|asked|paid)\b)(\p{L}+\s.+\s\S+)$/iu;
function saidOf(text: string): { readonly say: string; readonly from: number } | undefined {
  const at = (m: RegExpExecArray, k: number) => m.index + m[0].length - m.slice(k).reduce((n, x) => n + x.length, 0);
  const i = INVITE.exec(text);
  if (i !== null) return { say: `You are invited to ${i[2]!}`, from: at(i, 1) };
  if (SAY.test(text)) return undefined;
  const w = WHAT.exec(text);
  if (w !== null) return { say: `Please let us know ${w[1]!}`, from: at(w, 1) };
  const p = PLEASE.exec(text);
  if (p !== null) return { say: `Please ${p[2]!}`, from: at(p, 1) };
  const t = THAT.exec(text);
  return t === null ? undefined : { say: t[2]!, from: at(t, 1) };
}
export function sayIn(text: string): { readonly say: string; readonly from: number } | undefined {
  const own = saidOf(text);
  if (own !== undefined) return { say: own.say.trim().slice(0, WANT_LIMITS.say), from: own.from };
  const m = SAY.exec(text);
  if (m === null) return undefined;
  const cue = m[0]
    .slice(0, m[0].length - m[1]!.length)
    .trim()
    .toLowerCase();
  const what = m[1]!.trim().replace(/[?.!]+$/, '');
  const say = /ask/.test(cue)
    ? /^(?:if|whether|when|what|how|who|where)\b/i.test(what)
      ? `Please let us know ${what}`
      : `${/\bto$/.test(cue) ? 'Please ' : 'Could you send us '}${what}`
    : /^about/.test(cue)
      ? `This is about ${what}`
      : what;
  return { say: say.slice(0, WANT_LIMITS.say), from: m.index };
}

const MOST = 'top|best|biggest|largest|highest|most\\s+valuable|most\\s+expensive|newest|latest|most\\s+recent';
const LEAST = 'lowest|smallest|worst|cheapest|oldest|earliest';
const MANY = '\\d{1,4}|two|three|four|five|six|ten|twelve|twenty|fifty';
const TOP = new RegExp(
  `\\b(?:the\\s+|our\\s+|my\\s+)?(?:(?:(${MOST})|(${LEAST}))\\s+(${MANY})|(${MANY})\\s+(?:(${MOST})|(${LEAST})))\\b`,
  'i',
);
function topIn(text: string, facts: readonly ColumnFact[]): { readonly said: string; readonly top: NonNullable<Want['top']> } | undefined {
  const m = TOP.exec(text);
  if (m === null) return undefined;
  const stems = stemsOf(text);
  const day = /\b(?:newest|latest|recent|oldest|earliest)\b/i.test(m[0]);
  const nums = facts.filter(day ? isDate : isNumber);
  const on = nums.find((f) => stemsOf(f.header).some((w) => w.length > 2 && stems.includes(w))) ?? nums[0];
  if (on === undefined) return undefined;
  const many = (m[3] ?? m[4])!.toLowerCase();
  const n = { two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, twelve: 12, twenty: 20, fifty: 50 }[many] ?? Number(many);
  return {
    said: m[0],
    top: {
      column: on.header,
      n,
      ...((m[2] ?? m[6]) !== undefined ? { least: true as const } : {}),
      ...(day ? { day: true as const } : {}),
    },
  };
}

/** Conditions whose column or value was said are a sign of the list that was meant; a "not" with nothing to hold it is one against it. */
function fits(head: string, d: Dataset, facts: readonly ColumnFact[], today: string): number {
  const c = conditionsIn(head, d, today);
  const said = stemsOf(head);
  const own = c.where.filter((x) => {
    const f = facts.find((y) => y.header === x.column);
    const words = [
      ...stemsOf(x.column),
      ...(x.than !== undefined ? stemsOf(x.than) : []),
      ...(typeof x.value === 'string' ? stemsOf(x.value) : []),
    ];
    return (
      f !== undefined &&
      words.some((w) => w.length > 2 && !GLUE.has(w) && said.some((x) => x === w || (x.startsWith('un') && stem(x.slice(2)) === w)))
    );
  }).length;
  return own * 2 - (c.lost ? 3 : 0);
}

/** Reads a request against the lists that are here. */
export function readWant(text: string, ws: PlanWorkspace, timezone = 'UTC', today = new Date().toISOString().slice(0, 10)): ReadWant {
  const asked = actsIn(text);
  const t = withNumbers(bare(text));
  // "order", "pay", "book": the rows it is about are still a start
  const verb = /^\p{L}+/u.exec(t)?.[0].toLowerCase();
  const unknown = verb !== undefined && !GLUE.has(verb) && !DOING.has(verb) && !/\?\s*$/.test(text) ? verb : undefined;
  // "reject the applicants …", "refund order 15": a word of doing, not one of the list's
  const thing = /^\p{L}+\s+(\p{L}+)/u.exec(t)?.[1]?.toLowerCase();
  const does =
    unknown !== undefined &&
    (/^\p{L}+\s+(?:the|a|an|all|any|some|more|every|each|my|our|their|those|these|this|that|it|them)\b/iu.test(t) ||
      (thing !== undefined &&
        ws.datasets.some((d) => stemsOf(d.label).includes(stem(thing)) && !stemsOf(d.label).includes(stem(unknown)))));
  // a figure, or how long something takes, is no list
  const figure = /^\s*how\s+(?:long|many|much|often)\b/i.test(t);
  const act = figure ? undefined : (asked.acts[0] ?? (unknown !== undefined ? 'list' : undefined));
  // "write an email to Alba asking for …": to somebody the list knows, it is an email to them
  const letter = asked.acts[0] === 'write' && /\b(?:e-?mails?|messages?|letters?|notes?)\s+to\b/i.test(t);
  const spoken = act === 'reach' || letter ? sayIn(t) : undefined;
  // "tell them about classes tomorrow": what follows "about" is a list that is here, and says which rows
  const about =
    spoken !== undefined &&
    /^This is about /.test(spoken.say) &&
    ws.datasets.some(
      (d) =>
        stemsOf(d.label).some((w) => w.length > 3 && stemsOf(spoken.say).includes(w)) &&
        conditionsIn(spoken.say, d, today).where.length > 0,
    );
  const said = about ? undefined : spoken;
  const whole = said !== undefined ? t.slice(0, said.from) : t;
  const head = does && asked.acts.length === 0 ? whole.replace(/^\p{L}+\s+/u, '') : whole;
  const stems = stemsOf(head);
  const all = new Set(stems);
  // "who hasn't ordered": what they did not do names no list of orders
  const did = /\b(?:hasn't|haven't|has\s+not|have\s+not|didn't|did\s+not|never|not)\s+(?:been\s+)?(\p{L}{3,}ed)\b/iu.exec(head)?.[1];
  const unless = did !== undefined && stems.filter((w) => w === stem(did.toLowerCase())).length === 1 ? stem(did.toLowerCase()) : undefined;
  const goalWords = wordsOfGoal(head);
  const meant = ws.organisation !== undefined ? resolveEntityType(ws.organisation, goalWords) : undefined;
  const ranked = ws.datasets
    .map((d) => {
      const facts = columnFacts(d);
      const label = stemsOf(d.label).filter((w) => w.length > 2 && !GLUE.has(w));
      const heads = new Set(
        datasetWords(d)
          .map(stem)
          .filter((w) => !label.includes(w)),
      );
      const values = facts
        .filter(sorts)
        .reduce(
          (n, f) =>
            n +
            (f.values!.some((v) => stemsOf(v).length > 0 && v.length > 2 && !GLUE.has(v.toLowerCase()) && has(stems, stemsOf(v)) >= 0)
              ? 1
              : 0),
          0,
        );
      const score =
        label.filter((w) => all.has(w) && w !== unless).length * 6 +
        [...heads].filter((w) => all.has(w)).length * 2 +
        values * 3 +
        (meant !== undefined && meant.element.datasetId === d.id ? (meant.from === 'derived' ? 4 : 7) : 0) +
        fits(head, d, facts, today);
      const mail = facts.some((f) => f.email >= 0.5);
      return { d, facts, score: score > 0 && act === 'reach' && mail ? score + 2 : score, rows: rowsOf(d) };
    })
    .sort((a, b) => b.score - a.score || b.rows - a.rows);
  const top = ranked[0];
  const name = (d: Dataset) => ({ id: d.id, name: d.label });
  const base = {
    acts: act !== undefined && asked.acts.length === 0 ? [act] : asked.acts,
    ...(asked.channel !== undefined ? { channel: asked.channel } : {}),
  };
  if (top === undefined || top.score === 0 || act === undefined)
    return { ...base, about: ranked.slice(0, 6).map((r) => name(r.d)), unused: [] };
  const first = topIn(head, top.facts);
  const c = conditionsIn(first === undefined ? head : head.replace(first.said, ' '), top.d, today);
  // "by Friday" and "on Friday" name one day; only "every" and its like say how often
  const schedule = /\b(?:every|each|daily|weekly|monthly|hourly)\b/i.test(head) ? scheduleIn(head, timezone) : undefined;
  const to = letter && c.where.some((x) => x.test === 'equals') && top.facts.some((f) => f.email >= 0.5);
  const each = /\b(?:when(?:ever)?|as\s+soon\s+as|the\s+moment|once)\b/i.test(head);
  const when: When =
    schedule !== undefined
      ? { kind: 'every', schedule }
      : each || act === 'watch'
        ? { kind: 'new' }
        : /\b(?:the\s+day\s+before|always|keep)\b/i.test(head)
          ? { kind: 'every', schedule: { every: 'day', at: '09:00', timezone } }
          : { kind: 'now' };
  // "this month" is these days only: what goes on is not kept with a date that will be over
  const passing = c.window !== undefined && (when.kind !== 'now' || act === 'aim') ? c.window : undefined;
  const want: Want = {
    about: top.d.id,
    where:
      passing === undefined ? c.where : c.where.filter((x) => !(x.column === passing.column && /^date_(?:after|before)$/.test(x.test))),
    act: to ? 'reach' : act,
    when,
    ...(said !== undefined ? { say: said.say } : {}),
    ...(asked.direction !== undefined ? { direction: asked.direction } : {}),
    ...(first !== undefined ? { top: first.top } : {}),
  };
  const known = new Set([
    ...stemsOf(top.d.label),
    ...top.facts.flatMap((f) => stemsOf(f.header)),
    ...c.used.flatMap(stemsOf),
    ...(schedule !== undefined
      ? 'every each day week month hour morning evening monday tuesday wednesday thursday friday saturday sunday daily weekly monthly'
          .split(' ')
          .map(stem)
      : []),
    ...(meant !== undefined && meant.element.datasetId === top.d.id
      ? [meant.element.name, ...meant.element.aliases.map((a) => a.word)].flatMap(stemsOf)
      : []),
  ]);
  const unused = [
    ...new Set(
      head
        .split(/[^\p{L}\p{N}'-]+/u)
        .map((w) => w.toLowerCase().replace(/'s$/, ''))
        .filter((w) => first === undefined || !stemsOf(first.said).includes(stem(w)))
        // "M-14" in two parts is what it was used as
        .filter((w) => !(w.includes('-') && stemsOf(w).every((x) => c.used.flatMap(stemsOf).includes(x))))
        // the "n't" of a condition that was read is in the condition
        .filter((w) => !(/n't$/.test(w) && c.where.length > 0 && c.lost !== true))
        .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !GLUE.has(w) && !DOING.has(w) && !known.has(stem(w))),
    ),
  ];
  // a heading that was named and picks nothing is said as well: "at table B", where no such table is known
  const person = personColumn(top.facts);
  // what a row is ("which items …") and who it is about pick nothing, and need not
  const holds = new Set([
    ...c.where.flatMap((x) => [x.column, x.than ?? '']),
    first?.top.column ?? '',
    person ?? '',
    top.facts[0]?.header ?? '',
  ]);
  const doing = new Set([...DOING].map(stem));
  const label0 = stemsOf(top.d.label);
  for (const f of top.facts) {
    const s = stemsOf(f.header).filter((w) => !GLUE.has(w) && !doing.has(w));
    if (
      holds.has(f.header) ||
      [...holds].some((h) => stemsOf(h).some((w) => s.includes(w))) ||
      f.email >= 0.5 ||
      s.length === 0 ||
      s.some((w) => label0.includes(w)) ||
      has(stems, s) < 0
    )
      continue;
    if (!unused.includes(f.header.toLowerCase()) && !c.used.some((u) => s.includes(stem(u.toLowerCase()))))
      unused.push(f.header.toLowerCase());
  }
  // "send Omar …": the one named first is who it is for, and the addresses here are somebody else's
  const mail = emailColumn(top.facts)?.header;
  const owner =
    mail === undefined
      ? undefined
      : (top.facts.find((f) => f.header !== mail && stemsOf(f.header).some((w) => stemsOf(mail).includes(w)))?.header ?? person);
  const to1 = /^(?:tell|remind|send|e-?mail|ask|text|message|notify|let|write\s+to)\s+(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)*)/u.exec(
    t,
  )?.[1];
  const named =
    to1 === undefined ? undefined : c.where.find((x) => x.test === 'equals' && has(stemsOf(String(x.value)), stemsOf(to1)) >= 0);
  const noAddress =
    act === 'reach' && named !== undefined && mail !== undefined && named.column !== owner ? String(named.value) : undefined;
  if (passing !== undefined) unused.push(passing.said);
  const near = ranked.slice(1).filter((r) => r.score >= top.score * 0.8);
  // the first word is one of the list's own ("volunteers whose …"), or it is work XO has no way for
  const gap = act === 'list' && unknown !== undefined && (does || !known.has(stem(unknown))) ? unknown : undefined;
  // named by its own name or by a condition that fits; a heading in common is not enough to say what was meant
  const label = stemsOf(top.d.label).some((w) => w.length > 2 && all.has(w));
  const sure = (label || c.where.length > 0 || (meant !== undefined && meant.element.datasetId === top.d.id)) && near.length === 0;
  return {
    ...base,
    want,
    ...(near.length > 0 ? { about: [top, ...near].slice(0, 6).map((r) => name(r.d)) } : {}),
    unused,
    ...(c.lost ? { lost: true as const } : {}),
    ...(gap !== undefined ? { gap } : {}),
    ...(noAddress !== undefined ? { noAddress } : {}),
    ...(sure ? { sure: true as const } : {}),
  };
}
export const rowsOf = (d: Dataset): number => d.documents.reduce((n, x) => n + x.records, 0);

/** What a condition can be about, for a person to choose from. */
export interface ColumnChoice {
  readonly header: string;
  readonly kind: 'words' | 'number' | 'day' | 'text' | 'address';
  readonly values?: readonly string[];
}
export const columnsOf = (d: Dataset): ColumnChoice[] =>
  columnFacts(d).map((f) => ({
    header: f.header,
    kind: f.email >= 0.5 ? 'address' : isDate(f) ? 'day' : isNumber(f) ? 'number' : sorts(f) ? 'words' : 'text',
    ...(sorts(f) ? { values: f.values!.slice(0, 24) } : {}),
  }));

/** A want as it comes from outside, held against the list it is about: what is wrong with it, or nothing. */
export function checkWant(w: Want, ws: PlanWorkspace): string | undefined {
  const d = ws.datasets.find((x) => x.id === w.about);
  if (d === undefined) return 'the list it is about is not here any more';
  const facts = columnFacts(d);
  if (w.where.length > WANT_LIMITS.conditions) return `up to ${WANT_LIMITS.conditions} conditions`;
  for (const c of w.where) {
    const f = facts.find((x) => x.header === c.column);
    if (f === undefined) return `there is no column “${c.column}” in ${d.label}`;
    if (!FILTER_TESTS.includes(c.test)) return 'a condition of a kind XO does not know';
    const day = c.test.startsWith('date_');
    const amount = (['above', 'below', 'at_least', 'at_most'] as readonly FilterTest[]).includes(c.test);
    if (day && !isDate(f)) return `“${c.column}” does not hold days`;
    if (amount && !isNumber(f)) return `“${c.column}” does not hold numbers`;
    if (c.than !== undefined) {
      const o = facts.find((x) => x.header === c.than);
      if (!amount || o === undefined || !isNumber(o)) return `“${c.column}” cannot be held against “${c.than}”`;
    } else if (amount && typeof c.value !== 'number') return `a number for “${c.column}”`;
    if ((c.test === 'date_within' || c.test === 'date_older_than') && !(Number.isInteger(c.days) && c.days! > 0 && c.days! <= 3650))
      return `a number of days for “${c.column}”`;
    if (/^(?:equals|not_equals|contains)$/.test(c.test) && (c.value === undefined || String(c.value).trim() === ''))
      return `a value for “${c.column}”`;
  }
  if (w.top !== undefined) {
    const f = facts.find((x) => x.header === w.top!.column);
    if (f === undefined || !(w.top.day === true ? isDate(f) : isNumber(f)))
      return `“${w.top.column}” does not hold ${w.top.day === true ? 'days' : 'numbers'}`;
    if (!(Number.isInteger(w.top.n) && w.top.n > 0 && w.top.n <= 1000)) return 'the first 1 to 1000';
  }
  if (w.when.kind === 'every') return scheduleProblem(w.when.schedule);
  return undefined;
}
