/**
 * ADR 0164 — a second look at what was read, by rules of its own. What stands under a heading that says what it is, or says in plain words who does what or that
 * something was agreed, counts. Of everything else a person is asked: one tap is cheaper than a job nobody agreed to.
 */
import { DECIDED, HAPPENED, MAYBE, OPEN, VERB } from './lexicon/words.js';
import type { Ask } from './model.js';
import type { Names } from './names.js';
import type { Rough, ReadRules } from './read.js';

const PLAIN_YES =
  /\b(?:agreed|decided|resolved|approved?s?|accepted|rejected|chosen|chose|picked|selected|settled|voted|confirmed|fixed|cancelled|canceled|postponed|signed off|no longer|from now on|won't|will not|do not|don't|said no|we said|going to|final)\b|^(?:\S+\s+){0,4}we(?:'re|'ll| are| will)?\s+(?!(?:have|need|think|want|could|should|might|may|would)\b)\p{Ll}+|^no\s|^not\s|^if\b/iu;
const ODD = /[→|]|\s[-–—]\s\p{Lu}{2,3}\b|\[\S*\]|\s[-–—:]$/u;

export function doubtOf(items: readonly Rough[], names: Names, _o: ReadRules): Rough[] {
  const listed = (k: string): boolean => items.some((x) => x.part === k);
  const look = (x: Rough): Ask | undefined => {
    const under = x.part === x.kind;
    if (
      MAYBE.test(x.text) &&
      x.kind !== 'open' &&
      !/\b(?:find out|check|look into|ask|see)\b/i.test(x.text) &&
      !(x.kind === 'decision' && PLAIN_YES.test(x.text))
    )
      return 'maybe';
    if ((x.part === undefined || x.part === 'talk') && listed(x.kind)) return 'said';
    if (x.kind === 'task') {
      if (x.who.some((w) => names.guessed(w)) && !under) return 'who';
      if (ODD.test(x.text)) return 'who';
      if (under) return undefined;
      // "me" and people XO knows, doing something
      if (x.will === true && x.who.length > 0) return undefined;
      if (x.who.length === 0 || !VERB.test(x.text.split(/[\s:]+/)[0]!)) return x.who.length > 0 && /:/.test(x.text) ? undefined : 'kind';
      return HAPPENED.test(x.text) && !/\bonce\b|\bafter\b|\bif\b|\bwhen\b/i.test(x.text) ? 'past' : undefined;
    }
    if (under) return undefined;
    if (x.kind === 'decision') return PLAIN_YES.test(x.line) && DECIDED.test(`${x.line}`) ? undefined : 'kind';
    return OPEN.test(x.text) || OPEN.test(x.line) ? undefined : 'kind';
  };
  return items.map((x) => {
    if (x.ask !== undefined) return x;
    const ask = look(x);
    return ask === undefined ? x : { ...x, ask };
  });
}
