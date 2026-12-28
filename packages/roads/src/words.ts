/** ADR 0152 — a plan in a few words: how much time is left to spare, what a way would mean, and what moved. */
import { dayWords } from '@xo/placing';
import type { Turn, Way } from './ways.js';
import type { RoadNow } from './look.js';
import type { Road } from './model.js';

export { dayWords };
export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** "4 working days to spare", "no day to spare", "6 working days late". */
export const spareWords = (n: number): string =>
  n > 0 ? `${plural(n, 'working day')} to spare` : n === 0 ? 'no day to spare' : `${plural(-n, 'working day')} late`;
/** How the day stands, whatever is left to do. */
export const standsWords = (now: Pick<RoadNow, 'spare' | 'ready'>): string =>
  now.ready === true ? 'everything up to the day is done' : spareWords(now.spare);
const DAYS = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
export function turnWords(t: Turn, r: Road, now: RoadNow): string {
  const title = (id: string) => `“${r.steps.find((s) => s.id === id)?.title ?? ''}”`;
  if (t.kind === 'shorten') return `${title(t.step)} in ${plural(t.days, 'day')} instead of ${now.steps.get(t.step)?.days ?? ''}`;
  if (t.kind === 'overlap') return `${title(t.step)} without waiting for ${title(t.on)}`;
  if (t.kind === 'sooner') return `${title(t.step)} from ${dayWords(t.from)} already`;
  if (t.kind === 'drop') return `Leave out ${title(t.step)}`;
  if (t.kind === 'days') return `Work ${t.work.map((d) => DAYS[d]!).join(' and ')} too`;
  return `Move the day to ${dayWords(t.day)}`;
}
export const wayWords = (w: Way, r: Road, now: RoadNow): string => {
  const s = w.turns.map((t) => turnWords(t, r, now)).join(', and ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
/** What a change did to the rest: who is later or earlier, and how the day stands. */
export function movedWords(r: Road, was: RoadNow, now: RoadNow, about?: string | readonly string[]): string {
  const its = typeof about === 'string' ? [about] : (about ?? []);
  if (r.steps.length > 0 && r.steps.every((s) => s.off === true || s.done !== undefined))
    return `That was the last of it${r.day !== undefined && now.spare > 0 ? `, ${plural(now.spare, 'working day')} before the day` : ''}.`;
  const other = [...now.steps].filter(([id, x]) => !its.includes(id) && was.steps.has(id) && was.steps.get(id)!.to !== x.to);
  const later = other.filter(([id, x]) => x.to > was.steps.get(id)!.to).length;
  const sooner = other.length - later;
  const name = (id: string) => `“${r.steps.find((s) => s.id === id)?.title ?? ''}”`;
  const moves =
    other.length === 0
      ? now.ready === true
        ? ''
        : 'Nothing else moves.'
      : other.length === 1
        ? `${name(other[0]![0])} moves with it, to ${dayWords(other[0]![1].to)}.`
        : `${plural(later > 0 && sooner > 0 ? other.length : Math.max(later, sooner), 'other step')} ${later > 0 && sooner > 0 ? 'move' : later > 0 ? 'move later' : 'move earlier'}.`;
  if (r.day === undefined) return `${moves} All done on ${dayWords(now.finish)}.`;
  const s = standsWords(now);
  return `${moves}${moves === '' ? '' : ' '}${s.charAt(0).toUpperCase()}${s.slice(1)}${was.spare !== now.spare && now.ready !== true && was.ready !== true ? `, ${was.spare > now.spare ? 'down' : 'up'} from ${was.spare < 0 ? `${-was.spare} late` : was.spare}` : ''}.`;
}
