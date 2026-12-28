/** ADR 0164 — who does it, and what: "Ben to order …", "Order … (Ben)", "Ben orders …", "Ben: …", "I'll …", "… – Ben / Ilse", "Ben, can you …". */
import { BOTH, STATE, VERB } from './lexicon/words.js';
import { cap, NAME, type Names } from './names.js';

export interface Doer {
  readonly who: readonly string[];
  readonly text: string;
  /** The words plainly say that this person does this. */
  readonly strong: boolean;
  /** Nothing but the shape of the word says that this is a person. */
  readonly unsure?: true;
  /** "will", "has to": what follows is something to do, whatever the word. */
  readonly will?: true;
  /** What it is about, said in the same breath. */
  readonly about?: string;
}
const IRREGULAR: Readonly<Record<string, string>> = { does: 'do', goes: 'go', has: 'have', is: 'be' };
/** "orders" → "order". */
export const plainVerb = (v: string): string =>
  IRREGULAR[v] ??
  (/ies$/.test(v)
    ? v.replace(/ies$/, 'y')
    : /(?:ss|sh|ch|x|zz|o)es$/.test(v)
      ? v.replace(/es$/, '')
      : /s$/.test(v) && !/ss$/.test(v)
        ? v.replace(/s$/, '')
        : v);
const ONE = `(?:@[\\p{L}][\\p{L}\\d._-]*|${NAME}['’]s\\s+\\p{Ll}+|${NAME}|\\p{Ll}[\\p{L}'-]{1,20}|(?:[Tt]he\\s+)?\\p{L}+(?:\\s+(?:team|group|committee|department|board|leads?|managers?|heads|reps|staff|members|drivers|teachers|parents))?|(?:[Aa]ll|[Ee]very|[Ee]ach)\\s+(?:the\\s+)?\\p{Ll}+)`;
const SOME = `(${ONE}(?:\\s*(?:,|&|\\+|/|\\band\\b)\\s*${ONE}){0,4})`;
const WILL =
  "(?:(?:'ll|will)(?:\\s+be)?|(?:is|are|was|were)\\s+going\\s+to|(?:is|are|was|were)\\s+(?:asked|assigned|meant|supposed|due)\\s+to|has\\s+to|have\\s+to|needs?\\s+to|must|shall|should|can|promised\\s+to|offered\\s+to|volunteered\\s+to|to)";
const re = (s: string, f = 'u'): RegExp => new RegExp(s, f);
const FIRST = re(`^${SOME}\\s*(?:[:：]|\\s[-–—]|\\s*(?:->|→|=>))\\s*(.+)$`);
const WILLS = re(
  `^${SOME}\\s+(?:then\\s+|also\\s+|now\\s+)?(${WILL})\\s+(?:then\\s+|also\\s+|please\\s+|now\\s+|first\\s+)?(\\p{Ll}[\\p{L}-]+(?:ing)?)\\b\\s*(.*)$`,
);
const DOES = re(`^${SOME}\\s+(?:then\\s+|also\\s+|now\\s+)?(\\p{Ll}[\\p{L}-]+)\\b\\s*(.*)$`);
const PLEASE = re(`^${SOME}\\s*,?\\s+(?:please|pls|plz)\\s+(\\p{Ll}[\\p{L}-]+)\\b\\s*(.*)$`);
const ASKED = re(
  `^${SOME}\\s*(?:,|:|[-–—])\\s+(?:please\\s+)?(?:(?:can|could|will|would)\\s+you\\s+(?:please\\s+)?)?(\\p{Ll}[\\p{L}-]+)\\b\\s*(.*)$`,
);
const ME =
  /^(?:(?:and|so|then|ok(?:ay)?|yes|yeah|sure|right|good|perfect|great)[,.]?\s+)*[Ii](?:\s+(?:still|also|just|then|now))?(?:(?:'ll|\s+will|\s+am\s+to|'m\s+going\s+to|\s+am\s+going\s+to|\s+have\s+to|\s+need\s+to|\s+must|\s+should|\s+can)\s+(?:then\s+|also\s+)?(\p{Ll}[\p{L}-]+)|(?:'m|\s+am)\s+(\p{Ll}[\p{L}-]+ing)|\s+(\p{Ll}[\p{L}-]+))\b\s*(.*)$/iu;
const LAST = re(
  `^(.{3,}?)\\s*(?:\\(\\s*${SOME}\\s*(?:[,;:–—-]\\s*)?\\)|\\[\\s*${SOME}\\s*\\]|\\s[-–—|]\\s*${SOME}|(?:->|→|=>|\\|)\\s*${SOME})\\s*(?:[,;–—|-]\\s*)?[.!]?$`,
);
const OWNER = re(
  `^(.{3,}?)[\\s,;.(\\[|–—-]*\\b(?:owners?|leads?|responsible|assigned\\s+to|assignees?|who|resp\\.?|dri|owned\\s+by|handled\\s+by|led\\s+by)\\s*[:=]?\\s+${SOME}\\s*[)\\]]?[.!]?$`,
  'iu',
);
const AFTER = re(
  `^(.{6,}?)[,;.–—-]\\s+${SOME}\\s+(?:(?:is|are)\\s+(?:looking\\s+after|taking\\s+care\\s+of|handling|on|doing|responsible\\s+for|in\\s+charge\\s+of)|looks?\\s+after|takes?\\s+care\\s+of|handles?|does|do|will\\s+(?:do|handle|take\\s+care\\s+of|look\\s+after|sort)|takes?|sorts?|has|owns?)\\s+(?:this|that|it|them|these)(?:\\s+(?:on|out|up|over|one))?[.!]?$`,
);
const AT = /(?:^|\s)@([\p{L}][\p{L}\d._-]*)/gu;
/** "Rent would be …", "Release moves to Friday": a thing, and no doing. */
export const isThing = (t: string): boolean => {
  const m = /^(\S+)\s+(\S+)(?:\s+(\S+))?/.exec(t);
  if (m === null) return false;
  if (!BOTH.test(m[1]!)) return /^(?:of|was|were|is|are|has|have|had|would|will|could|should|can|may|might)$/i.test(m[2]!);
  return (
    /^\S+\s+\p{Ll}+\s+(?:is|are|was|were|will|has|have|stays?|goes|remains?|moves?|starts?|ends?|opens?|closes?|costs?|needs?|comes?|takes?|happens?)\b/iu.test(
      t,
    ) ||
    /^\S+\s+(?:for|of|in|on|at|from)\b.*\s(?:is|are|was|were|will|has|have|goes|stays)\s/i.test(t) ||
    /^(?:of|was|were|is|are|has|have|had|would|will|could|should|can|may|might|max\.?|min\.?|around|about|approx\.?|up|~?\d[\d.,]*|at|per|until|from|goes|stays|moves)$/i.test(
      m[2]!,
    ) ||
    (/^\p{Ll}+s$/u.test(m[2]!) && VERB.test(plainVerb(m[2]!)) && !/s$/.test(m[1]!))
  );
};
const HE = /^(?:s?he|they)$/i;
const RESP = re(
  `^${SOME}\\s+(?:(?:is|are|will\\s+be)\\s+(?:also\\s+)?(?:responsible\\s+for|in\\s+charge\\s+of|taking\\s+care\\s+of|looking\\s+after)|(?:will\\s+)?(?:takes?\\s+care\\s+of|looks?\\s+after))\\s+(.+)$`,
);
const ANDWILL = re(`^${SOME}\\s+\\p{Ll}[^.;]{3,90}?\\s+(?:and|who)\\s+(?:will|is\\s+going\\s+to)\\s+(\\p{Ll}[\\p{L}-]+)\\b\\s*(.*)$`);
const LETS = /^(?:so\s+)?(?:let's\s+(?:each|all|everybody|everyone)|(?:we|you)\s+(?:all|each))\s+(\p{Ll}+)\b\s*(.*)$/iu;
const HAVE = /^have\s+(.+?)\s+(?:done|ready|finished|sorted|fixed)\b\s*(.*)$/i;
const NOT_DOING =
  /^(?:be|have|think|know|want|like|love|hope|feel|agree|suggest|propose|mention|say|explain|believe|worry|recommend|see|mean|seem|need)$/i;
/** "The board asked the director to present …" */
const TOLD = re(`\\b(?:asked|asks|told|instructed|requested|invited)\\s+${SOME}\\s+to\\s+(\\p{Ll}[\\p{L}-]+)\\b\\s*(.*)$`);

/** Who does what in these words. `sure`: they stand under a heading that lists what people do. */
export function doerIn(text: string, names: Names, o: { readonly sure?: boolean } = {}): Doer | undefined {
  const t = text
    .replace(/[’‘]/g, "'")
    .replace(/(\p{L})'ll\b/gu, '$1 will')
    .trim();
  const sure = o.sure === true;
  const give = (who: readonly string[], what: string, strong: boolean): Doer => {
    const w = what
      .trim()
      .replace(/^[-–—:,;]\s*/, '')
      .replace(/\s*[,;:–—-]$/, '');
    return { who, text: cap(w), strong, ...(who.length === 0 || who.some((x) => names.guessed(x)) ? { unsure: true as const } : {}) };
  };
  let m = LETS.exec(t);
  if (m !== null && VERB.test(m[1]!)) return give(['everyone'], `${m[1]!} ${m[2]!}`, true);
  m = ME.exec(t);
  if (m !== null) {
    const h = HAVE.exec(`${m[1] ?? ''} ${m[4]!}`.trim());
    if (h !== null) return give(['me'], `finish ${h[1]!} ${h[2]!}`, true);
    const v = m[1] ?? (m[2] !== undefined ? ing(m[2]) : m[3]!);
    if ((VERB.test(v) || m[1] !== undefined || m[2] !== undefined) && !NOT_DOING.test(v) && !(m[3] !== undefined && /ed$/.test(v)))
      return give(['me'], `${v} ${m[4]!}`, true);
  }
  m = /^you\s+(?:will\s+|have\s+to\s+|need\s+to\s+|should\s+)?(\p{Ll}+)\s+(.+)$/iu.exec(t);
  if (m !== null && VERB.test(m[1]!) && !isThing(m[1]!))
    return { ...give(names.there.length === 1 ? [names.there[0]!] : [], `${m[1]!} ${m[2]!}`, true) };
  m = PLEASE.exec(t) ?? ASKED.exec(t);
  if (m !== null && VERB.test(m[2]!)) {
    const who = names.many(m[1]!, false);
    if (who !== undefined) return give(who, `${m[2]!} ${m[3]!.replace(/\?$/, '')}`, true);
  }
  m = WILLS.exec(t);
  // "Rahim will start as assistant" is news, and nothing he has to do
  if (m !== null && m[2] === 'to' && !VERB.test(m[3]!)) m = null;
  if (m !== null && /^(?:start\s+(?:as|with us|on|in)|join|leave\s+(?:us|the)|become|retire|move\s+to|be)\b/i.test(`${m[3]!} ${m[4]!}`))
    return undefined;
  if (m !== null) {
    const he = HE.test(m[1]!) ? names.he(m[1]!) : undefined;
    const who = he ?? names.many(m[1]!, true);
    const v = /\bbe$/.test(m[2]!) && /ing$/.test(m[3]!) ? ing(m[3]!) : m[3]!;
    if (who !== undefined && v !== 'be' && !NOT_DOING.test(v) && !/^(?:someone|somebody|anyone|we)$/i.test(m[1]!))
      return { ...give(who, `${v} ${m[4]!}`, true), will: true };
  }
  m = TOLD.exec(t);
  if (m !== null && VERB.test(m[2]!)) {
    const who = names.many(m[1]!, true);
    if (who !== undefined) return give(who, `${m[2]!} ${m[3]!}`, true);
  }
  m = RESP.exec(t);
  if (m !== null) {
    const who = names.many(m[1]!, true);
    if (who !== undefined) {
      const g = /^(\p{Ll}+ing)\b\s*(.*)$/u.exec(m[2]!);
      return give(who, g !== null && VERB.test(ing(g[1]!)) ? `${ing(g[1]!)} ${g[2]!}` : `take care of ${m[2]!}`, true);
    }
  }
  m = ANDWILL.exec(t);
  if (m !== null && VERB.test(m[2]!) && !NOT_DOING.test(m[2]!)) {
    const who = names.many(m[1]!, false);
    if (who !== undefined) {
      const about = t.slice(t.search(/\s\p{Ll}/u), t.search(/[\s,]+(?:and|who)\s+(?:will|is\s+going\s+to)\s/)).trim();
      return { ...give(who, `${m[2]!} ${m[3]!}`, true), about };
    }
  }
  m = AFTER.exec(t);
  if (m !== null) {
    const who = names.many(m[2]!, true);
    if (who !== undefined) return give(who, needed(m[1]!), true);
  }
  m = OWNER.exec(t);
  if (m !== null) {
    const who = names.many(m[2]!, true);
    if (who !== undefined) return give(who, m[1]!, true);
  }
  m = LAST.exec(t);
  if (m !== null) {
    const s = (m[2] ?? m[3] ?? m[4] ?? m[5])!;
    const who = names.many(s, sure || m[2] !== undefined || m[3] !== undefined);
    if (who !== undefined)
      return give(who, m[1]!, sure || (VERB.test(m[1]!.split(/\s+/)[0]!) && !isThing(m[1]!) && who.every((x) => !names.guessed(x))));
  }
  m = FIRST.exec(t);
  if (m !== null) {
    const who = names.many(m[1]!, sure);
    if (who !== undefined) return give(who, m[2]!, sure || (VERB.test(m[2]!.split(/\s+/)[0]!) && !isThing(m[2]!)));
  }
  m = DOES.exec(t);
  if (m !== null) {
    const v = plainVerb(m[2]!);
    const many = /,|&|\+|\/|\band\b/.test(m[1]!);
    if (/^(?:both|all|team|everyone else)$/i.test(m[1]!) && !sure) return undefined;
    // "Ben orders …" and "Ben and Anna order …", not "Ben order"
    const surely = v !== m[2]! && !STATE.test(v) && m[3]! !== '' ? names.many(m[1]!, false) : undefined;
    if (surely !== undefined && !VERB.test(v) && surely.every((x) => x !== 'me' && !names.guessed(x)))
      return { ...give(surely, `${v} ${m[3]!}`, true), will: true };
    if (VERB.test(v) && (v !== m[2]! || many || sure) && !NOT_DOING.test(v)) {
      const he = HE.test(m[1]!) && !/^they$/i.test(m[1]!) ? names.he(m[1]!) : undefined;
      const who =
        he ??
        names.many(m[1]!, false) ??
        (v !== m[2]! && /^(?:the|an?|our|all|both|it|them|this|that|him|her|\d|two|three|four|five|some|another|each|every)\b/i.test(m[3]!)
          ? names.many(m[1]!, true)
          : many && m[1]!.split(/\s*(?:,|&|\+|\/|\band\b)\s*/).some((x) => names.known(x) !== undefined || names.isGiven(x))
            ? names.many(m[1]!, true)
            : undefined);
      if (who !== undefined && !(who.length > 0 && names.guessed(who[0]!) && isThing(t))) return give(who, `${v} ${m[3]!}`, true);
    }
  }
  const at = [...t.matchAll(AT)].map((x) => names.one(`@${x[1]!}`)!).filter((x) => x !== undefined);
  if (at.length > 0) return give([...new Set(at)], t.replace(/\s*[+&,/]?\s*@[\p{L}][\p{L}\d._-]*/gu, ' ').replace(/\s+/g, ' '), true);
  return undefined;
}
const ing = (v: string): string => {
  const s = v.replace(/ing$/, '');
  if (VERB.test(s)) return s;
  if (VERB.test(`${s}e`)) return `${s}e`;
  const one = s.replace(/(.)\1$/, '$1');
  return VERB.test(one) ? one : s;
};
/** "The lease has to be renewed" → "Renew the lease" is left as it was said: only the doing is taken out. */
const needed = (s: string): string => s;
