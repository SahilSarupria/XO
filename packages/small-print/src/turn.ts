/** ADR 0176 — the words of a paper turned to whoever reads it: "send us" is "send them", and "the Customer" is "you". Nothing else is worded anew. */
import type { Parties, Party } from './model.js';
import { squash } from './text.js';

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "Beanstalk Roasters Ltd" is Beanstalk Roasters. */
export const shortName = (n: string): string =>
  squash(n.replace(/,?\s+\b(?:ltd|limited|inc|llc|llp|plc|gmbh|pvt|corp(?:oration)?|co)\b\.?/gi, '')) || n;
export const isMine = (p: Party): boolean => p.terms.some((t) => /^(?:we|us|our)$/i.test(t));
export const isYou = (p: Party): boolean => p.terms.some((t) => /^you$/i.test(t));
/** What they are called when they are spoken of. */
export function calledThem(p: Parties): string {
  if (p.them.name !== undefined) return shortName(p.them.name);
  const t = p.them.terms.find((x) => !/^(?:we|us|our|you)$/i.test(x));
  return t === undefined ? 'they' : `the ${t.toLowerCase()}`;
}
const PLURAL: Readonly<Record<string, string>> = { is: 'are', has: 'have', was: 'were', does: 'do', wishes: 'wish', "isn't": "aren't", "doesn't": "don't", "hasn't": "haven't", goes: 'go' }; // prettier-ignore
const VERBS = 'pay|lend|deliver|provide|receive|fail|want|break|end|give|use|need|own|leave|cancel|terminate|request|require|agree|notify|notifies|return|sell|buy|make|keep|take|accept|warrant|undertake|acknowledge|confirm|supply|ask|decide|remain|breach|hire|rent|owe|sign|order|arrange|appoint|grant|retain|reserve|choose|refuse|stop|move|book|bring|continue|exceed|damage|lose'; // prettier-ignore
/** After "you" and "they" a verb loses its s. */
export const base = (v: string): string => PLURAL[v.toLowerCase()] ?? (/ies$/.test(v) ? v.replace(/ies$/, 'y') : /(?:ch|sh|ss|x)es$/.test(v) ? v.slice(0, -2) : v.replace(/s$/, '')); // prettier-ignore
const swapTerm = (s: string, terms: readonly string[], subject: string, object: string, own: string, many: boolean): string => {
  let t = s;
  for (const w of terms.filter((x) => !/^(?:we|us|our|you)$/i.test(x))) {
    const e = esc(w).replace(/ /g, '\\s+');
    t = t.replace(new RegExp(`\\b(?:the\\s+|The\\s+)?${e}['’]s?(?![\\p{L}])`, 'giu'), own);
    if (many) t = t.replace(new RegExp(`\\b(?:the\\s+)?${e}\\s+(is|has|was|does|wishes|isn't|doesn't|hasn't|goes|(?:${VERBS})(?:e?s|ies)?)\\b`, 'giu'), (_x, v: string) => `${subject} ${base(v)}`); // prettier-ignore
    t = t.replace(new RegExp(`\\b(to|for|with|by|from|against|on|upon|of|between|and|than|at|gives?|sends?|lends?|pays?|tells?|allows?|notif(?:y|ies)|provides?|shows?|offers?|asks?|requires?|informs?|charges?|gives|refunds?)\\s+(?:the\\s+)?${e}(?![\\p{L}])`, 'giu'), (_x, p: string) => `${p} ${object}`); // prettier-ignore
    t = t.replace(new RegExp(`\\b(?:the\\s+)?${e}(?![\\p{L}])`, 'giu'), subject);
  }
  return t;
};
const FIRST: readonly (readonly [RegExp, string])[] = [
  [/\bwe are\b/gi, 'they are'], [/\bwe['’]re\b/gi, 'they are'], [/\bwe['’]ll\b/gi, 'they will'], [/\bwe['’]ve\b/gi, 'they have'],
  [/\bi am\b/gi, 'they are'], [/\bi['’]m\b/gi, 'they are'], [/\bi was\b/gi, 'they were'], [/\bi['’]ll\b/gi, 'they will'],
  [/\bourselves\b/gi, 'themselves'], [/\bours\b/gi, 'theirs'], [/\bour\b/gi, 'their'], [/\bus\b/g, 'them'], [/\bwe\b/gi, 'they'],
  [/\bmy\b/gi, 'their'], [/\bme\b/gi, 'them'], [/\bI\b/g, 'they'],
]; // prettier-ignore
const MINE: readonly (readonly [RegExp, string])[] = [
  [/\bI am\b/g, 'you are'],
  [/\bI was\b/g, 'you were'],
  [/\bmyself\b/gi, 'yourself'],
  [/\bmy\b/gi, 'your'],
  [/\bme\b/gi, 'you'],
  [/\bI\b/g, 'you'],
];
/** Turned to the reader. Where this business is "we" in the paper, "you" are the others. */
export function turned(s: string, p: Parties): string {
  // whoever signs says I
  let t = p.us.terms.includes('I') ? MINE.reduce((x, [re, to]) => x.replace(re, to), s) : s;
  const them = calledThem(p);
  const we = isMine(p.us);
  if (we) {
    t = t.replace(/\byour(s?)\b/gi, 'their$1').replace(/\b(to|for|with|from|by|give|send|pay|tell|let|charge|of)\s+you\b/gi, '$1 them').replace(/\byou are\b/gi, 'they are').replace(/\byou\b/gi, 'they'); // prettier-ignore
    t = t
      .replace(/\bour\b/gi, 'your')
      .replace(/\b(?:we|us)\b/g, 'you')
      .replace(/\bWe\b/g, 'You');
  } else for (const [re, to] of FIRST) t = t.replace(re, to);
  t = swapTerm(t, p.us.terms, 'you', 'you', 'your', true);
  const plain = them === 'they';
  t = swapTerm(t, p.them.terms, them, plain ? 'them' : them, plain ? 'their' : `${them}${/s$/.test(them) ? '’' : '’s'}`, plain);
  return squash(t).replace(/\byou (?:or you|and you)\b/g, 'you');
}
