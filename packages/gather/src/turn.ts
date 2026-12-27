/** ADR 0146 — "whether they need a parking space" as the one who answers reads it: "Do you need a parking space?" */
const IRREGULAR: Readonly<Record<string, string>> = Object.fromEntries(
  'got:get|had:have|went:go|came:come|heard:hear|found:find|bought:buy|paid:pay|sent:send|saw:see|took:take|made:make|thought:think|felt:feel|left:leave|met:meet|brought:bring|chose:choose|spent:spend|knew:know|said:say|told:tell|wore:wear|ate:eat|drank:drink|gave:give|did:do|slept:sleep|spoke:speak|wrote:write|read:read|became:become|began:begin|lost:lose|kept:keep|learnt:learn|learned:learn|used:use|liked:like|received:receive|arrived:arrive|decided:decide|moved:move|noticed:notice|described:describe|believed:believe|hoped:hope|loved:love|purchased:purchase|completed:complete|changed:change|experienced:experience|tried:try|studied:study|planned:plan|stopped:stop'
    .split('|')
    .map((x) => x.split(':') as [string, string]),
);
const base = (v: string): string | undefined => {
  const w = v.toLowerCase();
  if (Object.hasOwn(IRREGULAR, w)) return IRREGULAR[w];
  return /[^aeiou]ed$/.test(w) && w.length > 4 ? w.slice(0, -2) : undefined;
};
export const upper = (s: string): string => s.replace(/^./u, (c) => c.toUpperCase());
/** They, their, them: you, your, you. "Us" and "we" stay: that is who asks. */
export const toYou = (s: string): string =>
  s
    .replace(/\b(they|he or she)\s+(?:are|were)\b/gi, (m) => (/were/i.test(m) ? 'you were' : 'you are'))
    .replace(/\bthey['’]re\b/gi, "you're")
    .replace(/\bthey['’]ve\b/gi, "you've")
    .replace(/\bthey['’]ll\b/gi, "you'll")
    .replace(/\bthey['’]d\b/gi, "you'd")
    .replace(/\b(?:themselves|himself|herself)\b/gi, 'yourself')
    .replace(/\b(?:they|he|she|them|him)\b/gi, 'you')
    .replace(/\btheirs\b/gi, 'yours')
    .replace(/\b(?:their|his|her)\b/gi, 'your')
    .replace(/\byou\s+has\b/gi, 'you have')
    .replace(/\byou\s+is\b/gi, 'you are');

const THEY = '(?:they|he|she|everyone|everybody|each(?:\\s+of\\s+them)?|people)';
const AUX = 'are|were|can|could|will|would|should|must|may|might|have|had|did|do|does|has|is|was';
const NOUNISH =
  /^(?:an?|the|any|enough|their|your|our|access|time|\d|no|some|experience|room|space|more|questions?|kids|children|pets|allerg\w+|dietary|transport|\p{L}+s\b)/iu;
const contracted = (s: string) =>
  s
    .replace(new RegExp(`\\b(${THEY})['’]re\\b`, 'gi'), '$1 are')
    .replace(new RegExp(`\\b(${THEY})['’]ve\\b`, 'gi'), '$1 have')
    .replace(new RegExp(`\\b(${THEY})['’]ll\\b`, 'gi'), '$1 will')
    .replace(new RegExp(`\\b(${THEY})['’]d\\b`, 'gi'), '$1 would');

/** The verb of "they …" turned round: ["Do you", "need a parking space"]. */
function round(rest: string): readonly [string, string] {
  const adverb = /^((?:still|also|already|usually|ever|currently|normally|really|both|all|would)\s+)?(.*)$/isu.exec(rest)!;
  const aux = new RegExp(`^(${AUX})\\b\\s*(.*)$`, 'is').exec(rest);
  if (aux !== null) {
    const a = aux[1]!.toLowerCase();
    const after = aux[2]!;
    const have = /^(?:have|has|had)$/.test(a) && (after === '' || NOUNISH.test(after) || /^to\b/i.test(after));
    if (!have && a !== 'do' && a !== 'does' && a !== 'did')
      return [`${upper(a === 'is' ? 'are' : a === 'was' ? 'were' : a === 'has' ? 'have' : a)} you`, after];
    if (have) return [a === 'had' ? 'Did you' : 'Do you', `have ${after}`];
    return [`${upper(a === 'does' ? 'do' : a)} you`, after];
  }
  const [, pre = '', tail = ''] = adverb;
  const verb = /^\p{L}+/u.exec(tail)?.[0] ?? '';
  if (pre !== '' && new RegExp(`^(?:${AUX})$`, 'i').test(verb)) {
    const [q, r] = round(tail);
    return [q, `${pre}${r}`];
  }
  const past = base(verb);
  if (past !== undefined) return ['Did you', `${pre}${past}${tail.slice(verb.length)}`];
  return [
    'Do you',
    `${pre}${tail.replace(/^(\p{L}+?)(?<!s)s\b/u, (m, w: string) => (/^(?:is|has|does)$/i.test(m) ? m : new RegExp(`^${THEY}$`, 'i').test('they') ? w : m))}`,
  ];
}
export interface Turned {
  readonly question: string;
  readonly title: string;
  readonly is: 'yes_no' | 'when' | 'time' | 'many' | 'open';
  /** "chicken or fish": what there is to choose from. */
  readonly choices?: readonly string[];
  /** The thing itself, where the question names one: "how many boxes" is about boxes. */
  readonly noun?: string;
  /** "Whether they have any allergies": which ones is what is wanted. */
  readonly any?: true;
}
const tidy = (s: string): string =>
  s
    .replace(/\s+/g, ' ')
    .replace(/[?.!,;\s]+$/, '')
    .trim();

/** "a, b or c" at the end of what they want: things to choose from, each a few words. */
function choicesIn(s: string): readonly string[] | undefined {
  const m =
    /\b(?:want|prefer|would\s+like|choose|like|have|need|take|eat|a|an|the)\s+((?:[\p{L}\d'&-]+\s?){1,3}(?:,\s*(?:[\p{L}\d'&-]+\s?){1,3})*,?\s+or\s+(?:[\p{L}\d'&-]+\s?){1,3})$/iu.exec(
      s,
    );
  if (m === null) return undefined;
  const all = m[1]!
    .split(/\s*,\s*(?:or\s+)?|\s+or\s+/i)
    .map((x) => tidy(x.replace(/^(?:an?|the)\s+/i, '')))
    .filter((x) => x !== '');
  if (all.length < 2 || all.some((x) => /^(?:not|no|later|so|more|less|they|if)$/i.test(x))) return undefined;
  return all.map(upper);
}

/** A question said about others ("what they want for lunch"), or nothing where the words are none. */
export function turned(clause: string): Turned | undefined {
  const c = tidy(contracted(clause));
  const cap = (s: string) => upper(tidy(toYou(s)));
  let m = /^(?:whether(?:\s+or\s+not)?|if)\s+(.+)$/isu.exec(c);
  if (m !== null) {
    const rest = tidy(m[1]!.replace(/\s+or\s+not$/i, ''));
    const has = /^(.+?)\s+(?:has|have|got|have\s+got|has\s+got)\s+any\s+(.{2,40})$/isu.exec(rest);
    if (has !== null && !/\b(?:time|idea|experience|chance)\b/i.test(has[2]!)) {
      const they = new RegExp(`^${THEY}$`, 'i').test(has[1]!);
      return {
        question: they ? `Do you have any ${toYou(has[2]!)}?` : `Does ${toYou(has[1]!)} have any ${toYou(has[2]!)}?`,
        title: upper(tidy(has[2]!)),
        is: 'open',
        noun: tidy(has[2]!),
        any: true,
      };
    }
    const t = new RegExp(`^${THEY}\\s+(.+)$`, 'is').exec(rest);
    if (t !== null) {
      const [q, r] = round(t[1]!);
      const choices = choicesIn(rest);
      return {
        question: `${q} ${tidy(toYou(r))}?`,
        title: upper(
          tidy(t[1]!.replace(/^(?:are|have|is|has)\s+(?!to\b)(?=\p{L}+(?:ing|ed)\b)/iu, '').replace(/^(?:will be|are)\s+/i, '')),
        ),
        is: choices === undefined ? 'yes_no' : 'open',
        ...(choices !== undefined ? { choices, noun: choices.at(-1)!.split(' ').at(-1)! } : {}),
      };
    }
    // "whether we may replace the alarms"
    const w = /^(we|it|this|that|there|i)\s+(may|can|could|should|would|will|might|must|is|are|was|were)\s+(.+)$/isu.exec(rest);
    if (w !== null)
      return {
        question: `${upper(w[2]!.toLowerCase())} ${w[1]!.toLowerCase()} ${tidy(toYou(w[3]!))}?`,
        title: upper(tidy(rest)),
        is: 'yes_no',
      };
    // "whether their address is still right", "if the 14th works for them"
    const s = /^((?:their|his|her|the|our|this|that|an?)\s+.+?)\s+(is|are|was|were|has|have|can|will)\s+(.+)$/isu.exec(rest);
    if (s !== null)
      return {
        question: `${upper(s[2]!.toLowerCase())} ${tidy(toYou(s[1]!))} ${tidy(toYou(s[3]!))}?`,
        title: upper(tidy(rest)),
        is: 'yes_no',
      };
    // "whether mornings or evenings suit them better": one of the two
    const which = /^((?:[\p{L}\d'’:-]+\s+){1,4})or\s+((?:[\p{L}\d'’:-]+\s+){1,4}?)(works?|suits?|fits?|is|are|would\s+be)\s+(.+)$/isu.exec(
      rest,
    );
    if (which !== null && !/^(?:they|he|she)\b/i.test(which[1]!)) {
      const verb = which[3]!
        .toLowerCase()
        .replace(/^are$/, 'is')
        .replace(/^(work|suit|fit)$/, '$1s');
      return {
        question: `Which ${verb} ${tidy(toYou(which[4]!))}?`,
        title: upper(tidy(`${which[1]!}or ${which[2]!}`)),
        is: 'open',
        choices: [upper(tidy(which[1]!)), upper(tidy(which[2]!))],
      };
    }
    const does = /^(.+?)\s+(works?|suits?|fits?|sounds?|looks?)\b(.*)$/isu.exec(rest);
    if (does !== null)
      return {
        question: `Does ${tidy(toYou(does[1]!))} ${does[2]!.replace(/s$/, '')}${toYou(does[3]!)}?`,
        title: upper(tidy(rest)),
        is: 'yes_no',
      };
    return { question: `${cap(rest)}: yes or no?`, title: upper(tidy(rest)), is: 'yes_no' };
  }
  // "how many seats there are", "what it costs", "where we can park"
  const there = /^((?:how\s+(?:many|much)|what|which)\s+(.+?))\s+there\s+(is|are|was|were)\b(.*)$/isu.exec(c);
  if (there !== null)
    return {
      question: `${upper(tidy(there[1]!))} ${there[3]!.toLowerCase()} there${there[4]!}?`,
      title: upper(tidy(there[2]!)),
      is: /^how/i.test(c) ? 'many' : 'open',
      noun: tidy(there[2]!),
    };
  const it =
    /^((?:what|which|how|when|where|why)(?:\s+(?:much|many|long|often|far|time|[\p{L}-]+))??)\s+(it|this|that|we|i)\s+(.+)$/isu.exec(c);
  if (it !== null) {
    const who = it[2]!.toLowerCase();
    const aux = new RegExp(`^(${AUX})\\s+(.+)$`, 'is').exec(it[3]!);
    const v = /^(\p{L}+)(.*)$/su.exec(it[3]!)!;
    const time = /^when$/i.test(it[1]!)
      ? 'when'
      : /^what\s+time$/i.test(it[1]!)
        ? 'time'
        : /^how\s+(?:much|many|far)/i.test(it[1]!)
          ? 'many'
          : 'open';
    if (aux !== null)
      return {
        question: `${upper(it[1]!.toLowerCase())} ${aux[1]!.toLowerCase()} ${who} ${tidy(toYou(aux[2]!))}?`,
        title: upper(c),
        is: time,
      };
    if (base(v[1]!) === undefined && !/^went$/i.test(v[1]!)) {
      const we = /^(?:we|i)$/.test(who);
      const verb = we ? v[1]! : v[1]!.replace(/(?<=[^s])s$/i, '');
      return { question: `${upper(it[1]!.toLowerCase())} ${we ? 'do' : 'does'} ${who} ${verb}${toYou(v[2]!)}?`, title: upper(c), is: time };
    }
  }
  // "how it went", "how the day went"
  const went = /^how\s+(it|that|this|(?:the|their)\s+.+?)\s+(went|was|were|is|are)$/isu.exec(c);
  if (went !== null)
    return {
      question: went[2]!.toLowerCase() === 'went' ? `How did ${toYou(went[1]!)} go?` : `How ${went[2]!.toLowerCase()} ${toYou(went[1]!)}?`,
      title: upper(tidy(c.replace(/\b(?:their)\s+/gi, 'the '))),
      is: 'open',
    };
  // asked as a question already: "how happy are they with the rota"
  const put = new RegExp(`^((?:what|which|how|when|where|why|who)(?:\\s+[\\p{L}-]+){0,3}?)\\s+(${AUX})\\s+${THEY}\\s+(.+)$`, 'isu').exec(c);
  if (put !== null)
    return {
      question: `${upper(put[1]!.toLowerCase())} ${put[2]!.toLowerCase()} you ${tidy(toYou(put[3]!))}?`,
      title: upper(tidy(`${put[1]!} they ${put[2]!} ${put[3]!}`)),
      is: /^when$/i.test(put[1]!)
        ? 'when'
        : /^what\s+time/i.test(put[1]!)
          ? 'time'
          : /^how\s+(?:many|much|old|tall|far)\b/i.test(put[1]!)
            ? 'many'
            : 'open',
    };
  const what =
    '(what\\s+time|what\\s+(?:kind|type|sort)\\s+of\\s+[\\p{L}-]+|how\\s+(?:many|much)(?:\\s+[\\p{L}-]+){0,3}?|how\\s+(?:often|long|far|old|tall)|(?:what|which)(?:\\s+[\\p{L}-]+){0,3}?|when|where|why|how|who)';
  const is = (wh: string): Turned['is'] =>
    /^what\s+time/i.test(wh) ? 'time' : /^when$/i.test(wh) ? 'when' : /^how\s+(?:many|much|old|tall|far)/i.test(wh) ? 'many' : 'open';
  // "what their shoe size is"
  m = new RegExp(`^${what}\\s+((?:their|his|her|the)\\s+.+?)\\s+(is|are|was|were)$`, 'isu').exec(c);
  if (m !== null)
    return {
      question: `${upper(m[1]!.toLowerCase())} ${m[3]!.toLowerCase()} ${tidy(toYou(m[2]!))}?`,
      title: upper(tidy(m[2]!.replace(/^(?:their|his|her|the)\s+/i, ''))),
      is: is(m[1]!),
    };
  // "what they want for lunch", "how many guests they are bringing"
  m = new RegExp(`^${what}\\s+${THEY}\\s+(.+)$`, 'isu').exec(c);
  if (m !== null) {
    const [q, r] = round(m[2]!);
    const noun = /^(?:how\s+many|how\s+much|what|which)\s+(?!time\b)(.+)$/i.exec(m[1]!)?.[1];
    return {
      ...(noun !== undefined ? { noun } : {}),
      question: `${upper(m[1]!.toLowerCase())} ${q.charAt(0).toLowerCase()}${q.slice(1)} ${tidy(toYou(r))}?`,
      title: upper(c),
      is: is(m[1]!),
    };
  }
  // "when somebody can be home"
  m = new RegExp(`^${what}\\s+((?:some|any)(?:one|body)|(?:the|their|his|her|our|this|that)\\s+.{1,40}?)\\s+(${AUX})\\s+(.+)$`, 'isu').exec(
    c,
  );
  if (m !== null)
    return {
      question: `${upper(m[1]!.toLowerCase())} ${m[3]!.toLowerCase()} ${tidy(toYou(m[2]!)).toLowerCase()} ${tidy(toYou(m[4]!))}?`,
      title: upper(c),
      is: is(m[1]!),
    };
  m = new RegExp(`^${what}\\b\\s*(.*)$`, 'isu').exec(c);
  if (m === null || m[2] === '') return undefined;
  return { question: `${cap(c)}?`, title: upper(c), is: is(m[1]!) };
}
