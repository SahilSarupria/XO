import { looksLikeSecret } from '@xo/workflow-ir';

/** ADR 0121 — when two lines are the same, when one says something else about the same thing, and which lines a question is about. */

const words = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+(?:[.:/-][\p{L}\p{N}]+)*/gu) ?? [];
export const sameLine = (a: string, b: string): boolean => words(a).join(' ') === words(b).join(' ');

/** A password or a key, or a sentence that gives one away: read by everybody here and their assistants, so it is kept nowhere. */
export const holdsSecret = (s: string): boolean =>
  looksLikeSecret(s) ||
  /\b(?:pass(?:word|code|phrase)|pin(?: code)?|secret|api[ _-]?key|access key|token)s?\b[^.!?\n]{0,30}?(?:\bis\b|=|:)\s*:?\s*["'“]?(?=\S*[\d!@#$%^&*])\S{4,}/iu.test(
    s,
  );

const COMMON = new Set(
  'a an and are as at be been but by can do does for from had has have he her his how i in is it its may me my no not of on or our she should so than that the their them then there they this to us was we were what when where which who why will with would you your'.split(
    ' ',
  ),
);
const hasNumber = (w: string) => /\p{N}/u.test(w);
const DAYS = new Set(
  'monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december daily weekly monthly yearly always never'.split(
    ' ',
  ),
);
/** What can change while the sentence stays: a number, a day, a month, how often. */
const loose = (w: string) => hasNumber(w) || DAYS.has(w);

/**
 * One says something else about the same thing: the same sentence with another number, day or month ("we close at 6", "we close at 7").
 * Two sentences that differ in any other word are two things, and nothing is claimed about them.
 */
export function differsFrom(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  if (x.length !== y.length || x.length < 3) return false;
  const apart = x.flatMap((w, i) => (w === y[i] ? [] : [[w, y[i]!] as const]));
  return apart.length > 0 && apart.length <= 2 && apart.every(([p, q]) => loose(p) && loose(q));
}

/** A word cut to its beginning, so "refunds" finds "refund" and "closing" finds "closes"; nothing cleverer. */
const stem = (w: string): string => (hasNumber(w) || w.length <= 4 ? w : w.replace(/(?:ings?|ed|es|s|e)$/u, ''));
export const terms = (s: string): string[] => words(s).flatMap((w) => (COMMON.has(w) ? [] : [stem(w)]));

/** Ranks texts for a question by the words they share, rare words counting more. Score 1 is the best there is for this question. */
export function rank<T>(
  question: string,
  all: readonly { readonly of: T; readonly text: string }[],
  limit: number,
): { of: T; score: number }[] {
  const q = [...new Set(terms(question))];
  if (q.length === 0) return [];
  const docs = all.map((d) => ({ of: d.of, has: new Set(terms(d.text)) }));
  const weight = new Map(q.map((w) => [w, Math.log(1 + docs.length / (1 + docs.filter((d) => d.has.has(w)).length))] as const));
  const best = [...weight.values()].reduce((n, x) => n + x, 0);
  return docs
    .map((d) => ({ of: d.of, score: q.reduce((n, w) => n + (d.has.has(w) ? weight.get(w)! : 0), 0) / best }))
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((d) => ({ of: d.of, score: Math.round(d.score * 1000) / 1000 }));
}
