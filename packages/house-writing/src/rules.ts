/**
 * ADR 0136 — how a business writes, as rules. Most can be checked on a text by looking; one that cannot ("be warm") is told to whoever
 * writes and never said to be kept. A rule is made from a person's own sentence, or proposed from what they correct, change and like, and
 * holds once a person says so.
 */
export const MARKS = ['em_dash', 'exclamation', 'emoji', 'semicolon'] as const;
export type Mark = (typeof MARKS)[number];
export const DATES = ['3 January 2026', 'January 3, 2026', '3 Jan 2026', '2026-01-03'] as const;
export type DateForm = (typeof DATES)[number];
export type Rule =
  | { readonly kind: 'spelling'; readonly way: 'british' | 'american' }
  | { readonly kind: 'never'; readonly mark: Mark }
  | { readonly kind: 'short_forms'; readonly way: 'use' | 'avoid' }
  /** One word or a few for another; with nothing to say in its place, it is only pointed at. */
  | { readonly kind: 'instead'; readonly of: string; readonly say: string | null }
  /** `Hi {name},`: how a message begins. */
  | { readonly kind: 'greeting'; readonly is: string }
  | { readonly kind: 'ending'; readonly is: string }
  | { readonly kind: 'sentence'; readonly most: number }
  | { readonly kind: 'length'; readonly most: number }
  | { readonly kind: 'date'; readonly like: DateForm }
  | { readonly kind: 'told'; readonly text: string };
export const RULE_LIMITS = { rules: 100, words: 60, told: 300 } as const;

/** Two rules with the same key are about the same thing: the later takes the place of the earlier. */
export function keyOf(r: Rule): string {
  switch (r.kind) {
    case 'never':
      return `never:${r.mark}`;
    case 'instead':
      return `instead:${r.of.toLowerCase()}`;
    case 'told':
      return `told:${r.text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()}`;
    default:
      return r.kind;
  }
}
const clean = (s: string) =>
  s
    .replace(/[“”"‘’'`]/g, (c) => (c === '’' ? "'" : c === "'" ? "'" : ''))
    .replace(/\s+/g, ' ')
    .trim();
/** A word or a few, as somebody quotes them or says them plainly. */
const Q = `(?:[“"'‘\`]([^”"'’\`\\n]{1,60})[”"'’\`]|((?:[\\p{L}\\d-]+)(?:\\s[\\p{L}\\d-]+){0,2}?))`;
const pick = (a: string | undefined, b: string | undefined): string => clean(a ?? b ?? '');
const NOT = `(?:no|not|avoid|without|never|stop|drop|remove|skip|don'?t|do not|cut|lose|fewer)`;
const has = (t: string, re: string): boolean => new RegExp(re, 'iu').test(t);
/** Words that are never what somebody means by "say X instead of Y". */
const EMPTY = new Set('it that this them they the a an and or so to me us you what which something anything more less'.split(' '));

/** What one sentence of a person says about how to write. Empty where it says nothing about it. */
export function rulesIn(sentence: string): Rule[] {
  const t = sentence.replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  const out: Rule[] = [];
  const add = (r: Rule) => {
    if (!out.some((x) => keyOf(x) === keyOf(r))) out.push(r);
  };
  const mark = (m: Mark, word: string) => {
    if (has(t, `\\b${NOT}\\b[^.;]{0,60}(?:${word})`) || has(t, `(?:${word})[^.;]{0,20}\\b(?:out|away)\\b`)) add({ kind: 'never', mark: m });
  };
  mark('em_dash', 'em[ -]?dash(?:es)?|long dash(?:es)?|\\bdashes\\b|—');
  mark('exclamation', 'exclamation (?:marks?|points?)');
  mark('emoji', 'emojis?');
  mark('semicolon', 'semi-?colons?');
  if (has(t, '\\b(?:british|uk|english \\(uk\\))\\b(?: english)?(?: spelling)?') && has(t, 'spelling|english|write|use'))
    add({ kind: 'spelling', way: 'british' });
  else if (has(t, '\\b(?:american|us|u\\.s\\.) (?:english|spelling)\\b')) add({ kind: 'spelling', way: 'american' });
  if (has(t, 'contractions|short forms'))
    add({ kind: 'short_forms', way: has(t, `\\b${NOT}\\b[^.;]{0,40}(?:contractions|short forms)`) ? 'avoid' : 'use' });
  // "sentences under 20 words", "no sentence longer than 20 words"
  const words = /\b(\d{1,4})[ -]words?\b/i.exec(t);
  if (words !== null) {
    const n = Number(words[1]);
    if (has(t, '\\bsentences?\\b') && n >= 5 && n <= 60) add({ kind: 'sentence', most: n });
    else if (
      has(t, '\\b(?:under|below|less than|fewer than|at most|maximum|max|no more than|within|up to|not over|shorter than|keep)\\b') &&
      n >= 10
    )
      add({ kind: 'length', most: n });
  } else if (has(t, '\\bshort(?:er)? sentences\\b')) add({ kind: 'sentence', most: 20 });
  // "3 January 2026", "2026-01-03": the form is the one it is written in
  if (has(t, '\\bdates?\\b')) {
    const form = /\b\d{1,2} (?:January|February|March|April|June|July|August|September|October|November|December)\b/i.test(t)
      ? '3 January 2026'
      : /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}\b/i.test(t)
        ? 'January 3, 2026'
        : /\b\d{1,2} (?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(t)
          ? '3 Jan 2026'
          : /\b\d{4}-\d\d-\d\d\b|\bYYYY-MM-DD\b|\bISO\b/i.test(t)
            ? '2026-01-03'
            : undefined;
    if (form !== undefined) add({ kind: 'date', like: form });
  }
  const greet =
    /\b(?:start|begin|open|greet)\b[^.;]{0,40}?\bwith\b\s*[“"'‘`]?((?:hi|hello|hey|dear|good (?:morning|afternoon|day))\b[^”"'’`.;\n]{0,40})/iu.exec(
      t,
    );
  if (greet !== null) add({ kind: 'greeting', is: greetingOf(greet[1]!) });
  const end = /\b(?:sign(?:ed)? off|end|close|finish|sign)\b[^.;]{0,40}?\bwith\b\s*[“"'‘`]?([\p{L}][^”"'’`.;\n]{1,40})/iu.exec(t);
  if (end !== null && ENDING.test(end[1]!.trim())) add({ kind: 'ending', is: endingOf(end[1]!) });
  for (const re of [
    // say X instead of Y · use X rather than Y · write X, not Y · call them X, not Y
    [
      `\\b(?:say|use|write|call (?:them|it|us|him|her)|prefer|put)\\s+(?:the words?\\s+)?${Q},?\\s+(?:instead of|rather than|not|over)\\s+(?:the words?\\s+)?${Q}(?=$|[.,;!)]|\\s(?:when|in|if|for|please|and|because)\\b)`,
      1,
    ],
    // replace Y with X · change Y to X
    [`\\b(?:replace|swap)\\s+(?:the words?\\s+)?${Q}\\s+(?:with|by|for)\\s+${Q}(?=$|[.,;!)]|\\s(?:when|in|if|please|and|because)\\b)`, 0],
    // don't say Y, say X
    [
      `\\b(?:don'?t|do not|never|avoid)\\s+(?:say|use|write|saying|using|writing)\\s+(?:the words?\\s+)?${Q}[,;.:]?\\s+(?:but\\s+|please\\s+)?(?:say|use|write)\\s+${Q}(?=$|[.,;!)]|\\s(?:when|in|if|instead|please|and|because)\\b)`,
      0,
    ],
  ] as const)
    for (const m of t.matchAll(new RegExp(re[0], 'giu'))) {
      const [a, b] = [pick(m[1], m[2]), pick(m[3], m[4])];
      const [say, of] = re[1] === 1 ? [a, b] : [b, a];
      if (
        of !== '' &&
        say !== '' &&
        !EMPTY.has(of.toLowerCase()) &&
        !EMPTY.has(say.toLowerCase()) &&
        of.toLowerCase() !== say.toLowerCase() &&
        !aboutForm(of) &&
        !aboutForm(say)
      )
        add({ kind: 'instead', of, say });
    }
  // never say "leverage" · avoid the word synergy: quoted, or said to be a word
  const never = new RegExp(
    `\\b(?:don'?t|do not|never|avoid|stop|no)\\s+(?:ever\\s+)?(?:say(?:ing)?|us(?:e|ing)|writ(?:e|ing))?\\s*(?:the\\s+)?(?:(?:words?|phrases?|terms?)\\s+${Q}|[“"'‘\`]([^”"'’\`\\n]{1,60})[”"'’\`])`,
    'giu',
  );
  for (const m of t.matchAll(never)) {
    const of = clean(m[3] ?? pick(m[1], m[2]));
    if (
      of !== '' &&
      !EMPTY.has(of.toLowerCase()) &&
      !aboutForm(of) &&
      !out.some((r) => r.kind === 'instead' && r.of.toLowerCase() === of.toLowerCase())
    )
      add({ kind: 'instead', of, say: null });
  }
  return out;
}
/** Things a sentence can be about that are no words to swap. */
const aboutForm = (s: string): boolean =>
  /^(?:em|dash(?:es)?|exclamation|emojis?|semicolons?|contractions?|bullets?|bullet points?|lists?|tables?|bold|headings?|sentences?|paragraphs?|british|american|english|spelling)\b/i.test(
    s,
  ) || /—/.test(s);

export const GREETING = /^(hi|hello|hey|dear|good (?:morning|afternoon|evening|day))\b[ \t]*([^\n,:!]{0,60}?)[ \t]*([,:!]?)$/i;
export const ENDING =
  /^(kind regards|kindest regards|warm regards|warmest regards|best regards|regards|best wishes|with best wishes|all the best|best|many thanks|thanks again|thanks|thank you|sincerely|sincerely yours|yours sincerely|yours faithfully|yours truly|cheers|speak soon|warmly|cordially|respectfully)[,.!]?$/i;
const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
export function greetingOf(s: string): string {
  const m = GREETING.exec(s.replace(/\{\s*\w+\s*\}|\[[^\]]+\]|<[^>]+>/g, 'X').trim());
  const word = cap((m?.[1] ?? s).toLowerCase().trim());
  // "Dear X," and "Hi," are different: one names the person
  const named = m !== null ? m[2]!.trim() !== '' : false;
  return `${word}${named ? ' {name}' : ''}${m?.[3] !== undefined && m[3] !== '' ? m[3] : ','}`;
}
export const endingOf = (s: string): string => {
  const w = s.trim().replace(/[,.!]+$/, '');
  return `${cap(w)},`;
};

/** The rules as a person who writes, or a model, is told them. */
export function tell(rules: readonly Rule[]): string {
  const out = rules.map((r) => {
    switch (r.kind) {
      case 'spelling':
        return `Use ${r.way === 'british' ? 'British' : 'American'} spelling.`;
      case 'never':
        return {
          em_dash: 'Do not use em dashes.',
          exclamation: 'Do not use exclamation marks.',
          emoji: 'Do not use emojis.',
          semicolon: 'Do not use semicolons.',
        }[r.mark];
      case 'short_forms':
        return r.way === 'avoid' ? 'Do not use short forms such as “don’t”.' : 'Use short forms such as “don’t”, as people speak.';
      case 'instead':
        return r.say !== null ? `Say “${r.say}”, not “${r.of}”.` : `Do not say “${r.of}”.`;
      case 'greeting':
        return `Begin a message with “${r.is}”.`;
      case 'ending':
        return `End a message with “${r.is}”.`;
      case 'sentence':
        return `Keep every sentence to ${r.most} words at most.`;
      case 'length':
        return `Keep a message to ${r.most} words at most.`;
      case 'date':
        return `Write dates like ${r.like}.`;
      case 'told':
        return /[.!?]$/.test(r.text) ? r.text : `${r.text}.`;
    }
  });
  return out.join(' ');
}
