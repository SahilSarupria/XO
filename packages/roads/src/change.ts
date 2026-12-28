/**
 * ADR 0154 — what is said of a plan that is under way: "the paint is done", "the builder needs another week", "Ben does the posters", "can we
 * still make it?". A step is known by the words of its title. What is not plainly one of these is left alone, and is said to be.
 */
import { GLUE, stemsOf } from '@xo/ways';
import { lengthIn, oneDate, stretchIn, DAY } from './days.js';
import { closedIn } from './asks.js';
import { goalOf } from './read.js';
import { Calendar, dayNo, isoOf, type Road, type Step } from './model.js';

export type RoadChange =
  | { readonly kind: 'undo' | 'tell' | 'late' | 'next' | 'how' | 'ways' | 'tight' }
  /** People are asked how far they are: all of them, or those named. */
  | { readonly kind: 'ask'; readonly who?: readonly string[] }
  | { readonly kind: 'done' | 'begun' | 'undone' | 'drop' | 'back' | 'about'; readonly steps: readonly string[]; readonly on?: string }
  /** So many working days later than now, or done by a day; below nothing, sooner. */
  | { readonly kind: 'later'; readonly step: string; readonly by?: number; readonly until?: string }
  | { readonly kind: 'stuck'; readonly step: string; readonly why: string }
  | { readonly kind: 'who'; readonly steps: readonly string[]; readonly who: readonly string[] }
  /** What somebody still has to do; without a name, what each has. */
  | { readonly kind: 'has'; readonly who?: string }
  /** What would come of it: nothing is changed. */
  | { readonly kind: 'if'; readonly step: string; readonly by: number }
  | { readonly kind: 'long'; readonly step: string; readonly days: number }
  | { readonly kind: 'when'; readonly step: string; readonly from?: string; readonly to?: string; readonly hard?: true }
  | { readonly kind: 'after' | 'free'; readonly step: string; readonly on: readonly string[] }
  | {
      readonly kind: 'add';
      readonly title: string;
      readonly who: readonly string[];
      readonly days?: number;
      readonly from?: string;
      readonly to?: string;
      readonly after?: string;
      readonly before?: string;
    }
  | { readonly kind: 'day'; readonly day: string; readonly before?: true }
  /** The first week is another one: what was counted from it goes along. */
  | { readonly kind: 'start'; readonly day: string }
  | { readonly kind: 'closed'; readonly from: string; readonly to: string }
  | { readonly kind: 'work'; readonly days: readonly number[] }
  | { readonly kind: 'rename'; readonly name: string }
  | { readonly kind: 'again'; readonly day?: string };

/** "Hiring", "hired" and "hire" are one word here, and the painter paints. */
export const rootsOf = (s: string): string[] =>
  // "the till" is a thing, and "till Friday" is not
  stemsOf(
    s.replace(/\b(the|an?|our|new|your|cash|order|buy)\s+till\b/gi, '$1 tilldesk').replace(/\btill(?=\s+(?:\w+ed|is|was)\b)/gi, 'tilldesk'),
  )
    .filter((w) => !GLUE.has(w) && w.length > 1)
    .map((w) => (w.length > 4 ? w.replace(/(?:ings?|ers?|ed|ment|tion|ion|e)$/, '') : w.replace(/e$/, '')))
    .map((w) => w.replace(/(.)\1$/, '$1'));
/** Finds the step somebody speaks of. */
export class Finder {
  private readonly words: readonly { readonly id: string; readonly own: readonly string[]; readonly low: string; readonly done: boolean }[];
  private readonly often = new Map<string, number>();
  constructor(steps: readonly Pick<Step, 'id' | 'title' | 'off' | 'done'>[]) {
    this.words = steps
      .filter((s) => s.off !== true)
      .map((s) => ({
        id: s.id,
        own: [...new Set(rootsOf(s.title))],
        low: s.title.toLowerCase(),
        done: s.done !== undefined,
      }));
    for (const w of this.words) for (const x of w.own) this.often.set(x, (this.often.get(x) ?? 0) + 1);
  }
  /** All that are meant here, best first; nothing where two fit alike and only one can be meant. */
  in(words: string, one = false): string[] {
    // "two weeks later" says nothing of the two people to be found
    const text = words.replace(new RegExp(`\\b${NUM}\\s+(?:more\\s+)?${UNIT}\\b`, 'gi'), ' ');
    const low = text.toLowerCase();
    const said = new Set(rootsOf(text));
    const hits = this.words
      .map((w) => {
        if (w.low.length > 3 && low.includes(w.low)) return { id: w.id, v: 10 + w.low.length / 100, done: w.done };
        const got = w.own.filter((x) => said.has(x));
        // a word that only one step has is worth more than one that many have
        const v = got.reduce((a, x) => a + 1 / this.often.get(x)!, 0) + (w.own.length === 0 ? 0 : (0.5 * got.length) / w.own.length);
        return { id: w.id, v: got.length === 0 ? 0 : v, done: w.done };
      })
      .filter((x) => x.v > 0)
      .sort((a, b) => b.v - a.v);
    if (hits.length === 0) return [];
    if (one) {
      // of a few that fit alike the first that is still open; of many, none
      const like = hits.filter((x) => hits[0]!.v - x.v < 0.2);
      return like.length > 3 ? [] : [(like.find((x) => !x.done) ?? like[0]!).id];
    }
    return hits.filter((x) => x.v >= 10 || x.v >= hits[0]!.v * 0.8).map((x) => x.id);
  }
}
const NUM =
  '(?:(?:another\\s+|an\\s+extra\\s+)?\\d{1,2}|(?:another|an\\s+extra)\\s+(?:two|three|four|five|six)|an?|another|one|two|three|four|five|six|seven|eight|nine|ten)';
const UNIT = '(?:working\\s+|business\\s+)?(?:days?|weeks?|months?)';
const span = (t: string, week: number): number | undefined =>
  lengthIn(
    t
      .replace(/\b(?:another|an\s+extra)\s+(?=\d|two|three|four|five|six)/gi, '')
      .replace(/\banother\b/gi, 'one')
      .replace(/\bmore\b/gi, ''),
    week,
  )?.days;

export function readRoadChange(
  text: string,
  r: Road,
  o: { readonly today: string; readonly people?: readonly string[]; readonly monthFirst?: boolean },
): RoadChange | undefined {
  const t = text
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(
      /^(?:(?:please|now|ok(?:ay)?|and|also|so|hi|hey|can\s+you|could\s+you|good\s+news|bad\s+news|sorry|i\s+forgot|oh|by\s+the\s+way|update)\b[,:!]?\s*)+/i,
      '',
    );
  if (t === '' || t.length > 300) return undefined;
  const c = {
    today: o.today,
    ...(o.monthFirst !== undefined ? { monthFirst: o.monthFirst } : {}),
    ...(r.day !== undefined ? { goal: r.day } : {}),
  };
  const f = new Finder(r.steps);
  const week = r.work.length || 5;
  const one = (s: string): string | undefined => f.in(s, true)[0];
  const asks = /\?\s*$/.test(t) || /^(?:what|when|who|which|how|is|are|can|will|do|does|did|where|why|show|list)\b/i.test(t);
  if (
    /^(?:undo(?:\s+(?:that|it|this|the\s+last\s+\S+))?|(?:go\s+|put\s+it\s+)?back(?:\s+(?:to\s+)?(?:how|as)\s+it\s+was)?|never\s*mind|take\s+(?:that|it)\s+back)[.!\s]*$/i.test(
      t,
    )
  )
    return { kind: 'undo' };
  if (
    /\bask\s+(?:them|every(?:one|body)|all|the\s+\p{L}+|people|for\s+an?\s+update)\b.*\b(?:how\s+far|how\s+it|status|updates?|where\s+they|if\s+they|whether|done|on\s+track|progress)\b|^(?:ask|get|collect|request)\s+(?:for\s+)?(?:an?\s+|the\s+)?(?:status(?:\s+updates?)?|updates?|progress)\b|^check\s+in\s+with\s+(?:every|them|the|all)|\bchase\s+(?:them|every|the)\b.*(?:up|updates?)?|\bhow\s+far\s+(?:is|are)\s+every/iu.test(
      t,
    )
  )
    return { kind: 'ask' };
  if (
    /^(?:send|e-?mail|tell|give|show|share|let|inform|notify)\b.*\b(?:every(?:one|body)|them|the\s+(?:team|others|plan)|people|their\s+(?:steps|parts?|tasks|jobs))\b/i.test(
      t,
    ) &&
    f.in(t, true).length === 0
  )
    return { kind: 'tell' };
  if (
    /\b(?:can|could|will|would|do|are|is|how)\b.*\b(?:still\s+)?(?:make\s+(?:it|the\s+(?:day|date|deadline)|up\s+(?:the\s+)?(?:time|days?))|catch\s+up|win\s+(?:back\s+)?(?:time|days)|save\s+(?:time|days)|speed\s+(?:it|things)\s+up|get\s+back\s+on\s+(?:track|time)|be\s+(?:ready|done)\s+(?:in|on)\s+time)\b|\bwhat\s+(?:can|could)\s+we\s+do\s+(?:about|to)\b|\bhow\s+(?:do|can|could)\s+we\s+(?:fix|save|rescue)\b/i.test(
      t,
    )
  )
    return { kind: 'ways' };
  if (
    /\bwhat(?:'s|\s+is|\s+are)?\b.*\b(?:late|behind|overdue|slipping|holding\s+(?:us|it)\s+up|in\s+the\s+way|stuck|at\s+risk)\b|\b(?:anything|something|who)\b.*\b(?:late|behind|overdue|stuck)\b/i.test(
      t,
    )
  )
    return { kind: 'late' };
  if (
    /\bwhat(?:'s|\s+is|\s+are|\s+do\s+(?:we|i)|\s+should\s+(?:we|i)|\s+comes?|\s+has\s+to)?\b.*\b(?:next|this\s+week|today|now|tomorrow|first|next\s+week|coming\s+up|due)\b|^(?:what's\s+next|next\s+steps?|this\s+week)\b/i.test(
      t,
    ) &&
    f.in(t, true).length === 0
  )
    return { kind: 'next' };
  if (
    /\b(?:which|what)\b.*\b(?:critical|tight|most\s+important|no\s+(?:time|slack|spare)|can(?:not|'t)\s+slip)\b|\bcritical\s+path\b/i.test(
      t,
    )
  )
    return { kind: 'tight' };
  if (
    /^how\s+(?:many\s+(?:more\s+)?(?:working\s+)?(?:days|weeks)|long)\b.*\b(?:until|till|to|left|before)\b/i.test(t) &&
    f.in(t, true).length === 0
  )
    return { kind: 'how' };
  if (
    /^(?:are|will|is|do|does)\b.*\b(?:on\s+(?:time|track|schedule|course)|in\s+time|ready\s+(?:by|on|for)|ok(?:ay)?|going\s+well)\b|\bhow\s+(?:is|are|does|do)\s+(?:it|we|things|the\s+(?:plan|project|\p{L}+))\s+(?:going|doing|look(?:ing)?|coming(?:\s+(?:on|along))?|stand)\b|\bhow\s+(?:far|much\s+(?:time|slack|spare))\b|\bwhere\s+(?:do|are)\s+we(?:\s+(?:stand|at))?\b/iu.test(
      t,
    ) &&
    f.in(t, true).length === 0
  )
    return { kind: 'how' };
  // "what does Asha have to do?"
  const names = [...new Set([...(o.people ?? []), ...r.steps.flatMap((s) => s.who)])];
  const named = (s: string): string[] => {
    const hit = names.filter((n) => new RegExp(`(?<![\\p{L}])(?:${esc(n)}|${esc(n.split(/\s+/)[0]!)})(?![\\p{L}])`, 'iu').test(s));
    // the longer name of two that begin alike
    return hit.filter((n) => !hit.some((m) => m !== n && m.toLowerCase().startsWith(`${n.toLowerCase()} `)));
  };
  if (
    asks &&
    /^(?:what|which|show|how\s+(?:much|many))\b/i.test(t) &&
    named(t).length === 1 &&
    f.in(t.replace(new RegExp(esc(named(t)[0]!), 'i'), ''), true).length === 0
  )
    return { kind: 'has', who: named(t)[0]! };
  if (
    /^who\s+(?:has|does|is\s+doing|is\s+on)\s+what\b|^(?:what|show|how\s+much)\b.*\b(?:each|every)(?:\s*(?:one|body|\s+person))?\b.*\b(?:has|have|do(?:es|ing)?)\b/i.test(
      t,
    )
  )
    return { kind: 'has' };
  if (asks && named(t).length === 1 && /\b(?:over(?:loaded|worked)|busy|too\s+much|free|available|time\s+left|swamped)\b/i.test(t))
    return { kind: 'has', who: named(t)[0]! };
  if (
    /^(?:chase|remind|nudge|ping|ask|check\s+with|write\s+to|e-?mail)\s+/i.test(t) &&
    named(t).length > 0 &&
    t.split(/\s+/).length <= 4 + 3 * named(t).length
  )
    return { kind: 'ask', who: named(t) };
  // "everything Ben has goes to Cleo", "Cleo takes over from Ben"
  const all =
    /^(?:everything|all(?:\s+of)?(?:\s+the)?(?:\s+(?:steps|tasks|work))?)\s+(?:(?:that\s+)?(\p{L}+)\s+(?:has|does|had|is\s+doing)|(?:of|from)\s+(\p{L}+))\s+(?:goes|go|moves?|is|are)?\s*(?:now\s+)?(?:to|for|with)\s+(.+)$/iu.exec(
      t,
    ) ??
    /^(?:give|hand|pass|move)\s+(?:everything|all(?:\s+the)?(?:\s+(?:steps|tasks|work))?)\s+(?:(?:that\s+)?(\p{L}+)\s+has|(?:of|from)\s+(\p{L}+))\s+(?:over\s+)?to\s+(.+)$/iu.exec(
      t,
    );
  const over = all !== null ? null : /^(.+?)\s+(?:takes?\s+over|steps\s+in|fills\s+in)\s+(?:everything\s+)?(?:from|for)\s+(.+)$/i.exec(t);
  if (all !== null || over !== null) {
    const [from, to] = [named((all?.[1] ?? all?.[2] ?? over?.[2])!), named((all?.[3] ?? over?.[1])!)];
    const theirs =
      from.length !== 1 ? [] : r.steps.filter((s) => s.off !== true && s.done === undefined && s.who.includes(from[0]!)).map((s) => s.id);
    if (theirs.length > 0 && to.length > 0) return { kind: 'who', steps: theirs, who: to };
  }
  // "what if the paint takes a week longer?"
  const what = /^(?:and\s+)?what\s+(?:if|happens\s+(?:if|when))\s+(.+)$/i.exec(t);
  if (what !== null) {
    const step = one(what[1]!);
    const n = span(new RegExp(`\\b(${NUM}\\s+(?:more\\s+)?${UNIT})\\b`, 'i').exec(what[1]!)?.[1] ?? '', week);
    return step === undefined
      ? undefined
      : { kind: 'if', step, by: (n ?? week) * (/\b(?:early|earlier|sooner|faster|shorter|less)\b/i.test(t) ? -1 : 1) };
  }
  // ---- the plan itself ----
  let m = /^(?:call|name|rename)\s+(?:it|this|the\s+plan)\s+(?:to\s+)?["“']?(.{2,60}?)["”']?[.!]?$/i.exec(t);
  if (m !== null) return { kind: 'rename', name: m[1]! };
  if (
    /\bsame\s+(?:again|plan|thing)\b|\b(?:do|make|use|run|copy)\s+(?:it|this(?:\s+plan)?|the\s+plan)\s+(?:again|for\s+(?:the\s+)?next)\b|\bagain\s+next\s+(?:year|time|month)\b|\bthe\s+same\s+(?:steps\s+)?for\s+/i.test(
      t,
    )
  ) {
    const d = goalOf(t, o);
    return { kind: 'again', ...(d !== undefined ? { day: d.day } : {}) };
  }
  if (
    /\b(?:we|i|let's|they)\b.*\b(?:work(?:s|ing)?|work\s+on)\b.*\b(saturdays?|sundays?|weekends?)\b|\b(saturdays?|sundays?|weekends?)\b.*\b(?:count|are\s+(?:fine|ok(?:ay)?|working\s+days)|too|as\s+well)\b/i.test(
      t,
    ) &&
    !/\b(?:don't|do\s+not|not|never|no)\b/i.test(t)
  )
    return {
      kind: 'work',
      days: /weekend/i.test(t) ? [0, 6] : /sunday/i.test(t) && !/saturday/i.test(t) ? [0] : /sunday/i.test(t) ? [0, 6] : [6],
    };
  // "week 1 is the one of 11 January", "we start on 11 January"
  const first =
    /^(?:we\s+(?:can\s+)?(?:only\s+)?(?:start|begin)|(?:it|the\s+plan|the\s+project|everything)\s+(?:starts|begins)|week\s+(?:1|one)\s+(?:is|starts|begins))\b(.*)$/i.exec(
      t,
    );
  const begin = first === null || asks || f.in(t, true).length > 0 ? undefined : stretchIn(first[1]!, { today: o.today });
  const from =
    begin?.from ??
    begin?.to ??
    (first === null || asks || f.in(t, true).length > 0
      ? undefined
      : oneDate(/(?:next\s+|this\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow/i.exec(first[1]!)?.[0] ?? '', c));
  if (from !== undefined && from >= o.today) return { kind: 'start', day: from };
  const shut = f.in(t, true).length === 0 ? closedIn(t, o.today) : undefined;
  if (shut !== undefined && !asks) return { kind: 'closed', ...shut };
  m = new RegExp(
    `\\b(?:move|push|shift|change|set|put|bring)\\s+(?:the\\s+)?(?:day|date|deadline|goal|launch|opening|event|whole\\s+(?:thing|plan)|everything|it|finish|end)\\s*(?:date|day)?\\s*(?:back\\s+|forward\\s+|out\\s+)?(?:to|until|on)\\s+(.+)$|^(?:the\\s+)?(?:new\\s+)?(?:day|date|deadline|goal|launch|opening|event|it|\\p{L}+)\\s+(?:is\\s+now|has\\s+(?:been\\s+)?(?:moved|changed)\\s+to|moves?\\s+to|moved\\s+to|is\\s+(?:on|by)|will\\s+be(?:\\s+on)?)\\s+(.+)$`,
    'iu',
  ).exec(t);
  // "push everything back a week", "open two weeks later"
  const whole =
    /^(?:(?:let's|we|can\s+we|we'll|we\s+will)\s+)?(?:push|move|shift|put|delay|postpone)\s+(?:everything|it\s+all|the\s+(?:whole\s+(?:thing|plan)|day|date|deadline|opening|launch|event|goal|move))\b(.*)$/i.exec(
      t,
    ) ?? /^(?:(?:let's|we|we'll|we\s+will)\s+)?(?:open|launch|move|go\s+live|start|finish)\s+(.*\b(?:later|earlier|sooner)\b.*)$/i.exec(t);
  const far = whole === null || r.day === undefined ? null : new RegExp(`\\b(${NUM})\\s+(${UNIT})\\b`, 'i').exec(whole[1]!);
  if (far !== null && f.in(t, true).length === 0 && !asks) {
    const n = span(`${far[1]!} days`, 5);
    if (n !== undefined) {
      const by = n * (/week/i.test(far[2]!) ? 7 : /month/i.test(far[2]!) ? 28 : 1) * (/\b(?:earlier|sooner|forward)\b/i.test(t) ? -1 : 1);
      return { kind: 'day', day: isoOf(dayNo(r.day!) + by) };
    }
  }
  if (m !== null) {
    const s = stretchIn(m[1] ?? m[2]!, c);
    const step = one(t.slice(0, t.length - (m[1] ?? m[2]!).length));
    const d = s?.to ?? s?.from;
    // one of the steps has that word in it: it is about that one
    if (d !== undefined && s!.at <= 6)
      return step !== undefined && !/\b(?:deadline|everything|whole|goal)\b/i.test(t)
        ? { kind: 'when', step, from: d, to: d, hard: true }
        : { kind: 'day', day: d };
  }
  // ---- one step or a few ----
  // "add: order balloons, 2 days, after the posters"
  m =
    /^(?:add|insert|include|we\s+(?:also\s+|still\s+)?(?:need|have)\s+to|we\s+(?:also\s+|still\s+)?need\s+(?=an?\s+(?!(?:few\s+)?(?:more\s+|extra\s+)?(?:days?|weeks?|months?|lot|bit|little|new\s+(?:day|date|deadline)))\p{L}+)|don't\s+forget\s+to|there\s+is\s+also|plus|new\s+step)\s*:?\s*(?:a\s+(?:new\s+)?step\s*:?\s+)?(.{3,200})$/iu.exec(
      t,
    );
  // "put 'clean the shop' before the opening": a new one, unless it is there already
  const put = m !== null ? null : /^put\s+["“']?(.{3,80}?)["”']?\s+(before|after)\s+(.+)$/i.exec(t);
  if (put !== null) {
    const [a, b] = [f.in(put[1]!, true)[0], one(put[3]!)];
    // "before the opening" is before everything ends: it is in the plan, and waits for nothing
    if (
      b === undefined &&
      /^(?:the\s+)?(?:opening|day|launch|move|event|big\s+day|deadline|party|fair|show)\b/i.test(put[3]!) &&
      a === undefined
    )
      m = /^(.+)$/.exec(put[1]!);
    else if (b !== undefined && (a === undefined || a === b)) m = /^put\s+(.+)$/i.exec(t.replace(/["“”]/g, ''));
    else if (a !== undefined && b !== undefined)
      return /before/i.test(put[2]!) ? { kind: 'after', step: b, on: [a] } : { kind: 'after', step: a, on: [b] };
  }
  if (m !== null) {
    let rest = m[1]!.replace(/[.!]+$/, '');
    const where = /[,;]?\s+\b(after|before)\s+(.+)$/i.exec(rest);
    const at = where === null || stretchIn(`${where[1]!} ${where[2]!}`, { today: o.today })?.at === 0 ? undefined : one(where[2]!);
    if (at !== undefined) rest = rest.slice(0, where!.index);
    const who = /[,;(]\s*([^,;()]+)\)?\s*$/.exec(rest);
    let people = who === null ? [] : named(who[1]!);
    if (people.length > 0) rest = rest.slice(0, who!.index);
    // "…, after the painting, Ben"
    const tail = at === undefined ? null : /[,;(]\s*([^,;()]+)\)?\s*$/.exec(where![2]!);
    if (people.length === 0 && tail !== null) people = named(tail[1]!);
    const l = lengthIn(rest, week);
    if (l !== undefined) rest = rest.replace(l.said, ' ');
    const d = stretchIn(rest, { today: o.today });
    if (d !== undefined) rest = rest.replace(d.said, ' ');
    const title = rest
      .replace(/[\s,;:()–-]+$/g, '')
      .replace(/\s+/g, ' ')
      .replace(/[\s,]*\b(?:for|by|on|takes?)$/i, '')
      .replace(/^(?:an?|another|one\s+more)\s+(?=\S)/i, '')
      .trim();
    if (title.length >= 3)
      return {
        kind: 'add',
        title: title.charAt(0).toUpperCase() + title.slice(1),
        who: people,
        ...(l !== undefined ? { days: l.days } : {}),
        ...(d?.from !== undefined && d.from !== d.to ? { from: d.from } : {}),
        ...(d?.to !== undefined ? { to: d.to } : {}),
        ...(at !== undefined ? (/after/i.test(where![1]!) ? { after: at } : { before: at }) : {}),
      };
  }
  // "put the leaflets back": one that was left out
  if (/\b(?:put|bring|take|add)\b.*\b(?:back|again)\b|\b(?:do\s+need|need)\b.*\bafter\s+all\b/i.test(t)) {
    const gone = new Finder(r.steps.filter((s) => s.off === true).map((s) => ({ id: s.id, title: s.title }))).in(t);
    if (gone.length > 0) return { kind: 'back', steps: gone };
  }
  const steps = f.in(t);
  const single = one(t);
  if (steps.length === 0) return undefined;
  const not = /\b(?:not|never|no\s+longer|isn't|aren't|hasn't|haven't|wasn't|didn't|don't|won't|can't|cannot)\b/i.test(t);
  // "leave out the posters", "we don't need a permit"
  if (
    /^(?:leave\s+out|skip|drop|remove|delete|cancel|take\s+out|forget(?:\s+about)?|scrap|cut)\b|^(?:take|strike|cross)\b.+\boff(?:\s+(?:the|our)\s+(?:list|plan))?[.!]?$|\b(?:don't|do\s+not|no\s+longer)\s+need\b|\b(?:is|are)\s+(?:cancelled|dropped|off\s+the\s+(?:table|list|plan)|not\s+(?:needed|necessary))\b/i.test(
      t,
    )
  )
    return { kind: 'drop', steps };
  if (/\b(?:put|bring|take)\b.*\bback\s+in\b/i.test(t)) return { kind: 'back', steps };
  // "paint can start before the counter is in", "paint does not have to wait for the counter"
  m =
    /^(.+?)\s+(?:does\s*n't|do\s*n't|does\s+not|do\s+not|need\s*n't)\s+(?:have\s+to\s+|need\s+to\s+)?(?:wait\s+(?:for|on)|depend\s+on|need)\s+(.+)$/i.exec(
      t,
    ) ??
    /^(.+?)\s+can\s+(?:already\s+)?(?:start|begin|happen|go\s+ahead|be\s+done)\s+(?:without|before|while|at\s+the\s+same\s+time\s+as|alongside|in\s+parallel\s+(?:with|to))\s+(.+)$/i.exec(
      t,
    );
  if (m !== null) {
    const [a, b] = [one(m[1]!), one(m[2]!)];
    if (a !== undefined && b !== undefined && a !== b) return { kind: 'free', step: a, on: [b] };
  }
  m =
    /^(.+?)\s+(?:(?:has\s+to|have\s+to|must|needs?\s+to|should|will|can(?:\s+only)?)\s+)?(?:waits?\s+(?:for|on|until)|depends?\s+on|comes?\s+after|(?:start|begin|happen|be\s+done)s?\s+(?:only\s+)?(?:after|once|when)|is\s+after|only\s+after|can't\s+(?:start|begin)\s+(?:until|before))\s+(.+)$/i.exec(
      t,
    ) ?? /^(?:do\s+)?(.+?)\s+after\s+(.+)$/i.exec(t);
  if (m !== null && !asks) {
    const a = one(m[1]!);
    const b = f.in(m[2]!).filter((x) => x !== a);
    if (a !== undefined && b.length > 0 && stretchIn(m[2]!, { today: o.today }) === undefined) return { kind: 'after', step: a, on: b };
  }
  // "the painter can't come before 8 February": it begins then
  const notBefore = new RegExp(
    `\\b(?:can't|cannot|can\\s+not|won't|not|only)\\b.{0,40}?\\b(?:before|until|from|on)\\s+(?:the\\s+)?(${DAY}|(?:next\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day)`,
    'iu',
  ).exec(t);
  if (
    single !== undefined &&
    notBefore !== null &&
    !asks &&
    /\b(?:come|start|begin|be\s+here|do\s+it|get\s+(?:in|here)|available|arrive)\b/i.test(t)
  ) {
    const d = oneDate(notBefore[1]!, c);
    if (d !== undefined) return { kind: 'when', step: single, from: d };
  }
  // how it goes
  const stuck = /\b(?:stuck|blocked|on\s+hold|held\s+up|waiting\s+(?:for|on)|stalled|can't\s+(?:go\s+on|continue|proceed))\b/i.exec(t);
  const more =
    new RegExp(
      `\\b(?:needs?|takes?|will\\s+take|wants?|requires?|got|has)\\s+(${NUM}\\s+(?:more\\s+|extra\\s+|further\\s+)?${UNIT})(\\s+(?:more|longer|extra|later))?`,
      'i',
    ).exec(t) ??
    new RegExp(
      `\\b(?:slip(?:s|ped)?|delay(?:s|ed)?|late|behind|later|push(?:ed)?|moves?|moved|postponed?|back|running)\\b.{0,20}?\\b(${NUM}\\s+${UNIT})()`,
      'i',
    ).exec(t) ??
    new RegExp(`\\b(${NUM}\\s+${UNIT})\\s+(late|later|behind|longer|delay(?:ed)?|more|extra)`, 'i').exec(t);
  const lost = new RegExp(`\\b(?:lost|lose|losing)\\s+(${NUM}\\s+${UNIT})\\b`, 'i').exec(t);
  if (single !== undefined && lost !== null && !asks) {
    const n = span(lost[1]!, week);
    if (n !== undefined) return { kind: 'later', step: single, by: n };
  }
  // "we can train them in three days"
  const inside = new RegExp(`\\b(?:can|could|will|only\\s+takes?|manage)\\b.*\\b(?:in|within|only)\\s+(${NUM}\\s+${UNIT})\\b`, 'i').exec(t);
  if (single !== undefined && inside !== null && !asks && !/\b(?:start|begin)\b/i.test(t)) {
    const n = span(inside[1]!, week);
    if (n !== undefined) return { kind: 'long', step: single, days: n };
  }
  const early = new RegExp(`\\b(${NUM}\\s+${UNIT})\\s+(?:early|earlier|sooner|ahead|faster|less|shorter)\\b`, 'i').exec(t);
  if (single !== undefined && early !== null && !asks) {
    const n = span(early[1]!, week);
    const s = r.steps.find((x) => x.id === single)!;
    // "a day shorter" is how long it takes, "a day earlier" when it is done
    const now = s.days ?? (s.from !== undefined && s.to !== undefined ? new Calendar(r).between(s.from, s.to) + 1 : undefined);
    if (n !== undefined && /\b(?:less|shorter|faster)\b/i.test(t) && now !== undefined && now - n >= 1)
      return { kind: 'long', step: single, days: now - n };
    if (n !== undefined) return { kind: 'later', step: single, by: -n };
  }
  const until = new RegExp(
    `\\b(?:(?:not\\s+)?(?:done|ready|finished|complete|here|in|over)?\\s*(?:until|before|by|till)|needs?\\s+(?:until|till)|will\\s+be\\s+(?:done|ready|finished|here)\\s+(?:on|by)|arriv(?:es?|ing)(?:\\s+(?:on|by))?|comes?\\s+by|expected\\s+(?:on|by)?|finish(?:es|ed)?\\s+(?:on|by)|ready\\s+(?:on|by)|slips?\\s+to|moved?\\s+to|pushed\\s+to|delayed\\s+(?:to|until))\\s+(?:the\\s+)?(${DAY}|(?:next\\s+|this\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day|tomorrow|(?:the\\s+)?end\\s+of\\s+\\p{L}+)`,
    'iu',
  ).exec(t);
  if (single !== undefined && more !== null && !asks) {
    const n = span(more[1]!, week);
    // "needs a week" is how long; "needs another week", "is a week late" is how much later
    const later = /\b(?:another|more|extra|further|longer|later?|behind|slip\w*|delay\w*|push\w*|postpone\w*|running)\b/i.test(t);
    if (n !== undefined) return later ? { kind: 'later', step: single, by: n } : { kind: 'long', step: single, days: n };
  }
  if (single !== undefined && until !== null && !asks) {
    const d = /end\s+of/i.test(until[1]!) ? stretchIn(until[1]!, { today: o.today })?.to : oneDate(until[1]!, c);
    if (d !== undefined && d >= o.today) return { kind: 'later', step: single, until: d };
  }
  if (single !== undefined && stuck !== null && !asks) return { kind: 'stuck', step: single, why: t.slice(0, 140) };
  // "Ben does the posters", "give the posters to Ben", "posters: Ben"
  const gives = /^(?:give|assign|hand(?:\s+over)?|pass|leave)\b.+\bto\b\s+(.+)$/i.exec(t);
  const does = new RegExp(
    `^(.+?)\\s+(?:does|do|takes?(?:\\s+(?:over|on|care\\s+of))?|handles?|will\\s+(?:do|take(?:\\s+over)?|handle|look\\s+after)|looks?\\s+after|is\\s+(?:doing|in\\s+charge\\s+of|responsible\\s+for)|should\\s+do|can\\s+do|is\\s+on)\\s+(.+)$`,
    'i',
  ).exec(t);
  const people =
    gives !== null
      ? named(gives[1]!)
      : does !== null
        ? named(does[1]!)
        : named(/^[^:]+:\s*(.+)$/.exec(t)?.[1] ?? /\binstead\s+of\b/i.exec(t)?.input.slice(0, t.search(/\binstead\s+of\b/i)) ?? '');
  if (!asks && !not && people.length > 0 && (gives !== null || does !== null || /^[^:]+:\s*\S+/.test(t) || /\binstead\b/i.test(t))) {
    const what = f.in(gives !== null ? t.slice(0, t.length - gives[1]!.length) : does !== null ? does[2]! : t);
    if (what.length > 0) return { kind: 'who', steps: what, who: people };
  }
  // "Omar returns the keys", "Omar will return the keys"; "Omar is returning the keys" says that he has begun
  const doing =
    single === undefined || asks || not
      ? null
      : /^(\p{Lu}[\p{L}'-]*(?:(?:,\s*|\s+and\s+)\p{Lu}[\p{L}'-]*)*)\s+(will\s+|can\s+|(?:is|are)\s+going\s+to\s+|(?:is|are)\s+)?(\p{L}+)\b/u.exec(
          t,
        );
  const theirs = doing === null ? [] : named(doing[1]!);
  if (doing !== null && theirs.length > 0) {
    const verbs = new Set(r.steps.map((s) => rootsOf(s.title.split(/\s+/)[0]!)[0]));
    const now = /^(?:is|are)\s+$/.test(doing[2] ?? '');
    const verb = doing[3]!;
    const fits = now
      ? /ing$/i.test(verb)
      : doing[2] === undefined && theirs.length === 1
        ? /s$/i.test(verb)
        : !/ed$/i.test(verb) && !Object.hasOwn(PAST, verb.toLowerCase());
    // what it is done to says more than the doing: several things may be booked
    const rest = t.slice(doing[0].length);
    const same = r.steps.filter((s) => s.off !== true && rootsOf(s.title.split(/\s+/)[0]!).some((x) => rootsOf(verb).includes(x)));
    const step = new Finder(same).in(rest, true)[0] ?? one(rest) ?? single!;
    if (fits && rootsOf(verb).some((x) => verbs.has(x)))
      return now ? { kind: 'begun', steps: [step] } : { kind: 'who', steps: [step], who: theirs };
  }
  // "the inspection is on 3 February", "paint starts on Monday"
  const plain = new RegExp(`\\bon\\s+((?:next\\s+|this\\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)day)\\b|\\b(tomorrow)\\b`, 'i').exec(t);
  const named1 = plain === null ? undefined : oneDate(plain[1] ?? plain[2]!, c);
  const s = stretchIn(t, c) ?? (named1 === undefined ? undefined : { from: named1, to: named1 });
  const begins = /\b(?:start(?:s|ing)?|begin(?:s|ning)?|kick(?:s|ing)?\s+off)\b/i.test(t);
  if (single !== undefined && !asks && s !== undefined && !not && !/\b(?:done|finished|completed?)\b/i.test(t)) {
    if (begins) return { kind: 'when', step: single, from: s.from ?? s.to! };
    if (/\b(?:is|are|booked|scheduled|fixed|set|comes?|happens?|takes?\s+place|will\s+be|on|for)\b/i.test(t))
      return {
        kind: 'when',
        step: single,
        from: s.from ?? s.to!,
        to: s.to ?? s.from!,
        ...((s.from ?? s.to) === (s.to ?? s.from) ? { hard: true as const } : {}),
      };
  }
  // "the archive is packed", "Ben wrote the text": what the step says is to be done, said as done
  const did =
    single !== undefined &&
    !/\b(?:to\s+be|will|shall|should|must|needs?|gets?|going\s+to|want)\b/i.test(t) &&
    worded(t, r.steps.find((s) => s.id === single)!.title);
  if (did && !asks && not) return { kind: 'undone', steps: [single] };
  if (did && !asks && !/\b(?:nearly|almost|half|partly|soon|if|when|unless|about\s+to|most(?:ly)?)\b/i.test(t))
    return {
      kind: 'done',
      steps: [single],
      ...(s?.to !== undefined && s.to <= o.today ? { on: s.to } : /\byesterday\b/i.test(t) ? { on: yesterday(o.today) } : {}),
    };
  if (
    !asks &&
    /\b(?:done|finished|completed?|ready|sorted|signed|in\s+place|(?:is|are)\s+(?:now\s+)?(?:in|up|here|through)(?=\s*(?:now\s*)?[.!]?$)|came\s+(?:in|through)|delivered|arrived|installed|booked|sent|over|got|have|paid|approved|confirmed|agreed|passed|ticked?\s+off|✓|✔)\b/i.test(
      t,
    )
  ) {
    if (not) return { kind: 'undone', steps };
    // "nearly done" and "will be done" are not done
    if (/\b(?:nearly|almost|half|partly|soon|will\s+be|to\s+be|should\s+be|if|when|unless|about\s+to|most(?:ly)?)\b/i.test(t))
      return undefined;
    return {
      kind: 'done',
      steps,
      ...(s?.to !== undefined && s.to <= o.today ? { on: s.to } : /\byesterday\b/i.test(t) ? { on: yesterday(o.today) } : {}),
    };
  }
  if (!asks && !not && /\b(?:started|starting|begun|beginning|began|under\s?way|in\s+progress|working\s+on|on\s+it)\b/i.test(t))
    return { kind: 'begun', steps };
  // "will be a bit late": the step is opened, and how long is asked there
  if (single !== undefined && (asks || /\b(?:late|later|delay\w*|slip\w*|longer|behind)\b/i.test(t)))
    return { kind: 'about', steps: [single] };
  return undefined;
}
/** What may stand next to something else in one message; a question or a word about the whole plan stands alone. */
const BESIDE: ReadonlySet<RoadChange['kind']> = new Set([
  'done',
  'begun',
  'undone',
  'drop',
  'back',
  'later',
  'stuck',
  'who',
  'long',
  'when',
  'day',
]);
const EVERY =
  /^(?:we(?:'re|\s+are|\s+have)\s+)?(?:everything|it(?:'s|\s+is)?\s+all|all(?:\s+of\s+(?:it|them|this))?|all\s+(?:the\s+)?(?:steps|tasks|\d+(?:\s+steps)?)|the\s+(?:whole\s+(?:thing|plan)|rest|others))(?:\s+(?:else|now))?\s*(?:is|are|'s|has\s+been|have\s+been)?\s*(?:now\s+|all\s+)?(?:done|finished|completed?)(?:\s+now)?(?:\s*,?\s*(?:except(?:\s+for)?|but(?:\s+for)?|apart\s+from|other\s+than|save\s+for)\s+(.+))?$/i;
export const stepsOf = (x: RoadChange): readonly string[] =>
  'steps' in x ? x.steps : 'step' in x && typeof x.step === 'string' ? [x.step] : [];
/**
 * All that one message says: "the walls are painted, the till is ordered, but the shelves will be three days late". Each part is read for itself;
 * parts that only name a step go with the ones beside them. What names a step and says nothing XO sees is given back as it stands.
 */
export function readRoadChanges(
  text: string,
  r: Road,
  o: { readonly today: string; readonly people?: readonly string[]; readonly monthFirst?: boolean },
): { readonly changes: readonly RoadChange[]; readonly missed: readonly string[] } {
  const whole = readRoadChange(text, r, o);
  const alone = { changes: whole === undefined ? [] : [whole], missed: [] };
  const t = text
    .normalize('NFKC')
    .replace(/[’‘]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!\s]+$/, '');
  if (t.length > 700 || /\?/.test(t) || /^(?:add|insert|include|put|what|when|who|which|how|can|will|if)\b/i.test(t)) return alone;
  const all = EVERY.exec(t);
  if (all !== null) {
    const f = new Finder(r.steps);
    const but = all[1] === undefined ? [] : apart(all[1]).flatMap((x) => f.in(x));
    const left = open(r, o.today).filter((x) => !but.includes(x));
    // an exception that is no step of this plan is not passed over
    if (left.length === 0) return { changes: [{ kind: 'how' }], missed: [] };
    return all[1] !== undefined && but.length === 0 ? alone : { changes: [{ kind: 'done', steps: left }], missed: [] };
  }
  // "Ben and Tom are building it" is one thing
  const people = [...new Set([...(o.people ?? []), ...r.steps.flatMap((s) => s.who)])].map((n) => n.split(/\s+/)[0]!.toLowerCase());
  const parts = apart(
    t.replace(/(\p{Lu}[\p{L}'-]*)\s+and\s+(?=(\p{Lu}[\p{L}'-]*))/gu, (m0, a: string, b: string) =>
      people.includes(a.toLowerCase()) && people.includes(b.toLowerCase()) ? `${a}\u0001` : m0,
    ),
  ).map((x) => x.replaceAll('\u0001', ' and '));
  if (parts.length < 2) return alone;
  const f = new Finder(r.steps);
  let about: string | undefined;
  const read = parts.map((part): Part => {
    // "… and Omar returns them", "… and trained them too": of the step just named
    const named = f.in(part, true)[0];
    // what is waited for is not done yet, and nothing more
    if (
      /^(?:(?:we|i)(?:'re|\s+are|'m|\s+am)?\s+)?still\s+(?:waiting|missing|need|to\s+do)\b|^not\s+(?:yet\s+)?(?:the|our|all|any)\b/i.test(
        part,
      )
    )
      return { part, named: undefined, x: undefined, bare: false, waits: true };
    // "Lena finished the texts and is starting on the design"
    part = part.replace(/^(?=(?:is|are|has|have|was)\b)/i, 'it ');
    const last = about === undefined ? undefined : r.steps.find((s) => s.id === about)!.title.replace(/^\S+\s+/, '');
    const full = last === undefined ? part : part.replace(/\b(?:it|them|they|those|(?:that|this)\s+one)\b/i, `the ${last}`);
    const x = EVERY.test(part)
      ? ({ kind: 'done', steps: open(r, o.today) } as const)
      : (readRoadChange(part, r, o) ?? (full === part ? undefined : readRoadChange(full, r, o)));
    about = named ?? about;
    const its = x !== undefined && BESIDE.has(x.kind) ? x : undefined;
    return {
      part,
      named,
      x: its,
      bare: its === undefined && named !== undefined && onlyNames(part, r.steps.find((s) => s.id === named)!.title),
    };
  });
  const said = read.filter((x) => x.x !== undefined);
  // "the walls and the floor are done", "I've done the walls and the floor"
  const spread = (i: number): RoadChange | undefined => {
    const fits = (x?: Part) =>
      x?.x !== undefined && ['done', 'begun', 'undone', 'drop', 'back', 'who'].includes(x.x.kind) ? x : undefined;
    const next = fits(read.slice(i + 1).find((x) => !x.bare));
    const last = fits(
      read
        .slice(0, i)
        .reverse()
        .find((x) => !x.bare),
    );
    return (last === undefined || (next !== undefined && /\b(?:are|have|were)\b/i.test(next.part)) ? next : last)?.x;
  };
  const got: RoadChange[] = [];
  const missed: string[] = [];
  const put = (x: RoadChange) => {
    const key = (y: RoadChange) => `${y.kind} ${'on' in y ? String(y.on) : ''} ${'who' in y ? String(y.who) : ''}`;
    const same = 'steps' in x ? got.findIndex((g) => 'steps' in g && key(g) === key(x)) : -1;
    if (same < 0) got.push(x);
    else got[same] = { ...got[same]!, steps: [...new Set([...stepsOf(got[same]!), ...stepsOf(x)])] } as RoadChange;
  };
  read.forEach((x, i) => {
    if (x.x !== undefined) put(x.x);
    else if (x.bare) {
      const as = spread(i);
      if (as === undefined) missed.push(x.part);
      else put({ ...as, steps: [x.named!] } as RoadChange);
    } else if (x.named !== undefined && !got.some((g) => stepsOf(g).includes(x.named!))) missed.push(x.part);
  });
  const steps = new Set(got.flatMap(stepsOf));
  // one thing said in two breaths is one thing
  const more = got.some((x) => x.kind === 'day') || (got.some((x) => x.kind === 'who') && got.some((x) => x.kind !== 'who'));
  if (said.length === 0 || steps.size + (more ? 1 : 0) < 2) {
    // of two steps in one breath, the word stands with the one beside it
    const [x] = got;
    const other = whole !== undefined && x !== undefined && steps.size === 1 && !stepsOf(whole).includes([...steps][0]!);
    return (other && BESIDE.has(whole.kind)) || (got.length > 0 && read.some((y) => y.waits)) ? { changes: got, missed } : alone;
  }
  return { changes: got, missed: missed.filter((m) => !got.some((g) => stepsOf(g).includes(f.in(m, true)[0]!))) };
}
type Part = {
  readonly part: string;
  readonly named: string | undefined;
  readonly x: RoadChange | undefined;
  readonly bare: boolean;
  readonly waits?: true;
};
const apart = (t: string): string[] =>
  t
    .split(/\s*[;,.!]+\s+|\s*,?\s+(?:but|and|while|whereas|though|although|however|plus|then|so)\s+(?:then\s+|also\s+|that\s+)?|\s*&\s*/i)
    .map((x) => x.replace(/^(?:but|and|while|though|although|however|also|then|so)\s+/i, '').trim())
    .filter((x) => x !== '');
const open = (r: Road, today: string): string[] =>
  r.steps
    .filter(
      (s) =>
        s.off !== true &&
        s.done === undefined &&
        // the day itself is not over before it has come
        !(r.day !== undefined && today < r.day && (s.event === true || (s.from ?? s.to) === r.day)),
    )
    .map((s) => s.id);
const onlyNames = (part: string, title: string): boolean => {
  const own = new Set(rootsOf(title));
  const words = part
    .toLowerCase()
    .replace(/^(?:the|our|his|her|their|my|both|also|all)\s+/, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '' && !/^(?:the|of|to|a|an|for)$/.test(w));
  return words.length > 0 && words.every((w) => rootsOf(w).some((x) => own.has(x)));
};
const yesterday = (d: string): string => new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PAST: Readonly<Record<string, string>> = {
  built: 'build',
  written: 'write',
  wrote: 'write',
  bought: 'buy',
  chosen: 'choose',
  chose: 'choose',
  made: 'make',
  told: 'tell',
  sold: 'sell',
  sent: 'send',
  found: 'find',
  hung: 'hang',
  put: 'put',
  cut: 'cut',
  set: 'set',
  got: 'get',
  taken: 'take',
  took: 'take',
  drawn: 'draw',
  drew: 'draw',
  brought: 'bring',
  held: 'hold',
  met: 'meet',
  paid: 'pay',
  taught: 'teach',
  read: 'read',
  shown: 'show',
  given: 'give',
  gave: 'give',
  laid: 'lay',
};
/** What the title says is to be done is said as past, and of the same thing. */
function worded(t: string, title: string): boolean {
  const own = [...new Set(rootsOf(title))];
  const said = rootsOf(t);
  const verb = title.toLowerCase().split(/\s+/)[0]!;
  // "notice given", "the office is clean"
  const words = t.toLowerCase().split(/[^\p{L}]+/u);
  if (
    own.some((x) => said.includes(x) && !rootsOf(verb).includes(x)) &&
    (words.some((w) => PAST[w] === verb) ||
      new RegExp(`\\b(?:is|are|'s)\\s+(?:now\\s+|all\\s+)?${esc(verb)}(?:\\s+now)?[.!]?$`, 'i').test(t))
  )
    return true;
  if (/\b(?:is|are)\s+(?:now\s+)?(?:gone|out|away)\b/i.test(t) && /^(?:remove|clear|demolish|strip|take|pull|get)$/.test(verb)) return true;
  const past = pastIn(t).filter((x) => own.includes(x));
  return past.length > 0 && (own.length === 1 || own.some((x) => !past.includes(x) && said.includes(x)));
}
/** The words said as past, by their roots. */
const pastIn = (t: string): string[] =>
  t
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .flatMap((w) => (Object.hasOwn(PAST, w) ? rootsOf(PAST[w]!) : w.length > 4 && w.endsWith('ed') ? rootsOf(w) : []));
