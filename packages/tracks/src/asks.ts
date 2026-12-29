/** ADR 0174 — what is asked of a tracker: "who still has something of ours?", "where is Mrs Kay's lamp?", "what is late?", "how many repairs this month?". */
import { dayNo, isoOf, weekday } from '@xo/roads';
import type { State } from './lexicon/words.js';
import { dueField, isOpen, lineTitle, titleField, type Line, type Track } from './model.js';
import { Lines } from './find.js';
import { cap, low, many, plural, rootsOf, squash } from './names.js';
import { MONEY_NAME } from './lexicon/words.js';
import { stateOf } from './read.js';
import { stagesOf } from './stage.js';
import { inOrder, isStill, standOf } from './stand.js';
import { dueWords, lineWords, shownValue, sumWords, whereWords } from './words.js';

export type TrackAsk =
  /** The whole of it. */
  | {
      readonly kind: 'all';
      /** Words of the question this list knows nothing of. */
      readonly not?: string;
    }
  /** One line: where it stands. */
  | { readonly kind: 'line'; readonly lines: readonly string[]; /** The column it was found by. */ readonly by?: string }
  | {
      readonly kind: 'list';
      readonly late?: true;
      readonly still?: true;
      readonly stage?: string;
      readonly open?: true;
      readonly over?: true;
      /** Due from one day to another. */
      readonly due?: { readonly from: string; readonly to: string; readonly said: string };
      /** Added from one day to another. */
      readonly added?: { readonly from: string; readonly to: string; readonly said: string };
      /** Words of a value: "Tom", "high", "blog". */
      readonly of?: string;
      readonly count?: true;
      /** What a column adds up to. */
      readonly sum?: string;
    };
const LEADS =
  /^(?:(?:please|now|ok(?:ay)?|and|so|hi|hey|can\s+you|could\s+you|tell\s+me|show\s+me|do\s+(?:you|we)\s+know|i\s+want\s+to\s+(?:know|see)|let\s+me\s+(?:know|see)|xo)\b[,:!]?\s*)+/i;
const QUESTION =
  /\?\s*$|^(?:who|what|which|where|when|how|is|are|was|were|has|have|did|does|do|any(?:one|body|thing)?|show|list|see|give me|open)\b/i;
const span = (from: number, to: number, said: string) => ({ from: isoOf(from), to: isoOf(to), said });
function ahead(t: string, today: string): { from: string; to: string; said: string } | undefined {
  const n = dayNo(today);
  const w = (weekday(today) + 6) % 7;
  const m =
    /\b(today|tonight|tomorrow|this week|next week|this month|by (?:the end of )?(?:this|the) week|this weekend|(?:in |over )?the next (\d{1,2}|two|three|few) (days?|weeks?)|(?:on )?((?:mon|tues|wednes|thurs|fri|satur|sun)day)|soon)\b/i.exec(
      t,
    );
  if (m === null) return undefined;
  const s = m[1]!.toLowerCase();
  if (/^(?:today|tonight)$/.test(s)) return span(n, n, s);
  if (s === 'tomorrow') return span(n + 1, n + 1, s);
  if (/this week$|the week$/.test(s)) return span(n, n - w + 6, 'this week');
  if (s === 'next week') return span(n - w + 7, n - w + 13, s);
  if (s === 'this weekend') return span(n - w + 5, n - w + 6, s);
  if (s === 'this month') return { from: today, to: new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10), said: s }; // prettier-ignore
  if (s === 'soon') return span(n, n + 7, 'the next 7 days');
  if (m[4] !== undefined) {
    const d = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(m[4].slice(0, 3).toLowerCase());
    return span(n + ((d - w + 7) % 7), n + ((d - w + 7) % 7), cap(m[4]));
  }
  const k = Number(m[2]) || ({ two: 2, three: 3, few: 5 }[m[2]!.toLowerCase()] ?? 7);
  return span(n, n + k * (/^w/i.test(m[3]!) ? 7 : 1), s.replace(/^(?:in|over) /, ''));
}
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** "In January": the next one, or the one that is now. */
function monthIn(t: string, today: string): { from: string; to: string; said: string } | undefined {
  const m = new RegExp(`\\b(?:in|for|during|until the end of)\\s+(${MONTHS.join('|')})\\b`, 'i').exec(t);
  if (m === null) return undefined;
  const k = MONTHS.indexOf(m[1]!.toLowerCase());
  const [y, now] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  const year = k < now ? y + 1 : y;
  const day = (a: number): string => new Date(a).toISOString().slice(0, 10);
  return { from: day(Date.UTC(year, k, 1)), to: day(Date.UTC(year, k + 1, 0)), said: `in ${cap(m[1]!.toLowerCase())}` };
}
function behind(t: string, today: string): { from: string; to: string; said: string } | undefined {
  const n = dayNo(today);
  const w = (weekday(today) + 6) % 7;
  const m =
    /\b(this|last|past) (week|month|year)\b|\b(?:in|over|during) the (?:last|past) (\d{1,3}) (days?|weeks?|months?)\b|\b(today|yesterday)\b/i.exec(
      t,
    );
  if (m === null) return undefined;
  if (m[5] !== undefined) return span(n - (/^y/i.test(m[5]) ? 1 : 0), n - (/^y/i.test(m[5]) ? 1 : 0), m[5].toLowerCase());
  if (m[3] !== undefined) return span(n - Number(m[3]) * (/^d/i.test(m[4]!) ? 1 : /^w/i.test(m[4]!) ? 7 : 30) + 1, n, m[0]);
  const now = /this/i.test(m[1]!);
  if (/week/i.test(m[2]!)) return now ? span(n - w, n, 'this week') : span(n - w - 7, n - w - 1, 'last week');
  const [y, mo] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
  if (/year/i.test(m[2]!))
    return now ? { from: `${y}-01-01`, to: today, said: 'this year' } : { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, said: 'last year' };
  const first = (k: number) => Date.UTC(y, mo + k, 1) / 86_400_000;
  return now ? span(first(0), n, 'this month') : span(first(-1), first(0) - 1, 'last month');
}
const LATE = /\b(?:late|overdue|past due|behind|should (?:have been|be) back|too long|run out|expired|missed)\b/i;
const STILL_ =
  /\b(?:(?:has|have)(?:n't| not) (?:moved|changed|been touched|happened)|not moved|nobody (?:has )?touched|stuck|forgotten|lying around|gone quiet|no news|old(?:est)?)\b/i;
const DUE =
  /\b(?:due|to do|do we have to|have to|need(?:s)? to|must|should (?:i|we)|call|contact|comes? back|coming back|run(?:s)? out|renew|expire|ready|back|expected|next|finish|planned|happening|coming up|on (?:for|the plan))\b/i;
const STATES: readonly (readonly [State, RegExp])[] = [
  [
    'out',
    /\b(?:still (?:has|have|out|got)|(?:is|are) (?:still )?out\b|not (?:yet )?(?:back|returned)|who has|has (?:something|anything)|lent out|on loan|borrowed|with (?:whom|somebody|people))\b/i,
  ],
  ['waiting', /\b(?:waiting|on hold|blocked|paused)\b/i],
  ['ready', /\bready\b/i],
  ['new', /\b(?:new|unanswered|not (?:yet )?(?:answered|started|begun|looked at)|nobody (?:has )?(?:answered|started))\b/i],
  ['doing', /\b(?:in progress|being (?:worked|done)|working on|under way|in (?:the )?work(?:shop)?)\b/i],
  ['talk', /\b(?:seen|viewed|visited|met|interviewed|talked to)\b/i],
  ['sent', /\b(?:applied|submitted|sent|handed in)\b/i],
  ['yes', /\b(?:said yes|won|accepted|hired|confirmed|signed)\b/i],
  ['no', /\b(?:said no|lost|declined|rejected|turned (?:us )?down)\b/i],
  ['offer', /\b(?:an? offer|offers?|quotes?)\b/i],
  ['done', /\b(?:done|finished|solved|fixed|closed|completed)\b/i],
  ['back', /\b(?:(?:came|come|is|are|been) back|returned)\b/i],
];
const NAMELESS = new Set(rootsOf('list board tracker table log person people thing line entry task waiting'));
const MOST = /\b(?:worst|most (?:urgent|important|serious)|urgent|important|serious|highest|top)\b/i;
const TOP = /^(?:high(?:est)?|urgent|critical|severe|top|bad)$/i;
/** Words that say nothing of a line: "something", "ours", "still". */
const EMPTY_WORDS =
  'something anything thing things stuff ours our us we still open all everything everyone everybody anyone anybody list lists board tracker right moment much status stand far happen happens happened happening new now left waiting people someone somebody line lines entry entries overview currently gone out long item items week weeks month today tomorrow day days soon year need must should late overdue due call contact ready back next show see name number total altogether go goes doing do done has have take taken borrowed borrow keep kept coming come comes monday tuesday wednesday thursday friday saturday sunday outstanding is are this last early these those there other others else first second any none nobody which whose send sent ship pay buy pick collect deliver return visit write renew order prepare finish fix answer check so far already lately yet again how many moved touched missing currently right where when'.split(
    ' ',
  );
const EMPTY_ROOTS = new Set(EMPTY_WORDS.flatMap((w) => [w, ...rootsOf(w)]));
const EMPTY = { test: (w: string): boolean => EMPTY_ROOTS.has(w) };
/** "Show me the repairs", "open the board", "how are the repairs going?" */
const SHOW =
  /^(?:(?:please|xo|now|ok(?:ay)?|and|can you|could you|i (?:want|need|would like|'d like) to|let me)[,\s]+)*(?:show|open|see|list|bring up|pull up|display|look at|go to|how (?:are|is|do|does)|what about|where (?:are|do|is)|what (?:do|does) (?:the|our|my))\b/i;
/** Is this asked of a tracker, and what? `own`: said to that tracker, so its name need not stand there. */
export function askIn(
  given: string,
  t: Track,
  lines: readonly Line[],
  o: {
    readonly today: string;
    readonly own?: boolean;
    /** No list is named and nothing else took it: "what is ready?". Every word has to be one this list knows. */
    readonly bare?: boolean;
  },
): { readonly ask: TrackAsk; readonly sure: boolean } | undefined {
  const s = squash(given);
  const q = s.replace(LEADS, '');
  if (s.length > 220 || !(QUESTION.test(q) || /^(?:show|tell|let me see|give me)\b/i.test(s.replace(/^(?:please|xo)[,\s]+/i, ''))))
    return undefined;
  const open = lines.filter((l) => l.off !== true);
  const said0 = rootsOf(q);
  // said in another conversation, "list" and "people" name no tracker
  const nameRoots = new Set(rootsOf(`${t.name} ${t.one}`).filter((w) => o.own === true || !NAMELESS.has(w)));
  const said = rootsOf(q);
  const about = said.some((w) => nameRoots.has(w));
  const hits = new Lines(t, open).in(q);
  const strong = hits.filter((h) => h.v >= 0.6);
  const count = /^(?:how many|number of|count)\b/i.test(q);
  // "how much have we applied for?": the one column that adds up
  const sums = t.fields.filter((f) => f.kind === 'number');
  const money = sums.filter((f) => f.unit !== undefined || MONEY_NAME.test(f.name));
  const total = /\b(?:how much|total (?:of|amount|value|cost|price)|what (?:is|are|does|do) .*\b(?:worth|total|add up|cost))\b/i.test(q) ? (sums.find((f) => rootsOf(f.name).some((w) => said0.includes(w))) ?? (money.length === 1 ? money[0] : sums.length === 1 ? sums[0] : undefined)) : undefined; // prettier-ignore
  const state = STATES.find(([, re]) => re.test(q));
  // "waiting for parts" is a stage by its name
  const named = [...t.stages]
    .sort((a, b) => b.name.length - a.name.length)
    .find(
      (x) =>
        rootsOf(x.name).some((w) => !nameRoots.has(w)) &&
        rootsOf(x.name).every((w) => said.includes(w)) &&
        !/^(?:new|open|in|out|back|no|yes|done)$/i.test(x.name),
    );
  const stage =
    named ?? (state === undefined ? undefined : stagesOf({ stages: t.stages.filter((x) => stateOf(x.name) === state[0]) }, state[0]));
  const lent = t.stages.some((x) => stateOf(x.name) === 'out');
  const late = LATE.test(q) && t.stages.length > 0;
  const still = STILL_.test(q) && t.stages.length > 0;
  const due = dueField(t) === undefined ? undefined : (monthIn(q, o.today) ?? ahead(q, o.today));
  const one =
    /^(?:where(?:'s| is| are|abouts)|what(?:'s| is) (?:the )?(?:status|state|news|happening|going on|up)|what about|how(?:'s| is| are| far)|when (?:is|was|will|does|do|are)|is|are|has|have|did|who (?:has|took|borrowed|got|is doing|does|asked|wants)|which|what happened)\b/i.test(
      q,
    );
  const own = o.own === true;
  const stands = new Set(still ? rootsOf(STILL_.exec(q)?.[0] ?? '') : []);
  const rest = said.filter(
    (w) => !nameRoots.has(w) && !stands.has(w) && !EMPTY.test(w) && !(stage !== undefined && rootsOf(stage.name).includes(w)),
  );
  const values = rest.filter((w) => open.some((l) => t.fields.some((f) => f.kind !== 'date' && rootsOf(l.values[f.id] ?? '').includes(w))));
  // words this list knows nothing of: said in another conversation, more than one of them makes it a question to something else
  const told = new Set([
    ...rootsOf(state?.[1].exec(q)?.[0] ?? ''),
    ...rootsOf(due?.said ?? ''),
    ...(t.fields.some((f) => f.kind === 'choice') ? rootsOf(MOST.exec(q)?.[0] ?? '') : []),
    ...(total === undefined ? [] : rootsOf(total.name)),
  ]);
  const strange = rest.filter((w) => !values.includes(w) && !w.includes('#') && !told.has(w));
  const bare = o.bare === true && strange.length === 0 && !/\b(?:me|my|mine|we|us|our)\b/i.test(q);
  const sure = own || bare || (about && strange.length === 0);
  // one thing that is named: where it stands
  if (strong.length > 0 && !count && (one || o.own === true || /^(?:show|open)\b/i.test(q)) && !late) {
    // elsewhere the thing itself has to be named, and hardly anything else
    const title = titleField(t);
    const thing = strong.some((h) => rootsOf(h.line.values[title?.id ?? ''] ?? '').some((w) => h.by.includes(w)));
    if (!own && (!thing || strange.length > 1 || /^which\b/i.test(q))) return undefined;
    const people = t.fields.filter((f) => f.kind === 'person').map((f) => f.id);
    const byPerson = strong.every((h) => people.some((id) => rootsOf(h.line.values[id] ?? '').some((w) => h.by.includes(w))));
    // "what does Tom still have?" is a list, however short it is
    if (byPerson && /^(?:what|which|anything|does|has)\b/i.test(q) && !/^what(?:'s| is| about| happened)/i.test(q)) {
      const of = wordsOf(q, strong[0]!.by);
      return { ask: { kind: 'list', of, open: true }, sure };
    }
    return { ask: { kind: 'line', lines: strong.slice(0, 5).map((h) => h.line.id) }, sure: sure || strong[0]!.v >= 0.9 };
  }
  // nothing but the name of the list, or "the board" said to it
  const whole = about || (own && /\b(?:list|board|tracker|everything|all|whole|it|them)\b/i.test(q));
  if (whole && SHOW.test(s) && rest.length === 0 && stage === undefined && state === undefined && !late && !still && due === undefined && !count && !/(?!^)\b(?:open|left|outstanding|new)\b/i.test(q)) return { ask: { kind: 'all' }, sure: true }; // prettier-ignore
  const of = values.length > 0 ? { of: wordsOf(q, values) } : {};
  const c = total !== undefined ? { sum: total.id } : count ? { count: true as const } : {};
  const fits = sure || (lent && state?.[0] === 'out' && strange.length === 0);
  if (!fits && values.length === 0) return undefined;
  if (late) return { ask: { kind: 'list', late: true, ...of, ...c }, sure: fits };
  if (still) return { ask: { kind: 'list', still: true, ...of, ...c }, sure: fits };
  if (lent && state?.[0] === 'out' && stage !== undefined) return { ask: { kind: 'list', stage: stage.id, ...of, ...c }, sure: fits };
  const added = count || /\b(?:came in|got|had|added|reported|received|did we)\b/i.test(q) ? behind(q, o.today) : undefined;
  if (count && added !== undefined && !DUE.test(q))
    return { ask: { kind: 'list', added, ...(stage !== undefined ? { stage: stage.id } : {}), ...of, ...c }, sure: fits };
  // "the worst", "the most urgent": the top of the column that says so
  const top = t.fields.find((f) => f.kind === 'choice' && f.choices?.some((x) => TOP.test(x)));
  if (top !== undefined && (fits || own) && MOST.test(q))
    return { ask: { kind: 'list', open: true, of: top.choices!.find((x) => TOP.test(x))! }, sure: true };
  // "the cheapest one", "who has waited longest?"
  const least = /\b(?:cheapest|lowest|smallest|least|fewest)\b/i.test(q);
  if ((least || /\b(?:most expensive|dearest|highest|biggest|largest|most)\b/i.test(q)) && sums.length > 0 && (own || about)) {
    const f = sums.find((x) => rootsOf(x.name).some((w) => said.includes(w))) ?? money[0] ?? sums[0]!;
    const l = open.filter((x) => isOpen(t, x) && (x.values[f.id] ?? '') !== '').sort((a, b) => (Number(a.values[f.id]) - Number(b.values[f.id])) * (least ? 1 : -1)); // prettier-ignore
    if (l[0] !== undefined) return { ask: { kind: 'line', lines: l.filter((x) => x.values[f.id] === l[0]!.values[f.id]).slice(0, 5).map((x) => x.id), by: f.id }, sure: true }; // prettier-ignore
  }
  if (/\blongest\b|\boldest\b/i.test(q) && t.stages.length > 0 && (own || about)) {
    const l = open.filter((x) => isOpen(t, x)).sort((a, b) => a.at.localeCompare(b.at));
    if (l[0] !== undefined) return { ask: { kind: 'line', lines: [l[0].id] }, sure: true };
  }
  // "who is on holiday next week?" is asked of something else
  if (own && !about && strange.length > 0 && values.length === 0 && stage === undefined && total === undefined) return undefined;
  if (due !== undefined && (DUE.test(q) || /^(?:what|who|which)\b/i.test(q)))
    return { ask: { kind: 'list', due, open: true, ...of, ...c }, sure: fits };
  if (stage !== undefined) return { ask: { kind: 'list', stage: stage.id, ...of, ...c }, sure: fits };
  // a word this list knows nothing of is said, and not passed over
  if (own && strange.length > 0 && values.length === 0)
    return about ? { ask: { kind: 'all', not: wordsOf(q, strange) }, sure: true } : undefined;
  if (strange.length > 1 && !sure) return undefined;
  if (count || values.length > 0 || /\b(?:open|left|outstanding|still|all|everything|list|show|overview|which|what|who|how)\b/i.test(q))
    return {
      ask: {
        kind: 'list',
        ...(/\b(?:all|ever|altogether|total)\b/i.test(q) && !/\bopen\b/i.test(q) ? {} : { open: true as const }),
        ...of,
        ...c,
        ...(added !== undefined ? { added } : {}),
      },
      sure: fits && strange.length <= 1,
    };
  return undefined;
}
const SHORT =
  /^\W*(?:(?:xo|please|and|ok(?:ay)?|so|hi|hey)[,\s]+)*(?:what(?:'s|’s)?|which|who(?:'s|’s)?|where(?:'s|’s)?|is|are|has|have|anything|any(?:one|body)?|when)\b/i;
/** "What is ready?", "is the lamp done?", said where no list is named: every word has to be one this list knows, and it has to be of a stage or of one line. */
export function bareAsk(text: string, t: Track, lines: readonly Line[], today: string): TrackAsk | undefined {
  if (text.length > 80 || !SHORT.test(text) || (/^\W*ha(?:s|ve)\b/i.test(text) && !/\?\s*$/.test(text))) return undefined;
  const q = askIn(text, t, lines, { today, bare: true });
  if (q === undefined || !q.sure) return undefined;
  const a = q.ask;
  return a.kind === 'line' || (a.kind === 'list' && a.of === undefined && (a.late ?? a.still ?? a.stage) !== undefined) ? a : undefined;
}
/** The words as they were said: "Ben", not "ben". */
const wordsOf = (q: string, roots: readonly string[]): string =>
  [...new Set((q.match(/[\p{L}\d][\p{L}\d'’&.-]*/gu) ?? []).map((w) => w.replace(/['’]s$|[.'’]+$/g, '')))].filter((w) => rootsOf(w).some((r) => roots.includes(r))).join(' ') || roots.join(' '); // prettier-ignore
/** The lines it means, what needs somebody first. */
export function linesFor(a: TrackAsk, t: Track, lines: readonly Line[], today: string): Line[] {
  const l = lines.filter((x) => x.off !== true);
  if (a.kind === 'all') return inOrder(t, l, today);
  if (a.kind === 'line') return a.lines.flatMap((id) => l.filter((x) => x.id === id));
  const of = a.of === undefined ? undefined : rootsOf(a.of);
  return inOrder(
    t,
    l.filter((x) => {
      if (a.late === true && standOf(t, x, today) !== 'late') return false;
      if (a.still === true && !isStill(t, x, today)) return false;
      if (a.stage !== undefined && x.stage !== a.stage) return false;
      if (a.open === true && !isOpen(t, x)) return false;
      if (a.added !== undefined && (x.at.slice(0, 10) < a.added.from || x.at.slice(0, 10) > a.added.to)) return false;
      if (a.due !== undefined) {
        const f = dueField(t);
        const d = f === undefined ? '' : (x.values[f.id] ?? '');
        // what is late already has to be done as well
        if (d === '' || d > a.due.to || (d < a.due.from && a.due.from > today)) return false;
      }
      if (of !== undefined && !of.every((w) => t.fields.some((f) => rootsOf(x.values[f.id] ?? '').includes(w)))) return false;
      return true;
    }),
    today,
  );
}
const some = (l: readonly string[], n = 4): string => l.length <= n ? (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)!}`) : `${l.slice(0, n - 1).join(', ')} and ${l.length - n + 1} more`; // prettier-ignore
/** The answer in a sentence: the figure or the names first. */
export function answerOf(a: TrackAsk, t: Track, lines: readonly Line[], today: string): string {
  const l = linesFor(a, t, lines, today);
  if (a.kind === 'all') return a.not === undefined ? `${sumWords(t, lines, today)}.` : `XO cannot tell “${a.not}” on this list. This is all of it.`; // prettier-ignore
  if (a.kind === 'line')
    return l.length === 1
      ? `${whereWords(t, l[0]!, today)}${
          a.by === undefined
            ? ''
            : ` ${t.fields.find((x) => x.id === a.by)!.name}: ${shownValue(
                t.fields.find((x) => x.id === a.by)!,
                l[0]!.values[a.by] ?? '',
              )}.`
        }`
      : `${cap(many(l.length, t.one))} fit: ${some(l.map((x) => lineWords(t, x)))}.`;
  const of = a.of === undefined ? '' : /^\p{Lu}/u.test(a.of) ? ` for ${a.of}` : ` with “${a.of}”`;
  const stage = t.stages.find((s) => s.id === a.stage);
  const f = dueField(t);
  const what =
    a.late === true ? 'late' : a.still === true ? 'without a word for three weeks or more' : stage !== undefined ? `in “${stage.name}”` : a.due !== undefined ? `due ${/^(?:the|this|next|today|tomorrow|in)\b/i.test(a.due.said) ? a.due.said : `on ${a.due.said}`}` : a.added !== undefined ? `came in ${a.added.said}` : a.open === true && t.stages.length > 0 ? 'open' : ''; // prettier-ignore
  if (l.length === 0)
    return `${a.late === true ? 'Nothing is late' : a.still === true ? 'Nothing has stood still for long' : stage !== undefined && stateOf(stage.name) === 'out' ? 'Nothing is out' : `No ${t.one} ${what}`.trim()}${of}.`;
  const add = t.fields.find((x) => x.id === a.sum);
  if (add !== undefined) {
    const v = l.map((x) => Number(x.values[add.id] ?? '')).filter((n, i) => (l[i]!.values[add.id] ?? '') !== '' && Number.isFinite(n));
    const total = Math.round(v.reduce((x, y) => x + y, 0) * 100) / 100;
    const shown = shownValue(add, String(total));
    return `${shown}: ${low(add.name)} of ${many(v.length, t.one)}${what === '' ? '' : ` ${what}`}${of}${v.length < l.length ? `; ${l.length - v.length} without one` : ''}.`; // prettier-ignore
  }
  if (a.count === true) return `${cap(many(l.length, t.one))}${what === '' ? '' : ` ${what}`}${of}.`;
  const lent = stage !== undefined && stateOf(stage.name) === 'out';
  const who = t.fields.find((x) => x.kind === 'person');
  const say = l.map((x) => {
    const d = f === undefined ? '' : (x.values[f.id] ?? '');
    const when = d !== '' && (a.late === true || a.due !== undefined || lent) ? dueWords(d, today, standOf(t, x, today) === 'late') : '';
    if (lent && who !== undefined && (x.values[who.id] ?? '') !== '') return `${x.values[who.id]!}: ${low(lineTitle(t, x))}${when !== '' ? ` (${when.includes('late') ? when : `back ${/^(?:today|tomorrow)$/.test(when) ? when : `by ${when}`}`})` : ''}`; // prettier-ignore
    // asked of one person, the person need not stand behind each
    const his = of !== '' && who !== undefined && rootsOf(a.of!).every((w) => rootsOf(x.values[who.id] ?? '').includes(w));
    return `${his ? lineTitle(t, x) : lineWords(t, x)}${when !== '' ? `, ${when}` : ''}`;
  });
  return `${cap(l.length === 1 ? `one ${t.one}` : `${l.length} ${plural(t.one)}`)} ${what}${of}`.trim().concat(`: ${some(say)}.`);
}
