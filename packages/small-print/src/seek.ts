/**
 * ADR 0177 — finds the sentences that answer a question about a paper. The words of the question are looked for as they are and in the other words papers use for
 * them; what kind of answer is wanted (a day, a sum, who, whether it is allowed) decides between sentences that share the same words.
 */
import { rootsOf } from '@xo/roads';
import { ALIKE, TURNS_OF_SPEECH } from './lexicon/words.js';
import type { Place, Point, Print, Topic } from './model.js';
import { sentencesOf } from './text.js';

export type Wants = 'day' | 'money' | 'who' | 'may' | 'if' | 'number' | 'any';
export interface Hit {
  readonly at: Place;
  readonly points: readonly string[];
  readonly v: number;
  /** How many of the words asked for stand in it. */
  readonly n: number;
}
export interface Sought {
  readonly wants: Wants;
  /** What was asked for, without the words that only name the paper or the topic. */
  readonly words: readonly string[];
  /** The words of the topic: "cost", "end". */
  readonly weak: readonly string[];
  readonly hits: readonly Hit[];
  /** The share of the words asked for that stand in the best sentence, or over it. */
  readonly cover: number;
  /** How many of them stand in it as they were said, and how many anywhere in the paper. */
  readonly exact: number;
  readonly there: number;
}
const EMPTY = new Set(
  rootsOf(
    'what when who which where why how does do did is are was can could may must should shall have has had we i you they it this that the a an our your their in on of to for with about say says said stand stands written paper contract agreement letter document lease policy terms clause anything something there any much many long day date time need want allow allowed please tell us me know mean let him her them happen happens still ever again also really exactly actually right now just so if or and not no yes be been by from at as up out into per each every one two supposed get got gets include included includes case would will deadline until till hi hello ok okay nothing nobody everything everybody anybody ignore simply always matter important whole entire exact place new',
  ),
);
const WEAK = new Set(
  rootsOf(
    'cost price pay paid fee charge money late miss payment interest penalty end ends ending cancel terminate expire renew renewal run last raise increase rise change',
  ),
);
const groups = new Map<string, Set<number>>();
ALIKE.forEach((l, i) => {
  for (const w of rootsOf(l)) groups.set(w, (groups.get(w) ?? new Set()).add(i));
});
const alike = (a: string, own: ReadonlySet<string>): boolean => {
  const g = groups.get(a);
  if (g === undefined) return false;
  for (const w of own) for (const i of groups.get(w) ?? []) if (g.has(i)) return true;
  return false;
};
/** The other words for one, as papers use them. */
export const alikeTo = (w: string): readonly string[] =>
  [...(groups.get(w) ?? [])].flatMap((i) => rootsOf(ALIKE[i]!)).filter((x) => x !== w);
const NUMBERS: Readonly<Record<string, string>> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', twelve: '12' }; // prettier-ignore
const numbersIn = (s: string): string[] =>
  [...s.toLowerCase().matchAll(/\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\b/g)].map((m) => NUMBERS[m[0]] ?? m[0]);
const TOPICAL: Readonly<Record<Topic, string>> = {
  cost: '',
  change: '',
  ends: 'end finish run',
  out: 'cancel tell notice',
  late: 'late',
};
const ELSE = /\b(?:other|another|different|else|elsewhere|besides)\b/i;
const HASTE = /\b(?:soon|sooner|early|earlier|quick(?:ly|er)?|right away|straight away|at once|fast|today)\b/i;
export const plainly = (q: string): string => TURNS_OF_SPEECH.reduce((s, [re, to]) => s.replace(re, to), q);
export const wantsOf = (q: string): Wants =>
  /^\W*(?:and |but |so )?(?:what|which)? ?(?:if|happens if|happens when)\b|\bwhat (?:if|happens)\b/i.test(q)
    ? 'if'
    : /\b(?:when|by when|until when|what (?:day|date|time)|which (?:day|date)|how soon|deadline|how long (?:do|have) (?:we|i))\b/i.test(q)
      ? 'day'
      : /\b(?:how much|what (?:does|do|will|would|is|are) .{0,40}(?:cost|price|rent|fee|pay|owe)|cost|price|owe)\b/i.test(q)
        ? 'money'
        : /\bhow (?:many|often|long|big|far|few)\b/i.test(q)
          ? 'number'
          : /\bwho(?:se)?\b/i.test(q)
            ? 'who'
            : /^(?:so\s+)?(?:can|may|could|are|am|is) (?:we|i|it|they)\b|\b(?:allowed|permitted|forbidden)\b/i.test(q)
              ? 'may'
              : 'any';
/** Words that only say which paper is meant: its name, theirs, and "the coffee contract", "cancel the gym". */
const NAMING =
  /\b(?:the|our|my|this|that|their)\s+((?:[\p{L}'’-]+\s+){1,3}?)(?:contracts?|agreements?|leases?|letters?|papers?|offers?|polic(?:y|ies)|terms|licen[cs]es?|memberships?|subscriptions?|insurance|permits?|deals?|plans?|arrangements?)\b|\b(?:cancel|terminate|leave|quit|end|stop)\s+(?:of\s+)?(?:the|my|our)\s+([\p{L}'’-]+)(?=\W*$|\s+(?:early|now|today|before|this|next|in|by|contract)\b)/giu;
export const namingIn = (question: string): string[] => [...plainly(question).matchAll(NAMING)].flatMap((m) => rootsOf(m[1] ?? m[2] ?? ''));
export function seek(p: Print, question: string, topic?: Topic, today?: string): Sought {
  const wants = wantsOf(question);
  const q = plainly(question);
  const naming = new Set(rootsOf(`${p.name} ${p.parties.them.name ?? ''} ${p.parties.them.terms.join(' ')} ${p.parties.us.name ?? ''} ${p.parties.us.terms.join(' ')}`)); // prettier-ignore
  for (const w of namingIn(question)) naming.add(w);
  const all = [...new Set(rootsOf(q))].filter((w) => !EMPTY.has(w) && !/^\d+$/.test(w));
  // "tell them that we stop" says how to get out, and nothing else
  const topical = new Set(rootsOf(topic === undefined ? '' : TOPICAL[topic]));
  const light = (w: string): boolean => WEAK.has(w) || topical.has(w) || (topical.size > 0 && alike(w, topical));
  const words = all.filter((w) => !naming.has(w) && !light(w));
  const weak = all.filter((w) => light(w));
  const named = all.filter((w) => naming.has(w) && !light(w));
  const numbers = numbersIn(question);
  // "who repairs the roof": the word after "who" says what is asked
  const verb = /\bwho(?:se)?\s+(?:has to |must |is to |will |should |can |may |does |is |are )?([\p{L}'’-]+)/iu.exec(q)?.[1];
  // "when is the inspection of the unit": the inspection, and not the unit
  const thing = wants === 'day' ? /\b(?:when|by when|until when|what (?:day|time))\s+(?:is|are|was|will|does|do|did|must|can)\s+(?:the\s+|our\s+|my\s+|this\s+|next\s+)*([\p{L}'’-]+)/iu.exec(q)?.[1] : undefined; // prettier-ignore
  const key = rootsOf(verb ?? thing ?? '')[0];
  let head: ReadonlySet<string> = new Set();
  // what stands under the greeting at the end is nobody's rule
  const bye = p.blocks.findIndex((b, i) => i > 3 && /^(?:yours|kind regards|best regards|best wishes|sincerely|regards)\b/i.test(b.text));
  // "how much is it if I pay soon": what comes after the if says which of several
  const after = new Set(rootsOf(/\bif\b(.+)$/i.exec(q)?.[1] ?? ''));
  const list = p.blocks.flatMap((b, i) => {
    if (b.head === true) {
      head = new Set(rootsOf(b.text));
      return [];
    }
    if (bye >= 0 && i >= bye) return [];
    // two or three words without a verb say what stands under them, and answer nothing
    return sentencesOf(b.text).filter((s) => s.text.split(/\s+/).length > 3 || p.points.some((y) => y.at.b === i)).map((s) => ({ at: { b: i, from: s.at, to: s.at + s.text.length }, text: s.text, own: new Set(rootsOf(plainly(s.text))), over: head })); // prettier-ignore
  });
  const often = new Map([...words, ...weak, ...named].map((w) => [w, Math.max(1, list.filter((x) => x.own.has(w)).length)]));
  const near = topic === undefined ? new Set<string>() : new Set(p.topics[topic]);
  const inside = (x: Point, at: Place): boolean => x.at.b === at.b && x.at.from >= at.from && x.at.from < at.to;
  const hits = list.flatMap((x, k): (Hit & { readonly full: number; readonly exact: number })[] => {
    // what a line refers to often stands in the one before: "Return your key card. A lost card costs £10."
    const before = list[k - 1];
    const beside = before !== undefined && before.at.b === x.at.b ? before.own : new Set<string>();
    const one = (w: string): number => (x.own.has(w) ? 1 : alike(w, x.own) ? 0.75 : x.over.has(w) || alike(w, x.over) ? 0.45 : beside.has(w) ? 0.3 : 0); // prettier-ignore
    let [v, n, full, exact] = [0, 0, 0, 0];
    for (const w of words) {
      const s = one(w);
      if (s > 0) n += 1;
      if (s >= 0.75) full += 1;
      if (s === 1) exact += 1;
      v += (s * (w === key ? 1.7 : after.has(w) ? 1.5 : 1)) / Math.sqrt(often.get(w)!);
    }
    for (const w of weak) v += (0.45 * one(w)) / Math.sqrt(often.get(w)!);
    for (const w of named) v += (0.2 * one(w)) / Math.sqrt(often.get(w)!);
    if (v === 0) return [];
    const points = p.points.filter((y) => inside(y, x.at));
    const own = numbersIn(x.text);
    v += 0.35 * numbers.filter((y) => own.includes(y)).length;
    if (points.some((y) => near.has(y.id))) v += 0.4;
    if (HASTE.test(question) && /\b(?:within|early|earlier|promptly|before)\b/i.test(x.text)) v += 1.1;
    if (
      ELSE.test(question) &&
      /\b(?:other|another|competing|competitors?|different|third (?:party|parties)|anyone else|elsewhere)\b/i.test(x.text)
    )
      v += 0.7;
    if (wants === 'day') v += points.some((y) => y.when?.day !== undefined && (today === undefined || y.when.day >= today)) ? 0.5 + (points.some((y) => y.kind === 'do' && y.who !== 'them') && /\b(?:have to|must|need to|should)\b/i.test(question) ? 0.4 : 0) : points.some((y) => y.when?.rule !== undefined || y.when?.clock !== undefined) || /\b\d{1,2}(?:[.:]\d\d)? ?[ap]m\b/i.test(x.text) ? 0.4 : 0; // prettier-ignore
    if (wants === 'money') v += points.some((y) => (y.money?.length ?? 0) > 0) || /[£$€₹]|\b\d+ ?%/.test(x.text) ? 0.5 : 0;
    if (wants === 'number') v += /\d|\b(?:two|three|four|five|six|seven|eight|nine|ten|twelve)\b/i.test(x.text) ? 0.35 : 0;
    if (wants === 'may') v += points.some((y) => y.kind === 'may' || y.kind === 'not') || /\b(?:not|no|never|forbidden|only)\b/i.test(x.text) ? 0.35 : 0; // prettier-ignore
    if (wants === 'if' || /\bif\b/i.test(question)) v += points.some((y) => y.kind === 'else' || y.cond !== undefined) || /\b(?:if|otherwise|unless|late|after)\b/i.test(x.text) ? 0.35 : 0; // prettier-ignore
    if (wants === 'who') v += points.some((y) => y.who !== 'open') ? 0.15 : 0;
    return [{ at: x.at, points: points.map((y) => y.id), v, n, full, exact }];
  });
  let l = hits.sort((a, b) => b.v - a.v);
  // whether something is allowed is answered by what allows or forbids it, and not by what only speaks of it
  if (wants === 'may') {
    const rules = l.filter((h) => h.n > 0 && h.points.some((id) => /may|not/.test(p.points.find((y) => y.id === id)!.kind)));
    if (rules.length > 0) l = [...rules, ...l.filter((h) => !rules.includes(h))];
  }
  const top = l[0];
  const own = top === undefined ? undefined : list.find((x) => x.at.b === top.at.b && x.at.from === top.at.from)!.own;
  const there = words.filter((w) => list.some((x) => x.own.has(w) || x.over.has(w))).length;
  const half = weak.filter((w) => own !== undefined && (own.has(w) || alike(w, own))).length;
  return {
    wants,
    words,
    weak,
    hits: l.map(({ full: _f, exact: _e, ...h }) => h),
    // words that stand elsewhere in the paper count a little, and those of the topic half
    cover:
      top === undefined || words.length === 0
        ? 0
        : (top.full + (top.n - top.full) * 0.5 + Math.max(0, there - top.n) * 0.35 + half * 0.5) / (words.length + weak.length * 0.5),
    exact: top?.exact ?? 0,
    there,
  };
}
