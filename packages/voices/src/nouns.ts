/** ADR 0180 — what this pile itself speaks of: words that name a thing and come up again and again, and are none of a person's name. */
import { GLUE, HOW, TIMES, VAGUE, VERBS } from './lexicon/plainwords.js';
import { BAD, GOOD } from './lexicon/tone.js';
import { stem, wordsOf } from './text.js';

const PLAINS = new Set([...GLUE, ...TIMES, ...VERBS, ...HOW, ...VAGUE].map((x) => stem(x)));
const HOWS = new Set([...HOW].map((x) => stem(x)));
/** "The lights" are things, and "light" is how something is. */
const plain = (w: string, s: string): boolean =>
  PLAINS.has(w) || (PLAINS.has(s) && !(HOWS.has(s) && w !== s && w.endsWith('s') && !VERBS.has(w)));
const OTHER = /(?:ly|ful|less|ous|ible|able)$/;
/** "Annoying", "hopeless", "fantastic": how something was, and not a thing. */
const SAYS = new RegExp(`^(?:${GOOD.source}|${BAD.source})$`, 'iu');
const says = (w: string): boolean => /(?:ing|ed|ic|ish|al)$/i.test(w) && SAYS.test(w);
export interface Noun {
  readonly stem: string;
  readonly word: string;
  readonly from: number;
  readonly to: number;
}
/** Names of people stand with a capital in the middle of a sentence, and never without one. */
export function namesIn(texts: readonly string[]): ReadonlySet<string> {
  const [big, small] = [new Map<string, number>(), new Map<string, number>()];
  for (const t of texts)
    for (const m of t.matchAll(/(?<=(^|[.!?\n]\s*|[^.!?\n\s]\s+|["(]))(\p{L}[\p{L}'’-]*)/gu)) {
      const w = m[2]!;
      const s = stem(w);
      if (/^\p{Lu}\p{Ll}/u.test(w)) {
        if (m[1] !== '' && !/^[.!?\n]/.test(m[1]!)) big.set(s, (big.get(s) ?? 0) + 1);
      } else if (!/^\p{Lu}{2,}$/u.test(w)) small.set(s, (small.get(s) ?? 0) + 1);
    }
  return new Set([...big.keys()].filter((s) => !small.has(s)));
}
/** Words that may name a thing, in one stretch. */
export function nounsOf(text: string, names: ReadonlySet<string>): Noun[] {
  const ws = wordsOf(text);
  return ws.flatMap((x, i) => {
    const s = stem(x.w);
    // "a great cut", "the finish": a word for doing something that stands where a thing does
    const before = ws[i - 1]?.w.toLowerCase();
    const thing = before !== undefined && VERBS.has(x.w.toLowerCase()) && !VAGUE.has(x.w.toLowerCase()) && (/^(?:an?|the|this|that|every|each)$/.test(before) || (HOW.has(before) && !VERBS.has(before))) && !/(?:ing|ed)$/.test(x.w) && /[\s-]/.test(text[x.from - 1] ?? ''); // prettier-ignore
    if (s.length < 3 || /\d/.test(s) || (!thing && plain(x.w.toLowerCase(), s)) || names.has(s) || OTHER.test(s) || says(x.w)) return [];
    return [{ stem: s, word: x.w, from: x.from, to: x.to }];
  });
}
/** The form of a word that is said most: "Buns". */
export function sayOf(forms: readonly string[]): string {
  const n = new Map<string, number>();
  for (const f of forms) {
    const k = /^\p{Lu}{2,}s?$/u.test(f) ? f : f.toLowerCase();
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  const w = [...n].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))[0]?.[0] ?? '';
  return w.charAt(0).toUpperCase() + w.slice(1);
}
