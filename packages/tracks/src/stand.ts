/** ADR 0174 — how things stand: what is late, what is due, and what nobody has said anything about for long. */
import { dayNo } from '@xo/roads';
import { dueField, isOpen, type Line, type Stage, type Track } from './model.js';

export type Stand = 'late' | 'today' | 'soon' | 'still' | 'fine' | 'over';
/** Days without a word after which it is asked whether something is still true. */
export const STILL = 21;
export const dueOf = (t: Pick<Track, 'fields'>, l: Line): string | undefined => {
  const f = dueField(t);
  const v = f === undefined ? undefined : l.values[f.id];
  return v === undefined || v === '' ? undefined : v;
};
export function standOf(t: Track, l: Line, today: string): Stand {
  if (!isOpen(t, l)) return 'over';
  const due = dueOf(t, l);
  // where nothing is gone through, a day that is over is no debt
  if (due !== undefined && t.stages.length > 0) {
    const d = dayNo(due) - dayNo(today);
    if (d < 0) return 'late';
    if (d === 0) return 'today';
    if (d <= 3) return 'soon';
    return 'fine';
  }
  return t.stages.length > 0 && dayNo(today) - dayNo(l.touched.slice(0, 10)) >= STILL ? 'still' : 'fine';
}
/** Long without a word, whether or not a day was named. */
export const isStill = (t: Track, l: Line, today: string): boolean =>
  isOpen(t, l) && t.stages.length > 0 && dayNo(today) - dayNo(l.touched.slice(0, 10)) >= STILL && (dueOf(t, l) ?? '') < today;
const RANK: Readonly<Record<Stand, number>> = { late: 0, today: 1, soon: 2, still: 3, fine: 4, over: 5 };
/** What needs somebody first; then by day; then the oldest. */
export const inOrder = (t: Track, lines: readonly Line[], today: string): Line[] =>
  [...lines].sort((a, b) => {
    const [x, y] = [standOf(t, a, today), standOf(t, b, today)];
    if (x === 'over' && y === 'over') return b.since.localeCompare(a.since);
    return RANK[x] - RANK[y] || (dueOf(t, a) ?? '9').localeCompare(dueOf(t, b) ?? '9') || a.at.localeCompare(b.at);
  });
export interface Counts {
  readonly open: number;
  readonly late: number;
  readonly today: number;
  readonly still: number;
  readonly over: number;
}
export function countsOf(t: Track, lines: readonly Line[], today: string): Counts {
  const l = lines.filter((x) => x.off !== true);
  const s = l.map((x) => standOf(t, x, today));
  const n = (k: Stand): number => s.filter((x) => x === k).length;
  return { open: s.filter((x) => x !== 'over').length, late: n('late'), today: n('today'), still: l.filter((x) => isStill(t, x, today)).length, over: n('over') }; // prettier-ignore
}
/** The stage after this one, on the way that ends well. */
export function nextStage(t: Pick<Track, 'stages'>, id: string | undefined): Stage | undefined {
  const i = t.stages.findIndex((s) => s.id === id);
  const at = t.stages[i];
  if (at?.end === true) return undefined;
  return t.stages[i + 1];
}
/** How long things usually were in a stage before they went on, in days: where at least five have. */
export function usualDays(lines: readonly Line[], stage: string): number | undefined {
  const all: number[] = [];
  for (const l of lines) {
    let since: string | undefined;
    for (const m of l.marks) {
      if (m.kind !== 'stage' && m.kind !== 'made') continue;
      if (since !== undefined && m.kind === 'stage' && m.from === stage) all.push(dayNo(m.at.slice(0, 10)) - dayNo(since.slice(0, 10)));
      since = m.to === stage ? m.at : undefined;
    }
  }
  if (all.length < 5) return undefined;
  all.sort((a, b) => a - b);
  return all[Math.floor(all.length / 2)]!;
}
