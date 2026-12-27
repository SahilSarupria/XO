/**
 * ADR 0142 — a request with several steps, read as one job. The sentence is taken apart where a new thing to do begins; each part says when,
 * for whom and what; "them", "it" and "who still hasn't" point back to what was said before. What is said and not used is given back in the
 * person's own words, never passed over, and a request with one step is left to what already reads those.
 */
import {
  columnFacts,
  lookupForEmail,
  scheduleIn,
  type ColumnFact,
  type Dataset,
  type PlanWorkspace,
  type Schedule,
} from '@xo/understanding';
import {
  bare,
  conditionsIn,
  lacks,
  openIn,
  DOING,
  GLUE,
  readWant,
  rowsOf,
  sayIn,
  stem,
  stemsOf,
  withNumbers,
  PERSON,
  type Cond,
  type Want,
} from '@xo/ways';
import {
  isDate,
  isNumber,
  openFrom,
  openOf,
  opposite,
  PLAN_LIMITS,
  type Does,
  type LetterKind,
  type Plan,
  type Start,
  type Stop,
  type StopWhen,
  type Who,
} from './plan.js';

export interface ReadPlan {
  readonly plan: Plan;
  /** Said, and used for nothing: in the person's words. */
  readonly unused: readonly string[];
  /** Somebody to be told who is not in this workspace. */
  readonly unknown: readonly string[];
  /** Steps whose words were not all understood, with those words: what to look at before it starts. */
  readonly doubts: Readonly<Record<string, readonly string[]>>;
  /** Other lists it could be about as well. */
  readonly lists?: readonly string[];
}
export interface ReadOptions {
  readonly timezone?: string;
  readonly today?: string;
  /** Lists by id that it may be about, where a person said which. */
  readonly about?: string;
}

const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const DAYNAME = '(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day)';
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)';
const UNIT = '(?:day|week|fortnight|month)';
const MANY = '(?:\\d{1,3}|an?|one|two|three|four|five|six|seven|ten|fourteen|a\\s+couple\\s+of|a\\s+few)';
const N: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  ten: 10,
  fourteen: 14,
  'a couple of': 2,
  'a few': 3,
};
const daysOf = (many: string, unit: string): number =>
  (N[many.toLowerCase().replace(/\s+/g, ' ')] ?? Number(many)) *
  { day: 1, week: 7, fortnight: 14, month: 30 }[unit.toLowerCase().replace(/s$/, '') as 'day'];

/** Everyday turns, said the plain way: so that one reading is enough for all of them. */
const PLAINLY: readonly (readonly [RegExp, string])[] = [
  [/(^|[,;.:]\s+|\band\s+)(?:i|we)\s+(?:need|want|would\s+like|'d\s+like)\s+(?!(?:you|xo|to)\b)/gi, '$1give me '],
  [/\bsay\s+(?:a\s+(?:big\s+)?)?(?:thanks|thank\s+you)(?:\s+to\s+(?=\p{L}))?/giu, 'thank them '],
  [/\bsay\s+(?:sorry|we(?:'re|\s+are)\s+sorry)\b/gi, 'apologise to them'],
  [
    /\b(?:give|drop|send)\s+(them|him|her|everyone|each(?:\s+of\s+them)?)\s+an?\s+(?:quick\s+|friendly\s+)?(?:ring|call|phone\s+call|bell)\b/gi,
    'call $1',
  ],
  [/\b(?:drop|send|give)\s+(them|everyone|each(?:\s+of\s+them)?)\s+an?\s+(?:quick\s+|short\s+)?(?:line|e-?mail|note)\b/gi, 'email $1'],
  [/\b(call|phone|ring|email|write|chase|tell)\s+(?:round|around|up)\s+/gi, '$1 '],
  [/\b(?:turn\s+down|reject|say\s+no\s+to)\s+/gi, 'tell '],
  [
    /\bget\s+(?:all\s+(?:the\s+)?|everyone's\s+|the\s+|their\s+)+([\p{L}\s]{3,30}?)\s+(?:in|back|signed|paid)\b(?=\s*(?::|,|by\b|$))/giu,
    "those whose $1 hasn't come in",
  ],
  [/\bget\s+(\p{Lu}[\p{L}'-]+)\s+to\s+/gu, 'tell $1 to '],
  [/\boffer\s+(?=(?:an?|another|some|a\s+new)\b)/gi, 'offer them '],
  [/\b(?:one|a|separate)\s+(?:sheet|tab)s?\s+(?:per|for\s+(?:each|every))\s+/gi, 'one sheet for each '],
  [/\bcopy\s+(\p{Lu}[\p{L}'-]+)\s+in\b/gu, 'tell $1'],
  [/\bsort\s+out\s+(?=(?:the|our|my)\b)/gi, 'tidy up '],
  [/\bon\s+(?:their|the)\s+first\s+day\b/gi, 'on the day they start'],
  [/\bstop\s+(?:when|once|if)\s+/gi, 'until '],
  [/\ba\s+(?:sheet|tab|page)\s+(?:per|for\s+each)\s+/gi, 'one sheet for each '],
  [/\bask\s+(?=(?:how|if|whether|what|when|which|for|to)\b)/gi, 'ask them '],
  [/\b(?:copy|cc)\s+(me|us|the\s+team)\s+in\b/gi, 'tell $1'],
  [/\bkeep\s+(me|us|\p{Lu}\p{L}+)\s+(?:posted|informed|in\s+the\s+loop|up\s+to\s+date)\b/gu, 'tell $1 how it is going'],
  [/\b(?:check|look)\s+(?:again|back)(?:\s+(?:on\s+)?them)?\b/gi, 'tell me who is left'],
  [/\b(?:see|check|find\s+out)\s+(?=who(?:'s|\s)|how\s+many)/gi, 'tell me '],
  [/\b(?:if|when|as|where)\s+(?:needed|necessary|possible|you\s+can|need\s+be|required)\b/gi, ' '],
  [/\b(once|twice|three\s+times)\s*(?=,|$|\.|;)/gi, ' $1 '],
  [/(^|[,;.:]\s*|\b(?:and|then)\s+)day\s+(before|after)\b/gi, '$1the day $2'],
  [/\b(?:reply|respond|write\s+back|get\s+back)\s+to\s+(?=(?:the|all|every|each|everyone|everybody|them|those|any)\b)/gi, 'write to '],
  [/(^|[,;.:]\s*|\b(?:and|then)\s+)(?=(?:excel|spreadsheet|csv)\s+(?:list|file|sheet)\s+of\b)/gi, '$1make an '],
  [/\b(?:check|catch|get)\s+(?:(?:in|back|up)\s+)?with\s+(?=(?:the|all|every|each|everyone|everybody|them|those|any)\b)/gi, 'write to '],
  [/[,;]?\s*(?:and\s+)?wait\s+for\s+(?:their|an|the|a)\s+(?:answers?|repl(?:y|ies)|responses?)\b/gi, ''],
];
export const plainly = (text: string): string =>
  PLAINLY.reduce((x, [a, b]) => x.replace(a, b), text)
    .replace(/\s+/g, ' ')
    .trim();

/** Words a thing to do begins with. */
const VERB =
  '(?:e-?mail|mail|message|write|send|remind|thank|ask|tell|let|notify|inform|invite|chase|nudge|congratulate|welcome|warn|alert|ping|text|make|create|build|prepare|draft|compose|design|put|give|export|save|download|add|sum|total|count|compare|work\\s+out|calculate|show|draw|chart|plot|clean|tidy|fix|remove|delete|take|sort|order|re-?order|rank|keep|filter|leave|find|get|pull|look\\s+up|check|call|phone|ring|contact|follow\\s+up|report|include|apologi[sz]e|wish|offer|buy|request|book|list|say|copy|post|print|file|hand|share|forward|mark|move|update|set|split|group|track|watch|do|repeat|start|stop|turn|see|hold|bring|collect|gather)';
const SUBJECT =
  "(?:(?:please|also|finally|lastly|then|next|first|firstly|second|secondly|third|thirdly|and|xo|just|now|again|you|can\\s+you|could\\s+you|i\\s+want\\s+(?:you\\s+)?to|i(?:'d|\\s+would)\\s+like\\s+(?:you\\s+)?to|make\\s+sure\\s+(?:to|you))[\\s,]+)*";
/** When and for whom, said before the thing to do. */
const LEADS: readonly RegExp[] = [
  new RegExp(
    `^(?:on|by|this|next|come)\\s+(?:next\\s+|this\\s+)?${DAYNAME}\\b(?:\\s+(?:morning|afternoon|evening))?(?:\\s+at\\s+[\\d:.]+\\s*(?:am|pm)?)?`,
    'i',
  ),
  new RegExp(
    `^(?:every|each|once\\s+an?)\\s+(?:${DAYNAME}|(?:working\\s+|week\\s?)?day|morning|evening|week|month|quarter|hour)s?\\b(?:\\s+(?:morning|evening))?(?:\\s+at\\s+[\\d:.]+\\s*(?:am|pm)?)?`,
    'i',
  ),
  /^(?:on|at|by)\s+the\s+(?:first|1st|start|beginning|last)\s+(?:day\s+)?of\s+(?:every|each|the)\s+month\b/i,
  /^(?:on|by)\s+the\s+\d{1,2}(?:st|nd|rd|th)(?:\s+(?:of\s+)?(?:every|each|the)\s+month)?\b/i,
  new RegExp(
    `^(?:on\\s+)?(?:${MANY}\\s+${UNIT}s?|the\\s+(?:day|week|evening|night|morning|month))\\s+(?:before|after)(?=\\s*,|\\s+${VERB}\\b)`,
    'i',
  ),
  /^at\s+the\s+end\s+of\s+(?:the|every|each|this)\s+(?:month|week|day)\b/i,
  /^(?:daily|weekly|monthly|tomorrow|today|next\s+week|next\s+month|the\s+next\s+day|the\s+following\s+(?:day|week|month)|now)\b/i,
  new RegExp(`^(?:after|in|within|for)\\s+(?:about\\s+|another\\s+)?${MANY}\\s+${UNIT}s?\\b(?:\\s+(?:later|or\\s+so))?`, 'i'),
  new RegExp(`^(?:wait|give\\s+(?:it|them))\\s+(?:about\\s+|another\\s+)?${MANY}\\s+${UNIT}s?\\b`, 'i'),
  new RegExp(`^${MANY}\\s+${UNIT}s?\\s+(?:later|afterwards|after\\s+(?:that|this))\\b`, 'i'),
  new RegExp(
    `^(?:${MANY}\\s+${UNIT}s?|the\\s+(?:day|week|evening|night|morning|month))\\s+(?:before|after)\\s+(?!${VERB}\\b)[^,]{3,60}?(?=,|(?<!\\b(?:they|it|we|he|she|you|who))\\s+${VERB}\\b|$)`,
    'i',
  ),
  new RegExp(`^(?:if|when(?:ever)?|once|as\\s+soon\\s+as|unless|until|till|while|where|in\\s+case|should)\\b[^,;]{2,120}?(?=,|;|:|$)`, 'i'),
  new RegExp(
    `^(?:if|when(?:ever)?|once|as\\s+soon\\s+as)\\s+.{2,90}?(?=\\s+(?:then\\s+)?${VERB}\\s+(?:to\\s+)?(?:me|us|them|it|him|her|the|a|an|everyone|each|those)\\b)`,
    'i',
  ),
  /^(?:for|with)\s+[^,;:]{3,90}?(?=,|;|:)/i,
  /^(?:right\s+)?(?:before|after)\s+(?:every|each|the|any|a|an)\s+[^,;:]{3,60}?(?=,|;|:)/i,
  /^(?:after\s+(?:that|this)|afterwards|later(?:\s+on)?|at\s+the\s+end|in\s+the\s+end|when\s+(?:it(?:'s|\s+is)|that(?:'s|\s+is)|you(?:'re|\s+are))\s+done|meanwhile|in\s+the\s+meantime|at\s+the\s+same\s+time)\b/i,
];
interface Part {
  /** What was said of when and for whom, in the order it was said. */
  readonly leads: readonly string[];
  readonly body: string;
}
const JOIN =
  /^(?:\s*[;\n]\s*|\s*[.!?]+\s+|\s*(?:→|->|=>)\s*|\s*,?\s*(?:and\s+)?(?:then|afterwards|after\s+that|next|finally|also)\b\s*,?\s*(?:and\s+)?|\s*,\s*(?:(?:and|but|or)\b)?\s*|\s+(?:and|but|plus|&)\s+)/i;
const START = new RegExp(`^${SUBJECT}${VERB}\\b`, 'i');
/** A word that begins a thing to do and is a thing itself: "sales by shop and total", "name and list price". */
const THING =
  /^(?:list|order|total|count|post|report|show|call|book|text|chart|file|mail|copy|share|set|group|rank|check|print|sum|offer|request|ring|watch|mark|move|plot|alert)\b(?!\s+(?:if|whether|both|some|their|to|me|us|them|it|him|her|the|a|an|all|each|every|everyone|everybody|any|our|my|their|those|these|this|that|whatever|what|who|how|up|by|more|to|back|out|down|whoever|down)\b)/i;

/** The leads at the beginning of a piece, and what is left of it. */
function leadsOf(text: string): { readonly leads: string[]; readonly rest: string } {
  const leads: string[] = [];
  let rest = text;
  for (let i = 0; i < 5; i++) {
    rest = rest.replace(/^(?:[\s,:;]+|(?:and|then|so|but)\s+)+/i, '');
    const all = LEADS.map((r) => r.exec(rest)).filter((x): x is RegExpExecArray => x !== null && x[0].trim() !== '');
    // "once they have paid thank them, and tell me": the shortest that leaves something to do
    const m = /^(?:if|when|once|as\s+soon)/i.test(rest)
      ? [...all].sort((a, b) => Number(a[0].length === rest.length) - Number(b[0].length === rest.length) || a[0].length - b[0].length)[0]
      : all[0];
    if (m === undefined) break;
    // "if" and "when" with nothing to do after them belong to what came before
    leads.push(m[0].trim());
    rest = rest.slice(m[0].length);
  }
  return { leads, rest: rest.replace(/^(?:[\s,:;]+|(?:and|then|so)\s+)+/i, '') };
}
/** "… and to the monthly ones about the offer", "another one in five days": the same thing done again, without its verb. */
const TO_OTHERS =
  /^(?:to\s+(?:the|all|those|every\w*|any\w*|whoever)\b.{3,}?\b(?:about|that|to\s+say|saying|asking)\b|(?:the|all|those|everyone|everybody)\s+(?:[\p{L}\d-]+\s+){0,4}?(?:ones?|rest|others?|else|[\p{L}]+s)\s+(?:about|that)\b)/iu;
const ANOTHER =
  /^(?:again(?=\s+(?:the|an?|on|in|after|\d|one|two|three)\b)|another|one\s+more|an?\s+(?:second|third|last|final|further))\s+(?:one|reminder|e-?mail|message|letter|note|time)?\b/i;
/** "a reminder in a week", "a call from Theo", "a short note about them": the thing alone, where the doing was said before. */
const THING_ALONE =
  /^an?\s+(?:short\s+|quick\s+|friendly\s+|polite\s+|final\s+|last\s+|nice\s+)?(?:(reminder|chaser|nudge)|(e-?mail|message)|(call|phone\s+call|ring)|(thank[- ]you|thanks)|(welcome)|((?:note|summary|report|post|poster|press\s+release|letter|sign|notice|announcement|caption)\b(?=\s+(?:about|for|on|of|to|saying)\b))|((?:spreadsheet|excel|table|csv)\b))\b/i;
const alone = (body: string): string => {
  const m = THING_ALONE.exec(body);
  if (m === null) return body;
  const rest = body.slice(m[0].length);
  return m[1] !== undefined
    ? `remind them${rest}`
    : m[2] !== undefined
      ? `email them${rest}`
      : m[3] !== undefined
        ? /^\s+from\s+\p{Lu}/u.test(rest)
          ? `tell ${/^\s+from\s+(\p{Lu}[\p{L}'-]+)/u.exec(rest)![1]!} to call them${rest.replace(/^\s+from\s+\S+/, '')}`
          : `call them${rest}`
        : m[4] !== undefined
          ? `thank them${rest}`
          : m[5] !== undefined
            ? `welcome them${rest}`
            : m[6] !== undefined
              ? `write ${body}`
              : `make ${body}`;
};
/** "Tenants with no certificate get an email today, a reminder …"; "the no shows from last month: email them …". */
const GETS = new RegExp(`^(?!${VERB}\\b)(.{3,90}?)\\s+(?:should\\s+|must\\s+|will\\s+)?(?:gets?|receives?|needs?|have)\\s+(?=an?\\s)`, 'i');
const TOPIC = /^([^,;:.!?]{3,110}):\s+(?=\S)/;
const begins = (s: string): boolean => {
  const { rest } = leadsOf(s);
  if (TO_OTHERS.test(rest) || ANOTHER.test(rest) || THING_ALONE.test(rest)) return true;
  const t = rest.replace(new RegExp(`^${SUBJECT}`, 'i'), '');
  // "with name, email and phone number"
  if (/^(?:phone|e-?mail|mobile)\b\s*(?:numbers?\b|address(?:es)?\b|$|,|and\s+(?:phone|name|e-?mail|address|mobile)\b)/i.test(t))
    return false;
  return START.test(rest) && !THING.test(t);
};
/** The request in parts, each a thing to do. */
export function partsOf(text: string): Part[] {
  const out: Part[] = [];
  let { leads, rest } = leadsOf(text);
  let from = 0;
  const topic = TOPIC.exec(rest);
  const gets = topic === null ? GETS.exec(rest) : null;
  if (topic !== null && begins(rest.slice(topic[0].length))) {
    out.push({
      leads: leads.filter((x) => /^(?:every|each|on|at|daily|weekly|monthly)\b/i.test(x)),
      body: START.test(topic[1]!) ? topic[1]! : `take ${topic[1]!}`,
    });
    ({ leads, rest } = leadsOf(rest.slice(topic[0].length)));
  } else if (gets !== null && THING_ALONE.test(rest.slice(gets[0].length))) {
    out.push({ leads: [], body: `take ${gets[1]!}` });
    rest = rest.slice(gets[0].length);
  }
  const push = (body: string) => {
    const b = body.trim().replace(/[\s,;.]+$/, '');
    if (b !== '' || leads.length > 0) out.push({ leads, body: b });
  };
  for (let i = 1; i < rest.length; i++) {
    // inside quotation marks nothing begins
    const q = (rest.slice(from, i).match(/["“”]/g) ?? []).length;
    if (q % 2 === 1) continue;
    const m = JOIN.exec(rest.slice(i));
    if (m === null || (/^\s*$/.test(m[0]) && m[0] !== '')) continue;
    const next = rest.slice(i + m[0].length);
    if (!begins(next)) continue;
    push(rest.slice(from, i));
    const n = leadsOf(next);
    leads = n.leads;
    rest = n.rest;
    from = 0;
    i = 0;
  }
  push(rest.slice(from));
  return out
    .map((p) => {
      const body = ANOTHER.test(p.body) ? p.body : p.body.replace(new RegExp(`^${SUBJECT}`, 'i'), '');
      return {
        leads: p.leads,
        body: TO_OTHERS.test(body)
          ? `write to ${body.replace(/^to\s+/i, '')}`
          : ANOTHER.test(body)
            ? `remind them again ${body.replace(ANOTHER, '')}`.trim()
            : alone(body),
      };
    })
    .filter((p) => p.body !== '' || p.leads.length > 0);
}

// ---- when -------------------------------------------------------------------------------------------------------------------------------

/** Said inside a part and not before it: "remind them after a week", "email them on Friday", "until they have paid". */
const INSIDE: readonly RegExp[] = [
  new RegExp(`\\b(?:every|each)\\s+(?:${MANY}\\s+${UNIT}s|${DAYNAME}|(?:working\\s+)?day|week|month|morning)\\b`, 'i'),
  new RegExp(`\\b(?:on|by|this|next)\\s+(?:next\\s+|this\\s+)?${DAYNAME}\\b(?:\\s+(?:morning|afternoon|evening))?`, 'i'),
  new RegExp(`\\b(?:after|in|within)\\s+(?:about\\s+|another\\s+)?${MANY}\\s+${UNIT}s?\\b(?:\\s+later)?`, 'i'),
  new RegExp(`\\b${MANY}\\s+${UNIT}s?\\s+later\\b`, 'i'),
  /\b(?:on|by)\s+the\s+\d{1,2}(?:st|nd|rd|th)(?:\s+(?:of\s+)?(?:every|each|the)\s+month)?\b/i,
  new RegExp(
    `\\b(?:again\\s+)?(?:${MANY}\\s+${UNIT}s?|the\\s+(?:day|week|evening|night|morning|month))\\s+(?:before|after)\\s+(?!(?:who|what|how|if)\\b)[^,]{2,50}?(?=\\s+(?:asking|to\\s+say|to\\s+ask|saying|that|about|and)\\b|$)`,
    'i',
  ),
  new RegExp(
    `\\b(?:${MANY}\\s+${UNIT}s?|the\\s+(?:day|week|evening|night|morning|month))\\s+(?:before|after)(?=\\s+(?:who|what|how|if)\\b|\\s*$)`,
    'i',
  ),
  /\b(?:on\s+)?the\s+(?:same\s+)?day\s+(?:that\s+)?(?:they|it|he|she|the\s+\p{L}+)\s+[^,]{2,40}$/iu,
  /\b(?:until|till|unless)\s+(?:they|it|he|she|everyone|everybody|all|the|each|we|there)\b[^,;]{2,60}$/i,
  /\b(?:if|when(?:ever)?|once|as\s+soon\s+as)\s+(?:they|it|he|she|that|the\s+\p{L}+|somebody|someone|anyone|one|any)(?:'s|'ve|\s+(?:is|are|has|have|does|do|do\s+not|don't|doesn't|hasn't|haven't|still|\p{L}+s?))\b[^,;]{0,60}$/iu,
  /\b(?:the\s+next\s+day|the\s+following\s+day|the\s+day\s+after)$/i,
  /\b(?:daily|weekly|monthly)\b(?=\s*$|\s+(?:until|till|unless)\b)/i,
  /\b(?:tomorrow|next\s+week|next\s+month|at\s+the\s+end\s+of\s+(?:the\s+|this\s+)?(?:month|week)|when\s+(?:it(?:'s|\s+is)|you(?:'re|\s+are))\s+done|when\s+that(?:'s|\s+is)\s+done)\b/i,
];
interface Told {
  readonly when?: StopWhen;
  readonly every?: Schedule;
  /** Again and again, and how often. */
  readonly again?: number;
  readonly open?: readonly Cond[];
  readonly who?: Who;
  readonly only?: readonly Cond[];
  /** What was said of the row, as it was said: "when a class is full". */
  readonly is?: readonly Cond[];
  /** "until they have", "when it is back": the same thing the line is for, without its words. */
  readonly same?: true;
  readonly words?: string;
  /** Until they have answered, or once they have. */
  readonly answer?: true;
  /** Such a day of the month. */
  readonly dom?: number;
  /** So many days before or after the day the line goes by, which was said before. */
  readonly rel?: number;
  /** Something nobody can hold against the list. */
  readonly lost?: string;
}
const lower = (s: string) => s.toLowerCase();
const dayBy = (words: string, facts: readonly ColumnFact[]): ColumnFact | undefined => {
  const days = facts.filter(isDate);
  const said = stemsOf(words);
  const hits = (f: ColumnFact) =>
    stemsOf(f.header).filter(
      (h) => h.length > 2 && said.some((w) => w === h || (w.length > 3 && (h.startsWith(w) || (h.length > 3 && w.startsWith(h))))),
    ).length;
  const best = [...days].sort((a, b) => hits(b) - hits(a))[0];
  if (best !== undefined && hits(best) > 0) return best;
  return /\b(?:due|deadline|ends?|expir\w*|run\s+out|up)\b/i.test(words)
    ? days.find((f) => /due|end|expir|until|renew|deadline|by/i.test(f.header))
    : undefined;
};
const ANSWER =
  /\b(?:repl(?:y|ies|ied)|answer(?:s|ed)?|respond(?:s|ed)?|(?:hear|heard)\s+(?:back|from)|(?:get|got|come|came)\s+back\s+to|write\s+back|written\s+back)\b/i;
const NOT = /\b(?:not|n't|never|nobody|no\s+one|hasn't|haven't|don't|doesn't|didn't|isn't|aren't|still)\b|n't\b/i;
/** One thing said of when, held against the list. */
function toldIn(said: string, d: Dataset | undefined, today: string, timezone: string): Told {
  const t = lower(said).replace(/\s+/g, ' ').trim();
  const facts = d === undefined ? [] : columnFacts(d);
  let m: RegExpExecArray | null;
  if (/^(?:now|today|then|after (?:that|this)|afterwards|later(?: on)?|meanwhile|in the meantime|at the same time)$/.test(t))
    return { when: { kind: 'then' } };
  // "three days before the 14th of March"
  const cal = new RegExp(
    `^(?:(?:(${MANY}) (${UNIT})s?|the (day)) (before|after) |on )?(?:the )?(?:(\\d{1,2})(?:st|nd|rd|th)?(?: of)? (${MONTH})[a-z]*|(${MONTH})[a-z]* (\\d{1,2})(?:st|nd|rd|th)?)(?: \\d{4})?$`,
  ).exec(t);
  if (cal !== null) {
    const [no, mo] = [Number(cal[5] ?? cal[8]), MONTHS.indexOf((cal[6] ?? cal[7])!)];
    const y = Number(today.slice(0, 4));
    const on = (k: number) => new Date(Date.UTC(k, mo, no)).toISOString().slice(0, 10);
    const by = cal[4] === undefined ? 0 : (cal[3] !== undefined ? 1 : daysOf(cal[1]!, cal[2]!)) * (cal[4] === 'before' ? -1 : 1);
    if (no >= 1 && no <= 31) {
      const at = new Date(Date.parse(`${on(y) < today ? on(y + 1) : on(y)}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
      return { when: { kind: 'date', day: at } };
    }
  }
  if (/^(?:tomorrow|the next day|the following day)$/.test(t)) return { when: { kind: 'after', days: 1 } };
  if (/^(?:next week|the following week)$/.test(t)) return { when: { kind: 'after', days: 7 } };
  if (/^(?:next month|the following month)$/.test(t)) return { when: { kind: 'after', days: 30 } };
  if (/^(?:at the end|in the end|when (?:it|that|you)(?:'s|'re| is| are) done)$/.test(t)) return { when: { kind: 'then' } };
  if (/^(?:on|at|by) the last day of (?:every|each|the) month/.test(t)) return { every: { every: 'month', day: 28, timezone } };
  if (/^(?:on|at) the (?:first|1st|start|beginning) (?:day )?of (?:every|each|the) month/.test(t))
    return { every: { every: 'month', day: 1, timezone } };
  m = /^at the end of (the|every|each|this) (month|week|day)/.exec(t);
  if (m !== null) {
    if (m[1] === 'every' || m[1] === 'each')
      return {
        every:
          m[2] === 'month'
            ? { every: 'month', day: 28, timezone }
            : m[2] === 'week'
              ? { every: 'week', weekday: 5, timezone }
              : { every: 'day', at: '17:00', timezone },
      };
    if (m[2] === 'week') return { when: { kind: 'on', weekday: 5 } };
    if (m[2] === 'month') {
      const x = new Date(`${today}T00:00:00Z`);
      return { when: { kind: 'date', day: new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).toISOString().slice(0, 10) } };
    }
  }
  m = new RegExp(`^(?:every|each) (${MANY}) (${UNIT})s?`).exec(t);
  if (m !== null) return { again: daysOf(m[1]!, m[2]!) };
  if (/^(?:every|each|once an?|daily|weekly|monthly)\b/.test(t)) {
    const s = scheduleIn(t.replace(/^once an? /, 'every '), timezone);
    if (s !== undefined) return { every: s, again: { hour: 1, day: 1, week: 7, month: 30 }[s.every] };
  }
  m = new RegExp(`^(?:on|by|this|next|come) (?:next |this )?(${DAYNAME})`).exec(t);
  if (m !== null) return { when: { kind: 'on', weekday: DAYS.indexOf(m[1]!) } };
  m = /^(?:on|by) the (\d{1,2})(?:st|nd|rd|th)/.exec(t);
  if (m !== null) return { dom: Math.min(28, Math.max(1, Number(m[1]))) };
  const span = (many: string | undefined, unit: string | undefined, one: string | undefined) =>
    one !== undefined ? (one === 'week' ? 7 : one === 'month' ? 30 : 1) : daysOf(many!, unit!);
  m = new RegExp(`^(?:again |on )?(?:(${MANY}) (${UNIT})s?|the (day|week|month|evening|night|morning)) (before|after)$`).exec(t);
  if (m !== null) return { rel: span(m[1], m[2], m[3]) * (m[4] === 'before' ? -1 : 1) };
  // "a week before they renew", "the day after the class"
  m = new RegExp(`^(?:again )?(?:(${MANY}) (${UNIT})s?|the (day|week|month|evening|night|morning)) (before|after) (.+)$`).exec(t);
  if (m !== null) {
    const k = span(m[1], m[2], m[3]);
    const f = dayBy(m[5]!, facts);
    if (f !== undefined) return { when: { kind: 'day', column: f.header, days: m[4] === 'before' ? -k : k } };
    if (m[4] === 'after' && /^(?:that|this|the (?:first|last|e-?mail|reminder|message|letter)|it|we)\b/.test(m[5]!))
      return { when: { kind: 'after', days: k } };
    return { lost: said, when: { kind: 'asked', words: said } };
  }
  m = new RegExp(`^(?:right )?(before|after) (?!(?:about |another )?${MANY} ${UNIT})(?:every|each|the|any|a|an) (.+)$`).exec(t);
  if (m !== null) {
    const f = dayBy(m[2]!, facts);
    if (f === undefined) return { lost: said, when: { kind: 'asked', words: said } };
    const which = conditionsIn(m[2]!, d!, today).where.filter((y) => !y.test.startsWith('date_'));
    return { when: { kind: 'day', column: f.header, days: m[1] === 'before' ? -1 : 1 }, ...(which.length > 0 ? { only: which } : {}) };
  }
  m = /^(?:on )?the (?:same )?day (?:that )?(?:they|it|he|she|the \S+) (.+)$/.exec(t);
  if (m !== null) {
    const f = dayBy(m[1]!, facts);
    return f !== undefined ? { when: { kind: 'day', column: f.header, days: 0 } } : { lost: said };
  }
  m =
    new RegExp(`^(?:after|in|within|for|wait|give (?:it|them)) (?:about |another )?(${MANY}) (${UNIT})s?`).exec(t) ??
    new RegExp(`^(${MANY}) (${UNIT})s? (?:later|after)`).exec(t);
  if (m !== null) return { when: { kind: 'after', days: daysOf(m[1]!, m[2]!) } };
  // "unless the gallery hasn't been sent": for those only where it has
  m = /^unless (.+)$/.exec(t);
  if (m !== null && d !== undefined && NOT.test(m[1]!)) {
    const has = conditionsIn(m[1]!, d, today)
      .where.map((y) => opposite(y, d))
      .filter((y): y is Cond => y !== undefined);
    return has.length > 0 ? { only: has.slice(0, 1) } : { lost: said };
  }
  m = /^(until|till|unless|if|when(?:ever)?|once|as soon as|while|where|in case|should|for) (.+)$/.exec(t);
  if (m !== null && d !== undefined) {
    const word = m[1]!;
    const x = m[2]!;
    const far =
      new RegExp(`\\b(?:within|in|after|for) (${MANY}) (${UNIT})s?\\b`).exec(x) ?? new RegExp(`\\b(${MANY}) (${UNIT})s? later\\b`).exec(x);
    const when: StopWhen | undefined = far !== null ? { kind: 'after', days: daysOf(far[1]!, far[2]!) } : undefined;
    const core = (far !== null ? x.replace(far[0], ' ') : x).replace(
      /\b(?:of|from|after|since) (?:the|that|our|this) (?:\w+ )?(?:reminder|e-?mail|message|letter|note)\b/g,
      ' ',
    );
    const c = conditionsIn(core, d, today).where.filter((y) => !y.test.startsWith('date_'));
    if (ANSWER.test(core) && c.length === 0) {
      const open = NOT.test(core) || /^(?:until|till|unless)$/.test(word);
      return { answer: true, who: open ? 'open' : 'done', ...(when !== undefined ? { when } : open ? {} : { when: { kind: 'done' } }) };
    }
    // "until they have", "if they still haven't", "when it is back above the level"
    if (
      /^(?:when(?:ever)?|once|as soon as)$/.test(word) &&
      /^(?:it|that|this)(?:'s| is| opens?| starts?)(?: (?:open|over|finished|safe|on|off|running|working|clear))?(?: again)?$/.test(
        core.trim(),
      ) &&
      !facts.some((f) => (f.values ?? []).some((v) => stemsOf(v).some((w) => stemsOf(core).includes(w) && !GLUE.has(w))))
    )
      return { lost: said, when: { kind: 'asked', words: said } };
    const bare_ =
      /^(?:they|it|he|she|we|everyone|everybody|all|all of them)(?:'ve|'s|'re| all)?(?: (?:still|all))? ?(?:have|has|do|does|did|are|is|haven't|hasn't|don't|doesn't|have not|has not|do not|does not|aren't|isn't)?(?: (?:not|yet|done|done so|so|it|one|them|still|all|cleared|settled|sorted|sorted out|given|sent|received|returned|complete|completed|in|back|arrived|here|arrives|comes|comes in|turns up))*$/.test(
        core.trim(),
      ) ||
      /^(?:paid|done|settled|cleared|returned|signed|confirmed|sent|received|in|back|complete[d]?)$/.test(core.trim()) ||
      /\bback (?:up|above|over|in|to)\b/.test(core);
    if (bare_ && c.length === 0) {
      if (NOT.test(core)) return { who: 'open', same: true, words: said, ...(when !== undefined ? { when } : {}) };
      return /^(?:until|till|unless)$/.test(word)
        ? { who: 'open', same: true, words: said }
        : { who: 'done', same: true, words: said, when: when ?? { kind: 'done' } };
    }
    const whole = conditionsIn(core, d, today).where;
    if (word === 'for') return whole.length > 0 ? { only: whole } : /\b(?:rest|others?)\b/.test(x) ? { who: 'open' } : { lost: said };
    if (word === 'until' || word === 'till' || word === 'unless') {
      const open = openFrom(core, d, today);
      return open !== undefined ? { open, who: 'open', ...(when !== undefined ? { when } : {}) } : { lost: said, who: 'open' };
    }
    if (NOT.test(core)) {
      // "if they still haven't", "if they haven't paid after a week"
      const open = c.length > 0 ? c.slice(0, 1) : undefined;
      if (open === undefined) return { lost: said, who: 'open', when: when ?? { kind: 'asked', words: said } };
      return { who: 'open', ...(open !== undefined ? { open } : {}), ...(when !== undefined ? { when } : {}) };
    }
    const open = openFrom(core, d, today);
    if (open !== undefined) return { who: 'done', when: when ?? { kind: 'done' }, open, ...(c.length > 0 ? { is: c } : {}) };
    // "when they enrol": the day of it is in their row
    const then = /^(?:when(?:ever)?|once|as soon as)$/.test(word) && core.trim().split(' ').length <= 4 ? dayBy(core, facts) : undefined;
    if (then !== undefined) return { when: { kind: 'day', column: then.header, days: 0 } };
    return { lost: said, when: { kind: 'asked', words: said } };
  }
  return m !== null || t !== '' ? { lost: said } : {};
}

// ---- what -------------------------------------------------------------------------------------------------------------------------------

const ME = '(?:me|us|myself)';
const TEAM = '(?:the\\s+team|everyone\\s+here|everybody\\s+here|the\\s+office|the\\s+staff|all\\s+of\\s+us|my\\s+team|our\\s+team)';
const IT =
  '(?:it|them|that|this|those|these|both|everything|the\\s+(?:list|file|sheet|spreadsheet|result|results|total|totals|summary|note|page|table|excel|figures?|numbers?|chart|picture|report|post|sign)s?|a\\s+copy)';
const PIECE =
  '(?:note|post|press\\s+release|poster|flyer|leaflet|sign|notice|letter|report|summary|agenda|announcement|newsletter|article|blog|caption|advert|page|message|proposal|quote|checklist|instructions?|guide|invitation|description|update|text|e-?mail|(?:job\\s+)?ad|(?:two|three|a\\s+few|some)\\s+(?:lines|words|sentences|paragraphs))';
const PAGE = new RegExp(
  `^(?:write|draft|compose|prepare|make|create|design|do|post|put\\s+together)\\s+(?:me\\s+|us\\s+)?(?:up\\s+)?(?:an?|the|some|our|one)?\\s*(?:(?!to\\b|them\\b|everyone\\b|each\\b)[\\p{L}-]+\\s+){0,3}?${PIECE}\\b`,
  'iu',
);
const FILE = /\b(?:list|spreadsheet|excel|csv|sheet|table|xlsx?|(?:an?|one)\s+file)\b/i;
const TO_CALL = /\b(?:to|for\s+me\s+to|i\s+can|we\s+can)\s+(?:call|phone|ring)\b|\bcall\s+(?:list|sheet)\b/i;
const NAMED =
  /^(?:tell|e-?mail|let|notify|inform|ping|message|send|give|warn|alert|remind|show)\s+(?!\p{Lu}[\p{L}-]+['’]s\b)(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)?)\b/u;
const TO_NAMED = /\b(?:to|for|with)\s+(\p{Lu}[\p{L}'-]+(?:\s+\p{Lu}[\p{L}'-]+)?)(?=\s*$|\s+(?:to|for|as|so|and)\b)/u;

/** The people it names, held against who is here. */
function peopleIn(body: string, ws: PlanWorkspace): { readonly to: string[]; readonly unknown: string[]; readonly said: boolean } {
  const all = ws.members ?? [];
  const me = all.find((m) => m.me === true)?.id;
  const to = new Set<string>();
  const unknown: string[] = [];
  let said = false;
  if (new RegExp(`\\b${ME}\\b`, 'i').test(body) && me !== undefined) {
    to.add(me);
    said = true;
  }
  if (new RegExp(TEAM, 'i').test(body)) {
    for (const m of all) to.add(m.id);
    said = true;
  }
  for (const m of all) {
    const one = m.name?.split(/\s+/)[0];
    if (
      one !== undefined &&
      one.length > 1 &&
      new RegExp(
        `\\b(?:to|and|with|for)\\s+(?:[\\p{Lu}][\\p{L}'-]+(?:\\s+and\\s+|,\\s*))?${one.replace(/[^\p{L}\p{N}]/gu, '\\$&')}\\b`,
        'u',
      ).test(body)
    ) {
      to.add(m.id);
      said = true;
    }
  }
  const name = NAMED.exec(body)?.[1] ?? TO_NAMED.exec(body)?.[1];
  if (name !== undefined && !/^(?:Excel|CSV|XO|Me|Us|The)$/.test(name) && !new RegExp(`^${DAYNAME}$`, 'i').test(name)) {
    const hit = all.find((m) => m.name !== undefined && (lower(m.name) === lower(name) || lower(m.name).split(/\s+/)[0] === lower(name)));
    if (hit !== undefined) to.add(hit.id);
    else unknown.push(name);
    said = true;
  }
  return { to: [...to], unknown, said };
}
type Doing =
  | {
      readonly is: Does;
      readonly rows?: string;
      readonly more?: Does;
      readonly unknown?: readonly string[];
      /** What was made before is what they get. */ readonly it?: true;
    }
  | { readonly is: 'base'; readonly rows: string; readonly sort?: string; /** Those are left out. */ readonly less?: true }
  | { readonly is: 'count'; readonly rows: string }
  | { readonly is: 'lost' };
const letterOf = (body: string): LetterKind =>
  /^(?:thank|(?:send|write|give|e-?mail)\s+.{0,60}\bthank[- ]?you\b)/i.test(body)
    ? 'thank'
    : /\bapolog(?:y|ise|ize|ies)\b|\bsorry\b/i.test(body)
      ? 'sorry'
      : /^(?:welcome|send\s+(?:a\s+|them\s+a\s+)?welcome)/i.test(body)
        ? 'welcome'
        : /\b(?:remind(?:er)?s?|chase|nudge|follow\s+up)\b/i.test(body)
          ? 'remind'
          : 'first';
const ROWS_AFTER = '(?:them|they|it|those|these|each|everyone|everybody|every|all|any(?:one|body)?|the|our|my|whoever|people)';

/** What is to be said to them; also "tell the parking people the gate opens at 7", with no "that". */
const sayTo = (body: string): { readonly say: string; readonly from: number } | undefined => {
  // "tell the piano students that Friday's lessons move": all that comes after "that"
  const that =
    /^(?:tell|remind|let|inform|warn|e-?mail|write|notify)\b.+?\sthat\s+(?!(?:is|are|was|were|has|have|had|did|do|does|will|can|need|needs|owe|owes)\b)(.{3,})$/i.exec(
      body,
    );
  if (that !== null) return { say: that[1]!.slice(0, 600), from: body.length - that[1]!.length };
  const offer = /^offer\s+them\s+(.+)$/i.exec(body);
  if (offer !== null) return { say: `We would like to offer you ${offer[1]!}`, from: 10 };
  const own = sayIn(body);
  // "email them to offer another date": we offer it, they do not
  const asked =
    own !== undefined
      ? null
      : (/^ask\s+.+?\s+((?:what|who|how|when|where)(?:'s|'re)\s+.+)$/i.exec(body) ??
        /^ask\s+.+?\s+for\s+((?:an?\s+|the\s+|their\s+|some\s+)?\p{L}[\p{L}\s-]{2,60})$/iu.exec(body));
  if (asked !== null)
    return {
      say: /^(?:what|who|how|when|where)/i.test(asked[1]!) ? `Please let us know ${asked[1]!}` : `Could you send us ${asked[1]!}`,
      from: body.length - asked[1]!.length,
    };
  if (own !== undefined) return { ...own, say: own.say.replace(/^Please\s+offer\s+(?:them\s+|you\s+)?/i, 'We would like to offer you ') };
  const m =
    /^(?:tell|let|remind|inform|warn)\s+(?:the|all(?:\s+the)?|every|our|my)\s+(?:[\p{L}\d-]+\s+){0,4}?(?:people|ones|folks|customers|clients|members|parents|students)\s+(?:know\s+)?((?:[\p{L}'-]+\s+){1,4}?(?:is|are|will|has|have|starts?|opens?|closes?|moves?)\s+.+)$/iu.exec(
      body,
    ) ??
    /^(?:tell|let|remind|inform|warn)\s+(?:the|all(?:\s+the)?|every|our|my)\s+(?:[\p{L}\d-]+\s+){0,4}?(?:people|ones|folks|[\p{L}-]+)\s+(?:know\s+)?((?:the|we|our|it|they|there|this)(?:'(?:re|s|ll|ve))?\s+.+)$/iu.exec(
      body,
    ) ??
    /^(?:tell|let|remind|inform|warn)\s+(?:the|all(?:\s+the)?|every|our|my)\s+(?:[\p{L}\d-]+\s+){0,4}?(?:people|ones|folks|[\p{L}-]+s)\s+(?:know\s+)?([\p{L}-]+\s+(?:is|are|will|has|have|starts?|opens?|closes?)\s+.+)$/iu.exec(
      body,
    );
  // "tell everyone the slipway is closed next week"
  const all =
    m ??
    /^(?:tell|let|remind|inform|warn)\s+(?:everyone|everybody|them(?:\s+all)?|(?:all|each)\s+of\s+them)\s+(?:know\s+)?(?:that\s+(?=(?:the|we|our|it|there|this)\b))?((?!(?:who|that|whose|whom|with|about|to|in|on|from|again|when|if|before|after)\b)[\p{L}'-]+\s+(?:[\p{L}'-]+\s+){0,3}?(?:is|are|will|has|have|starts?|opens?|closes?|moves?|changes?)\s+.+)$/iu.exec(
      body,
    );
  return all === null || all[1]!.split(/\s+/).length < 2 ? undefined : { say: all[1]!.slice(0, 600), from: body.length - all[1]!.length };
};
function doingIn(raw: string, ws: PlanWorkspace, before: readonly Does[], person?: string): Doing {
  const body = raw.trim();
  const p0 = peopleIn(body, ws);
  // "remind her to call them"
  const p =
    person !== undefined && !p0.said && /^(?:tell|remind|let|ask|send|give|show|e-?mail|ping)\s+(?:her|him)\b/i.test(body)
      ? { to: [person], unknown: [], said: true }
      : p0;
  const it = new RegExp(`^(?:send|e-?mail|forward|give|show|mail|share|get|copy|hand)\\s+(?:me\\s+|us\\s+)?${IT}\\b`, 'i').test(body);
  const mail = /^(?:e-?mail|mail|send)\b/i.test(body);
  const tell = (extra: { readonly note?: string } = {}): Does => ({
    do: 'tell',
    to: p.to,
    ...(mail ? { mail: true as const } : {}),
    ...extra,
  });
  const unknown = p.unknown.length > 0 ? { unknown: p.unknown } : {};

  if (new RegExp(`^(?:export|download|save|print)\\s+(?:${IT}|them\\s+all)\\b(?!\\s+of\\b)`, 'i').test(body)) return { is: { do: 'file' } };
  // a list of the business is read, never written to
  if (
    /^(?:mark|move|update|change|set|delete|cross|tick)\b/i.test(body) ||
    /^(?:take|remove|cross)\s+(?:it|them|him|her)\s+off\b/i.test(body)
  )
    return { is: 'lost' };
  if (/^how\s+(?:many|much)\b|^(?:what|which)\b.*\b(?:total|average|most|least|best|worst|busiest|sum)\b/i.test(body))
    return { is: { do: 'figure', ask: body } };
  // "keep count of how many pay", "track who comes"
  if (/^(?:keep|make)\s+(?:a\s+)?(?:count|track|tally|score|note)\b|^track\b|^count\s+(?:how\s+many|who)\b/i.test(body))
    return { is: 'count', rows: body };
  // "keep the yearly ones", "sort by renewal", "take the member list"
  const sort = /^(?:sort|order|rank)\s+(?:(?:it|them|the\s+\p{L}+)\s+)?(?:by|on)\s+(.+)$/iu.exec(body);
  if (sort !== null) return { is: 'base', rows: '', sort: sort[1]! };
  if (/^(?:keep|leave)\s+(?:only\s+)?(?:the|those|only|just|in)\b/i.test(body) || /^(?:filter|only)\b/i.test(body))
    return { is: 'base', rows: body.replace(/^\S+\s+/, '') };
  if (
    /^(?:take|use|open|look\s+at|get|pull(?:\s+up)?|find|look\s+up|go\s+through|check|see|gather|collect|start\s+with)\s+(?!(?:out|off|away|back|down)\b)/i.test(
      body,
    ) &&
    !new RegExp(`\\b(?:to|for)\\s+(?:${ME}|${TEAM})\\b`, 'i').test(body) &&
    !/\bin(?:to)?\s+(?:an?\s+)?(?:excel|spreadsheet|csv|sheet)\b/i.test(body)
  )
    return {
      is: 'base',
      rows: body.replace(
        /^(?:take|use|open|look\s+at|get|pull(?:\s+up)?|find|look\s+up|go\s+through|check|see|gather|collect|start\s+with)\s+/i,
        '',
      ),
    };
  if (/^(?:who|which|what|whose)\b/i.test(body)) return { is: 'base', rows: body };
  // "give me the names that are left"
  if (/^(?:give|send|show|get)\s+(?:me|us)\b/i.test(body) && STILL.test(body) && !TO_CALL.test(body))
    return { is: tell(), rows: body, ...unknown };
  // "get me the ten newest members", and something is done with them after
  if (/^(?:get|give|find|show)\s+(?:me|us)\s+(?:the|all|every|our)\b/i.test(body) && !FILE.test(body))
    return { is: 'base', rows: body.replace(/^\S+\s+\S+\s+/, '') };
  // "send me the late orders", "export the shop floor candidates": the rows, as a file
  if (new RegExp(`^(?:send|e-?mail)\\s+(?:${ME}|${TEAM})\\s+(?:the|all|every|any|our)\\b`, 'i').test(body) && !it)
    return { is: { do: 'file' }, rows: body.replace(new RegExp(`^\\S+\\s+(?:${ME}|${TEAM})\\s+`, 'i'), 'list '), more: tell(), ...unknown };
  if (/^(?:export|download|print)\b/i.test(body)) return { is: { do: 'file' }, rows: body.replace(/^\S+/, 'list') };
  // "take out what's been returned": the others stay
  const without =
    /^(?:take\s+out|remove|leave\s+out|drop|skip|exclude)\s+(?!(?:the\s+|any\s+|all\s+)?(?:doubles?|duplicates?|repeats?|empty|blank))(.+)$/i.exec(
      body,
    );
  if (without !== null) return { is: 'base', rows: without[1]!, less: true };
  // "clean it up", "take out the doubles"
  if (
    /^(?:clean|tidy)\b|^(?:take\s+out|remove|get\s+rid\s+of|delete|drop)\s+(?:the\s+|any\s+|all\s+)?(?:doubles?|duplicates?|repeats?|empty\s+rows?|blank\s+rows?)\b|^fix\s+(?:the\s+)?(?:list|names?|dates?|spelling|phone)/i.test(
      body,
    )
  )
    return { is: { do: 'tidy', ask: body } };
  // "it" or "the list" to me, to Theo, to the team
  // "email them to rebook" says what they are asked, and hands nothing on
  const asks =
    !before.some((x) => x.do === 'file' || x.do === 'page' || x.do === 'figure') && /^\S+\s+(?:them|those|these)\b/i.test(body) && !p.said;
  if (it && !asks && (p.said || /\bto\b/i.test(body))) {
    const as = /\bas\s+(?:an?\s+)?(?:excel|spreadsheet|csv|sheet)\b|\bin\s+excel\b/i.test(body) && !before.some((x) => x.do === 'file');
    if (p.to.length === 0 && p.unknown.length === 0) {
      // "email it to all owners": what was made goes to each of them
      const to = /\bto\s+(.{3,80})$/i.exec(body);
      return to !== null && !/^(?:it|them|that)$/i.test(to[1]!)
        ? { is: { do: 'write', letter: 'first' }, rows: `email ${to[1]!}`, it: true }
        : { is: 'lost' };
    }
    return as ? { is: { do: 'file' }, more: tell(), ...unknown } : { is: tell(), ...unknown };
  }
  if (
    new RegExp(`^(?:remind|tell)\\s+(?:${ME}|${TEAM})\\s+to\\s+`, 'i').test(body) ||
    (p.to.length > 0 && /^(?:tell|remind|ask|get)\s+(?:her|him)\s+to\s+/i.test(body)) ||
    (NAMED.test(body) && p.to.length > 0 && /^\S+\s+\S+(?:\s+\p{Lu}\S+)?\s+to\s+/u.test(body))
  )
    return {
      is: tell({ note: body.replace(/^\S+\s+(?:me|us|the\s+team|\S+)\s+to\s+/i, '').slice(0, PLAN_LIMITS.note) }),
      rows: body,
      ...unknown,
    };
  if (TO_CALL.test(body) && !/^(?:tell|remind|ask)\b/i.test(body)) return { is: { do: 'call' }, rows: body.replace(TO_CALL, ' ') };
  const makes = /^(?:make|create|build|prepare|export|save|download|put|give|show|send|get|list|copy|print)\b/i.test(body);
  if ((makes && FILE.test(body) && !/^(?:put|make|create)\b.*\b(?:post|note|sign)\b/i.test(body)) || /^list\b/i.test(body)) {
    const rest =
      p.said && p.to.length > 0 && !/^(?:make|create|build|prepare|give|show|get|list)\s+(?:me|us)\b/i.test(body) ? { more: tell() } : {};
    return { is: { do: 'file' }, rows: body, ...rest, ...unknown };
  }
  // "remind her again": the one who was told before
  if (p !== p0 && /^(?:tell|remind|let|ask|give|show|ping)\b/i.test(body)) return { is: tell(), rows: body.replace(/^\S+\s+\S+/, '') };
  // told: me, the team, somebody here
  if (
    new RegExp(
      `^(?:tell|let|notify|inform|ping|warn|alert|show|remind|give|send|e-?mail|report\\s+(?:back\\s+)?to|update)\\s+(?:${ME}|${TEAM})\\b`,
      'i',
    ).test(body) ||
    /^(?:report\s+back|let\s+me\s+know|keep\s+(?:me|us)\s+posted)/i.test(body)
  ) {
    const to = p.to.length > 0 ? p.to : [];
    return { is: { ...(tell() as Extract<Does, { do: 'tell' }>), to }, rows: body, ...unknown };
  }
  if (NAMED.test(body) && (p.to.length > 0 || p.unknown.length > 0) && !/\b(?:about\s+their|that\s+(?:they|their))\b/i.test(body))
    return { is: tell(), rows: body, ...unknown };
  if (PAGE.test(body) && !new RegExp(`\\b(?:to|for)\\s+(?:each|every(?:one|body)?|all|those|them|the\\s+\\p{L}+s)\\b`, 'iu').test(body))
    return { is: { do: 'page', ask: body } };
  if (
    /^(?:make|create|draw|show|turn)\s+(?:me\s+)?(?:it\s+)?(?:into\s+)?(?:an?\s+|the\s+)?(?:chart|graph|picture|plot|diagram)\b/i.test(body)
  )
    return { is: { do: 'figure', ask: body } };
  if (/^(?:add\s+up|sum|total|count|compare|work\s+out|calculate|chart|draw|plot|show|figure\s+out|see\s+how)\b/i.test(body))
    return { is: { do: 'figure', ask: body } };
  if (/^(?:call|phone|ring)\b/i.test(body)) return { is: { do: 'call' }, rows: body };
  if (/^(?:order|re-?order|buy|request)\b/i.test(body)) return { is: { do: 'write', letter: 'order' }, rows: body.replace(/^\S+\s+/, '') };
  if (
    /^(?:e-?mail|mail|message|write|send|remind|thank|ask|tell|let|notify|inform|invite|chase|nudge|congratulate|welcome|warn|contact|follow\s+up|apologi[sz]e|wish|offer|text|give)\b/i.test(
      body,
    ) &&
    (new RegExp(`\\b${ROWS_AFTER}\\b`, 'i').test(body) || !/^(?:give|offer|let)\b/i.test(body))
  ) {
    const s = sayTo(withNumbers(body));
    return {
      is: { do: 'write', letter: letterOf(body), ...(s !== undefined ? { say: s.say } : {}) },
      rows: s !== undefined ? withNumbers(body).slice(0, s.from) : body,
    };
  }
  return { is: 'lost' };
}

// ---- the whole --------------------------------------------------------------------------------------------------------------------------

const PRONOUN = /\b(?:them|they|it|those|these|him|her|the\s+(?:same|rest|others?))\b|\b(?:each|all|any)\s+of\s+(?:them|these|those)\b/i;
const STILL =
  /\bstill\b|\bis\s+left\b|\bare\s+left\b|\bnot\s+yet\b|\bremaining\b|\bnot\s+done\b|\bmissing\b|\boutstanding\b|\b(?:is|are|what's|that's|names?|ones?)\s+(?:still\s+)?left\b|\bstill\s+open\b|\bwho(?:'s|\s+is)\s+(?:left|missing)\b/i;
const REST =
  /\bthe\s+(?:rest|others?|remaining\s+ones?)\b|\beverybody\s+else\b|\beveryone\s+else\b|\b(?:those|anyone|everyone|anybody|everybody|the\s+ones|whoever|people)\s+(?:who\s+|that\s+)?(?:haven't|hasn't|didn't|don't|doesn't|have\s+not|has\s+not|did\s+not)\s*$/i;
/** What ends the asking; "unless it hasn't been sent" is about who is asked at all. */
const STOPS = /^(?:until|till)\b|^unless\b(?!.*(?:n't|\bnot\b|\bnever\b))/i;
const same = (a: Cond, b: Cond) =>
  a.column === b.column && a.test === b.test && String(a.value ?? '') === String(b.value ?? '') && a.than === b.than;
/** Words that carry nothing of what is asked. */
const NOISE =
  /^(?:\p{L}+n't|whatever|whoever|whichever|counts?|files?|copy|copies|new|again|straight|away|person|address|addresses|details|first|last|final|second|third|another|today|tomorrow|week|weeks|day|days|month|months|later|ring|sorted|own|their|theirs|both|summary|rebook|once|twice|times|save|export|share|missing|outstanding|answer|answers|answered|reply|replies|replied|respond|responded|tally|total|rest|apology|apologies|hello|hi|congratulations|note|line|word|runs|thank|thanks|letter|\d+s|nicely|politely|kindly|quickly|within|ends?|names?|numbers?|date|draw)$/iu;
/** "the classes that are less than half full" of "find the classes that …". */
const phraseOf = (body: string): string | undefined => {
  const t = body
    .trim()
    .replace(new RegExp(`^${VERB}\\s+(?:me\\s+|us\\s+)?(?:up\\s+|out\\s+)?(?:an?\\s+(?:list|file|spreadsheet|table)\\s+of\\s+)?`, 'i'), '')
    .replace(/\s+(?:in(?:to)?|as|to)\s+(?:an?\s+)?(?:excel|spreadsheet|csv|sheet|file).*$/i, '')
    .trim();
  return t.length < 3 || /^(?:it|them|that|this|these|those|me|us)\b/i.test(t) ? undefined : t;
};
const forEachDoes = (s: Stop) => s.do === 'write' || s.do === 'file' || s.do === 'call';
const said = (u: string, all: readonly string[]) => all.some((x) => stemsOf(x).includes(stem(u)));

/** Words of a part that are in no list and in no step: what somebody asked to be told, and XO cannot tell. */
const strange = (rows: string, d: Dataset, conds: readonly Cond[]): string[] => {
  const known = new Set([
    ...stemsOf(d.label),
    ...columnFacts(d).flatMap((f) => [...stemsOf(f.header), ...(f.values ?? []).flatMap(stemsOf)]),
    ...conds.flatMap((c) => stemsOf(`${c.column} ${String(c.value ?? '')} ${c.than ?? ''}`)),
  ]);
  if (conds.length > 0) return [];
  return rows
    .split(/[^\p{L}\p{N}'-]+/u)
    .map((w) => w.toLowerCase().replace(/'s$/, ''))
    .filter(
      (w) =>
        w.length > 2 &&
        !GLUE.has(w) &&
        !DOING.has(w) &&
        !NOISE.test(w) &&
        !known.has(stem(w)) &&
        !/^(?:keep|make|count|done|left|still|result|results|total|number|numbers|happened|went|going|finished|replied|look|list|everything|ready|back|happens|update)$/.test(
          w,
        ),
    );
};
/** A column that was named and is not filled in for everybody: "feedback", "the medical forms". */
const gapSaid = (text: string, d: Dataset, where: readonly Cond[] = []): readonly Cond[] | undefined => {
  const words = stemsOf(text);
  const f = columnFacts(d).find((x, i) => {
    if (i === 0 || x.email >= 0.5 || isDate(x) || where.some((c) => c.column === x.header)) return false;
    const { open, filled } = openIn(x, d);
    return open > 0 && filled > 0 && stemsOf(x.header).some((w) => w.length > 3 && !GLUE.has(w) && words.includes(w));
  });
  return f === undefined ? undefined : [lacks(f)];
};
const PLACE = /^(?:suppliers?|vendors?|sellers?|manufacturers?|wholesalers?|makers?|shops?|compan(?:y|ies)|contacts?)$/i;
const ownerOf = (d: Dataset): string[] => {
  const facts = columnFacts(d);
  const mail = facts.find((f) => f.email >= 0.5);
  if (mail === undefined) return [];
  const own = stemsOf(mail.header).filter((w) => !/^(?:e|mail|email|address)$/.test(w));
  // "Email" beside "Owner": it is the owner's
  return own.length > 0
    ? own
    : facts
        .filter((f) => f !== mail && stemsOf(f.header).some((w) => PERSON.has(w)))
        .flatMap((f) => stemsOf(f.header))
        .slice(0, 2);
};
/** "ask the tenant", where the addresses of the list are the contractors'. */
const elsewhere = (noun: string, d: Dataset): boolean => {
  const w = stem(noun.toLowerCase());
  const own = ownerOf(d);
  if (columnFacts(d).some((f) => stemsOf(f.header).includes(w) || (f.values ?? []).some((v) => stemsOf(v).includes(w)))) return false;
  return PERSON.has(w) && own.some((x) => PERSON.has(x) || PLACE.test(x)) && !own.includes(w) && !stemsOf(d.label).includes(w);
};
const suppliers = (d: Dataset): boolean => {
  const own = ownerOf(d);
  return (
    own.some((w) => PLACE.test(w)) ||
    columnFacts(d).some((f) => /\b(?:supplier|vendor|re-?order|minimum|in\s+stock|on\s+shelf)\b/i.test(f.header))
  );
};
interface Piece {
  readonly leads: readonly string[];
  readonly inside: readonly string[];
  readonly body: string;
  readonly whole: string;
}
/** What is said of when is taken out of a part; what is to be said to somebody, and a day that says which rows, stay in it. */
function pieceOf(p: Part, days: readonly ColumnFact[], first: boolean): Piece {
  let body = p.body;
  const inside: string[] = [];
  for (let k = 0; k < 4; k++) {
    // "remind me to call them on Tuesday": the day is when, not what is said to somebody
    const mine =
      /^(?:remind|tell|ask)\s+(?:me|us|the\s+team|her|him|\p{Lu}[\p{L}'-]+)\s+to\b/u.test(body) ||
      /^(?:send|e-?mail|mail|forward|give|show)\s+(?:it|them|that|this|both)\s+to\b/i.test(body);
    const cut = mine ? body.length + 1 : (sayIn(body)?.from ?? body.length + 1);
    const all = INSIDE.flatMap((r) => [...body.matchAll(new RegExp(r.source, `${r.flags}g`))]);
    const m = all
      .filter((x) => {
        // "who renews next week", "due tomorrow", "renewing this Friday": which rows, not when
        const before = body.slice(0, x.index).trim().split(/\s+/).slice(-2).join(' ');
        if (
          /^(?:next|this|on|by|tomorrow|in|within)\b/i.test(x[0]) &&
          !/\bthe\s+(?:same\s+)?day\b/i.test(x[0]) &&
          dayBy(before, days) !== undefined
        )
          return false;
        // "everyone booked in tomorrow", the first thing said: they are the ones; "email them tomorrow" is when
        if (
          first &&
          /^(?:tomorrow|next\s+(?:week|month))\b/i.test(x[0]) &&
          !/\b(?:them|it|him|her|me|us|again|e-?mail|reminder|message|letter|note)$/i.test(before)
        )
          return false;
        // "not fixed after 14 days", before anything is to be done: how long it has been
        if (first && /^(?:after|in|within)\b/i.test(x[0]) && /^(?:take|get|find|who|which|look)\b/i.test(body)) return false;
        // at the very end it is when, whatever came before; otherwise what is said to them keeps its own days
        const last =
          new RegExp(`^(?:every|each|after|in|on|by|until|till|once|as soon|a |an |the |\\d|tomorrow|next)`, 'i').test(x[0]) &&
          x.index + x[0].length >= body.length;
        return x.index < cut || (last && !/^(?:if|when|in|on|by|the|tomorrow|next)\b/i.test(x[0]));
      })
      .sort((a, b) => a.index - b.index)[0];
    if (m === undefined) break;
    inside.push(m[0]);
    body = `${body.slice(0, m.index)} ${body.slice(m.index + m[0].length)}`
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[\s,]+$/, '');
  }
  return { leads: p.leads, inside, body, whole: p.body };
}

/** The request as a plan, where there is more than one thing to do in it, or one that is to be seen through. */
export function readPlan(text: string, ws: PlanWorkspace, o: ReadOptions = {}): ReadPlan | undefined {
  const tz = o.timezone ?? 'UTC';
  const today = o.today ?? new Date().toISOString().slice(0, 10);
  const t = plainly(bare(text).replace(/\s*\(([^)]*)\)/g, ', $1'));
  if (t.length < 8 || t.length > 1200) return undefined;
  const parts = partsOf(t);
  if (parts.length === 0 || (parts.length === 1 && /\?\s*$/.test(text))) return undefined;
  const lists = o.about !== undefined ? { ...ws, datasets: ws.datasets.filter((d) => d.id === o.about) } : ws;
  if (lists.datasets.length === 0) return undefined;
  const allDays = lists.datasets.flatMap((d) => columnFacts(d).filter(isDate));
  const pieces = parts.map((p, i) => pieceOf(p, allDays, i === 0));

  // what each part is to do; "her" and "him" are the one of the team who was named last
  const doings: Doing[] = [];
  let person: string | undefined;
  for (const r of pieces) {
    const x = doingIn(
      r.body,
      ws,
      doings.flatMap((y) => (typeof y.is === 'string' ? [] : [y.is])),
      person,
    );
    doings.push(x);
    for (const y of typeof x.is === 'string' ? [] : [x.is, x.more])
      if (y?.do === 'tell' && y.to.length === 1 && ws.members?.find((m) => m.id === y.to[0])?.me !== true) person = y.to[0];
  }
  const isFor = (i: number, ...what: readonly string[]) => {
    const x = doings[i]!.is;
    return what.includes(typeof x === 'string' ? x : x.do);
  };

  // the list: the first part that names one and works on its rows; then the one whose columns fit what is said; then the whole
  const names = (ws.members ?? []).flatMap((m) => (m.name ?? '').split(/\s+/)).filter((w) => w.length > 1);
  const people =
    names.length > 0 ? new RegExp(`\\b(?:${names.map((w) => w.replace(/[^\p{L}\p{N}]/gu, '\\$&')).join('|')})\\b`, 'gu') : /$^/;
  // "add it up and put it in Excel": what was worked out, and no rows of a list
  const itself = (i: number) => {
    const x = doings[i]!;
    return (
      isFor(i, 'file') &&
      isFor(Math.max(0, i - 1), 'figure') &&
      /^\S+\s+(?:it|that|this|the\s+(?:result|figures?|totals?))\b/i.test(pieces[i]!.body) &&
      x.is !== 'base'
    );
  };
  const rowsAt = pieces.flatMap((_, i) => (isFor(i, 'write', 'file', 'call', 'tidy', 'base') && !itself(i) ? [i] : []));
  const tellAt = pieces.flatMap((r, i) =>
    isFor(i, 'tell', 'count') &&
    (/\b(?:who|which|whose|what|how\s+many)\b/i.test(r.body) ||
      /\babout\s+(?:the\s+|any\s+|all\s+|our\s+)?\p{L}+\s+(?:that|with|without|over|under|not|due)\b/iu.test(r.body) ||
      // "a month before the contract ends, tell Mina": the list whose rows have that day
      [...r.leads, ...r.inside].some((y) => {
        const m = /\b(?:before|after)\s+(.+)$/i.exec(y);
        return m !== null && dayBy(m[1]!, allDays) !== undefined;
      }))
      ? [i]
      : [],
  );
  const spoken = [...rowsAt, ...tellAt];
  // each list with what speaks for it: its name, who it is written to, a condition that fits, a day of its rows
  const writes = pieces.some((_, i) => isFor(i, 'write'));
  const spoke = (d: Dataset): number => {
    const facts = columnFacts(d);
    const label = stemsOf(d.label).filter((w) => w.length > 2 && !GLUE.has(w));
    const own = ownerOf(d);
    const heads = new Set(facts.flatMap((f) => stemsOf(f.header)).filter((w) => w.length > 2 && !GLUE.has(w)));
    let n = writes && !facts.some((f) => f.email >= 0.5) ? (lookupForEmail(ws, d) !== undefined ? -1 : -8) : 0;
    spoken.forEach((i, k) => {
      const x = doings[i]!;
      const r = pieces[i]!;
      const body =
        `${r.leads.filter((y) => /^(?:if|when|whenever|once|as|for|until)\b/i.test(y)).join(' ')} ${typeof x.is === 'string' ? ('rows' in x && x.rows !== '' ? x.rows : r.body) : (x.rows ?? r.body)}`.replace(
          people,
          'them',
        );
      const did = /\b(?:hasn't|haven't|didn't|never|not)\s+(?:been\s+)?(\p{L}{3,}ed)\b/iu.exec(body)?.[1];
      const words = stemsOf(did === undefined ? body : body.replace(did, ' '));
      const c = conditionsIn(body, d, today);
      const first = k === 0 ? 1.5 : 1;
      if (label.some((w) => words.includes(w))) n += 4 * first;
      if (isFor(i, 'write') && [...own, ...heads].some((w) => words.includes(w) && (own.includes(w) || PERSON.has(w)))) n += 4 * first;
      n += c.where.reduce((a, y) => a + (y.test.startsWith('date_') ? 1.5 : 3), 0) * first;
      n += Math.min(2, words.filter((w) => heads.has(w)).length);
      if (c.lost && c.where.length === 0) n -= 1.5;
    });
    for (const r of pieces)
      for (const y of [...r.leads, ...r.inside]) {
        const m = /\b(?:before|after|the\s+day(?:\s+that)?)\s+(.+)$/i.exec(y);
        if (m !== null && dayBy(m[1]!, facts) !== undefined) n += 7;
      }
    return n;
  };
  const ranked = lists.datasets.map((x) => ({ x, n: spoke(x), rows: rowsOf(x) })).sort((a, b) => b.n - a.n || b.rows - a.rows);
  const top0 = ranked[0]!;
  // "tell everyone the gate is closed": everyone on which list, is asked
  const anyone = writes && top0.n <= 0 && /\b(?:every(?:one|body)|all\s+of\s+them)\b/i.test(t);
  const mailed = anyone ? ranked.filter((y) => columnFacts(y.x).some((z) => z.email >= 0.5)) : [];
  const d = spoken.length === 0 || (top0.n <= 0 && o.about === undefined && mailed.length === 0) ? undefined : (mailed[0]?.x ?? top0.x);
  // two lists that fit as well: one is taken, and the person is asked
  const near0 =
    d === undefined ? [] : (mailed.length > 0 ? mailed : ranked.filter((y) => y.n >= top0.n - 1)).map((y) => y.x.id).slice(0, 5);
  if (rowsAt.length > 0 && d === undefined) return undefined;

  const unused: string[] = [];
  const unknown: string[] = [];
  let start: Start = { kind: 'now' };
  let where: Cond[] = [];
  let top: Want['top'];
  let based = false;
  let open: readonly Cond[] | undefined;
  let sort: { column: string; down?: true } | undefined;
  let counted = false;
  let comes = false;
  let answer = false;
  let lostOne = false;
  /** How often a letter is to be sent again, where nothing said yet until when. */
  const often: Record<string, number> = {};
  /** What was not understood of who the line is for: it bears on every step that takes them one by one. */
  const base: string[] = [];
  const doubts: Record<string, readonly string[]> = {};
  const doms = parts.filter((y) => y.leads.some((z) => /^(?:on|by)\s+the\s+\d/i.test(z))).length;
  const monthly = /\b(?:every|each|of\s+the)\s+month\b|\bmonthly\b/i.test(t);
  const stops: Stop[] = [];
  const add = (s: Omit<Stop, 'id'> & Does) => stops.push({ ...s, id: `s${stops.length + 1}` } as Stop);
  let carry: Told[] = [];
  /** What was spoken of last, for the "it" and "them" of a page. */
  let phrase: string | undefined;
  /** What the page or the figures that were made are about. */
  let made: string | undefined;
  let each: string | undefined;
  const sortBy = (by: string): boolean => {
    const f =
      d === undefined
        ? undefined
        : columnFacts(d).find((y) =>
            stemsOf(y.header).some((h) =>
              stemsOf(by).some((w) => w === h || (w.length > 3 && h.startsWith(w)) || (h.length > 3 && w.startsWith(h))),
            ),
          );
    if (f === undefined) {
      const day = d === undefined || !/\b(?:date|day|newest|oldest|time)\b/i.test(by) ? undefined : columnFacts(d).find(isDate);
      if (day === undefined) return false;
      sort = { column: day.header };
      return true;
    }
    sort = {
      column: f.header,
      ...(/\b(?:newest|latest|highest|biggest|largest|most|descending)\b/i.test(by) ? { down: true as const } : {}),
    };
    return true;
  };

  for (const [i, r] of pieces.entries()) {
    const x = doings[i]!;
    const does0 = typeof x.is === 'string' ? undefined : x.is;
    const at = [...r.leads, ...r.inside];
    // "remind them weekly, stop when they have paid, and thank them": the "until" is of the letter before
    const goes = stops.map((s) => s.do).lastIndexOf('write');
    const stopsAt = goes < 0 ? undefined : r.leads.find((s) => STOPS.test(s));
    if (stopsAt !== undefined && d !== undefined) {
      const y = toldIn(stopsAt, d, today, tz);
      open = open ?? y.open ?? openOf(where, d) ?? gapSaid(t, d, where);
      if (y.answer === true) answer = true;
      const s = stops[goes]!;
      if ((open !== undefined || answer) && s.do === 'write')
        stops[goes] = { ...s, again: { days: s.again?.days ?? often[s.id] ?? (s.when.kind === 'after' ? s.when.days : 7), most: 5 } };
    }
    let told: Told[] = [...carry, ...at.filter((s) => s !== stopsAt).map((s) => toldIn(s, d, today, tz))];
    carry = [];
    // "when a class is full, tell the teacher": said first, it is who the line is for, each as it becomes so
    const first = told.find((y) => y.who === 'done' && y.is !== undefined);
    if (first !== undefined && !based && stops.length === 0) {
      where = [...first.is!];
      based = true;
      comes = true;
      told = told.filter((y) => y !== first);
    }
    // "every Monday" is when the whole job begins again; with "them" or an "until" it is how often that one letter is repeated
    const every = told.find((y) => y.every !== undefined);
    const until = told.some((y) => y.open !== undefined || y.same === true || y.answer === true);
    if (told.some((y) => y.answer === true)) answer = true;
    // "on the 1st …, on the 5th …": the month goes round by itself
    const dom = told.find((y) => y.dom !== undefined)?.dom;
    if (dom !== undefined && stops.length === 0 && start.kind === 'now' && (monthly || doms > 1)) {
      start = { kind: 'every', schedule: { every: 'month', day: dom, timezone: tz } };
      told = told.filter((y) => y.dom === undefined);
    }
    const repeat =
      does0?.do === 'write' &&
      r.inside.some((s) => /^(?:every|each|daily|weekly|monthly)\b/i.test(s)) &&
      (until || (i > 0 && PRONOUN.test(r.body)) || does0.letter === 'remind');
    if (every !== undefined && !repeat) start = { kind: 'every', schedule: every.every! };
    if (r.body === '') {
      carry = told.filter((y) => y.every === undefined);
      continue;
    }
    const from = unused.length;
    for (const y of told) if (y.lost !== undefined) unused.push(y.lost);
    let when: StopWhen = [...told].reverse().find((y) => y.when !== undefined)?.when ?? { kind: 'then' };
    const dom1 = told.find((y) => y.dom !== undefined)?.dom;
    if (dom1 !== undefined) when = { kind: 'of_month', day: dom1 };
    // "and the day after", "a month before": by the day that was said before
    const rel = told.find((y) => y.rel !== undefined)?.rel;
    if (rel !== undefined) {
      const clock = [...stops].reverse().find((s) => s.when.kind === 'day')?.when;
      if (clock?.kind === 'day') when = { kind: 'day', column: clock.column, days: rel };
      else if (rel > 0) when = { kind: 'after', days: rel };
      else unused.push(at.join(' '));
    }
    let who: Who | undefined = told.find((y) => y.who !== undefined)?.who;
    const only: Cond[] = told.flatMap((y) => y.only ?? []);
    if (!based && stops.length === 0 && only.length > 0) {
      where = only.splice(0);
      based = true;
    }
    const says = told.find((y) => y.open !== undefined)?.open;
    const elliptical = told.some((y) => y.same === true);

    // the rows this part speaks of
    let rows = typeof x.is === 'string' ? ('rows' in x ? x.rows : '') : (x.rows ?? '');
    const by = /\b(?:sorted|ordered|sort|in\s+order)\s+(?:by|of)\s+(.+)$/i.exec(rows);
    if (by !== null && sortBy(by[1]!)) rows = rows.slice(0, by.index);
    const sheet = /\bone\s+sheet\s+for\s+each\s+([\p{L}\s]{3,30})$/iu.exec(rows);
    if (sheet !== null && d !== undefined) {
      const f = columnFacts(d).find((y) => stemsOf(y.header).some((h) => stemsOf(sheet[1]!).includes(h)));
      if (f !== undefined) each = f.header;
      rows = rows.slice(0, sheet.index);
    }
    if (does0?.do === 'file' && sort === undefined) {
      const per = /\b(?:by|per)\s+([\p{L}\s]{3,30})$/iu.exec(rows);
      if (per !== null && sortBy(per[1]!)) rows = rows.slice(0, per.index);
    }
    const front =
      /[\s,]+(?:the\s+)?(newest|latest|most\s+recent|oldest|earliest|highest|biggest|largest|lowest|smallest|cheapest|most\s+expensive|best|top)\s+(?:([\p{L}]+)\s+)?first\b/iu.exec(
        rows,
      );
    if (front !== null && d !== undefined) {
      const day = /new|late|recent|old|earl/i.test(front[1]!);
      const named =
        front[2] === undefined ? undefined : columnFacts(d).find((y) => stemsOf(y.header).includes(stem(front[2]!.toLowerCase())));
      const f = named ?? columnFacts(d).find(day ? isDate : isNumber);
      if (f !== undefined)
        sort = { column: f.header, ...(/new|late|recent|high|big|larg|expens|best|top/i.test(front[1]!) ? { down: true as const } : {}) };
      rows = rows.replace(front[0], ' ');
    }
    let conds: Cond[] = [];
    if (d !== undefined && rows !== '') {
      const plain = rows.replace(people, 'them');
      const w = readWant(
        /^(?:e-?mail|remind|write|send|ask|thank|list|make|give|call|put|find)\b/i.test(plain)
          ? plain
          : `list ${plain.replace(/^(?:tell|let|show|warn|notify|inform)\s+\S+\s+(?:know\s+)?/i, '')}`,
        { ...ws, datasets: [d] },
        tz,
        today,
      );
      conds = [...(w.want?.where ?? conditionsIn(plain, d, today).where)];
      if (w.want?.top !== undefined && top === undefined && !based) top = w.want.top;
      // the one who is written to, or a value of the list in the plural, picks nothing and need not
      const known = new Set([
        ...ownerOf(d),
        ...columnFacts(d).flatMap((f) => [...stemsOf(f.header).filter((y) => PERSON.has(y)), ...(f.values ?? []).flatMap(stemsOf)]),
      ]);
      for (const u of w.unused)
        if (!said(u, at) && !(does0?.do === 'write' && (known.has(stem(u)) || (PERSON.has(stem(u)) && !elsewhere(u, d))))) unused.push(u);
      if (w.lost === true && conds.length === 0 && !REST.test(rows) && !ANSWER.test(rows)) unused.push('not');
      // written to somebody whose address this list does not hold
      const whose =
        /^(?:e-?mail|mail|message|write|send|remind|thank|ask|tell|let|notify|inform|invite|chase|welcome|warn|contact)\s+(?:to\s+)?(?:the|each|every|all(?:\s+the)?|our|their|its)\s+(\p{L}{3,})/iu.exec(
          plain,
        )?.[1];
      if (does0?.do === 'write' && whose !== undefined && elsewhere(whose, d)) unused.push(whose);
    }
    if (/^text\b/i.test(r.body)) unused.push('text');
    if (d !== undefined && NOT.test(rows) && ANSWER.test(rows) && conds.length === 0) {
      answer = true;
      who = who ?? 'open';
    }
    if (does0 !== undefined ? does0.do !== 'tell' && does0.do !== 'page' && !based : x.is === 'base' && rows !== '')
      phrase = phraseOf(rows) ?? phrase;
    // "the rent reminder", "get the logos: ask every sponsor who has not sent one": those who have not, and not those who have
    const had = (c: Cond) => c.test === 'not_empty' || (c.test === 'equals' && /^(?:yes|y|true|done)$/i.test(String(c.value)));
    if (d !== undefined && does0?.do === 'write' && does0.letter === 'remind' && !/\b(?:who|that|which|whose)\b/i.test(rows))
      conds = conds.map((c) => (had(c) ? (opposite(c, d) ?? c) : c));
    if (
      d !== undefined &&
      does0 !== undefined &&
      conds.length === 0 &&
      stops.length === 0 &&
      based &&
      (NOT.test(rows) || /\bwithout\b/i.test(rows))
    )
      where = where.map((c) => (had(c) ? (opposite(c, d) ?? c) : c));
    if (x.is === 'base' && 'less' in x && x.less === true && d !== undefined) conds = conds.map((c) => opposite(c, d) ?? c);
    if (says !== undefined && open === undefined) open = says;
    const tells = does0?.do === 'tell' || x.is === 'count';
    if (tells && d !== undefined && rows !== '' && (does0?.do !== 'tell' || does0.note === undefined))
      unused.push(...strange(rows.replace(people, ' '), d, conds));
    const rest = REST.test(rows) && conds.length === 0;
    if (
      rest &&
      d !== undefined &&
      conds.length === 0 &&
      where.length > 0 &&
      who === undefined &&
      stops.every((s) => s.when.kind === 'then') &&
      stops.some(forEachDoes) &&
      when.kind === 'then'
    ) {
      // "thank those who have paid and chase the rest": two groups of the whole list, side by side
      // "the drivers with a score over 70 … the rest": the drivers without it
      const at1 = where
        .map((c, k) => ({
          k,
          n:
            typeof c.value === 'number' || c.than !== undefined ? 3 : openOf([c], d) !== undefined ? 2 : c.test.startsWith('date_') ? 1 : 0,
        }))
        .sort((a, b) => b.n - a.n || b.k - a.k)[0]!.k;
      const turned = opposite(where[at1]!, d);
      if (turned !== undefined) {
        const mine = [where[at1]!];
        where = where.filter((_, k) => k !== at1);
        stops.forEach((s, k) => {
          if (s.only === undefined && forEachDoes(s)) stops[k] = { ...s, only: mine } as Stop;
        });
        only.push(turned);
        open = undefined;
      }
    } else if (conds.length > 0) {
      const state = d !== undefined ? openOf(conds, d) : undefined;
      const turned =
        d !== undefined && tells
          ? conds
              .map((c) => opposite(c, d))
              .find((c) => c !== undefined && (where.some((y) => same(y, c)) || open?.some((y) => same(y, c)) === true))
          : undefined;
      if (turned !== undefined) {
        // "tell me how many have paid": the other side of what the line is for
        open = open ?? [turned];
        conds = [];
      } else if (!based) {
        where = conds;
        based = true;
        conds = [];
      } else if (x.is === 'base') {
        where = [...where, ...conds.filter((c) => !where.some((y) => same(y, c)))];
        conds = [];
      } else if (x.is === 'count' && open === undefined && d !== undefined) {
        open = conds
          .map((c) => opposite(c, d))
          .filter((c): c is Cond => c !== undefined)
          .slice(0, 1);
        if (open.length === 0) open = undefined;
        conds = [];
      } else if (
        state !== undefined &&
        (open === undefined
          ? where.some((c) => same(c, state[0]!)) || STILL.test(rows) || (NOT.test(rows) && stops.length > 0)
          : open.some((c) => same(c, state[0]!)))
      ) {
        // "who still hasn't paid": those of them it is still true of; with nothing done before, simply who it is for
        if (stops.length > 0 || open !== undefined || who !== undefined) {
          open = open ?? state;
          if (stops.length > 0) who = who ?? 'open';
        }
        conds = conds.filter((c) => !same(c, state[0]!) && !where.some((y) => same(y, c)));
      } else conds = conds.filter((c) => !where.some((y) => same(y, c)));
      if (conds.length > 0) {
        // two groups of one list: what the line began with is then only for the first
        const split = conds.filter((c) => where.some((y) => y.column === c.column));
        if (split.length > 0) {
          const mine = where.filter((y) => split.some((c) => c.column === y.column));
          where = where.filter((y) => !mine.includes(y));
          stops.forEach((s, k) => {
            if (s.only === undefined && forEachDoes(s)) stops[k] = { ...s, only: mine } as Stop;
          });
        }
        only.push(...conds);
      }
    } else if (who === undefined && stops.length > 0 && (STILL.test(rows) || rest)) who = 'open';
    else if (!based && does0?.do === 'write') based = true;
    if (elliptical && open === undefined && d !== undefined) open = openOf(where, d) ?? gapSaid(t, d, where);
    if (elliptical && open === undefined && !answer) {
      // "when it's back", and nothing on the list ever says so: the line waits for a person
      const words = told.find((y) => y.words !== undefined)!.words!;
      who = undefined;
      when = { kind: 'asked', words };
      unused.push(words);
    }

    const mark = () => {
      const all = [...new Set(unused.slice(from))].filter((u) => !GLUE.has(u) && !NOISE.test(u));
      if (all.length > 0 && stops.length > 0) doubts[stops[stops.length - 1]!.id] = all;
    };
    // an order needs somebody to order from
    if (does0?.do === 'write' && does0.letter === 'order' && d !== undefined && !suppliers(d)) {
      unused.push(r.whole);
      lostOne = true;
      continue;
    }
    if (typeof x.is === 'string') {
      if (x.is === 'base' && x.sort !== undefined) {
        if (!sortBy(x.sort)) unused.push(`sort by ${x.sort}`);
        else {
          // the file was asked for first, and how it is sorted after
          const at1 = stops.map((s) => s.do).lastIndexOf('file');
          if (at1 >= 0) stops[at1] = { ...stops[at1]!, sort: sort! } as Stop;
        }
      }
      if (x.is === 'count') counted = true;
      if (x.is === 'lost') {
        unused.push(r.whole);
        lostOne = true;
      }
      if (x.is === 'base') base.push(...unused.slice(from).filter((u) => !GLUE.has(u) && !NOISE.test(u)));
      continue;
    }
    if (x.unknown !== undefined) unknown.push(...x.unknown);
    let does: Does = x.is;
    if (x.it === true && does.do === 'write' && d !== undefined && rows !== '' && conds.length === 0) {
      const words = stemsOf(rows).filter((w) => w.length > 2 && !GLUE.has(w) && !/^(?:e|mail|email)$/.test(w));
      const here = new Set([...ownerOf(d), ...stemsOf(d.label), ...columnFacts(d).flatMap((f) => stemsOf(f.header))]);
      if (words.length > 0 && !words.some((w) => here.has(w) || (PERSON.has(w) && !elsewhere(w, d) && ownerOf(d).length > 0))) {
        unknown.push(rows.replace(/^email\s+/i, ''));
        does = { do: 'tell', to: [], mail: true };
      }
    }
    const prev = stops[stops.length - 1];
    if (does.do === 'tell' && does.to.length === 0) {
      // somebody who is not here cannot be told; the person who asks is, so that nothing is lost
      const me = (ws.members ?? []).find((m) => m.me === true)?.id;
      if (me === undefined) continue;
      does = { ...does, to: [me] };
    }
    if (x.it === true && does.do === 'write' && made !== undefined) does = { ...does, say: `This is about ${made}` };
    if (does.do === 'page' || does.do === 'figure') {
      let ask = does.ask;
      if (phrase !== undefined) {
        ask = ask.replace(/\b(about|of|on|for|with)\s+(?:it|them|that|this|these|those)\b/i, `$1 ${phrase}`);
        if (does.do === 'page' && !/\b(?:about|on|of|saying|that|with)\b/i.test(ask) && (prev?.do === 'figure' || x.is.do === 'page'))
          ask = `${ask} about ${phrase}`;
      }
      if (does.do === 'figure') {
        // "… and make a chart": the figures are a picture already
        if (prev?.do === 'figure' && !/\b(?:of|by|per|for)\b/i.test(ask) && !/^compare\b/i.test(ask)) continue;
        // "add it up, compare it with last year": one picture
        const beside = /^compare\s+(?:it|them|that|this)\s+(?:with|to|against)\s+(.+)$/i.exec(does.ask);
        if (prev?.do === 'figure' && beside !== null) {
          stops[stops.length - 1] = { ...prev, ask: `${prev.ask} compared with ${beside[1]!}`.slice(0, PLAN_LIMITS.ask) };
          continue;
        }
        phrase = phraseOf(ask) ?? phrase;
      }
      made = /\babout\s+(.+?)(?:\s+for\s+.+)?$/i.exec(ask)?.[1] ?? phrase;
      does = { ...does, ask: ask.slice(0, PLAN_LIMITS.ask) };
    }
    if (does.do === 'tidy' && prev?.do === 'tidy') {
      stops[stops.length - 1] = { ...prev, ask: `${prev.ask} and ${does.ask}`.slice(0, PLAN_LIMITS.ask) };
      continue;
    }
    if (does.do === 'write') {
      const again = told.find((y) => y.again !== undefined && (y.every === undefined || repeat))?.again;
      const wrote = stops.some((s) => s.do === 'write');
      const many = /\b(once|twice|three\s+times)\b/i.exec(r.whole)?.[1]?.toLowerCase();
      const goesOn = many !== undefined && many !== 'once' ? true : at.filter((s) => s !== stopsAt).some((s) => STOPS.test(s));
      // "remind them again after a week": there is a first one
      if (!wrote && when.kind === 'after' && /\bagain\b|\banother\b|\bsecond\b/i.test(r.whole))
        add({ when: { kind: 'then' }, who: 'all', do: 'write', letter: 'remind' });
      if (goesOn || (again !== undefined && (who === 'open' || open !== undefined))) {
        if (open === undefined && d !== undefined) open = openOf(where, d);
        const each1 = again ?? (when.kind === 'after' ? when.days : 7);
        does = { ...does, again: { days: each1, most: many === 'twice' ? 2 : many !== undefined ? 3 : 5 } };
        if (wrote) {
          who = 'open';
          if (when.kind === 'then') when = { kind: 'after', days: again ?? 7 };
        } else who = 'all';
      }
      if (
        who === undefined &&
        does.letter === 'remind' &&
        wrote &&
        only.length === 0 &&
        (open !== undefined || (d !== undefined && openOf(where, d) !== undefined))
      )
        who = 'open';
      if (who === undefined && does.letter === 'thank' && wrote && open !== undefined && only.length === 0) who = 'done';
    }
    if (does.do === 'tell' && who === undefined && prev !== undefined && prev.who === 'open' && conds.length === 0) who = 'open';
    if (who === 'open' && stops.length === 0) who = 'all';
    if (who === 'done' && when.kind === 'then') when = { kind: 'done' };
    if (does.do === 'file') {
      const itself = prev?.do === 'figure' && !/\b(?:list|rows|everyone|all)\b/i.test(rows) && (rows === '' || PRONOUN.test(rows));
      does = {
        ...does,
        ...(sort !== undefined ? { sort } : {}),
        ...(each !== undefined ? { each } : {}),
        ...(itself ? { made: true as const } : {}),
      };
    }
    add({ when, who: who ?? 'all', ...(only.length > 0 ? { only } : {}), ...does });
    mark();
    const every0 = told.find((y) => y.again !== undefined)?.again;
    if (does.do === 'write' && does.again === undefined && every0 !== undefined) often[stops[stops.length - 1]!.id] = every0;
    if (x.more !== undefined) add({ when: { kind: 'then' }, who: who ?? 'all', ...(only.length > 0 ? { only } : {}), ...x.more });
  }
  if (stops.length === 0) return undefined;

  // what shows that somebody is done, where one of the steps needs to know it
  if (d !== undefined && open === undefined && !answer && (counted || stops.some((s) => s.who !== 'all'))) open = openOf(where, d);
  // "ask everyone who got a sample for feedback … until they have given it": the column that is asked for, and has gaps
  if (
    d !== undefined &&
    open === undefined &&
    !answer &&
    (stops.some((s) => s.who !== 'all' || (s.do === 'write' && s.again !== undefined)) ||
      pieces.some((y) => [...y.leads, ...y.inside].some((z) => STOPS.test(z))))
  )
    open = gapSaid(t, d, where);
  // "ask if they want to renew, chase after 10 days": chased are those who have not answered
  const asksThem = stops.findIndex((s) => s.do === 'write' && s.say !== undefined && /^(?:Please let us know|Could you)/.test(s.say));
  if (
    d !== undefined &&
    open === undefined &&
    !answer &&
    asksThem >= 0 &&
    openOf(where, d) === undefined &&
    stops.some((s, k) => k > asksThem && s.do === 'write' && s.letter === 'remind' && s.only === undefined)
  )
    answer = true;
  const wrote = stops.findIndex((s) => s.do === 'write');
  // "write to those who have not paid, give them ten days, then write again": again to those who still have not
  if (d !== undefined && open === undefined && !answer && wrote >= 0) {
    const state = openOf(where, d);
    const later = (s: Stop, k: number) =>
      k > wrote &&
      s.who === 'all' &&
      s.only === undefined &&
      (s.do === 'call' || (s.do === 'write' && s.say === undefined && (s.letter === 'first' || s.letter === 'remind'))) &&
      stops.slice(wrote + 1, k + 1).some((y) => y.when.kind !== 'then');
    if (state !== undefined && stops.some(later)) {
      open = state;
      stops.forEach((s, k) => {
        if (later(s, k)) stops[k] = { ...s, who: 'open' } as Stop;
      });
    }
  }
  const ending = () => open !== undefined || answer;
  let done = stops.map((s): Stop =>
    !ending() && s.who !== 'all' ? ({ ...s, who: 'all', when: s.when.kind === 'done' ? { kind: 'then' } : s.when } as Stop) : s,
  );
  if (ending())
    done = done.map((s) =>
      s.do === 'write' && s.again === undefined && often[s.id] !== undefined && s.who !== 'done'
        ? { ...s, again: { days: often[s.id]!, most: 5 } }
        : s,
    );
  // reminded after a first letter are those who are not done
  if (ending() && wrote >= 0)
    done = done.map((s, k) =>
      k > wrote &&
      s.who === 'all' &&
      s.only === undefined &&
      ((s.do === 'write' && s.letter === 'remind') || (s.do === 'call' && s.when.kind === 'then'))
        ? ({ ...s, who: 'open' } as Stop)
        : s,
    );
  // "remind them two days later and tell me who has not replied": not in the same minute, but after as long again
  done = done.map((s, k) => {
    const last = done[k - 1];
    if (
      k <= wrote ||
      s.do === 'write' ||
      s.who !== 'open' ||
      s.when.kind !== 'then' ||
      last?.do !== 'write' ||
      last.who === 'done' ||
      new RegExp(`\\bby\\s+${DAYNAME}\\b`, 'i').test(last.say ?? '')
    )
      return s;
    const days = last.again?.days ?? (last.when.kind === 'after' ? last.when.days : 7);
    return { ...s, when: { kind: 'after', days } } as Stop;
  });
  // told at a later time, after they were written to: who is left is what there is to say
  if (d !== undefined && wrote >= 0) {
    const later = done.findIndex(
      (s, k) => k > wrote && s.do === 'tell' && s.when.kind !== 'then' && s.who === 'all' && s.note === undefined,
    );
    const state = open ?? (answer ? undefined : openOf(where, d));
    if (later >= 0 && (state !== undefined || answer)) {
      open = state;
      done = done.map((s, k) => (k === later ? ({ ...s, who: 'open' } as Stop) : s));
    }
  }
  // "ask them to confirm by Thursday and tell me who is missing": there is nothing to tell before that day
  const said0 = done.findIndex((s) => s.do === 'write' && s.say !== undefined && new RegExp(`\\bby\\s+${DAYNAME}\\b`, 'i').test(s.say));
  if (said0 >= 0) {
    const one = done[said0]!;
    const by = new RegExp(`\\bby\\s+(${DAYNAME})\\b`, 'i').exec(one.do === 'write' ? one.say! : '')![1]!;
    const next = done[said0 + 1];
    if (next !== undefined && next.do === 'tell' && next.when.kind === 'then' && next.note === undefined)
      done = done.map((s, k) =>
        k === said0 + 1
          ? ({
              ...s,
              when: { kind: 'on', weekday: DAYS.indexOf(by.toLowerCase()) },
              ...(ending() || openOf(where, d!) !== undefined ? { who: 'open' as const } : {}),
            } as Stop)
          : s,
      );
    if (d !== undefined && !ending() && done.some((s) => s.who === 'open')) open = openOf(where, d);
  }
  // reminded are those who still need it, not everybody who ever did
  if (
    open !== undefined &&
    d !== undefined &&
    done.some((s) => s.do === 'write' && s.letter === 'remind' && s.who === 'all' && s.only === undefined) &&
    !where.some((c) => open!.some((y) => y.column === c.column))
  )
    where = [...where, ...open];
  // days of the own row pick who starts; the same days as a condition would leave out who is to come
  const byDay = new Set(done.flatMap((s) => (s.when.kind === 'day' ? [s.when.column] : [])));
  const near = where.find((c) => byDay.has(c.column) && c.test.startsWith('date_'));
  if (near !== undefined) {
    // "remind who renews next week, then two days before": the first is so many days before as well
    const ahead = near.test === 'date_within' ? near.days : near.test === 'date_after' || near.test === 'date_before' ? 7 : undefined;
    const one = done[0]!;
    if (ahead !== undefined && one.when.kind === 'then' && forEachDoes(one))
      done = [{ ...one, when: { kind: 'day', column: near.column, days: -ahead } } as Stop, ...done.slice(1)];
    where = where.filter((c) => !(byDay.has(c.column) && c.test.startsWith('date_')));
  }
  // each one as they come: "send every new member a welcome", a day of their own row
  if (
    start.kind === 'now' &&
    d !== undefined &&
    (comes ||
      byDay.size > 0 ||
      /\b(?:every|each|any|all)\s+new\b|\b(?:welcome|greet)\s+(?:the\s+|our\s+)?new\b|\bwhenever\b|\bas\s+they\s+(?:come|join|arrive|sign)\b|\bas\s+soon\s+as\s+(?:they|someone|somebody)\s+(?:join|sign|come|arrive)/i.test(
        t,
      ))
  )
    start = { kind: 'each' };

  const through = done.some((s) => s.when.kind !== 'then' || (s.do === 'write' && s.again !== undefined)) || (counted && wrote >= 0);
  // one step, once or at a time, is what a way, a watch or a file is for already
  if (done.length === 1 && done[0]!.do === 'tell') return undefined;
  // of two things asked, one could not be read: that is said here, where another reading would pass over it
  if (done.length < 2 && !through && !lostOne && !done.some((s) => s.do === 'file' && s.each !== undefined)) return undefined;
  // a part that nothing was made of is said on the last step, so that nobody finds out later
  const told0 = new Set(Object.values(doubts).flat());
  const left = [...new Set(unused.map((u) => u.trim()).filter((u) => /\s/.test(u) && !told0.has(u)))];
  const end = done.at(-1);
  if (left.length > 0 && end !== undefined) doubts[end.id] = [...(doubts[end.id] ?? []), ...left];
  const words = new Set(unused.map((u) => u.trim()).filter((u) => u !== '' && !GLUE.has(u) && !DOING.has(u) && !NOISE.test(u)));
  return {
    plan: {
      name: nameFor(done, d, where),
      ...(d !== undefined ? { about: d.id } : {}),
      where,
      ...(top !== undefined ? { top } : {}),
      start,
      ...(open !== undefined && d !== undefined ? { open } : {}),
      ...(answer && d !== undefined ? { answer: true as const } : {}),
      stops: done.slice(0, PLAN_LIMITS.stops),
    },
    unused: [...words].slice(0, 8),
    unknown: [...new Set(unknown)],
    // what was not understood of who it is for bears on everybody who is written to
    doubts: Object.fromEntries(
      done.flatMap((s, i) => {
        const all = [
          ...new Set([...(doubts[s.id] ?? []), ...(s.do === 'write' && i === done.findIndex((y) => y.do === 'write') ? base : [])]),
        ];
        // what a person will say themselves is on the step already; who is not here is said apart
        const asked = s.when.kind === 'asked' ? s.when.words : undefined;
        const names0 = new Set(unknown.map((u) => u.toLowerCase()));
        const left0 = all.filter((u) => u !== asked && !names0.has(u.toLowerCase()));
        return left0.length === 0 ? [] : [[s.id, left0.slice(0, 6)] as const];
      }),
    ),
    ...(near0.length > 1 ? { lists: near0 } : {}),
  };
}

/** A name to keep it by: what it is about, in two or three words. A person changes it. */
export function nameFor(stops: readonly Stop[], d: Dataset | undefined, where: readonly Cond[]): string {
  const low = (s: string) => (/^\p{Lu}[\p{Ll}\s]/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
  const label = d === undefined ? undefined : low(d.label.replace(/\.[A-Za-z0-9]{1,5}$/, ''));
  const day = stops.find((s) => s.when.kind === 'day')?.when;
  const c = where[0];
  const v = String(c?.value ?? '');
  const cond =
    c === undefined
      ? undefined
      : c.test === 'empty' ||
          (c.test === 'equals' && /^(?:no|n|false)$/i.test(v)) ||
          (c.test === 'not_equals' && /^(?:yes|y|true)$/i.test(v))
        ? `${/ed$|^paid$|^done$/i.test(c.column) ? 'not' : 'no'} ${low(c.column)}`
        : c.test === 'equals' && !/^(?:yes|y|true)$/i.test(v)
          ? low((c.or ?? [v]).join(' or '))
          : undefined;
  const page = stops.find((s) => s.do === 'page' || s.do === 'figure');
  const name =
    label === undefined
      ? page !== undefined && 'ask' in page
        ? (phraseOf(page.ask) ?? 'This job').replace(/^(?:an?|the)\s+/i, '')
        : 'This job'
      : day !== undefined && day.kind === 'day'
        ? `${label}: ${low(day.column)}`
        : cond !== undefined
          ? `${label}: ${cond}`
          : label;
  const s = name.trim().slice(0, 60);
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
}
