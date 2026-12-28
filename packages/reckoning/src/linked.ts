/** ADR 0161 — which of the things that are counted a price is paid for, by the words that stand between them. */
import { PERSON } from './lexicon/words.js';
import { CALENDAR, measureOf, type Term } from './terms.js';

/** Something that is counted: no hours or days, and no length or weight. */
export const isThing = (t: Term): boolean =>
  t.kind === 'number' && t.noun !== undefined && !(t.noun in CALENDAR) && t.noun !== 'hour' && measureOf(t.noun) === undefined;
export function linked(text: string, m: Term, c: Term): boolean {
  if (m.per !== undefined && (m.per === c.noun || (c.dim[m.per] ?? 0) > 0)) return true;
  if (m.pair === 'from' || m.pair === 'to' || m.pair === 'old' || m.pair === 'new') return true;
  // "they cost £5 to make": of whatever was counted
  if (/\b(?:they|each|it|one|them)\s+(?:costs?|is|are|for|at)\s+(?:me\s+|us\s+)?$/i.test(m.before)) return true;
  const mid = c.i < m.i ? text.slice(c.to, m.from) : text.slice(m.to, c.from);
  const near = Math.abs(c.i - m.i) === 1;
  if (near && c.i < m.i && /^[^.;,\d]{0,24}(?:\bat|\bfor|\bcosts?|\bpay(?:ing|s)?|@|×|x|:|\bof)?\s*$/i.test(mid)) return true;
  if (near && c.i > m.i && /^[^.;,\d]{0,16}\b(?:for|times|x|×|by|a|per|on)\s+(?:the |all |our )?$/i.test(mid)) return true;
  if (m.per === '?') return near && c.sentence === m.sentence;
  if (m.per === undefined || !(m.per in CALENDAR || m.per === 'hour' || measureOf(m.per) !== undefined)) return false;
  // so many at work, by the hour or the day
  const work = c.i < m.i ? c.sentence === m.sentence || PERSON.test(c.noun ?? '') || /\beach\b|\bthey\b|\bper\b/i.test(mid) : false;
  return work || /\b(?:for|with|by|times|and)\s+(?:the |all |our )?$/i.test(text.slice(Math.max(0, c.from - 12), c.from));
}
