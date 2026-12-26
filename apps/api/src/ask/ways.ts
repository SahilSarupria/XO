/** ADR 0133 to 0135 — the parts of the Ask box that find the ways to a want, keep a watch, and say what XO is doing and did. */
import { scheduleIn, type Schedule } from '@xo/understanding';
import { actsIn, IN_FULL } from '@xo/ways';

/** "What is running?", "show me what XO is doing", "how are my workflows": everything that is kept going, as pictures. */
const GOING =
  /^\s*(?:(?:so\s+)?what(?:'s|\s+is|\s+are)?\s+(?:currently\s+|now\s+)?(?:running|going\s+on|happening|(?:xo|you)\s+(?:currently\s+)?(?:doing|running|working\s+on))(?:\s+(?:here|now|right\s+now|today|at\s+the\s+moment))?|(?:show|list)\s+(?:me\s+)?(?:(?:all\s+)?(?:my|our|the)\s+)?(?:running\s+)?(?:workflows?|work|automations?)(?:\s+(?:that\s+(?:is|are)\s+)?running)?|show\s+(?:me\s+)?what\s+(?:is\s+running|xo\s+is\s+doing)|how\s+(?:are|is)\s+(?:my|our|the)\s+(?:workflows?|work|automations?)\s+(?:doing|going)|status)\s*[?.!]*\s*$/i;
export const asksWhatGoes = (text: string): boolean => GOING.test(text);
/** "What did XO do for us this month?", "what have you done", "how much time did XO save". */
const DID =
  /^\s*(?:what\s+(?:did|has|have)\s+(?:xo|you)\s+(?:do|done|been\s+doing|finish(?:ed)?|get\s+done)|how\s+much\s+(?:time|work)\s+(?:did|has|have)\s+(?:xo|you)\s+(?:save[d]?|do|done|take[n]?\s+off))\b[^?]{0,60}\??\s*$/i;
export const asksWhatWasDone = (text: string): string | undefined => {
  if (!DID.test(text)) return undefined;
  const now = new Date();
  const back = /\blast\s+month\b/i.test(text) ? 1 : 0;
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

const LEAD =
  /^\s*(?:please\s+|can\s+you\s+|could\s+you\s+|i\s+want\s+(?:you\s+)?to\s+(?:know\s+)?)*(?:let\s+(?:me|us)\s+know|tell\s+(?:me|us)|warn\s+(?:me|us)|alert\s+(?:me|us)|notify\s+(?:me|us)|remind\s+(?:me|us)|show\s+(?:me|us)|send\s+(?:me|us)|e-?mail\s+(?:me|us)|keep\s+an\s+eye\s+on)\s*/i;
const WHEN_PAST =
  /^(?:when(?:ever)?|if|as\s+soon\s+as|once|before|the\s+moment)\s+(?:the\s+|our\s+|my\s+)?(?!an?\s)(.+?)\s+(?:goes|(?:drop|fall|dip|go|get|sink|slip|climb|rise|jump)s?|is|are|was|were|reach(?:es)?|pass(?:es)?|hits?)\s*(?:down\s+|up\s+)?(?:to\s+)?(below|under|less\s+than|lower\s+than|above|over|more\s+than|higher\s+than|past|beyond)?\s*([£$€₹]?\s?\d[\d,]*(?:\.\d+)?\s*(?:k|m|lakh|crore|thousand|million)?)\s*(?:%\s*)?(?:(?:in|on|for)\s+(?:a|any|one|the)\s+|a\s+|per\s+|each\s+|any\s+)?(day|week|month)?\s*$/i;
export type TellAsked =
  | { readonly kind: 'figure'; readonly ask: string; readonly than: 'over' | 'under'; readonly n: number }
  | { readonly kind: 'regular'; readonly ask: string; readonly schedule: Schedule };
const amount = (s: string): number => {
  const m = /([\d,]+(?:\.\d+)?)\s*(k|m|lakh|crore|thousand|million)?/i.exec(s)!;
  const by = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, lakh: 1e5, crore: 1e7 }[(m[2] ?? '').toLowerCase()] ?? 1;
  return Number(m[1]!.replace(/,/g, '')) * by;
};
/** "Let me know when takings drop below 300 in a day", "tell me every Monday how much each shop took": the figure, and when to say it. */
export function tellIn(text: string, timezone: string): TellAsked | undefined {
  const t = text
    .normalize('NFKC')
    .replace(/[’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[?.!]+$/, '');
  const lead = LEAD.exec(t);
  const every = /^(?:every|each)\s+(?:day|morning|evening|week|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(t);
  if (lead === null && !every) return undefined;
  const rest = lead === null ? t : t.slice(lead[0].length);
  const m = WHEN_PAST.exec(rest);
  if (m !== null) {
    const than =
      /above|over|more|higher|past|beyond/i.test(m[2] ?? '') || (m[2] === undefined && /climb|rise|jump|reach|pass|hit/i.test(rest))
        ? 'over'
        : 'under';
    return { kind: 'figure', ask: `${m[1]!}${m[4] !== undefined ? ` by ${m[4].toLowerCase()}` : ''}`, than, n: amount(m[3]!) };
  }
  const schedule = scheduleIn(t, timezone);
  if (schedule === undefined) return undefined;
  const ask = rest
    .replace(
      /\b(?:(?:every|each|on)\s+(?:(?:single\s+)?(?:day|morning|evening|week|month|hour)|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)|daily|weekly|monthly|hourly)\b(?:\s+(?:morning|evening))?(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?/gi,
      ' ',
    )
    .replace(/\bat\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(LEAD, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  return ask.length < 3 ? undefined : { kind: 'regular', ask, schedule };
}

/** "Find out why …", "I want to know how much …": the question itself. */
export const question = (text: string): string =>
  text.replace(
    /^\s*(?:(?:please|can\s+you|could\s+you|xo)[\s,]+)*(?:find\s+out|tell\s+me|work\s+out|look\s+into|explain|(?:i|we)\s+(?:want|need|would\s+like)\s+to\s+(?:know|see|understand)|do\s+you\s+know|show\s+me)\s+(?=(?:why|how|what|which|who|when|where)\b)/i,
    '',
  );

/** Work to be done, an aim or something to look out for: what a picture of the rows is no answer to. */
export const wantsWork = (text: string): boolean => {
  const a = actsIn(text).acts[0];
  return !IN_FULL.test(text) && (a === 'reach' || a === 'watch' || a === 'aim');
};
export const plannedInFull = (text: string): boolean => IN_FULL.test(text);
/** Asked to be done, step by step, and not a question about how something is. */
export const toPlan = (text: string): boolean =>
  IN_FULL.test(text) &&
  !/\?\s*$/.test(text) &&
  !/^\s*(?:what|who|whom|which|where|when|why|how|is|are|was|were|do|does|did|has|have|can|could|should)\b/i.test(text);
/** Asks why: a picture of what changed, or an answer from the documents. */
export const asksWhy = (text: string): boolean => /^\s*why\b/i.test(question(text));
