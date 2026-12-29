/**
 * ADR 0168 — what is said of a routine later: "the fridge below 4", "windows only on Fridays", "also a photo of the counter", "start one for Mia", "fridge 4.2,
 * till 312", "did anyone check the fridge yesterday?", "how do we close?". Something the routine does not know is said back, and never guessed.
 */
import { Finder, rootsOf } from '@xo/roads';
import { figureIn } from './check.js';
import { DO } from './lexicon/words.js';
import { limitsIn, unitIn } from './limits.js';
import { bare, sentences } from './lines.js';
import { LIMITS, type Found, type Step, type StepKind, type When } from './model.js';
import { cap, readRoutine, stepOf } from './read.js';
import { daysIn, isoOf, dayNo, timeIn, weekday, whenIn } from './when.js';

export interface Span {
  readonly from: string;
  readonly to: string;
  /** "yesterday", "last week". */
  readonly said: string;
}
export type RoutineAsk =
  /** Was it done? */
  | { readonly kind: 'was'; readonly step?: string; readonly span: Span }
  /** Who did it? */
  | { readonly kind: 'by'; readonly step?: string; readonly span: Span }
  /** What was left out, and why. */
  | { readonly kind: 'skipped'; readonly span: Span }
  /** What was not as it should be. */
  | { readonly kind: 'odd'; readonly span: Span; readonly step?: string }
  /** How a reading went. */
  | { readonly kind: 'read'; readonly step: string; readonly span: Span }
  /** The steps, to be read. */
  | { readonly kind: 'how'; readonly step?: string }
  /** Whether it is due, and what is left to do now. */
  | { readonly kind: 'left' };
export type RoutineChange =
  | { readonly kind: 'undo' | 'link' | 'stop' | 'go' | 'better' }
  | { readonly kind: 'ask'; readonly ask: RoutineAsk }
  | { readonly kind: 'add'; readonly steps: readonly Omit<Step, 'id'>[]; readonly after?: string; readonly first?: true }
  | { readonly kind: 'drop'; readonly steps: readonly string[] }
  | {
      readonly kind: 'step';
      readonly step: string;
      readonly set: Partial<Pick<Step, 'kind' | 'min' | 'max' | 'over' | 'under' | 'unit' | 'choices' | 'text' | 'otherwise' | 'note'>>;
    }
  | { readonly kind: 'only'; readonly step: string; readonly days: readonly number[] }
  | { readonly kind: 'move'; readonly step: string; readonly to: 'first' | 'last' | { readonly before?: string; readonly after?: string } }
  | { readonly kind: 'when'; readonly when: When }
  | { readonly kind: 'name'; readonly name: string }
  | { readonly kind: 'who'; readonly who: string }
  /** A run for somebody or something: "start one for Mia". */
  | { readonly kind: 'begin'; readonly for: string }
  /** Answers said here: "fridge 4.2, till 312". */
  | {
      readonly kind: 'did';
      readonly answers: readonly { readonly step: string; readonly value?: string; readonly skipped?: string }[];
      readonly all?: true;
    };
export interface SaidOf {
  readonly name: string;
  readonly steps: readonly Step[];
  readonly when?: When;
  readonly today: string;
}
const LEADS =
  /^(?:(?:please|now|ok(?:ay)?|and|so|hi|hey|can\s+you|could\s+you|sorry|oh|xo|also\s+please|tell\s+me|show\s+me|do\s+you\s+know|remind\s+me)\b[,:!]?\s*)+/i;
const short = (s: string): string =>
  s
    .replace(LEADS, '')
    .replace(/[,\s]+(?:please|thanks|thank you)[.!\s]*$/i, '')
    .replace(/[.!\s]+$/, '');
const clean = (s: string): string => s.normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
const span = (from: number, to: number, said: string): Span => ({ from: isoOf(from), to: isoOf(to), said });
/** "yesterday", "last week", "on Tuesday", "in the last 14 days", "this month". */
export function spanIn(text: string, today: string): Span | undefined {
  const t = clean(text).toLowerCase();
  const n = dayNo(today);
  const wd = weekday(today);
  let m = /\b(today|this (?:morning|evening|afternoon)|tonight|yesterday|last night|the day before yesterday)\b/.exec(t);
  if (m !== null) {
    const back = /before/.test(m[1]!) ? 2 : /yesterday|last night/.test(m[1]!) ? 1 : 0;
    return span(n - back, n - back, m[1]!);
  }
  m = /\b(this|last|past)\s+(week|month|year)\b/.exec(t);
  if (m !== null) {
    const now = m[1] === 'this';
    if (m[2] === 'week') return now ? span(n - wd + 1, n, m[0]) : span(n - wd - 6, n - wd, m[0]);
    const [y, mo] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
    if (m[2] === 'year')
      return now ? { from: `${y}-01-01`, to: today, said: m[0] } : { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, said: m[0] };
    const first = Date.UTC(y, mo - 1 - (now ? 0 : 1), 1) / 86_400_000;
    return now ? span(first, n, m[0]) : span(first, Date.UTC(y, mo - 1, 1) / 86_400_000 - 1, m[0]);
  }
  m = /\b(?:in\s+|over\s+|for\s+|during\s+)?(?:the\s+)?(?:last|past)\s+(\d{1,3}|two|three|four|six)\s+(days?|weeks?|months?)\b/.exec(t);
  if (m !== null) {
    const k = { two: 2, three: 3, four: 4, six: 6 }[m[1]!] ?? Number(m[1]);
    return span(n - k * (/^d/.test(m[2]!) ? 1 : /^w/.test(m[2]!) ? 7 : 30) + 1, n, m[0]);
  }
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/.exec(t);
  if (iso !== null && Number.isFinite(dayNo(iso[1]!))) return span(dayNo(iso[1]!), dayNo(iso[1]!), iso[1]!);
  m = /\b(?:on\s+|last\s+)?((?:mon|tues|wednes|thurs|fri|satur|sun)day)\b(?!s)/.exec(t);
  if (m !== null) {
    const d = daysIn(m[1]!)!.days[0]!;
    const back = (wd - d + 7) % 7 || 7;
    return span(n - back, n - back, cap(m[1]!));
  }
  return undefined;
}
const QUESTION =
  /\?\s*$|^(?:did|does|do|was|were|has|have|had|is|are|who|what|which|when|how|where|any(?:one|body|thing)?|show|list)\b|\breadings?\W*$/i;

/** Is this about how something is done here, or whether it was? `about` is what it was asked of, for whoever has several routines. */
export function asksRoutine(
  text: string,
  today: string,
): { readonly kind: RoutineAsk['kind']; readonly about: string; readonly span: Span } | undefined {
  const t = clean(text).replace(LEADS, '');
  if (t.length > 200 || !QUESTION.test(t)) return undefined;
  const at = spanIn(t, today);
  const near = at ?? span(dayNo(today) - 13, dayNo(today), 'the last two weeks');
  const about = (s: string): string =>
    (at === undefined ? s : s.replace(new RegExp(at.said, 'i'), ' '))
      .replace(/[?.!]+\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  let m =
    /^(?:did|has|have|was|were|is|are)\s+(?:any(?:one|body)|some(?:one|body)|everyone|we|they|he|she|the\s+team|you|\p{Lu}\p{L}+)?\s*(.+)$/iu.exec(
      t,
    );
  const one = at !== undefined && at.from === at.to ? at : undefined;
  if (
    /\b(?:skip(?:ped)?|left out|not done|miss(?:ed|ing)?|forg[eo]t(?:ten)?)\b/i.test(t) &&
    /^(?:what|which|was|were|did|anything|show|list|how often|how many times)\b/i.test(t)
  )
    return { kind: 'skipped', about: about(t), span: near };
  if (
    /\b(?:out of (?:range|order|limits?)|outside (?:its|the|their) limits?|too (?:high|low|warm|cold|hot)|odd|unusual|not (?:right|ok(?:ay)?|as it should)|wrong|noticed|reported|found)\b/i.test(
      t,
    ) &&
    /^(?:what|which|was|were|is|has|anything|show|list|how often|did)\b/i.test(t)
  )
    return { kind: 'odd', about: about(t), span: near };
  if (/^who\b.*\b(?:did|does|checked|closed|opened|cleaned|filled|locked|counted|was|has|did it|\p{L}+ed)\b/iu.test(t) && at !== undefined)
    return { kind: 'by', about: about(t.replace(/^who\b/i, '')), span: at };
  if (m !== null && at !== undefined) return { kind: 'was', about: about(m[1]!), span: at };
  if (m !== null && /\b(?:done|finished|complete(?:d)?|checked|closed|gone through)\b(?:\s+yet)?\s*\??$/i.test(t))
    return { kind: 'was', about: about(m[1]!), span: one ?? span(dayNo(today), dayNo(today), 'today') };
  m = /^(?:how|what)\s+(?:warm|cold|high|low|full|was|were|is|are|did|has)\b\s*(.+)$/i.exec(t);
  if (m !== null && at !== undefined) return { kind: 'read', about: about(m[1]!), span: at };
  m = /^(?:(?:show|list|what(?:'s| is| are| were| was))\s+)?(?:the\s+|our\s+|all\s+)*(.+?)\s*(?:readings?|values|over the)\b/i.exec(t);
  if (m !== null) return { kind: 'read', about: about(m[1]!), span: near };
  m =
    /^(?:how\s+(?:do|should|must|does|to|can|is|are)\s*(?:we|i|you|one|somebody|the\s+team|it)?|what\s+(?:do\s+(?:we|i|you)\s+(?:have\s+to\s+|need\s+to\s+)?do|(?:are|is)\s+the\s+(?:steps?|way|procedure|routine)|has\s+to\s+be\s+done|to\s+do))\s*(?:for|when|to|at|with|before|after)?\s*(.+?)\s*\??$/i.exec(
      t,
    ) ?? /^(?:show|list)\s+(?:the\s+)?steps\s+(?:for|of)\s+(.+?)\s*\??$/i.exec(t);
  if (m !== null) return { kind: 'how', about: about(m[1]!), span: near };
  if (/^(?:what|is|anything)\b.*\b(?:still\s+(?:open|to do|due|left)|left\s+to\s+do|due(?:\s+(?:today|now))?)\b/i.test(t))
    return { kind: 'left', about: about(t), span: near };
  return undefined;
}
/** How well a routine fits what was asked: its name and its steps against the words. */
export function fitOf(about: string, r: { readonly name: string; readonly steps: readonly Pick<Step, 'text' | 'part'>[] }): number {
  const words = [...new Set(rootsOf(about))].filter((w) => !GLUE.has(w));
  if (words.length === 0) return 0;
  const name = new Set(rootsOf(r.name));
  const steps = new Set(r.steps.flatMap((s) => rootsOf(`${s.text} ${s.part ?? ''}`)));
  const hit = words.map((w): number => (name.has(w) ? 1 : steps.has(w) ? 0.8 : 0));
  return hit.reduce((a, x) => a + x, 0) / words.length;
}
const GLUE = new Set(['check', 'don', 'do', 'did', 'don', 'anyon', 'someon', 'somebody', 'anybody', 'thing', 'anyth', 'list', 'routin', 'checklist', 'step', 'look', 'today', 'last', 'week', 'day', 'time', 'often', 'skip', 'miss', 'odd', 'wrong', 'left', 'out', 'was', 'were', 'has', 'have', 'been', 'our', 'the', 'we', 'it', 'proper', 'way', 'right']); // prettier-ignore

const KINDS: readonly (readonly [StepKind, RegExp])[] = [
  ['photo', /\b(?:photo|picture|image)\b/i],
  ['number', /\b(?:number|figure|reading|value|count|amount)\b/i],
  ['yes_no', /\b(?:yes\s*(?:\/|or)\s*no)\b/i],
  ['words', /\b(?:words|text|note|comment|free text)\b/i],
  ['tick', /\b(?:tick|check ?box|box)\b/i],
];
export function readRoutineChange(
  text: string,
  r: SaidOf,
): { readonly changes: readonly RoutineChange[]; readonly missed: readonly string[] } {
  const t = clean(text);
  if (t === '' || t.length > 900) return { changes: [], missed: [] };
  const one = (x: RoutineChange) => ({ changes: [x], missed: [] });
  const b = short(t);
  if (/^(?:undo(?:\s+(?:that|it|this|the\s+last\s+\S+))?|(?:go\s+)?back|never\s*mind|take\s+(?:that|it)\s+back)$/i.test(b))
    return one({ kind: 'undo' });
  const f = new Finder(r.steps.map((s) => ({ id: s.id, title: `${s.text} ${s.part ?? ''}`.trim() })));
  const find = (w: string): string | undefined => {
    const no = /^(?:step|number|no\.?|point)?\s*(\d{1,2})$/i.exec(w.trim());
    if (no !== null) return r.steps[Number(no[1]) - 1]?.id;
    // "till" alone is a word for a time, and "the till" is a thing
    return f.in(`the ${w.replace(/^the\s+/i, '')}`, true)[0];
  };
  const q = asksRoutine(b.endsWith('?') || !/\?\s*$/.test(t) ? b : `${b}?`, r.today) ?? asksRoutine(t, r.today);
  if (q !== undefined) {
    // "who closed yesterday?" is about the closing, not about the step with the windows
    const name = new Set(rootsOf(r.name));
    // "the fridge when closing" is the fridge, on the list of that name
    const beside = q.about
      .split(/\s+/)
      .filter((w) => !rootsOf(w).some((x) => name.has(x)))
      .join(' ')
      .replace(/\s+(?:when|while|at|for|during|in|on|after|before|as)(?:\s+(?:we|the|they))?\s*$/i, '');
    const inside = beside !== q.about && fitOf(beside, { name: '', steps: r.steps }) >= 0.4 ? find(beside) : undefined;
    const whole = inside === undefined && q.kind !== 'read' && fitOf(q.about, { name: r.name, steps: [] }) >= 0.5;
    const step = inside ?? (!whole && rootsOf(q.about).some((w) => !GLUE.has(w)) ? find(q.about) : undefined);
    const s = step === undefined ? undefined : r.steps.find((x) => x.id === step);
    if (q.kind === 'read' && s === undefined) return one({ kind: 'ask', ask: { kind: 'was', span: q.span } });
    if (q.kind === 'left') return one({ kind: 'ask', ask: { kind: 'left' } });
    if (q.kind === 'read')
      return one({
        kind: 'ask',
        ask: s!.kind === 'number' ? { kind: 'read', step: step!, span: q.span } : { kind: 'was', step: step!, span: q.span },
      });
    if (q.kind === 'skipped') return one({ kind: 'ask', ask: { kind: 'skipped', span: q.span } });
    if (q.kind === 'how') return one({ kind: 'ask', ask: { kind: 'how', ...(step !== undefined ? { step } : {}) } });
    return one({ kind: 'ask', ask: { kind: q.kind, span: q.span, ...(step !== undefined ? { step } : {}) } });
  }
  if (
    /\b(?:link|qr|square|code to scan|page to open)\b/i.test(b) &&
    /^(?:give|send|show|print|make|create|get|share|where|the|a|i need|open)\b/i.test(b)
  )
    return one({ kind: /\b(?:stop|close|end|switch off)\b/i.test(b) ? 'stop' : 'link' });
  if (/^(?:stop|pause|end|close)\s+(?:it|this|the\s+(?:routine|link|page|list|checklist))\b/i.test(b)) return one({ kind: 'stop' });
  if (/^(?:start|resume|open)\s+(?:it|this)\s+again\b/i.test(b)) return one({ kind: 'go' });
  if (
    /^(?:what (?:can|could|should) (?:be|we make|we do) better|(?:can|could|how can) we (?:make it |do it |do this )?(?:better|shorter|improve\b.*)|make it (?:better|shorter)|improve it)\b/i.test(
      b,
    )
  )
    return one({ kind: 'better' });
  const name = /^(?:call|name|rename)\s+(?:it|this|the\s+(?:routine|list|checklist))\s+(?:to\s+)?["“]?(.{2,60}?)["”]?$/i.exec(b);
  if (name !== null) return one({ kind: 'name', name: cap(name[1]!) });
  const begin =
    /^(?:start|begin|open|make|create|set\s+up)\s+(?:one|it|this|a\s+(?:run|list|new\s+one)|the\s+(?:list|checklist|routine))\s+for\s+(.{2,60})$/i.exec(
      b,
    ) ?? /^(\p{Lu}[\p{L}'-]+(?:\s\p{Lu}[\p{L}'-]+)?)\s+(?:starts|joins|begins|arrives|comes|leaves)\b.*$/u.exec(b);
  if (begin !== null) return one({ kind: 'begin', for: begin[1]!.replace(/^(?:our|the)\s+/i, '') });
  // "only on Mondays", "also on Sundays", "not on Sundays", "every evening by 10"
  const lone =
    /^(?:(?:it|this|that|we\s+do\s+(?:it|this)|do\s+(?:it|this)|make\s+it|the\s+(?:routine|list|checklist)(?:\s+is)?|it's|always|now)\s+)*(.+)$/i.exec(
      b,
    )![1]!;
  const wn = whenOnly(lone, r.when);
  if (wn !== undefined) return one({ kind: 'when', when: wn });
  const changes: RoutineChange[] = [];
  const missed: string[] = [];
  const done = didIn(b, r, find);
  if (done !== undefined) return one(done);
  for (const s of sentences(t)) {
    const p = short(s);
    const x = changeIn(p, r, find);
    if (x !== undefined) changes.push(...x);
    else missed.push(s);
  }
  return changes.length === 0 ? { changes: [], missed } : { changes, missed };
}
/** Days or a time, and nothing else is said. */
function whenOnly(t: string, now: When | undefined): When | undefined {
  t = t.replace(/\s+(?:is|are|will be)\s+(?:enough|fine|ok(?:ay)?|plenty)$|\s+will do$/i, '');
  const w = whenIn(t);
  const time = timeIn(t);
  const rest = t
    .replace(w?.said ?? '', ' ')
    .replace(time?.said ?? '', ' ')
    .replace(
      /\b(?:only|just|also|too|as well|not|except|every|each|on|at|by|until|before|after|the|and|in|from now on|instead|due|done|it|is|be|should|to|week|no longer|any ?more|days?|morning|evening|night|noon)\b|[,;:.–-]/gi,
      ' ',
    )
    .trim();
  if (/[\p{L}\d]{2,}/u.test(rest) && !/^(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|weekends?|\s)+$/i.test(rest)) return undefined;
  const d = daysIn(t);
  if (now?.kind === 'days' && d !== undefined) {
    const keep = {
      ...(now.by !== undefined ? { by: now.by } : {}),
      ...(now.times !== undefined ? { times: now.times } : {}),
      ...(time !== undefined ? { by: time.by } : {}),
    };
    if (/^\W*(?:also|and)\b|\b(?:too|as well)\b/i.test(t))
      return { kind: 'days', days: [...new Set([...now.days, ...d.days])].sort((a, c) => a - c), ...keep };
    if (/^\W*(?:not|never|no longer|except)\b|\b(?:any ?more)\b/i.test(t)) {
      const days = now.days.filter((x) => !d.days.includes(x));
      return days.length === 0 ? undefined : { kind: 'days', days, ...keep };
    }
  }
  if (w?.when !== undefined) return w.when;
  if (d !== undefined && /\bonly\b|\bjust\b|days\b|^(?:on )?/i.test(t) && /day/i.test(d.said))
    return { kind: 'days', days: d.days, ...(time !== undefined ? { by: time.by } : {}) };
  // "by 10 pm": the days stay
  if (time !== undefined && now !== undefined && (now.kind === 'days' || now.kind === 'month')) {
    if (now.kind === 'days') {
      const { times: _t, ...rest2 } = now;
      return { ...rest2, by: time.by };
    }
    return { ...now, by: time.by };
  }
  return undefined;
}
/** "fridge 4.2, till 312", "all done", "windows done, no photo today because the camera is broken". */
function didIn(t: string, r: SaidOf, find: (w: string) => string | undefined): RoutineChange | undefined {
  if (
    /^(?:all|everything|it|that|this)(?:'s|\s+is|\s+was|\s+has been)?\s+(?:done|finished|ok(?:ay)?|checked)(?:\s+(?:for\s+)?today)?$/i.test(
      t,
    )
  )
    return { kind: 'did', answers: [], all: true };
  const out: { step: string; value?: string; skipped?: string }[] = [];
  for (const p of t.split(/\s*[,;]\s*(?!\d)|\s+and\s+(?=\p{L})/u)) {
    const figure =
      /^(?:(?:the|our)\s+)?(.{2,60}?)\s*(?::|=|\bis\b|\bat\b|\bwas\b|\breads?\b|\bshows?\b)?\s*(-?\d[\d.,']*)\s*(°\s?[CF]?|%|\p{L}{1,8}|[€£$₹])?$/iu.exec(
        p,
      );
    if (
      figure !== null &&
      !/\b(?:below|above|under|over|between|max|min|least|most|to|than|by|at least|until|step)\s*$/i.test(figure[1]!)
    ) {
      const id = find(figure[1]!);
      const s = r.steps.find((x) => x.id === id);
      if (s?.kind === 'number' && figureIn(figure[2]!) !== undefined) {
        out.push({ step: s.id, value: String(figureIn(figure[2]!)) });
        continue;
      }
    }
    const first = /^(-?\d[\d.,']*)\s+(\p{L}.{1,58})$/u.exec(p);
    if (first !== null) {
      const s = r.steps.find((x) => x.id === find(first[2]!));
      if (s?.kind === 'number' && figureIn(first[1]!) !== undefined && fitOf(first[2]!, { name: s.text, steps: [] }) >= 0.5) {
        out.push({ step: s.id, value: String(figureIn(first[1]!)) });
        continue;
      }
    }
    // "the gate is locked": the step in its own words
    const own = r.steps.filter((x) => {
      const w = rootsOf(x.text);
      return x.kind === 'tick' && w.length >= 2 && w.every((y) => rootsOf(p).includes(y));
    });
    if (
      own.length === 1 &&
      !/\b(?:not|never|no|if|when|must|should|has to|have to|only|before|after|first|last)\b|\?/i.test(p) &&
      !DO.test(p) &&
      p.split(/\s+/).length <= rootsOf(own[0]!.text).length + 4
    ) {
      out.push({ step: own[0]!.id });
      continue;
    }
    const done =
      /^(?:(?:i(?:'ve| have)?|we(?:'ve| have)?)\s+)?(?:the\s+)?(.{2,80}?)\s+(?:is|are|was|were|has been|have been)?\s*(?:done|finished|checked|ok(?:ay)?)$/i.exec(
        p,
      );
    if (done !== null) {
      const id = find(done[1]!);
      const s = r.steps.find((x) => x.id === id);
      if (s !== undefined && s.kind === 'tick') {
        out.push({ step: s.id });
        continue;
      }
    }
    const not = /^(?:no\s+|not\s+(?:the\s+)?)?(.{2,60}?)\s+(?:not\s+)?(?:today|this time)\s*,?\s*(?:because|since|as)\s+(.{3,200})$/i.exec(
      t,
    );
    if (not !== null) {
      const id = find(not[1]!);
      return id === undefined ? undefined : { kind: 'did', answers: [{ step: id, skipped: cap(not[2]!) }] };
    }
    return undefined;
  }
  return out.length === 0 ? undefined : { kind: 'did', answers: out };
}
function changeIn(p: string, r: SaidOf, find: (w: string) => string | undefined): RoutineChange[] | undefined {
  // out with it
  let m =
    /^(?:remove|delete|drop|take\s+out|leave\s+out|skip|cut|we\s+(?:do\s+not|don't)\s+need|without|no\s+more|forget(?:\s+about)?|we\s+(?:no\s+longer|don't|do\s+not)(?:\s+(?:do|have\s+to|need\s+to))?)\s+(?:the\s+)?(.+?)(?:\s+(?:any\s?more|from\s+(?:it|the\s+list)))?$/i.exec(
      p,
    ) ?? /^take\s+(?:the\s+)?(.+?)\s+(?:out|off(?:\s+the\s+list)?)$/i.exec(p);
  if (m !== null) {
    const ids = m[1]!
      .split(/\s*(?:,|\band\b)\s*(?:the\s+)?/i)
      .map(find)
      .filter((x) => x !== undefined);
    return ids.length === 0 ? undefined : [{ kind: 'drop', steps: [...new Set(ids)] }];
  }
  // where it stands
  m =
    /^(?:move|put|do)\s+(?:the\s+)?(.+?)\s+(?:to\s+the\s+|at\s+the\s+)?(first|last|top|start|beginning|end|bottom)$/i.exec(p) ??
    /^(?:the\s+)?(.+?)\s+(?:(?:comes?|goes|should\s+(?:come|be)|is)\s+)?(first|last)$/i.exec(p);
  if (m !== null) {
    const id = find(m[1]!);
    if (id !== undefined) return [{ kind: 'move', step: id, to: /last|end|bottom/i.test(m[2]!) ? 'last' : 'first' }];
  }
  m = /^(?:move|put|do)?\s*(?:the\s+)?(.+?)\s+(?:comes?\s+|goes\s+)?(before|after)\s+(?:the\s+)?(.+)$/i.exec(p);
  if (m !== null && !/^(?:add|also|plus)\b/i.test(p)) {
    const [a, c] = [find(m[1]!), find(m[3]!)];
    if (a !== undefined && c !== undefined && a !== c)
      return [{ kind: 'move', step: a, to: /before/i.test(m[2]!) ? { before: c } : { after: c } }];
  }
  // something more
  m =
    /^(?:(?:also|and|plus|then)\s+)?(?:add|note|include|put\s+in|insert)\s*[:,]?\s+(?:(?:a|an|the|another|one\s+more)\s+step\s*[:,]?\s*(?:to\s+)?)?(.+)$/i.exec(
      p,
    ) ??
    /^(?:also|plus|and|(?:we|i)\s+forgot(?:\s+to)?|(?:we|they)\s+(?:also\s+)?(?:have\s+to|need\s+to|must|should)(?:\s+also)?)\s*[:,]?\s+(.+)$/i.exec(
      p,
    );
  if (m !== null) {
    const place = /\s+(?:right\s+)?(before|after)\s+(?:the\s+)?(.{2,60})$/i.exec(m[1]!);
    const at = place === null ? undefined : find(place[2]!);
    const body = (at === undefined ? m[1]! : m[1]!.slice(0, place!.index)).replace(/^(?:that|to)\s+/i, '');
    const own = /[:;]\s|,\s.*,\s/.test(body) ? readRoutine(body).steps : [];
    const only = daysOnly(body);
    const s = stepOf(only?.rest ?? body);
    const steps: readonly Omit<Step, 'id'>[] =
      own.length >= 2
        ? own.map(({ id: _id, ...x }) => x)
        : s === undefined
          ? []
          : [{ ...s, ...(only !== undefined ? { only: only.days } : {}) }];
    if (steps.length === 0) return undefined;
    const i = at === undefined ? -1 : r.steps.findIndex((x) => x.id === at);
    const after = at === undefined ? undefined : /after/i.test(place![1]!) ? at : r.steps[i - 1]?.id;
    return [{ kind: 'add', steps, ...(after !== undefined ? { after } : i === 0 ? { first: true as const } : {}) }];
  }
  // "the windows only on Fridays"
  const only = daysOnly(p);
  if (only !== undefined) {
    const id = find(only.rest);
    if (id !== undefined) return [{ kind: 'only', step: id, days: only.days }];
  }
  // how it is answered
  m =
    /^(?:ask|make\s+(?:it|them)|have\s+them|let\s+them)\s+(?:for\s+|take\s+|write\s+|give\s+)?(?:a\s+|the\s+)?(photo|picture|number|figure|reading|yes or no|yes\/no|note|comment|text|tick)\s+(?:of|for|at|on|with|about)\s+(?:the\s+)?(.+)$/i.exec(
      p,
    ) ?? undefined!;
  m ??=
    /^(?:just\s+|only\s+)?(?:a\s+|an\s+)(photo|picture|number|figure|reading|note|tick)\s+(?:is\s+enough\s+)?(?:of|for|at)\s+(?:the\s+)?(.+)$/i.exec(
      p,
    )!;
  let kind = m?.[1];
  let of = m?.[2];
  if (m === undefined || m === null) {
    const n =
      /^(?:the\s+|make\s+(?:the\s+)?|turn\s+(?:the\s+)?|change\s+(?:the\s+)?)?(.+?)\s+(?:is|are|needs?|should\s+be|as|into|to|wants?|with|just)\s+(?:only\s+|just\s+)?(?:a\s+|an\s+)?(photo|picture|number|figure|reading|yes\s*(?:or|\/)\s*no|note|text|tick)$/i.exec(
        p,
      );
    kind = n?.[2];
    of = n?.[1];
  }
  if (kind === undefined) {
    const n = /^(?:make|turn|change)\s+(?:the\s+)?(.+?)\s+(?:a|an)\s+(photo|picture|number|figure|reading|note|tick)$/i.exec(p);
    kind = n?.[2];
    of = n?.[1];
  }
  if (kind !== undefined && of !== undefined) {
    const id = find(of);
    const k = KINDS.find(([, x]) => x.test(kind!))?.[0];
    if (id !== undefined && k !== undefined) {
      const s = r.steps.find((x) => x.id === id)!;
      const unit = k === 'number' ? (s.unit ?? unitIn(of)) : undefined;
      return [{ kind: 'step', step: id, set: { kind: k, ...(unit !== undefined ? { unit } : {}) } }];
    }
  }
  // "fridge below 4", "the pool may be 26 to 28"
  const l = limitsIn(p);
  if (l !== undefined) {
    const id = find(p.replace(l.said, ' ').replace(/\b(?:may|can|must|should|has to|be|is|up|limit|of|the)\b/gi, ' '));
    const s = r.steps.find((x) => x.id === id);
    if (s !== undefined) {
      const { said: _s, at: _a, unit, ...lim } = l;
      const u = unit === '°' ? '°C' : unit;
      return [
        { kind: 'step', step: s.id, set: { kind: 'number', ...lim, ...((u ?? s.unit) !== undefined ? { unit: u ?? s.unit! } : {}) } },
      ];
    }
  }
  // what to do where it is not right
  m =
    /^if\s+(?:the\s+)?(.+?)(?:\s*[,:]\s*|\s+then\s+|\s+(?=(?:call|tell|ask|stop|write|throw|clean|open|close|turn|send|inform)\s))(.{3,200})$/i.exec(
      p,
    );
  if (m !== null) {
    const id = find(m[1]!);
    if (id !== undefined) return [{ kind: 'step', step: id, set: { otherwise: cap(bare(p)).slice(0, LIMITS.note) } }];
  }
  m =
    /^(?:change|rename|call|reword|write)\s+(?:the\s+)?(.+?)\s+(?:to|into|as)\s+["“]?(.{3,160}?)["”]?$/i.exec(p) ??
    /^(step\s+\d{1,2})\s*(?:is|:|=|should\s+(?:be|say))\s*["“]?(.{3,160}?)["”]?$/i.exec(p);
  if (m !== null) {
    const id = find(m[1]!);
    if (id !== undefined) return [{ kind: 'step', step: id, set: { text: cap(m[2]!) } }];
  }
  m = /^(?:it\s+is\s+done\s+by|(?:the\s+)?(.{2,40}?)\s+(?:does|do|is responsible for|looks after)\s+(?:it|this))\s*(.{2,40})?$/i.exec(p);
  if (m !== null) return [{ kind: 'who', who: cap((m[1] ?? m[2] ?? '').trim()) }];
  return undefined;
}
/** "windows only on Fridays", "the filter just on the first …" is not one of them. */
function daysOnly(p: string): { readonly rest: string; readonly days: readonly number[] } | undefined {
  const m = /^(.+?)\s*,?\s+(?:is\s+|are\s+)?(only|just|not|never|except)\s+(?:on\s+|at\s+)?(.+)$/i.exec(p);
  if (m === null) return undefined;
  const on = m[3]!.replace(/\bweekends?\b/i, 'Saturday and Sunday').replace(/\bweekdays?\b/i, 'Monday to Friday');
  const d = daysIn(on);
  if (d === undefined || !/day|end/i.test(d.said)) return undefined;
  if (/[\p{L}\d]{3,}/u.test(on.replace(d.said, ' ').replace(/\b(?:and|the)\b/gi, ' '))) return undefined;
  const no = /not|never|except/i.test(m[2]!);
  return { rest: m[1]!, days: no ? [1, 2, 3, 4, 5, 6, 7].filter((x) => !d.days.includes(x)) : d.days };
}
/** The routine with the change made. Ids stay, so that what was answered before still belongs to its step. */
export function changed(steps: readonly Step[], c: RoutineChange): readonly Step[] {
  switch (c.kind) {
    case 'add': {
      const used = new Set(steps.map((s) => s.id));
      let n = Math.max(0, ...steps.map((s) => Number(/^s(\d+)$/.exec(s.id)?.[1] ?? 0)));
      const more = c.steps.map((s): Step => {
        do n += 1;
        while (used.has(`s${n}`));
        return { id: `s${n}`, ...s };
      });
      const i = c.first === true ? 0 : c.after === undefined ? steps.length : steps.findIndex((s) => s.id === c.after) + 1;
      const part = steps[i - 1]?.part;
      return [
        ...steps.slice(0, i),
        ...more.map((s) => (s.part === undefined && part !== undefined ? { ...s, part } : s)),
        ...steps.slice(i),
      ].slice(0, LIMITS.steps);
    }
    case 'drop':
      return steps.filter((s) => !c.steps.includes(s.id));
    case 'only':
      return steps.map((s) => {
        if (s.id !== c.step) return s;
        const { only: _o, ...rest } = s;
        return c.days.length === 7 ? rest : { ...rest, only: c.days };
      });
    case 'step':
      return steps.map((s) => {
        if (s.id !== c.step) return s;
        const { min: _a, max: _b, over: _c, under: _d, ask: _e, ...rest } = s;
        const { ask: _f, ...same } = s;
        const lim = c.set.min !== undefined || c.set.max !== undefined;
        const to = c.set.kind ?? s.kind;
        if (to !== 'number') {
          const { unit: _u, ...plain } = rest;
          const { choices: _g, odd: _h, ...bareStep } = plain;
          return to === s.kind ? { ...same, ...c.set } : { ...bareStep, ...c.set };
        }
        return { ...(lim ? rest : same), ...c.set };
      });
    case 'move': {
      const s = steps.find((x) => x.id === c.step);
      if (s === undefined) return steps;
      const rest = steps.filter((x) => x.id !== c.step);
      const i =
        c.to === 'first'
          ? 0
          : c.to === 'last'
            ? rest.length
            : c.to.before !== undefined
              ? rest.findIndex((x) => x.id === (c.to as { before: string }).before)
              : rest.findIndex((x) => x.id === (c.to as { after: string }).after) + 1;
      return i < 0 ? steps : [...rest.slice(0, i), s, ...rest.slice(i)];
    }
    default:
      return steps;
  }
}
export type { Found };
