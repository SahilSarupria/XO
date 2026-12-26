/**
 * ADR 0126 — whether one sentence says something else than another about the same thing: the same words with another figure, day or time,
 * or the same words with a "no longer". Judged by the words alone, and only where they are nearly all there: a miss is quiet, a false
 * alarm costs a person's attention.
 */
import { datesIn } from '@xo/document-fields';
import { terms } from './lines.js';

interface Figure {
  /** What it measures: money, a share, a time of day, a day, or the thing counted; `which`: it tells one thing from another. */
  readonly of: string;
  readonly is: string;
}
const COUNT: Readonly<Record<string, number>> = Object.fromEntries(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'
    .split(' ')
    .map((w, i) => [w, i]),
);
const MONEY = '(?:₹|\\$|€|£|¥|\\b(?:rs\\.?|inr|usd|eur|gbp|aed)(?![a-z]))';
const MONTH =
  'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const WEEKDAY = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b/g;
const OFTEN = /\b(hourly|daily|weekly|fortnightly|monthly|quarterly|yearly|annually|twice|once|always|never)\b/g;
const num = (s: string) => Number(s.replace(/,/g, ''));
const stem = (w: string) => (w.length <= 3 ? w : w.replace(/s$/, ''));

/** The figures in a sentence and what each is about; the text with them taken out is what the sentence is about. */
export function figuresOf(s: string): Figure[] {
  const out: Figure[] = [];
  let t = ` ${s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‐-―−]/g, '-')} `;
  const take = (re: RegExp, f: (m: RegExpMatchArray) => Figure | undefined) => {
    t = t.replace(re, (...a) => {
      const groups = a.slice(
        0,
        a.findIndex((x) => typeof x === 'number'),
      ) as unknown as RegExpMatchArray;
      const x = f(groups);
      if (x !== undefined) out.push(x);
      return ' , ';
    });
  };
  for (const d of datesIn(t)) out.push({ of: 'date', is: d });
  t = t
    .replace(/\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g, ' , ')
    .replace(
      new RegExp(
        `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${MONTH})\\b(?:,?\\s+\\d{4})?|\\b(?:${MONTH})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+\\d{4})?|\\b(?:${MONTH})\\s+\\d{4}\\b`,
        'g',
      ),
      ' , ',
    );
  take(new RegExp(`${MONEY}\\s*(\\d[\\d,]*(?:\\.\\d+)?)|(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:rupees|dollars|euros|pounds)\\b`, 'g'), (m) => ({
    of: 'money',
    is: `${num(m[1] ?? m[2]!)}`,
  }));
  take(/(\d+(?:\.\d+)?)\s*(?:%|percent\b|per cent\b)/g, (m) => ({ of: 'share', is: `${num(m[1]!)}` }));
  take(/\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b\.?/g, (m) => ({
    of: 'time',
    is: `${(Number(m[1]) % 12) + (m[3] === 'p' ? 12 : 0)}:${m[2] ?? '00'}`,
  }));
  take(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (m) => ({ of: 'time', is: `${Number(m[1])}:${m[2]}` }));
  take(WEEKDAY, (m) => ({ of: 'weekday', is: m[1]! }));
  take(OFTEN, (m) => ({ of: 'often', is: m[1]! }));
  for (const m of t.matchAll(
    /(?:([\p{L}]+)\s+)?(?<![\p{L}\p{N}-])(\d[\d,]*(?:\.\d+)?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?![\p{N}])(?:[\s-]+([\p{L}]+))?/gu,
  )) {
    const n = COUNT[m[2]!] ?? num(m[2]!);
    const next = m[3];
    // "one of us", "one is": not a count of anything
    if (m[2] === 'one' && (next === undefined || /^(?:of|is|and|or|who|that|by|thing|another)$/.test(next))) continue;
    if (next !== undefined && !/^(?:of|is|and|or|for|to|in|at|on|by|from|per|a|the|with|if|we|are)$/.test(next))
      out.push({ of: `count of ${stem(next)}`, is: `${n}` });
    // "above 5,000" says how much; "room 12" says which room, and another number is another room
    else if (m[1] !== undefined)
      out.push({ of: VALUE.test(m[1]) ? `count of ${m[1]}` : WHICH, is: VALUE.test(m[1]) ? `${n}` : `${stem(m[1])} ${n}` });
  }
  return out;
}
const WHICH = 'which';
const VALUE =
  /^(?:above|below|over|under|than|to|least|most|is|are|was|be|at|costs?|for|until|by|about|around|exactly|only|every|within|after|before|up)$/;
const NOT = /\b(?:not|no longer|never|don['’]?t|doesn['’]?t|cannot|can['’]?t|won['’]?t|stopped|isn['’]?t|aren['’]?t|without|no)\b/i;
const FIGURE_WORD =
  /\d|^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|daily|weekly|monthly|quarterly|yearly|annually|hourly|fortnightly|once|twice|always|never|no|longer|stopped|don|doesn|cannot|percent|rs|inr|usd|eur|gbp|aed|rupe|dollar|euro|pound|pm|am)$/i;
const about = (s: string): Set<string> => new Set(terms(s).filter((w) => !FIGURE_WORD.test(w)));
/** Names in the middle of a sentence: two sentences about two places or people are about two things. */
const namesIn = (s: string): Set<string> =>
  new Set(
    [...s.matchAll(/(?<=[\p{L}\p{N},;)]\s+)\p{Lu}[\p{Ll}\p{M}]+/gu)].map((m) => m[0].toLowerCase()).filter((w) => !FIGURE_WORD.test(w)),
  );
const sub = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].filter((x) => !b.has(x));

/** `same`: it says the same about it. `otherwise`: something else. Undefined: it is about something else, or says nothing of it. */
export function against(line: string, other: string): 'same' | 'otherwise' | undefined {
  const [x, y] = [about(line), about(other)];
  if (x.size < 2) return undefined;
  const shared = [...x].filter((w) => y.has(w)).length;
  if (shared < 2 || shared / x.size < 0.75) return undefined;
  // whoever or whatever is named in one is named in both
  const [n, m] = [namesIn(line), namesIn(other)];
  const low = other.toLowerCase();
  if ([...n].some((w) => !low.includes(w)) || sub(m, n).some((w) => !line.toLowerCase().includes(w) && x.size - shared > 0))
    return undefined;
  const [all, g] = [figuresOf(line), figuresOf(other)];
  const which = (xs: readonly Figure[]) => xs.filter((z) => z.of === WHICH).map((z) => z.is);
  if (which(all).some((w) => !which(g).includes(w)) || (which(all).length === 0 && which(g).length > 0 && shared < x.size))
    return undefined;
  const f = all.filter((z) => z.of !== WHICH);
  const close = shared >= 3 && shared / x.size >= 0.9;
  let agrees = 0;
  for (const a of f) {
    const like = g.filter((b) => b.of === a.of);
    if (like.length === 0) continue;
    if (like.some((b) => b.is === a.is)) agrees++;
    // two days said of much the same are often two events
    else if (a.of !== 'date' || close) return 'otherwise';
  }
  const denies = (s: string) => NOT.test(s.replace(/\bnot (?:limited|only)\b/gi, ''));
  if (denies(line) !== denies(other) && f.length === agrees && y.size <= x.size + 3 && shared === x.size && x.size >= 3) return 'otherwise';
  return agrees > 0 && agrees === f.length ? 'same' : undefined;
}

/** A row of a sheet, each value with its column's name: a line about the row, with another value under a column the line speaks of. */
export function rowAgainst(line: string, row: string): 'same' | 'otherwise' | undefined {
  const cells = row.split('; ').flatMap((c) => {
    const i = c.indexOf(': ');
    return i > 0 ? [{ head: about(c.slice(0, i)), value: c.slice(i + 2).trim() }] : [];
  });
  if (cells.length < 2) return undefined;
  const x = about(line);
  const f = figuresOf(line).filter((a) => a.of !== 'often');
  if (x.size < 2 || f.length !== 1) return undefined;
  // the row is the one the line is about: a cell of words all of which are in the line
  const names = cells.filter(
    (c) => /\p{L}{3}/u.test(c.value) && !/\d/.test(c.value) && [...about(c.value)].length > 0 && [...about(c.value)].every((w) => x.has(w)),
  );
  if (names.length === 0) return undefined;
  const heads = cells.filter((c) => !names.includes(c) && c.head.size > 0 && [...c.head].every((w) => x.has(w)) && /\d/.test(c.value));
  if (heads.length !== 1) return undefined;
  const said = new Set([...names.flatMap((c) => [...about(c.value)]), ...heads[0]!.head]);
  if ([...x].filter((w) => said.has(w)).length / x.size < 0.6) return undefined;
  const v = heads[0]!.value;
  const mine = f[0]!;
  const theirs =
    mine.of === 'date'
      ? datesIn(v)[0]
      : mine.of === 'time'
        ? figuresOf(v).find((b) => b.of === 'time')?.is
        : /^[^\d]{0,4}\d[\d,]*(?:\.\d+)?\s*[%\p{L}]{0,8}$/u.test(v)
          ? `${num(/\d[\d,]*(?:\.\d+)?/.exec(v)![0])}`
          : undefined;
  if (theirs === undefined || mine.of === 'weekday') return undefined;
  return theirs === mine.is ? 'same' : 'otherwise';
}
/** The sentences of a passage, without the heading it stands under. */
export const sentencesOf = (passage: string): string[] =>
  passage
    .split(/\n+|(?<=[.!?।])\s+(?=[\p{Lu}\p{Lo}“"•-])/u)
    .map((s) => s.replace(/^[-*•\d.)\s]+(?=\p{L})/u, '').trim())
    .filter((s) => s.length >= 8 && s.length <= 500);
