/** ADR 0180 — how something was meant: praise, a complaint, a wish, a question, or only said. By its words; the mark somebody gave decides only where the words do not. */
import { ASK, BAD, GOOD, HURT, LEAVING, NOT, PLAIN, WISH, WRONGED } from './lexicon/tone.js';
import type { Usual } from './lexicon/usual.js';
import type { Serious, Tone, Voice } from './model.js';

/** "More evening classes", "a few more sockets": wanted, where nothing says that there are too many. */
const MORE =
  /^(?:please |just |maybe |perhaps |also |and )?(?:a (?:few|bit|little) |some |much |even )?(?:more|less|longer|another|fewer) (?!than\b|and more|or less|importantly|of a\b|expensive|every\b)\p{L}+(?!.*\b(?:than|every (?:day|week|time|month|year)|again)\b)/iu;
/** "Open later", "get a bigger room": said to those who can. */
const DO =
  /^(?:please |just |also |and |maybe |perhaps |but )*(?:open|close|start|get|put|add|buy|hire|fix|repair|bring|offer|provide|install|replace|extend|stop|turn|send|let|make|tell|give|reduce|lower|increase|change|improve|move|train|clean) (?:an?|the|your|some|more|it|us|them|people|those|these|that|this|later|earlier|longer|bigger|better|another|up|back|sure|customers|\p{L}+ing)\b/iu;
interface Hit {
  readonly from: number;
  readonly to: number;
  readonly good: boolean;
}
const hitsOf = (t: string, re: RegExp, good: boolean): Hit[] =>
  [...t.matchAll(re)].map((m) => ({ from: m.index, to: m.index + m[0].length, good }));
/** The few words before, in the same stretch. */
const before = (t: string, at: number): string => t.slice(0, at).split(/[,;.!?]/).at(-1)!.trim().split(/\s+/).slice(-3).join(' '); // prettier-ignore
export interface Weighed {
  readonly tone: Tone;
  /** How sure the words are of it; 0 where only the mark says so. */
  readonly by: number;
}
export function toneOf(text: string, usual: readonly Usual[], mark?: Voice['mark'], lean?: 'good' | 'wish'): Weighed {
  const t = text.trim();
  if (PLAIN.test(t)) return { tone: /\b(?:great|perfect|charm|again|thank|good)/i.test(t) ? 'good' : 'plain', by: 1 };
  const all = [...hitsOf(t, GOOD, true), ...hitsOf(t, BAD, false)];
  for (const u of usual) {
    if (u.bad !== undefined) all.push(...hitsOf(t, new RegExp(u.bad.source, 'giu'), false));
    if (u.good !== undefined) all.push(...hitsOf(t, new RegExp(u.good.source, 'giu'), true));
  }
  // of two that lie on one another the longer one counts: "no complaints", "well organised"
  const own = all
    .sort((a, b) => b.to - b.from - (a.to - a.from) || a.from - b.from)
    .reduce<Hit[]>((l, h) => (l.some((x) => h.from < x.to && x.from < h.to) ? l : [...l, h]), []);
  let [good, bad] = [0, 0];
  for (const h of own) {
    const turned = NOT.test(before(t, h.from)) && !NOT.test(t.slice(h.from, h.to).split(/\s/)[0]!);
    if (h.good !== turned) good += turned ? 0.7 : 1;
    else bad += turned ? 0.9 : 1;
  }
  // "no soap", "never a towel": something is not there
  if (good === 0 && bad === 0 && /(?:\b(?:no|never|nobody|nothing|nowhere|without|not|cannot|cant|couldnt|doesnt|didnt|dont|wont|isnt|arent|wasnt)\b|n['’]t\b)/i.test(t.replace(/^no,\s/i, ''))) bad += 0.6;
  const wish = WISH.test(t) || MORE.test(t) || DO.test(t);
  if (ASK.test(t) && !wish && bad < 1) return { tone: 'ask', by: 1 };
  if (wish && bad < 2 && !(good > 0 && !/\?|would|could|please|wish|need|more|['’]d /i.test(t) && !DO.test(t))) return { tone: 'wish', by: 1 };
  if (/\?\s*$/.test(t) && bad === 0 && good === 0) return { tone: 'ask', by: 0.6 };
  if (good !== bad) return { tone: good > bad ? 'good' : 'bad', by: Math.abs(good - bad) };
  if (lean !== undefined) return { tone: lean, by: 0 };
  const share = mark === undefined ? undefined : mark.value / mark.of;
  if (share !== undefined && share <= 0.45) return { tone: 'bad', by: 0 };
  if (share !== undefined && share >= 0.75) return { tone: 'good', by: 0 };
  if (good > 0) return { tone: 'bad', by: 0 };
  return { tone: 'plain', by: 0 };
} // prettier-ignore
export function seriousOf(t: string): Serious | undefined {
  const hit = (re: RegExp): boolean => [...t.matchAll(re)].some((m) => !/\b(?:no|never|not|without|nobody)\s*(?:\p{L}+\s+)?$/iu.test(t.slice(0, m.index)) || /first aid|guard/i.test(m[0])); // prettier-ignore
  return hit(HURT) ? 'hurt' : hit(WRONGED) ? 'wronged' : hit(LEAVING) ? 'leaving' : undefined;
}
