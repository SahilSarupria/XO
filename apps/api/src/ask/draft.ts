/** ADR 0137 — the part of the Ask box that writes a page: when something is to be written, and not listed, watched or sent to many. */
import { readAsk } from '@xo/drafts';
import { scheduleIn } from '@xo/understanding';
import { actsIn, IN_FULL } from '@xo/ways';

/** Everybody of a list, or those of it that are like something: that is work on the list, and the letter comes with it. */
const MANY =
  /\b(?:every(?:one|body)?|each|all)\b.{0,60}\b(?:who|whose|that\s+(?:is|are|has|have)|with(?:out)?|where|in|on|over|under)\b|\b(?:the|our|my)\s+\p{L}{3,}s\s+(?:who|whose|that\s+(?:is|are|has|have|did|do))\b/iu;
/** "On Friday" is a day in it; only "every Friday" says how often. */
const OFTEN = /\b(?:every|each)\b|\b(?:daily|weekly|monthly)\s+(?:at|on)\b/i;
export type Writes = 'surely' | 'perhaps';
/** Whether the words ask for a page. `perhaps`: only where somebody or something that is here is named. */
export function wantsPage(text: string, timezone: string): Writes | undefined {
  if (IN_FULL.test(text) || MANY.test(text) || (OFTEN.test(text) && scheduleIn(text, timezone) !== undefined)) return undefined;
  const a = readAsk(text);
  return a === undefined ? undefined : a.loose === true ? 'perhaps' : 'surely';
}
/** Something is to be written that no page here is known for: a model may, from what the documents say. */
export const wantsWords = (text: string): boolean => actsIn(text).acts[0] === 'write' && !IN_FULL.test(text);
