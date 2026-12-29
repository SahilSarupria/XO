/**
 * ADR 0168 — is this the way something is done, to be done again? A pasted checklist, one's own instructions and "every evening: wipe the tables, lock up" are; a
 * plan with days, a letter to be written, a recipe, a price list and what was said in a meeting are not. Where somebody wants a list and names no steps, what is
 * often on such a list is offered to be tapped, and nothing is on it before.
 */
import { ANY, USUAL } from './lexicon/usual.js';
import { CALLED, DO, ELSE, PHOTO, WANT } from './lexicon/words.js';
import { linesOf, type Line } from './lines.js';
import { LIMITS, type Found, type Step } from './model.js';
import { cap, nameFrom, readRoutine, stepOf } from './read.js';
import { whenIn } from './when.js';

export interface Asked {
  readonly read: Found;
  /** The words themselves say that it is to be gone through again. */
  readonly sure: boolean;
  /** A list was asked for, and no steps were named. */
  readonly empty?: true;
}
const TICK =
  /\b(?:tick(?:ed|ing)? (?:(?:it|them|this) )?off|tick(?:ed)? (?:every|each)|go through (?:it|this|these) (?:every|each)|(?:into|as) (?:an? )?(?:\p{L}+ )?(?:check-?list|routine|sop|procedure)|follow (?:this|these) (?:every|each))\b/iu;
const TITLED =
  /\b(?:check-?list|sop|standard operating procedure|procedure|routine|(?:opening|closing|cleaning|start-?up|shut-?down|hand-?over|daily|weekly|monthly|morning|evening|night)(?: \p{L}+)? (?:checks?|tasks|duties|jobs|list|rounds?|walk|routine|log|clean)|(?:working |work )?instructions?|inspection|(?:check|check-?out|set-?up|hand-?over|return|close|closing|opening|rounds)(?=\s*(?:$|[(:–—-]|(?:for|of|note)\b)))/iu;
const DATE =
  /\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\p{L}*\s+\d{1,2}(?:st|nd|rd|th)?)\b/iu;
const COOKING = /^\W*(?:\d+(?:[.,/]\d+)?|½|¼|¾|a|an)\s?(?:g|kg|ml|l|cups?|tbsp|tsp|tablespoons?|teaspoons?|cloves?|pinch|eggs?|oz)\b/i;
const MONEY = /(?:[€£$₹]\s?\d|\d\s?(?:€|£|₹|eur|usd|gbp|inr))/i;
const share = (l: readonly Step[], f: (s: Step) => boolean): number => (l.length === 0 ? 0 : l.filter(f).length / l.length);
/** "Windows shut", "alarm set", "chairs stacked": how it is when it is done. */
const STATE =
  /\b(?:off|on|shut|closed|open|locked|clean|full|empty|charged|tight|in place|back|down|up|out|away|done|ready|free|intact|clear|\p{L}{3,}ed|hung|swept|put|set|left)\b/iu;
const doing = (s: Step): boolean =>
  s.kind !== 'tick' ||
  DO.test((s.line ?? s.text).replace(/^\W+/, '')) ||
  DO.test(s.text) ||
  (s.text.split(/\s+/).length <= 9 && STATE.test(s.text));
/** It comes round. */
const ROUND =
  /\b(?:every|each|daily|weekly|monthly|quarterly|yearly|annually|always|whenever|per|once a|twice a|times a|(?:mon|tues|wednes|thurs|fri|satur|sun)days|weekdays|weekends|mornings|evenings|(?:first|last|1st) (?:\p{L}+ )?of (?:the|each|every))\b/iu;
/** The way it is done here. */
const HERE =
  /\b(?:what we (?:always )?do|how (?:do )?we|we always|i always|go through (?:this|these|it)|what to do|the way we|what has to be done|(?:the )?last (?:person|one) to leave|nothing gets forgotten|we (?:always )?forget|working instructions?|work instructions?)\b/i;
/** Weeks counted back from a day. */
const AHEAD =
  /\b(?:\d+|one|two|three|four|six|eight)(?:\s?[-–]\s?\d+)?\+?\s+(?:weeks?|months?|days?)\s+(?:before|out|prior|ahead|after)\b/i;
/** Who works when, who sits where. */
const PEOPLE =
  /\b(?:rota|roster|(?<!\b(?:end|start|beginning) of (?:(?:every|each|the|a|your) )?)shifts?|cover(?:age)? (?:for|by|from|on)|seating|per table|take turns|taking turns|(?:one|two|three|four|five|six|\d+) (?:people|persons?|volunteers?|helpers?|members?|staff|chefs?|others|each|on each|on)\b|who(?:'s| is) (?:doing|working)|next week|this week(?:end)?|timetable|appointments?|share (?:it|them|this|out)|between \p{Lu}\p{Ll}+)\b/iu;
/** What was said in a meeting, or a road to a day. */
const TALK =
  /\b(?:meeting|mtg|sync|minutes of|stand-?up|huddle|retro(?:spective)?|decisions?|decided|action (?:items?|points?)|lunch talk|next steps|raid log|we agreed|outcomes?|goal|phase \d|milestones?|project plan|budget|quoted)\b/i;
const SAME =
  /^(?:all\s+|our\s+|the\s+)*(new \p{L}+|(?:each|every) (?:new )?(\p{L}+))\b.{0,40}\bneeds?\b.{0,20}\bsame (?:things?|steps?|treatment|set-?up|list)\b/iu;
const TELL =
  /^\W*(?:(?:every|each|on)\s+(?:\p{L}+\s+){1,2}?)?(?:at \d\S*\s+)?(?:tell|send|remind|show|e-?mail|give|let me know|notify|message|write|ask|call me|warn|alert)\b/iu;

export function routineIn(text: string): Asked | undefined {
  const t = text.normalize('NFC').replace(/[’‘]/g, "'").trim();
  if (t.length < 8 || t.length > LIMITS.chars) return undefined;
  const lines = linesOf(t);
  if (lines.length === 0) return undefined;
  const first = lines
    .slice(0, 3)
    .filter((l) => !l.bullet && l.cells === undefined)
    .map((l) => l.text)
    .join(' ')
    .slice(0, 300);
  const one = lines[0]!.text;
  const asked = WANT.exec(one);
  // "Closing checklist" over its steps is a title, and "Walk through the checklist" is something to do
  const wants = asked === null || (asked[1] === undefined && (lines.length > 1 || DO.test(one))) ? null : asked;
  const told = TICK.test(first);
  if (ELSE.test(one) && wants === null && !told) return undefined;
  if (wants !== null && lines.length === 1 && (DATE.test(one) || /\bwith (?:dates|deadlines|people|who)\b/i.test(one))) return undefined;
  // "New colleagues need the same things from us each time"
  const same = lines.length === 1 ? SAME.exec(one) : null;
  if (same !== null) {
    const of = (same[1] ?? same[2])!.toLowerCase().replace(/(?<=\p{L}{3})s$/u, '');
    return { read: { name: cap(of), when: { kind: 'each', of }, steps: [], left: [] }, sure: true, empty: true };
  }
  const body = wants !== null || (told && lines.length > 1) ? withoutAsk(t, lines) : undefined;
  // "Make a checklist for closing", and nothing below it
  if (wants !== null && body === undefined) {
    const e = emptyOf(one.slice(0, 400), wants[0]);
    // "make a checklist: wipe tables, lock up"
    const r = steppy(one) ? readRoutine(one.replace(wants[0], ' ')) : undefined;
    if (r !== undefined && r.steps.length >= 2) return { read: { ...r, ...(e.name !== undefined ? { name: e.name } : {}) }, sure: true };
    return /\?\s*$/.test(one) && /^(?:what|which|who|when|where|why|how|is|are|do|does|did|has|have)\b/i.test(one)
      ? undefined
      : { read: e, sure: true, empty: true };
  }
  const own = body ?? t;
  const read = readRoutine(own);
  const head = wants === null ? undefined : emptyOf(one.slice(0, 400), wants[0]);
  const all: Found = {
    ...read,
    ...(head?.name !== undefined ? { name: head.name } : {}),
    ...(read.when === undefined && head?.when !== undefined ? { when: head.when } : {}),
    ...(read.when === undefined && told && whenIn(first)?.when !== undefined ? { when: whenIn(first)!.when! } : {}),
  };
  const steps = all.steps;
  if (steps.length === 0) return undefined;
  if (wants !== null || told) return { read: all, sure: true };
  // days and people to each step are a plan; amounts are a recipe or a price list; who works when is a rota
  const dated = lines.filter((l) => DATE.test(l.text) || AHEAD.test(l.text)).length;
  const priced = lines.filter((l) => MONEY.test(l.text)).length;
  if (dated >= 2 || (dated === 1 && steps.length <= 3)) return undefined;
  if (lines.filter((l) => COOKING.test(l.text)).length >= 2) return undefined;
  if (priced >= 2 && priced * 2 >= lines.length) return undefined;
  if (
    lines.some(
      (l) =>
        l.cells !== undefined && l.cells.some((c) => /^(?:due(?: date)?|deadline|date|start(?: date)?|end(?: date)?|price|cost)$/i.test(c)),
    )
  )
    return undefined;
  const bulleted = lines.filter((l) => l.bullet).length;
  const over = lines.length === 1 ? one.split(/[:：]/)[0]! : undefined;
  const heads = lines
    .filter((l) => l.head === true || (!l.bullet && l.cells === undefined && l.no <= 3))
    .map((l) => `${l.label ?? ''} ${l.text}`)
    .join(' ');
  if (!TITLED.test(first) && (TALK.test(over ?? heads.slice(0, 400)) || DATE.test(heads.slice(0, 400)))) return undefined;
  if (
    DATE.test(heads.slice(0, 400)) &&
    lines.some((l) => /^(?:goal|phase|milestone|deadline|sprint)\b/i.test(`${l.label ?? ''} ${l.text}`.trim()))
  )
    return undefined;
  // a letter, a question with facts below it, a page of figures
  if (
    lines
      .slice(0, 5)
      .some((l) =>
        /^(?:(?:dear|hi|hello|hey)\b[^.!?]{0,60}(?:[,:!]|$)|(?:subject|re|to|from)\s*:)/i.test(
          `${l.label !== undefined ? `${l.label}: ` : ''}${l.text}`,
        ),
      ) &&
    !HERE.test(first)
  )
    return undefined;
  if (/^(?:which|what|who|when|where|is|are|can|should|do|does)\b[^.!]*\?/i.test(one) && !HERE.test(one)) return undefined;
  if (
    steps.filter((x) => x.min === undefined && x.max === undefined && /\s-?[€£$₹]?\d[\d.,]*\s*[%€£]?$/.test(x.line ?? x.text)).length * 2 >=
      Math.max(steps.length, 4) &&
    !TITLED.test(first)
  )
    return undefined;
  // a question about figures, not a list of things to do
  if (
    bulleted === 0 &&
    (/(?:^|[.!\n]\s*)(?:what|how (?:much|many)|which|who|when)\b[^.!\n]*\?\s*$/i.test(t) ||
      (t.match(new RegExp(MONEY.source, 'gi')) ?? []).length >= 3)
  )
    return undefined;
  const boxes = lines.filter((l) => /^\s*(?:[-*•]\s*)?(?:\[[ xX✓✔]?\]|[☐☑☒✅✔✓⬜⬛▢□◻])/u.test(l.raw)).length;
  // "on Friday" is once; "every Friday" and "Fridays" come round
  const again = all.often !== undefined || all.when?.kind === 'each' || (all.when !== undefined && (lines.length > 1 || ROUND.test(t)));
  // "Employee leaving:" over one line with everything in it; a table of checks with their limits
  const known = lines.length <= 3 && one.split(/\s+/).length <= 6 && usualFor(one) !== undefined && (t.match(/,/g) ?? []).length >= 4;
  const checks = lines.find((l) => l.cells !== undefined)?.cells ?? [];
  const checked =
    checks.some((c) => /^(?:checks?|tasks?|steps?|what to (?:do|check)|items?)$/i.test(c)) &&
    checks.some((c) => /^(?:limits?|target|expected|range|frequency|every|how often|ok\??|should be|criteria)$/i.test(c));
  // "Closing the shop" over numbered steps
  const shown =
    lines.length >= 4 &&
    !lines[0]!.bullet &&
    one.split(/\s+/).length <= 6 &&
    usualFor(one) !== undefined &&
    lines.slice(1).every((l) => l.bullet || l.head === true);
  const titled = known || shown || checked || TITLED.test(first) || lines.slice(0, 3).some((l) => l.head === true && TITLED.test(l.text));
  const acts = share(steps, doing);
  const asks = steps.filter((s) => s.kind !== 'tick').length;
  // "table, cloth, price list": what is to be there, for each new one or by its title
  const things =
    steps.length >= 4 &&
    share(steps, (x) => x.text.split(/\s+/).length <= 6) >= 0.8 &&
    ((again && (titled || lines.length > 1 || all.when?.kind === 'each')) || HERE.test(first));
  if (lines.length === 1) {
    if (PEOPLE.test(one) || ELSE.test(one)) return undefined;
    if (steps.length >= 3 && acts >= 0.5 && (again || titled || HERE.test(one))) return { read: all, sure: true };
    if (things) return { read: all, sure: true };
    if (steps.length >= 4 && acts >= 0.6 && /^[^,.]{3,50}:\s/.test(one)) return { read: all, sure: false };
    // "Every Monday someone has to check the first aid box"
    return again && acts >= 0.5 && !/\?\s*$/.test(one) && !TELL.test(one) ? { read: all, sure: false } : undefined;
  }
  if (
    steps.length >= 3 &&
    ((boxes >= 3 && (titled || again || CALLED.test(first) || asks > 0)) ||
      things ||
      (titled && (acts >= 0.3 || asks >= 2)) ||
      (HERE.test(first) && acts >= 0.4) ||
      (again && acts >= 0.5) ||
      (CALLED.test(first) && asks >= 2 && acts >= 0.5))
  )
    return { read: all, sure: true };
  const short = lines.filter((l) => l.text.split(/\s+/).length <= 14).length / lines.length;
  return steps.length >= 4 && acts >= 0.6 && short >= 0.8 && (asks > 0 || boxes >= 3 || CALLED.test(first) || /^\p{L}+ing\b/u.test(one))
    ? { read: all, sure: false }
    : undefined;
}
/** Steps in the same line: after a colon, or three with commas. */
const steppy = (t: string): boolean => /[:：]\s*\S+/.test(t) || (t.match(/,/g) ?? []).length >= 2;
function withoutAsk(t: string, lines: readonly Line[]): string | undefined {
  if (lines.length < 2) return undefined;
  const raw = t.split('\n');
  const rest = raw.slice(lines[0]!.no).join('\n').trim();
  return linesOf(rest).length >= 2 ? rest : undefined;
}
const LEAD = /^\W*(?:for|to|of|about|on|when|with|that|which|covering|describing|we|so|in|,)\b\s*/i;
/** What the list is for, when, and what is wished to be on it: "a daily opening checklist with a photo of the entrance". */
function emptyOf(line: string, said: string): Found {
  const w = whenIn(line);
  const rest = line
    .slice(line.indexOf(said) + said.length)
    .replace(/[.!?]+\s*$/, '')
    .trim();
  const wish = /\b(?:with|including|incl\.?|that (?:includes?|asks for|has)|and ask for)\s+(.+)$/i.exec(rest);
  const about = (wish === null ? rest : rest.slice(0, wish.index)).replace(LEAD, '').trim();
  // "a daily opening checklist": what stands before the word
  const before = said
    .replace(
      /^\W*(?:(?:please|can you|could you|would you|hi|hey|ok|xo|i|we|i'd|we'd|would|need|want|like|have|to|make|create|build|write|draft|set up|start|prepare|give|design|generate|put together|develop|help|me|us|with|an?|the|our|my|some|new|good|simple|short|quick)\b[,:]?\s*)+/i,
      '',
    )
    .replace(
      /\b(?:check-?lists?|sops?|standard operating procedures?|routines?|step[- ]by[- ]step (?:guide|instructions?|list)|work instructions?|how-?to(?: guide)?|to-?do list|list of .*)$/i,
      '',
    )
    .replace(/\b(?:daily|weekly|monthly|yearly|quarterly)\b/gi, '')
    .trim();
  const name = nameFrom(about, w) ?? nameFrom(before, undefined);
  const steps: Step[] = [];
  if (wish !== null)
    for (const p of wish[1]!.split(/\s*(?:,|\band\b)\s*/i)) {
      if (!PHOTO.test(p) && !/\b(?:number|reading|temperature|signature|name|count)\b/i.test(p)) continue;
      const x = stepOf(p.replace(/^(?:an?|the)\s+/i, ''));
      if (x !== undefined) steps.push({ id: `s${steps.length + 1}`, ...x });
    }
  const like = usualFor(`${name ?? ''} ${line}`);
  const each =
    w?.when === undefined && like?.each !== undefined && /\bnew\b|\beach\b|\bevery\b|\bonboard/i.test(line) ? like.each : undefined;
  return {
    ...(name !== undefined ? { name: cap(name) } : like !== undefined ? { name: like.called } : {}),
    ...(w?.when !== undefined ? { when: w.when, whenSaid: w.said } : each !== undefined ? { when: { kind: 'each', of: each } } : {}),
    ...(w?.often !== undefined ? { often: w.often } : {}),
    steps,
    left: [],
  };
}
const usualFor = (t: string) => USUAL.find((u) => u.said.test(t));
/** What to call a list nobody named: by what it is for, by its only step, or by when it comes round. */
export function calledFor(r: Found, text: string): string | undefined {
  if (r.name !== undefined) return r.name;
  const first = linesOf(text.slice(0, 600))[0]?.text.slice(0, 120) ?? '';
  const like = usualFor(first.split(/[:：]/)[0]!);
  if (like !== undefined && r.steps.length > 1 && r.when?.kind !== 'each') return like.called;
  if (r.when?.kind === 'each') return cap(r.when.of);
  if (r.steps.length === 1) return r.steps[0]!.text.slice(0, 80);
  return r.whenSaid !== undefined && /^\s*(?:every|each|daily|weekly|monthly)\b/i.test(r.whenSaid) ? cap(r.whenSaid.trim()) : undefined;
}
/** What is often on such a list, to be tapped. */
export function ideasFor(about: string, have: readonly Pick<Step, 'text'>[] = []): readonly Step[] {
  const u = usualFor(about);
  const key = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // prettier-ignore
  const there = new Set(have.map((s) => key(s.text)));
  return (u?.steps ?? ANY).flatMap((x, i): Step[] => {
    const m = /^(?:(photo|number|yes_no|words)(?::([^|]+))?\|)?(.+)$/.exec(x)!;
    const kind = (m[1] ?? 'tick') as Step['kind'];
    return there.has(key(m[3]!))
      ? []
      : [
          {
            id: `i${i + 1}`,
            text: m[3]!,
            kind,
            ...(m[2] !== undefined ? { unit: m[2] } : {}),
            ...(kind === 'yes_no' ? { odd: ['Yes'] } : {}),
          },
        ];
  });
}
