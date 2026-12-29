/** ADR 0180 — whether somebody asks what people say, and whether what they brought is such a pile. */
import { WANTS } from './lexicon/asked.js';
import type { Voice } from './model.js';
import { toneOf } from './tone.js';
import { wordsOf } from './text.js';

export const wantsVoices = (t: string): boolean => WANTS.some((re) => re.test(t));
const TASK = /^(?:\[[ x]?\]|☐|☑|todo\b|step \d)/i;
/** What share of lines says how somebody found something. Only their own words count, no marks. */
export function opinionsIn(voices: readonly Pick<Voice, 'text'>[]): number {
  if (voices.length === 0) return 0;
  return voices.filter((v) => { const t = toneOf(v.text, []); return t.by > 0 && t.tone !== 'plain' && t.tone !== 'ask'; }).length / voices.length; // prettier-ignore
}
/** Without a word of what it is: many lines, most of them somebody's opinion, and in no way a list of things to do or to buy. */
export function surelyPile(voices: readonly Pick<Voice, 'text' | 'mark'>[]): boolean {
  if (voices.length < 6) return false;
  const words = voices.map((v) => wordsOf(v.text).length);
  const mean = words.reduce((a, b) => a + b, 0) / words.length;
  if (mean < 3 || mean > 90 || voices.some((v) => TASK.test(v.text))) return false;
  const marked = voices.filter((v) => v.mark !== undefined).length / voices.length;
  // "the", "was", "we": whole sentences, and not headings or items
  const told = voices.filter((v) => /\b(?:i|we|my|our|was|were|is|are|it['’]s|had|the|you|your|never|too|very|so|please|and|but|for|an?|of|at|with|no|not|again|only|still|just|in|on)\b/i.test(v.text)).length / voices.length; // prettier-ignore
  return told >= 0.6 && (opinionsIn(voices) >= 0.55 || (marked >= 0.7 && opinionsIn(voices) >= 0.3));
}
