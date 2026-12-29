/**
 * ADR 0181 — how things stand: how many people say it, how they mean it, and whether it is another picture than before. People are counted, not mentions: whoever
 * complains three times about one thing is one of them. Where so few spoke that chance alone could have made the difference, that is what is said.
 */
import type { Group, Read, Said, Tone, Voice } from './model.js';

export interface Tally {
  readonly group: string;
  readonly people: number;
  readonly good: number;
  readonly bad: number;
  readonly wish: number;
  readonly ask: number;
  readonly plain: number;
  /** The mark those who said it gave on average, out of five; only where at least three gave one. */
  readonly mark?: number;
}
export const NONE = '-';
export const inGroup = (s: Said, g: string): boolean => (s.group ?? NONE) === g;
const five = (v: Voice): number | undefined => (v.mark === undefined || v.mark.of === 0 ? undefined : (v.mark.value / v.mark.of) * 5);
export function average(l: readonly Voice[]): number | undefined {
  const m = l.flatMap((v) => five(v) ?? []);
  return m.length < 3 ? undefined : Math.round((m.reduce((a, b) => a + b, 0) / m.length) * 10) / 10;
}
/** One line for each group, the one most people speak of first. */
export function tallies(r: Read, voices: readonly Voice[], tone?: Tone): Tally[] {
  const by = new Map(voices.map((v) => [v.id, v]));
  const said = r.said.filter((s) => by.has(s.voice) && s.tone !== undefined);
  return [...r.groups.map((g) => g.id), NONE]
    .map((g) => {
      const mine = said.filter((s) => inGroup(s, g) && (tone === undefined || s.tone === tone));
      const of = (t: Tone): number => new Set(mine.filter((s) => s.tone === t).map((s) => s.voice)).size;
      const who = [...new Set(mine.map((s) => s.voice))];
      const mark = average(who.map((id) => by.get(id)!));
      return { group: g, people: who.length, good: of('good'), bad: of('bad'), wish: of('wish'), ask: of('ask'), plain: of('plain'), ...(mark !== undefined ? { mark } : {}) }; // prettier-ignore
    })
    .filter((t) => t.people > 0)
    .sort((a, b) => (a.group === NONE ? 1 : 0) - (b.group === NONE ? 1 : 0) || b.people - a.people || a.group.localeCompare(b.group));
}

// ---- then and now ----------------------------------------------------------------------------------------------------------------------------

export interface Span {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  readonly people: number;
}
/** The day somebody said it, or the day it was brought. */
export const dayOf = (v: Voice): string | undefined => v.day ?? v.came;
/** Months in which people spoke; where they are few, quarters of the year. */
export function spansOf(voices: readonly Voice[]): Span[] {
  const days = voices.flatMap((v) => dayOf(v) ?? []).sort();
  if (days.length === 0) return [];
  const months = new Map<string, number>();
  for (const d of days) months.set(d.slice(0, 7), (months.get(d.slice(0, 7)) ?? 0) + 1);
  const end = (m: string): string => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return [...months].sort((a, b) => a[0].localeCompare(b[0])).map(([m, n]) => ({ key: m, from: `${m}-01`, to: end(m), people: n }));
}
const lnFact: number[] = [0];
const lf = (n: number): number => {
  for (let i = lnFact.length; i <= n; i++) lnFact[i] = lnFact[i - 1]! + Math.log(i);
  return lnFact[n]!;
};
/** How likely a difference this large is by chance alone (Fisher's exact test, both sides). */
export function byChance(a: number, n: number, b: number, m: number): number {
  const [k, all] = [a + b, n + m];
  const p = (x: number): number =>
    Math.exp(lf(n) - lf(x) - lf(n - x) + lf(m) - lf(k - x) - lf(m - k + x) - (lf(all) - lf(k) - lf(all - k)));
  const own = p(a);
  let sum = 0;
  for (let x = Math.max(0, k - m); x <= Math.min(n, k); x++) if (p(x) <= own * (1 + 1e-9)) sum += p(x);
  return Math.min(1, sum);
}
export type Moved = 'more' | 'fewer' | 'same' | 'unsure';
export interface Shift {
  readonly before: { readonly people: number; readonly of: number };
  readonly now: { readonly people: number; readonly of: number };
  readonly moved: Moved;
}
/** `unsure`: too few spoke, or the difference is one that chance alone would often make. */
export function shiftOf(before: Shift['before'], now: Shift['now']): Shift {
  const [x, y] = [before.of === 0 ? 0 : before.people / before.of, now.of === 0 ? 0 : now.people / now.of];
  if (before.of < 5 || now.of < 5) return { before, now, moved: 'unsure' };
  if (byChance(before.people, before.of, now.people, now.of) < 0.1) return { before, now, moved: y > x ? 'more' : 'fewer' };
  // many spoke, and it is about the same
  return { before, now, moved: Math.abs(y - x) < 0.05 && before.of >= 30 && now.of >= 30 ? 'same' : 'unsure' };
}
const NOT_HAPPY: readonly Tone[] = ['bad', 'wish'];
/** How many of those who spoke in a time say something of a group; `tones` leaves out who meant it otherwise. */
export function countIn(r: Read, voices: readonly Voice[], g: string | undefined, tones: readonly Tone[] = NOT_HAPPY): { people: number; of: number } {
  const ids = new Set(voices.map((v) => v.id));
  return { people: new Set(r.said.filter((s) => ids.has(s.voice) && (g === undefined || inGroup(s, g)) && tones.includes(s.tone)).map((s) => s.voice)).size, of: ids.size };
} // prettier-ignore
/** What was before a day, and what came after it. */
export function aroundDay(r: Read, voices: readonly Voice[], g: string, day: string): Shift {
  const [b, a] = [voices.filter((v) => (dayOf(v) ?? '') < day && dayOf(v) !== undefined), voices.filter((v) => (dayOf(v) ?? '') >= day)];
  return shiftOf(countIn(r, b, g), countIn(r, a, g));
}
/** The last two times with enough people in them to be held against each other. */
export function lastTwo(voices: readonly Voice[]): { readonly before: readonly Voice[]; readonly now: readonly Voice[]; readonly names: readonly [Span, Span] } | undefined {
  const all = spansOf(voices);
  // a month in which hardly anybody spoke says nothing, as long as there are two that do
  const full = all.filter((s) => s.people >= 5);
  const spans = full.length >= 2 ? full : all;
  if (spans.length < 2) return undefined;
  const now = spans.at(-1)!;
  const before = spans.at(-2)!;
  const at = (s: Span): Voice[] => voices.filter((v) => dayOf(v)?.slice(0, 7) === s.key);
  return { before: at(before), now: at(now), names: [before, now] };
} // prettier-ignore
export interface News {
  readonly group: Group;
  readonly shift: Shift;
  /** Nobody spoke of it before. */
  readonly fresh?: true;
}
/** What is said more or less than the time before, the surest first. */
export function newsOf(r: Read, before: readonly Voice[], now: readonly Voice[]): News[] {
  return r.groups
    .map((g) => {
      const shift = shiftOf(countIn(r, before, g.id), countIn(r, now, g.id));
      return { group: g, shift, ...(countIn(r, before, g.id, ['good', 'bad', 'wish', 'ask', 'plain']).people === 0 && shift.now.people >= 2 ? { fresh: true as const } : {}) }; // prettier-ignore
    })
    .filter((x) => x.shift.moved === 'more' || x.shift.moved === 'fewer' || x.fresh === true)
    .sort((a, b) => Math.abs(b.shift.now.people - b.shift.before.people) - Math.abs(a.shift.now.people - a.shift.before.people));
}
