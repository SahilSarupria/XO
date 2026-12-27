/** ADR 0137 — what somebody wants written, read from their words: what kind of page, to whom, about what. The words of a business come from its files. */
import { bare, sayIn, toThem } from '@xo/ways';
import type { What } from './page.js';

export type Gist = 'thanks' | 'sorry' | 'invite' | 'remind' | 'congratulate' | 'welcome';
export interface Asked {
  readonly what: What;
  /** What they called it: "quote", "thank you note". */
  readonly called: string;
  readonly text: string;
  /** The request without the words that name the page. */
  readonly rest: string;
  /** What stands before that name: "holiday" in "a holiday notice". */
  readonly kind?: string;
  readonly gist?: Gist;
  /** An answer to something they wrote or said. */
  readonly reply?: true;
  /** What they said, asked or want, as the person put it. */
  readonly theirs?: { readonly asks: boolean; readonly what: string };
  /** What is to be said, in the reader's words. */
  readonly say?: string;
  readonly about?: string;
  /** For everybody here, not for one person outside. */
  readonly team?: true;
  /** For everybody of a list: "all volunteers". */
  readonly every?: string;
  /** Only where somebody or something that is here is meant: the words alone do not say that a page is wanted. */
  readonly loose?: true;
}
const NOUNS: readonly (readonly [What, string])[] = [
  [
    'message',
    'thank[- ]you(?:\\s+(?:note|letter|card|e-?mail|message))?|letter|e-?mail|message|reply|response|answer|invitation|apology|reminder|memo|(?:cover(?:ing)?\\s+)?note',
  ],
  ['paper', 'price\\s+list|list\\s+of\\s+prices|quote|quotation|estimate|statement|receipt|bill|proposal|offer'],
  ['summary', 'summary|report|overview|recap|round-?up|update|write-?up'],
  ['steps', 'rules|check-?list|to-?do\\s+list|instructions|guide|how-?to|procedure|steps|manual'],
  [
    'notice',
    'job\\s+(?:ad|advert|advertisement|post|posting|description)|vacancy|notice|post|poster|flyer|leaflet|announcement|sign|advert|advertisement|ad|article|newsletter|agenda|caption|web\\s*page|blog(?:\\s+post)?',
  ],
];
const ALL = NOUNS.map(([, w]) => w).join('|');
const VERB =
  '(?:write|draft|compose|prepare|make|create|do|put\\s+together|come\\s+up\\s+with|give|get|send|design|produce|raise|type|word|i\\s+need|we\\s+need|need)';
const HEAD = new RegExp(
  `^(?:${VERB}(?:\\s+(?:up|out|down|off))?\\s+(?:(?:me|us)\\s+)?(?:up\\s+)?)?(?:(?:an?|the|our|my|some|another|one)\\s+)?((?:(?!(?:to|for|about|of|that|and|into|with|from|by|on|in)\\b)[\\p{L}\\p{N}-]+\\s+){0,4}?)(${ALL})s?\\b(?!\\s+(?:every|each|all)\\b)\\s*`,
  'iu',
);
const kindOf = (noun: string): What => NOUNS.find(([, w]) => new RegExp(`^(?:${w})s?$`, 'i').test(noun))![0];
const INTO = new RegExp(
  `^(?:turn|make|change|convert)\\s+(.+?)\\s+into\\s+(?:an?\\s+|the\\s+)?((?:[\\p{L}\\p{N}-]+\\s+){0,4}?)(${ALL})s?\\b\\s*(.*)$`,
  'iu',
);
const SHORT = /^(?:summari[sz]e|sum\s+up|recap)\s+(.+)$/i;
const TO = /^(?:(re)ply|(re)spond|(an)swer|write(?:\s+(ba)ck)?)\s+(?:to\s+)?(.+)$/i;
const ONE =
  /^(thank|apologi[sz]e\s+to|say\s+sorry\s+to|congratulate|welcome|invite|remind|tell|ask|e-?mail|message|inform|notify|text|let)\s+(.+)$/i;
const LOOSE =
  /^(?:make|prepare|create|write|draft|raise|produce|do)\s+(?:(?:me|us)\s+)?an?\s+((?:[\p{L}-]+\s+){0,2}?[\p{L}-]+)\s+(?:for|to|of|from)\s+/iu;
const NOT =
  /^(?:list|table|chart|graph|picture|diagram|plan|schedule|rota|workflow|copy|backup|goal|watch|certificate|card|badge|pass|ticket|form|label|contract|agreement|timetable|presentation|reminder|spreadsheet|file|folder|account|user|logo|video|image)s?$/i;

const SIZE =
  /^(?:short|long|quick|brief|small|simple|nice|friendly|polite|formal|firm|kind|warm|new|good|great|professional|personal|one|two|page|single|full|detailed|draft|first|final|little|clear|proper|printable|weekly|monthly|daily|yearly|annual|quarterly|a4|step-by-step)$/i;

const gistOf = (t: string): Gist | undefined =>
  /\bapolog|\bsorry\b/i.test(t)
    ? 'sorry'
    : /\bthank(?!s\s+to)/i.test(t)
      ? 'thanks'
      : /\binvit/i.test(t)
        ? 'invite'
        : /\bcongratulat/i.test(t)
          ? 'congratulate'
          : /^\s*(?:remind|(?:\S+\s+){0,3}reminder)\b/i.test(t)
            ? 'remind'
            : /\bwelcom(?:e|ing)\s+(?:e-?mail|letter|message|note|to\b|our\b|\p{Lu})/iu.test(t)
              ? 'welcome'
              : undefined;
const THEIRS =
  /\b(?:who|which|as\s+they|they)\s+(?:has\s+|have\s+|had\s+)?(says?|said|complain\w*|claims?|thinks?|feels?|asks?|asked|wants?|wanted|wonders?|is\s+asking|are\s+asking|wrote|told\s+us|is\s+unhappy|are\s+unhappy|is\s+angry)\s+(?:us\s+)?(?:that\s+|about\s+|for\s+|with\s+|to\s+know\s+)?(.{3,})$/i;
const TEAM =
  /\b(?:to|for)\s+(?:the\s+|our\s+|my\s+|all\s+(?:the\s+|our\s+)?)?(?:whole\s+|entire\s+)?(?:team|staff|everyone(?:\s+here)?|everybody(?:\s+here)?|colleagues|crew|employees)\b/i;
const EVERY =
  /\b(?:to|for)\s+(?:(?:all|every|each)\s+(?:of\s+)?(?:the\s+|our\s+|my\s+)?(\p{L}{3,}(?:\s+(?!about|that|who|whose|with|to|in|on|asking|saying)\p{L}+)?)|(?:the|our|my)\s+((?!owners|boss|press|news)\p{L}{3,}s)\b(?!['’]))/iu;

export function readAsk(asked: string): Asked | undefined {
  const text = bare(asked);
  if (text.length < 4 || text.length > 1500) return undefined;
  const make = (what: What, called: string, rest: string, more: Partial<Asked> = {}): Asked => {
    const theirs = THEIRS.exec(text);
    const g = gistOf(text);
    const at = theirs === null ? undefined : { asks: /^(?:ask|want|wonder|is\s+ask|are\s+ask)/i.test(theirs[1]!), what: theirs[2]!.trim() };
    const plain = theirs === null ? text : text.slice(0, theirs.index);
    const about = /\b(?:about|regarding|concerning|on\s+the\s+subject\s+of)\s+(.{3,})$/i.exec(plain)?.[1]?.trim();
    const said = at !== undefined || g === 'thanks' || g === 'sorry' ? undefined : sayIn(plain);
    // whatever stands after "that" is what is to be said, whoever does it
    const that = /\bthat\s+(.{4,})$/i.exec(plain)?.[1];
    const say =
      said !== undefined && !/^This is about /.test(said.say)
        ? toThem(said.say)
        : at === undefined && g !== 'thanks' && g !== 'sorry' && that !== undefined
          ? toThem(that)
          : undefined;
    return {
      what,
      called: called.toLowerCase().replace(/\s+/g, ' ').trim(),
      text,
      rest: rest.trim(),
      ...(g !== undefined ? { gist: g } : {}),
      ...(at !== undefined ? { theirs: at } : {}),
      ...(say !== undefined ? { say } : {}),
      ...(about !== undefined ? { about } : {}),
      ...(TEAM.test(text) ? { team: true as const } : {}),
      ...(TEAM.test(text) || !EVERY.test(text) ? {} : { every: (EVERY.exec(text)![1] ?? EVERY.exec(text)![2]!).toLowerCase() }),
      ...more,
    };
  };
  const into = INTO.exec(text);
  if (into !== null) return make(kindOf(into[3]!), into[3]!, `${into[1]!} ${into[4]!}`);
  const short = SHORT.exec(text);
  if (short !== null) return make('summary', 'summary', short[1]!);
  const to = TO.exec(text);
  if (to !== null && !HEAD.test(text)) {
    const back = to[1] ?? to[2] ?? to[3] ?? to[4];
    const direct = /^(?:reply|respond|write)(?:\s+back)?\s+to\b/i.test(text);
    if (direct)
      return make('message', back !== undefined ? 'reply' : 'message', to[5]!, back !== undefined ? { reply: true } : { loose: true });
  }
  const head = HEAD.exec(text);
  // "send everybody a reminder", "the report shows": a verb that asks for it, or the page's name at the very start with what it is for
  if (
    head !== null &&
    // "email the customers" is something to do, "email to the customers" something to write
    (new RegExp(`^${VERB}\\b`, 'i').test(text) ||
      /^(?:to|for|about|of|that|on|from|asking|saying|telling|with)\b/i.test(text.slice(head[0].length))) &&
    !/\?\s*$/.test(asked)
  ) {
    const noun = head[2]!;
    const rest = text.slice(head[0].length);
    // "an update to Timo that …" is for him; "a report to the board" is a report
    const what = /^(?:update|round-?up|recap)$/i.test(noun) && /^to\s+/i.test(rest) ? 'message' : kindOf(noun);
    const kind = head[1]!
      .trim()
      .split(/\s+/)
      .filter((w) => w !== '' && !SIZE.test(w))
      .join(' ');
    if (!(what === 'message' && /^(?:give|get|send)\b/i.test(text) && !/\bto\s+/i.test(rest)))
      return make(what, noun, rest, {
        ...(kind !== '' ? { kind } : {}),
        ...(/^(?:reply|response|answer)$/i.test(noun) ? { reply: true as const } : {}),
      });
  }
  const one = ONE.exec(text);
  if (one !== null) return make('message', gistOf(text) === 'sorry' ? 'apology' : 'message', one[2]!, { loose: true });
  const loose = LOOSE.exec(text);
  if (loose !== null && !NOT.test(loose[1]!.split(/\s+/).at(-1)!))
    return make('paper', loose[1]!, text.slice(loose[0].length), { loose: true });
  return undefined;
}
