/**
 * ADR 0165 — what is said of a meeting later: "the grinder is ordered", "Anna needs another week", "Carla does the posters", "what did we decide about the
 * prices?". What somebody has to do is a step like any other, so the words for it are read by the reader of plans.
 */
import { Finder, readRoadChanges, type Road, type Step } from '@xo/roads';
import { whenIn } from './days.js';
import { DECIDED } from './lexicon/words.js';
import type { Found } from './model.js';
import { Names } from './names.js';
import { readAgreed } from './read.js';
import { isOpen, same, type Item } from './series.js';

export type MeetingChange =
  | { readonly kind: 'undo' | 'late' | 'how' | 'tell' | 'agenda' | 'next' }
  | { readonly kind: 'ask'; readonly who?: readonly string[] }
  | { readonly kind: 'decided' | 'open'; readonly about?: string }
  | { readonly kind: 'has'; readonly who?: string }
  | { readonly kind: 'done' | 'undone' | 'drop' | 'back' | 'begun'; readonly items: readonly string[] }
  | { readonly kind: 'by'; readonly item: string; readonly by?: string; readonly words?: string }
  | { readonly kind: 'who'; readonly items: readonly string[]; readonly who: readonly string[] }
  | { readonly kind: 'stuck'; readonly item: string; readonly why: string }
  | { readonly kind: 'answer'; readonly item: string; readonly text: string }
  | { readonly kind: 'add'; readonly found: Found }
  | { readonly kind: 'meet'; readonly day: string }
  | { readonly kind: 'name'; readonly name: string };
export interface SaidRules {
  readonly today: string;
  readonly monthFirst?: boolean;
  readonly people?: readonly string[];
  /** Whoever is speaking. */
  readonly me?: string;
}
const ABOUT = /\b(?:about|on|regarding|concerning|with|for)\s+(?:the\s+|our\s+)?(.+?)\s*[?.!]*$/i;
/** A question about what was agreed, wherever it is asked. */
export function asksAgreed(text: string): MeetingChange | undefined {
  const t = text
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:(?:please|hey|hi|ok(?:ay)?|so|and|can you (?:tell|show) me|could you (?:tell|show) me|tell me|show me|remind me|do you know|xo)[,:]?\s+)+/i,
      '',
    );
  if (t.length > 200 || /^(?:send|e-?mail|give|share|forward|write|draft)\b/i.test(t)) return undefined;
  if (
    /\bagenda\b|\bwhat (?:should|do|shall|must) we (?:talk|speak|discuss|go through|cover)\b.*\b(?:next|meeting|tomorrow|about)\b|^prepare\b.*\bmeeting\b/i.test(
      t,
    )
  )
    return { kind: 'agenda' };
  if (
    /^(?:what|which|when|where|did|have|has|who|how)\b.*\b(?:decide|agree|settle|say)(?:d)?\b|^(?:(?:the|our|all|all the|all our)\s+)?decisions?\b(?:\s+(?:about|on|regarding|from|so far|of)\b.*)?\W*$|^(?:list|show)\b.*\bdecisions\b|^why did we (?:decide|agree|choose)\b/i.test(
      t,
    )
  ) {
    const about = ABOUT.exec(
      t
        .replace(
          /\b(?:in|at|during|from)\s+(?:the|our|yesterday's|today's|last|monday's|tuesday's|wednesday's|thursday's|friday's)?\s*(?:\p{L}+\s+)?(?:last\s+)?(?:\p{L}+\s+)?meeting\b/iu,
          '',
        )
        .trim(),
    )?.[1];
    return {
      kind: 'decided',
      ...(about !== undefined &&
      /[\p{L}\p{N}]/u.test(about) &&
      !/^(?:last (?:time|week|month)|(?:mon|tues|wednes|thurs|fri)day|yesterday|today|it|that|this)$/i.test(about)
        ? { about }
        : {}),
    };
  }
  if (/\b(?:late|overdue|behind|slipping)\b/i.test(t) && /^(?:what|who|which|is|are|anything)\b/i.test(t)) return { kind: 'late' };
  if (
    /^(?:what|which|anything|is|are|list|show|everything)\b.*\b(?:open|unanswered|outstanding|undecided|unresolved|not (?:yet )?(?:done|decided)|still to (?:do|decide)|left to do)\b|^open (?:questions?|points?|items?|tasks?)\W*$/i.test(
      t,
    )
  ) {
    const about = /\b(?:about|regarding|concerning|with)\s+(?:the\s+|our\s+)?(.+?)\s*[?.!]*$/i.exec(t)?.[1];
    return { kind: 'open', ...(about !== undefined && !/meeting|everyone/i.test(about) ? { about } : {}) };
  }
  const has =
    /^what\s+(?:do|does|did|has|have|must|should|is)\s+(.+?)\s+(?:still\s+)?(?:have\s+to\s+do|need\s+to\s+do|to\s+do|have\s+on|got\s+to\s+do|supposed\s+to\s+do|promise(?:d)?|say\s+(?:s?he|they)\s+would\s+do|do)\b/i.exec(
      t,
    ) ?? /^(?:what\s+are\s+)?(\p{L}[\p{L}'. -]{0,30}?)(?:'s|s')?\s+(?:tasks?|to-?dos?|jobs|part)\W*$/iu.exec(t);
  if (has !== null) {
    const w = has[1]!.replace(/'s$/, '').trim();
    if (!/^(?:the|all|new|open|we|our|meeting)$/i.test(w))
      return { kind: 'has', who: /^(?:i|my|me)$/i.test(w) ? 'me' : /^(?:every(?:one|body)|each|who)$/i.test(w) ? '' : w };
  }
  if (/^who\s+(?:does|has|is\s+doing)\s+what\b/i.test(t)) return { kind: 'has', who: '' };
  if (
    /^(?:what(?:'s| is| has| was)?\b.*\b(?:new|done|changed|happened)\b.*\bsince\b|how (?:far|are we doing)\b|where do we stand\b|what (?:is|was|has been) done\b)/i.test(
      t,
    )
  )
    return { kind: 'how' };
  return undefined;
}
const PLEASE = /^(?:(?:please|now|ok(?:ay)?|and|so|hi|hey|can\s+you|could\s+you|good\s+news|sorry|oh|update)\b[,:!]?\s*)+/i;

export function readMeetingChange(
  text: string,
  items: readonly Item[],
  o: SaidRules,
): { readonly changes: readonly MeetingChange[]; readonly missed: readonly string[] } {
  const t = text.normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
  const none = { changes: [], missed: [] };
  if (t === '' || t.length > 700) return none;
  const one = (x: MeetingChange) => ({ changes: [x], missed: [] });
  const bare = t.replace(PLEASE, '');
  if (/^(?:undo(?:\s+(?:that|it|this|the\s+last\s+\S+))?|(?:go\s+)?back|never\s*mind|take\s+(?:that|it)\s+back)[.!\s]*$/i.test(bare))
    return one({ kind: 'undo' });
  const q = asksAgreed(bare);
  if (q !== undefined) return one(q);
  if (
    /^(?:send|e-?mail|tell|give|share|forward)\b.*\b(?:every(?:one|body)|them|the\s+(?:team|others|notes|summary|minutes)|people|their\s+(?:part|tasks?|things|jobs?)|(?:all|each)\s+of\s+them)\b/i.test(
      bare,
    )
  )
    return one({ kind: 'tell' });
  const meet =
    /^(?:the\s+|our\s+)?next\s+(?:meeting|call|one|time|session)\s+(?:is\s+)?(?:on\s+|:\s*)?(.+)$|^(?:we|let's)\s+meet\s+(?:again\s+)?(?:on\s+)?(.+)$/i.exec(
      bare,
    );
  if (meet !== null) {
    const w = whenIn(meet[1] ?? meet[2]!, o);
    if (w?.by !== undefined) return one({ kind: 'meet', day: w.by });
  }
  const name = /^(?:call|name|rename)\s+(?:it|this|the\s+meeting)\s+(?:to\s+)?["“]?(.{2,60}?)["”]?[.!]?$/i.exec(bare);
  if (name !== null) return one({ kind: 'name', name: name[1]! });

  const tasks = items.filter((x) => x.kind === 'task' && x.ask === undefined);
  const known = [...new Set([...(o.people ?? []), ...items.flatMap((x) => x.who)])].filter((w) => w !== 'me' && w !== 'everyone');
  const extra =
    /^(?:also|and\s+also|plus|one\s+more(?:\s+thing)?|(?:i|we)\s+(?:also\s+)?forgot|we\s+also\s+(?:agreed|decided|said)|(?:add|note)(?:\s+(?:a|an|one\s+more|another))?(?:\s+(?:task|decision|question|point|item|to-?do))?(?:\s+that)?)\b\s*[:,]?\s+(.{4,})$/i.exec(
      bare,
    );
  if (extra !== null || /^(?:add|new)\s+(?:a\s+)?(?:task|decision|question)\b/i.test(bare)) {
    const kind = /\bdecision\b|\bwe\s+also\s+(?:agreed|decided)\b/i.test(bare.slice(0, 40))
      ? 'Decision: '
      : /\bquestion\b/i.test(bare.slice(0, 40))
        ? 'Open: '
        : /^(?:add|note)\b/i.test(bare)
          ? 'Action: '
          : '';
    const found = lone(
      `${kind}${extra?.[1] ?? bare.replace(/^(?:add|new)\s+(?:a\s+)?(?:task|decision|question)\s*[:,]?\s*/i, '')}`,
      o,
      known,
    );
    if (found !== undefined) return one({ kind: 'add', found: { ...found, line: t.slice(0, 400) } });
  }
  // an answer to a question that was open
  const open = items.filter((x) => x.kind === 'open' && isOpen(x));
  if (open.length > 0 && !/\?\s*$/.test(bare)) {
    const said =
      /^(?:the\s+answer\s+(?:to|on)\s+)?(.{4,120}?)\s*(?::|\s[-–—]|\bis\s+(?:answered|settled|decided|clear)\s*[:,]?)\s*(.*)$/i.exec(bare);
    const f = new Finder(open.map((x) => ({ id: x.id, title: `${x.text} ${x.about ?? ''}` })));
    const id = said === null ? undefined : f.in(said[1]!, true)[0];
    // by all that was said: "the sign: we need a permit" is the question about the permit
    const like = (l: readonly Item[]): number => Math.max(0, ...l.map((x) => same(x.text, bare)));
    if (id !== undefined && like(open) >= 0.5 && like(open) > like(tasks.filter(isOpen)))
      return one({ kind: 'answer', item: id, text: said![2]!.trim() === '' ? bare : said![2]!.replace(/[.!]+$/, '') });
  }
  const shift = /^(?:move|push|postpone|shift|set|put|delay)\s+(.+?)\s+(?:back\s+)?(?:to|until|till|by|for|on)\s+(.+)$/i.exec(bare);
  if (shift !== null) {
    const id = new Finder(tasks.map((x) => ({ id: x.id, title: x.text, ...(x.done !== undefined ? { done: x.done } : {}) }))).in(
      shift[1]!,
      true,
    )[0];
    const w = whenIn(shift[2]!, o);
    if (id !== undefined && w?.by !== undefined) return one({ kind: 'by', item: id, by: w.by });
  }
  // what somebody does is a step
  const road: Road = {
    name: '',
    start: o.today,
    work: [1, 2, 3, 4, 5],
    closed: [],
    steps: tasks.map((x): Step => ({
      id: x.id,
      title: x.text,
      who: x.who,
      days: 1,
      ...(x.by !== undefined ? { to: x.by } : {}),
      after: [],
      ...(x.done !== undefined ? { done: x.done } : {}),
      ...(x.off === true ? { off: true as const } : {}),
    })),
  };
  const read = readRoadChanges(t, road, {
    today: o.today,
    ...(o.monthFirst !== undefined ? { monthFirst: o.monthFirst } : {}),
    people: known,
  });
  const changes: MeetingChange[] = [];
  const missed = [...read.missed];
  for (const x of read.changes) {
    if (x.kind === 'done' || x.kind === 'undone' || x.kind === 'drop' || x.kind === 'back' || x.kind === 'begun')
      changes.push({ kind: x.kind, items: x.steps });
    else if (x.kind === 'who') changes.push({ kind: 'who', items: x.steps, who: x.who });
    else if (x.kind === 'stuck') changes.push({ kind: 'stuck', item: x.step, why: x.why });
    else if (x.kind === 'later') {
      const it = tasks.find((s) => s.id === x.step);
      const from = it?.by !== undefined && it.by > o.today ? it.by : o.today;
      const by = x.until ?? workdays(from, x.by ?? 1);
      changes.push({ kind: 'by', item: x.step, by });
    } else if (x.kind === 'when')
      changes.push({ kind: 'by', item: x.step, ...((x.to ?? x.from) !== undefined ? { by: (x.to ?? x.from)! } : {}) });
    else if (x.kind === 'add')
      changes.push({
        kind: 'add',
        found: {
          kind: 'task',
          text: x.title,
          who: x.who,
          ...((x.to ?? x.from) !== undefined ? { by: (x.to ?? x.from)! } : {}),
          line: t.slice(0, 400),
          no: 0,
        },
      });
    else if (x.kind === 'ask') changes.push({ kind: 'ask', ...(x.who !== undefined ? { who: x.who } : {}) });
    else if (x.kind === 'has') changes.push({ kind: 'has', ...(x.who !== undefined ? { who: x.who } : {}) });
    else if (x.kind === 'late') changes.push({ kind: 'late' });
    else if (x.kind === 'next') changes.push({ kind: 'next' });
    else if (x.kind === 'tell') changes.push({ kind: 'tell' });
    else if (x.kind === 'how') changes.push({ kind: 'how' });
  }
  if (changes.length > 0) return { changes, missed };
  // "Ben will also call the printer", "we decided to stay open on Mondays": something more that was agreed
  const more = lone(t, o, known);
  if (
    more !== undefined &&
    more.ask === undefined &&
    ((more.kind === 'task' && more.who.length > 0) || (more.kind === 'decision' && DECIDED.test(t)))
  )
    return one({ kind: 'add', found: more });
  return { changes: [], missed };
}
function lone(t: string, o: SaidRules, people: readonly string[]): Found | undefined {
  const r = readAgreed(t, { today: o.today, ...(o.monthFirst !== undefined ? { monthFirst: o.monthFirst } : {}), people });
  return r.items.length === 1 ? r.items[0] : undefined;
}
const workdays = (from: string, n: number): string => {
  let d = Date.parse(`${from}T00:00:00Z`);
  const step = n < 0 ? -1 : 1;
  for (let i = 0; i < Math.min(Math.abs(n), 250);) {
    d += step * 86_400_000;
    if (![0, 6].includes(new Date(d).getUTCDay())) i++;
  }
  return new Date(d).toISOString().slice(0, 10);
};
export { Names };
