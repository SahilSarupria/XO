/** ADR 0164 — by when, the way people say it in a meeting: "by Friday", "end of next week", "before the 15th", "in two weeks", "before the opening". */
import { DAY, dayNo, isoOf, oneDate, stretchIn, weekday } from '@xo/roads';
import { SOON } from './lexicon/words.js';

export interface When {
  readonly by?: string;
  readonly words?: string;
  readonly said: string;
  readonly at: number;
}
const WD = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
const PRE =
  '(?:(?:by|before|until|till|on|due(?:\\s+(?:by|on))?|no\\s+later\\s+than|for|latest(?:\\s+by)?|at\\s+the\\s+latest(?:\\s+on)?|starting|from|as\\s+of)\\s+)?';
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
  eight: 8,
  ten: 10,
  'a couple of': 2,
  'a few': 3,
};
const NUM = '(\\d{1,2}|an?|one|two|three|four|five|six|seven|eight|ten|a\\s+couple\\s+of|a\\s+few)';
const count = (s: string): number => N[s.toLowerCase().replace(/\s+/g, ' ')] ?? Number(s);
/** The Friday of the week a day is in; from a weekend, of the week that comes. */
const friday = (d: string): number => {
  const w = weekday(d);
  return dayNo(d) + (w === 0 ? 5 : w === 6 ? 6 : 5 - w);
};
const monthEnd = (d: string, on: number): string => {
  const [y, m] = [Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + on];
  return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
};
/** "looks after the drinks", "asks after her": no time. */
const CARE = /\b(?:look|ask|tak|nam|clean|clear|run)(?:e?s|e|ed|ing|en)?\s+$/i;
/** The first time that is said in these words, counted from the day of the meeting. */
export function whenIn(text: string, o: { readonly today: string; readonly monthFirst?: boolean }): When | undefined {
  const all: When[] = [];
  const hit = (re: string, f: (m: RegExpExecArray) => string | number | undefined, flags = 'iu'): void => {
    const m = new RegExp(`(?<![\\p{L}\\p{N}.:/-])(?:${re})(?![\\p{L}\\p{N}])`, flags).exec(text);
    const v = m === null ? undefined : f(m);
    if (m !== null && v !== undefined)
      all.push({ by: typeof v === 'number' ? isoOf(v) : v, said: m[0].trim(), at: m.index + (m[0].length - m[0].trimStart().length) });
  };
  const t = dayNo(o.today);
  const s = stretchIn(text, o);
  // "the December numbers"
  const adj =
    s !== undefined &&
    /^\s*\p{L}+\s*$/u.test(s.said) &&
    /^\s+\p{Ll}/u.test(text.slice(s.at + s.said.length)) &&
    !/^\s+(?:and|or|at|if|to|with|for|then|because|so|when|unless|latest|please)\b/i.test(text.slice(s.at + s.said.length));
  if (
    s !== undefined &&
    !adj &&
    !(/^(?:may|march)$/i.test(s.said) && text.trim() !== s.said.trim() && !/\b(?:in|by|until|before|during)\s+$/i.test(text.slice(0, s.at)))
  ) {
    const by = s.to ?? s.from;
    const from = s.at + (s.said.length - s.said.trimStart().length);
    const lead = /(?:\b(?:by|until|till|before|on|in|at|around|for|due|from|latest)\s+(?:the\s+)?)$/i.exec(text.slice(0, from));
    if (by !== undefined) all.push({ by, said: `${lead?.[0] ?? ''}${s.said.trim()}`, at: from - (lead?.[0].length ?? 0) });
  }
  hit(
    `${PRE}(?:the\\s+)?(this|next|coming)?\\s*(${WD})(?:\\s+(morning|afternoon|evening|night|noon|lunch(?:time)?|e\\.?o\\.?d\\.?|c\\.?o\\.?b\\.?))?(?:\\s+(next\\s+week|week))?`,
    (m) => {
      // "Sat" and "Sun" alone are words too
      if (
        /^(?:sat|sun|wed|mon)$/i.test(m[2]!) &&
        m[0].trim().toLowerCase() === m[2]!.toLowerCase() &&
        !/^\W*$/.test(text.slice(m.index + m[0].length))
      )
        return undefined;
      if (/\b(?:every|each|last)\s+$/i.test(text.slice(0, m.index))) return undefined;
      // "the Sunday rota" is a rota
      if (
        /^\s*(?:the\s+)?\p{L}+$/u.test(m[0]) &&
        /^\s+(?!(?:and|or|at|in|if|to|with|for|then|because|so|when|unless|from|latest|please|we|he|she|they|i)\b)\p{Ll}/u.test(
          text.slice(m.index + m[0].length),
        )
      )
        return undefined;
      const d = oneDate(`${m[1]?.toLowerCase() === 'next' ? 'next ' : ''}${m[2]!}`, o);
      if (d === undefined) return undefined;
      if (m[4] !== undefined) {
        // "Friday next week" is the one in the week that comes
        const next = friday(o.today) + 3;
        return next + ((weekday(d) + 6) % 7);
      }
      return /^before\b/i.test(m[0]) ? dayNo(d) - 1 : d;
    },
  );
  hit(`(?:by|before|until|at)\\s+(?:noon|lunch(?:time)?|midday|\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|o'clock))`, () => t);
  hit(
    `(?:(?:by|before|until|in|during|for)\\s+)?(?:the\\s+)?(first|second|third|last)\\s+(?:full\\s+)?week\\s+(?:of|in)\\s+(january|february|march|april|may|june|july|august|september|october|november|december)`,
    (m) => {
      const all = stretchIn(`in ${m[2]!}`, o);
      if (all?.to === undefined || all.from === undefined) return undefined;
      if (/last/i.test(m[1]!)) return Math.min(dayNo(all.to) - ((weekday(all.to) + 6) % 7) + 4, dayNo(all.to));
      return friday(all.from) + 7 * ['first', 'second', 'third'].indexOf(m[1]!.toLowerCase());
    },
  );
  hit(
    `(?:by\\s+|due\\s+|until\\s+|for\\s+)?(?:the\\s+)?(?:end\\s+of\\s+(?:the\\s+|to)?day|e\\.?o\\.?d\\.?|c\\.?o\\.?b\\.?|close\\s+of\\s+business|today|tonight|this\\s+(?:morning|afternoon|evening))`,
    (m) => (/\bfrom\s+$/i.test(text.slice(0, m.index)) ? undefined : t),
  );
  hit(`(?:right\\s+|straight\\s+)?after\\s+(?:this|the\\s+(?:meeting|call))|right\\s+(?:away|now|after)`, () => t);
  hit(`(?:by\\s+|until\\s+|due\\s+|for\\s+)?(?:the\\s+)?day\\s+after\\s+tomorrow`, () => t + 2);
  hit(
    `(?:by\\s+|until\\s+|due\\s+|for\\s+)?(?:first\\s+thing\\s+)?(?:tomorrow|tmrw|tmr|tomoz)(?:\\s+(?:morning|afternoon|evening|night|noon))?`,
    () => t + 1,
  );
  hit(
    `(?:(?:by|before|until|at|due|for)\\s+)?(?:the\\s+)?(?:end\\s+of\\s+(?:(?:the|this)\\s+)?week|e\\.?o\\.?w\\.?|(?:later\\s+)?this\\s+week|within\\s+the\\s+week)`,
    () => friday(o.today),
  );
  hit(
    `(?:(?:by|before|until|at|in|due|for)\\s+)?(?:the\\s+)?(?:(?:early|end\\s+of|late(?:r)?|beginning\\s+of|start\\s+of|middle\\s+of|mid)\\s+)?(?:the\\s+)?next\\s+week(?:'s\\s+end)?`,
    (m) => (/early|beginning|start/i.test(m[0]) ? friday(o.today) + 4 : /mid/i.test(m[0]) ? friday(o.today) + 5 : friday(o.today) + 7),
  );
  hit(
    `(?:(?:by|before|until|at|on|over|due|for)\\s+)?(?:the|this)\\s+(?:coming\\s+)?weekend(?!\\s+of)`,
    (m) => friday(o.today) + (/^before/i.test(m[0]) ? 0 : 2),
  );
  hit(
    `(?:(?:by|before|until|on|over|for)\\s+)?(?:the\\s+)?(?:weekend\\s+(?:of\\s+)?)?(?:the\\s+)?\\d{1,2}\\s*[/+&]\\s*(\\d{1,2})\\s+(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)\\p{L}*`,
    (m) => oneDate(`${m[1]!} ${m[2]!}`, o),
  );
  hit(`${PRE}(?:the\\s+)?${WD}\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)`, (m) => {
    for (let k = 0; k < 14; k++) {
      const d = new Date(Date.UTC(Number(o.today.slice(0, 4)), Number(o.today.slice(5, 7)) - 1 + k, Number(m[1])));
      const x = d.toISOString().slice(0, 10);
      if (d.getUTCDate() === Number(m[1]) && x >= o.today) return x;
    }
    return undefined;
  });
  hit(`(?:with)?in(?:\\s+the\\s+next)?\\s+${NUM}\\s+(working\\s+days?|days?|weeks?|months?)(?:['’]?\\s+time)?`, (m) => {
    const n = count(m[1]!);
    if (!Number.isFinite(n) || n === 0) return undefined;
    return /^w.*day/i.test(m[2]!) ? t + Math.ceil((n * 7) / 5) : t + n * (/^d/i.test(m[2]!) ? 1 : /^w/i.test(m[2]!) ? 7 : 30);
  });
  hit(
    `(?:(?:by|before|until|at|due|for)\\s+)?(?:the\\s+)?(?:end\\s+of\\s+(?:the\\s+|this\\s+)?month|month[\\s-]end|e\\.?o\\.?m\\.?|this\\s+month)`,
    () => monthEnd(o.today, 0),
  );
  hit(`(?:(?:by|before|until|at|in|due|for)\\s+)?(?:the\\s+)?(?:end\\s+of\\s+)?next\\s+month`, () => monthEnd(o.today, 1));
  hit(`(?:(by|before|until|till|on|due(?:\\s+(?:by|on))?|for)\\s+)the\\s+(\\d{1,2})(?:st|nd|rd|th)`, (m) => {
    const n = Number(m[2]);
    for (let k = 0; k < 3; k++) {
      const d = new Date(Date.UTC(Number(o.today.slice(0, 4)), Number(o.today.slice(5, 7)) - 1 + k, n));
      const x = d.toISOString().slice(0, 10);
      if (d.getUTCDate() === n && x >= o.today) return /^before/i.test(m[1]!) ? dayNo(x) - 1 : x;
    }
    return undefined;
  });
  // one that says "by" before one that only names a day; then the earliest, and of two that overlap the longer
  const due = (x: When): number =>
    /^(?:by|before|until|till|due|no\s+later|latest|at\s+the\s+latest)\b/i.test(x.said) || /[(\[]\s*$/.test(text.slice(0, x.at)) ? 0 : 1;
  const best = all
    .sort((a, b) => due(a) - due(b) || a.at - b.at || b.said.length - a.said.length)
    .reduce<When | undefined>(
      (a, b) => (a === undefined || (b.at < a.at + a.said.length && b.at + b.said.length > a.at && b.said.length > a.said.length) ? b : a),
      undefined,
    );
  // "…, comments due 20 January": that is about the comments
  if (best !== undefined && /,\s*\p{L}+\s+$/u.test(text.slice(0, best.at)) && /^due\b/i.test(best.said)) return undefined;
  if (best !== undefined) {
    // "before they start on 1 February" is one time, and goes out of the words as one
    const own =
      /\b(?:before|until|once|when|as soon as|after|by the time)\s+(?:the|we|they|he|she|it|our|you|\p{L}+)\s+(?:\p{L}+\s+){0,4}$/iu.exec(
        text.slice(0, best.at),
      );
    return own === null || /[.;,]/.test(own[0]) || (/^after\b/i.test(own[0]) && CARE.test(text.slice(0, own.index)))
      ? best
      : { ...best, said: text.slice(own.index, best.at + best.said.length), at: own.index };
  }
  const w = SOON.exec(text);
  if (w !== null) return { words: w[0], said: w[0], at: w.index };
  // "– before the scaffolding goes up"
  const e = /(?:(?<=[-–—,;(]\s?)|(?<=\s))((?:before|until|once|as soon as|after|when)\s+[^()?]{3,50}?)\s*(?=[).!]*$)/iu.exec(text);
  if (e === null || (/^after\b/i.test(e[1]!) && CARE.test(text.slice(0, e.index)))) return undefined;
  return { words: e[1]!, said: e[1]!, at: e.index };
}
/** What is left of a line when the time is taken out of it. */
export function without(text: string, w: When | undefined): string {
  if (w === undefined) return text;
  // in the middle of a sentence it belongs to the sentence
  const [before, after] = [text.slice(0, w.at), text.slice(w.at + w.said.length)];
  if (
    /[\p{L}\d]/u.test(before) &&
    /^\s+(?!(?:and|or|latest|at the latest|please|if possible)\b)[\p{L}\d]/iu.test(after) &&
    !/[([,;:–—-]\s*$/.test(before)
  )
    return text;
  return (text.slice(0, w.at) + text.slice(w.at + w.said.length))
    .replace(/[([]\s*(?:due|deadline|by|until)?\s*[:,]?\s*[)\]]/gi, ' ')
    .replace(/(?:[,;:–—|-]\s*)?\b(?:due(?:\s+date)?|deadline)\s*:?\s*(?=[)\],;.|]|$)/gi, ' ')
    .replace(/\s+([,.;:!?)])/g, '$1')
    .replace(/([(])\s+/g, '$1')
    .replace(/\(\s*[,;]\s*/g, '(')
    .replace(/[,;]\s*(?=\))/g, '')
    .replace(/\(\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
export { DAY };
