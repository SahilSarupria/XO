/** ADR 0144 — which columns somebody asks for, in their own words; and whether they want a row for each paper or for each line on it. */
import { IN_MONEY, PAPERS_CALLED, WRITTEN_OUT } from './lexicon/called.js';
import { CONCEPTS, PAPER_WORD, SAME, type Concept } from './lexicon/concepts.js';
import type { Kind } from './values.js';

export interface Want {
  /** The heading of the column: their words, tidied. */
  readonly title: string;
  readonly concept?: string;
  /** What tells it from others of its kind ("visit" of a visit date), each word as its family. */
  readonly own: readonly string[];
  /** The kind of paper it names ("order" of an order number): it tells one number from another, and is often left out in print. */
  readonly paper?: readonly string[];
  readonly kind: Kind | 'any';
}
const STOP = new Set(
  'a an the of to for from by on in at it its is are was were be been has have had that this these those with as per each one ones every and or their they them our we us my i you your his her which what when where who whom how many much do does did will can not any all been being there then so if into onto off up out over same thing things please give me show list'.split(
    ' ',
  ),
);
const FAMILY = new Map<string, string>();
export const stem = (w: string): string => {
  const s = w.toLowerCase();
  if (s.length <= 4) return s.replace(/s$/, (x) => (s.length > 3 && !/ss$/.test(s) ? '' : x));
  return s.replace(/(?:ies|ied)$/, 'y').replace(/(?:ings?|ed|es|s|e)$/, (x) => (/ss$/.test(s) && x === 's' ? x : ''));
};
for (const line of SAME) for (const w of line) FAMILY.set(stem(w), stem(line[0]!));
export const family = (w: string): string => FAMILY.get(stem(w)) ?? stem(w);

/** A label or a request in plain small words: "Ref. No.:" and "reference #" are both "reference number". */
export function norm(s: string): string {
  return ` ${s} `
    .toLowerCase()
    .replace(/\be-?mail/g, 'email')
    .replace(/\bcheck[- ](in|out)\b/g, 'check$1')
    .replace(/\bsub-total\b/g, 'sub total')
    .replace(/(?<=\s)(?:no|nr|num|nbr|№|nº)\.?(?=[\s:#)]|$)|#/g, ' number ')
    .replace(WRITTEN_OUT[0]![0], WRITTEN_OUT[0]![1])
    .replace(/\breg\b\.?(?= number)/g, 'registration')
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}%]+/gu, ' ')
    .trim();
}
/** Words of a label that only say where or of what: "site" in "time on site", which is a time. */
export function aside(label: string): ReadonlySet<string> {
  const m = /^(.+?)\s(?:on|of|at|for|in|per)\s(.+)$/i.exec(norm(label));
  if (
    m === null ||
    /^(?:the )?(?:date|day|number|name|time|amount|total|sum|value|price|cost|count|type|kind|place|signature|title|period|reason|details?)$/.test(
      m[1]!,
    ) === false
  ) {
    if (m !== null && specific(m[1]!).length > 0) return new Set(specific(m[2]!).map(family));
  }
  return m !== null && /^time$/.test(m[1]!) ? new Set(specific(m[2]!).map(family)) : new Set();
}
export const specific = (s: string): string[] =>
  norm(s)
    .split(' ')
    .filter((w) => w !== '' && !STOP.has(w) && !PAPER_WORD.test(w) && !/^\d+$/.test(w));

const KIND: readonly (readonly [RegExp, Kind])[] = [
  [/\b(?:date|when|day|born|birth|until|deadline|arriv\w*|check ?in|check ?out|departs?|departure|begins?|starts?|ends?|ready)\b/, 'date'],
  [IN_MONEY, 'money'],
  [
    /\b(?:how many|number of|count|quantity|qty|nights|hours|minutes|miles|mileage|weight|score|average|units|points|days|pages|people)\b/,
    'number',
  ],
];
const TIDY = /^(?:and |the |a |an |their |its |our |also |then |plus |with |of |for |just )+/i;

export function wantOf(phrase: string): Want | undefined {
  const said = phrase
    .trim()
    .replace(/[?.!]+$/, '')
    .replace(TIDY, '')
    .trim();
  const n = norm(said)
    .replace(/\b(?:on|of|for|from) (?:it|them|each|each one|each paper|every one|all of them)$/, '')
    .trim();
  if (n === '') return undefined;
  // "how much to renew": an amount, whatever else the words are used for
  const amount = /^how much\b/.test(n);
  const c: Concept | undefined = CONCEPTS.find((x) => x.asks.test(n) && (!amount || x.kind === 'money'));
  const own = specific(said).filter((w) => !(c?.plain ?? /^$/).test(w));
  const from = c?.id === 'sender' ? [] : [...new Set(own.map(family))];
  const kind = c !== undefined && c.kind !== 'any' ? c.kind : amount ? 'money' : (KIND.find(([re]) => re.test(n))?.[1] ?? 'any');
  // "order number" and "date" are called what they were called; a question gets the thing's own name
  const question = /^(?:who|what|when|where|which|how|is|are|does|do)\b/i.test(said) || said.split(/\s+/).length > 5;
  const title = question && c !== undefined ? named(c, from) : said.replace(/\s+/g, ' ').replace(/^./, (x) => x.toUpperCase());
  const paper = c?.id === 'number' || c?.id === 'date' ? n.split(' ').filter((x) => PAPER_WORD.test(x)) : [];
  return {
    title: title.slice(0, 60),
    ...(c !== undefined ? { concept: c.id } : {}),
    own: from,
    ...(paper.length > 0 ? { paper } : {}),
    kind,
  };
}
const named = (c: Concept, own: readonly string[]) =>
  own.length > 0 && c.id === 'date' ? `${own[0]!.replace(/^./, (x) => x.toUpperCase())} date` : c.title;
export const conceptOf = (id: string | undefined): Concept | undefined => CONCEPTS.find((c) => c.id === id);

export interface Asked {
  readonly wants: readonly Want[];
  /** A row for each line on the papers, not for each paper. */
  readonly lines: boolean;
  /** They want it added up. */
  readonly sum: boolean;
  /** The list of theirs the rows are to go into, as they call it. */
  readonly into?: string;
  /** Words that were no column. */
  readonly left: readonly string[];
}
const LINES =
  /\b(?:every|each|all(?: of)?(?: the)?|the)\s+(?:single |individual )?(?:line ?items?|items?|lines?|transactions?|entr(?:y|ies)|products?|articles?|expenses?|positions?|things)\b(?! (?:number|total|date))|\bline items\b|\b(?:one|a)\s+(?:row|line)\s+(?:per|for\s+(?:each|every))\s+(?:product|item|line|thing|article|transaction|entry|expense|position)\b|\bitemi[sz]ed?\b|\bitem by item\b|\bline by line\b|\bwhat (?:was|we|did we|they) (?:buy|bought|order(?:ed)?|deliver(?:ed)?|sold)\b/i;
const THESE = String.raw`(?:(?:all|each|every|any)(?:\s+(?:of|one\s+of))?\s+)?(?:these|this|them|those|it|the)(?:\s+attached)?(?:\s+(?:\d+|two|three|four|five|six|ten|few|lot))?(?:\s+(?:${PAPERS_CALLED}))?`;
const MADE = String.raw`(?:(?:a|an|one|my|the|our|some)\s+)?(?:new\s+|single\s+|simple\s+|proper\s+|nice\s+)?(?:excel|google)?\s*(?:tables?|lists?|spread ?sheets?|sheets?|excel|csv|file|columns?|rows?|overview|register|log)(?:\s+(?:file|sheet|form))?`;
/** "an expense list": what the table is of, where it is said what the papers are to be turned into. */
const MADE_OF = String.raw`(?:(?:a|an|one|my|our)\s+)(?:new\s+|single\s+|simple\s+)?(?:\p{L}+\s+)?(?:table|list|spread ?sheet|sheet|overview|register|log)`;
const LEAD = new RegExp(
  String.raw`^\s*(?:(?:(?:can|could|would|will)\s+(?:you|xo|we)|please|pls|hi|hello|hey|xo|ok|now|so|and|just|kindly|let'?s|i\s+(?:need|want|would\s+like|'?d\s+like)(?:\s+(?:you\s+)?to|\s+from\s+you)?|i'?d\s+like(?:\s+(?:you\s+)?to)?|we\s+need|needs?|want)[\s,]+)*(?:(?:help\s+me\s+)?(?:put|take|pull|get|give|list|show|tell|extract|find|note|write|collect|copy|type|read|make|turn|enter|record|log|create|build|scan|itemi[sz]e|pick|grab|capture|convert|transcribe|gather|compile|sort|key|fill|add|do)(?:\s+(?:me|us))?(?:\s+(?:up|out|down|off|in|through|together))?\s+)?`,
  'i',
);
const TAILS = [
  /[\s,]*(?:please|thanks|thank you|pls|asap|for me|for us|too|as well|if you can)\s*[.!?]*$/i,
  /[\s,]*(?:with\s+)?(?:one|a|1)\s+(?:row|line)\s+(?:per|for\s+(?:each|every))\s+\p{L}+(?:\s+\p{L}+)?\s*[.!?]*$/iu,
  new RegExp(String.raw`[\s,]*\b(?:in|into|to|as|on|onto)\s+${MADE}\s*[.!?]*$`, 'i'),
  new RegExp(String.raw`(?:^|[\s,]+)(?:into|to|as)\s+${MADE_OF}\s*[.!?]*$`, 'iu'),
  new RegExp(
    String.raw`[\s,]*\b(?:off|from|out\s+of|of|on|for|in|per)\s+(?:${THESE}|each|every\s*one|every\s+\p{L}+|each\s+(?:one|\p{L}+))\s*[.!?]*$`,
    'iu',
  ),
  /[\s,]*[.!?]+$/,
];
const HEADS = [
  // "a table of these with …", "an excel file: …"
  new RegExp(
    String.raw`^(?:${THESE}\s+)?(?:in(?:to)?\s+|as\s+|to\s+)?${MADE}(?:\s+(?:of|from|for|out\s+of)\s+${THESE})?\s*(?:[:,-]|with|showing|that\s+(?:shows?|has|says?)|containing|listing|including|for|of|and|having)*\s*(?:columns?\s+(?:for|of)\s+)?`,
    'i',
  ),
  new RegExp(String.raw`^${THESE}\s*(?:[:,-]|with|showing|and)?\s+`, 'i'),
];
/** Words that say "all there is" and name no column. */
const ALL = new RegExp(
  String.raw`^(?:(?:the|all|any|every|each|full|whole|important|relevant|main|key|useful|needed)\s+)*(?:data|details?|information|info|everything|all|these|this|them|those|it|attached|text|contents?|figures?|facts?|${PAPERS_CALLED}|up|in|out|stuff|things?|rows?|lines?|columns?|fields?|values?|tables?|lists?)?(?:\s+(?:from|of|off|on|in|that|you|which)\b.*)?$`,
  'iu',
);
const ADDED =
  /\b(?:add(?:s|ed)?\s+(?:it\s+all\s+|them\s+(?:all\s+)?)?up|altogether|in\s+total|all\s+together|come\s+to|do\s+we\s+owe|(?:did|have|do)\s+(?:we|i)\s+(?:spend|spent|owe|pay|paid)|sum\s+(?:of|up)|grand\s+total\s+of\s+(?:these|all|them)|total\s+of\s+(?:these|all|them))\b/i;

/** Words that are one thing together: "expiry date", "total tax", "who paid". */
const PAIR =
  /\b(?:numbers?|references?|names?|codes?|ids?|dates?|days?|totals?|amounts?|emails?|phones?|until|due)$|^(?:total|who|what|when|where|how)\b/;
/** "These are the new timesheets, …", "scan of receipts for March: …": what is there, and nothing that is wanted. */
const THERE = new RegExp(
  String.raw`^(?:(?:here|there|these|this|those|they|attached)\s*(?:are|is|'s|'re)\b|(?:a\s+|some\s+|my\s+|our\s+)?(?:scans?|photos?|pictures?|copies|pile|bunch|stack|batch|lot|couple)\s+of\b)[^,.:;]*$`,
  'i',
);
/** A sentence that only names the papers: "Delivery notes.", "Can you type up these forms?" */
const ONLY_PAPERS = new RegExp(String.raw`^(?:${THESE}|(?:\p{L}+\s+)?(?:${PAPERS_CALLED})(?:\s+(?:from|of|for|in)\s[^,;:]*)?)$`, 'iu');
/** The sentences and clauses that say what is wanted, in one line. */
function wanted(text: string): string {
  const one = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b(incl|excl|inc|ex)\.\s*(?=\p{L})/giu, '$1 ')
    // columns drawn with bars or pluses
    .replace(/\s*[|+]\s*/g, ', ');
  const parts = one.split(/(?<=\p{L}{4}[.?!:]|\?)\s+|(?<=^[^,]{8,60}),\s+/u);
  const said = parts.filter((p) => {
    const bare = p.replace(/[.?!:,]+$/, '').trim();
    return !THERE.test(bare) && !ONLY_PAPERS.test(bare.replace(LEAD, '').trim());
  });
  return said.length === 0 || said.length === parts.length ? one : said.join(', ');
}
/** What was asked: columns, lines or papers, a sum, a list they go into; no columns where nothing says which. */
export function readAsk(text: string): Asked {
  const said = wanted(text);
  const lines = LINES.test(said);
  const sum = ADDED.test(said);
  const onto =
    /\b(?:add|put|append|file|enter|log|book)\b.*?\b(?:to|into|onto|in|under)\s+(?:my|our|the)\s+(.{2,50}?)(?:\s+(?:list|table|sheet|spreadsheet|file|register|log))?\s*[.!]?$/i.exec(
      said,
    );
  const into =
    onto === null
      ? undefined
      : onto[1]!.replace(/^(?:list|table|sheet|spreadsheet|register|log)\s+(?:of|with|for)\s+(?:my\s+|our\s+|the\s+)?/i, '').trim();
  const rest = (wants: readonly Want[], left: readonly string[] = []): Asked => ({
    wants,
    lines,
    sum,
    left,
    ...(into !== undefined && !new RegExp(`^${MADE}$`, 'i').test(into) ? { into } : {}),
  });
  if (into !== undefined && /^(?:\w+\s+)?(?:these|this|them|those|it)\b/i.test(said.replace(LEAD, ' ').trim())) return rest([]);
  // "how much do we owe on these three?", "what do these add up to?"
  if (sum && /^(?:what|how\s+much)\b/i.test(said) && !said.includes(','))
    return rest([wantOf('who sent it')!, wantOf('date')!, wantOf('total')!]);
  let t = said;
  const trim = () => {
    for (let again = true; again;) {
      again = false;
      for (const re of TAILS) {
        const m = re.exec(t);
        if (m !== null && m[0] !== '' && (m.index > 0 || /^into\b/i.test(m[0]))) {
          t = t.slice(0, m.index);
          again = true;
        }
      }
    }
  };
  trim();
  t = t.replace(LEAD, '').trim();
  for (const re of HEADS) {
    const m = re.exec(t);
    if (m !== null && m[0].trim() !== '') t = t.slice(m[0].length).trim();
  }
  trim();
  if (lines) {
    const bare = t.replace(LINES, ' ');
    const w = /\b(?:with|showing|and|their|its)\b\s+(.*)$/i.exec(bare);
    t = w !== null ? w[1]! : bare.includes(',') ? bare.replace(/^[\s,]+|[\s,]+$/g, '') : '';
  }
  const wants: Want[] = [];
  const left: string[] = [];
  if (!ALL.test(t))
    for (const raw of t.split(/\s*(?:,|;|\n|&|\bplus\b|\band\s+also\b|\band\b|\bas well as\b)\s*/i)) {
      const part = raw.replace(LEAD, (m) => (/\b(?:out|up|down|off|me|us)\b/i.test(m) || m.trim() === '' ? '' : m)).trim();
      if (part === '' || ALL.test(part)) continue;
      const w = wantOf(part);
      if (w === undefined || w.title.length < 2) continue;
      // "date merchant": two of them with nothing between
      const each = part.split(/\s+/);
      const alone = each.length > 1 && each.length <= 4 ? each.map((x) => wantOf(x)) : [];
      if (alone.length > 0 && alone.every((x) => x?.concept !== undefined && x.own.length === 0) && !PAIR.test(norm(part))) {
        for (const x of alone) if (!wants.some((y) => y.concept === x!.concept)) wants.push(x!);
        continue;
      }
      if (w.concept === undefined && w.own.length === 0) {
        left.push(part);
        continue;
      }
      if (!wants.some((x) => x.title.toLowerCase() === w.title.toLowerCase())) wants.push(w);
    }
  return rest(wants.slice(0, 16), left);
}
