/** ADR 0174 — how things stand, in words. */
import { dayNo, dayWords } from '@xo/roads';
import { dueField, lineTitle, type Field, type Line, type Track } from './model.js';
import { low, many, plural } from './names.js';
import { countsOf, standOf } from './stand.js';

export const daysAgo = (day: string, today: string): string => {
  const d = dayNo(today) - dayNo(day.slice(0, 10));
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};
/** "today", "3 days late", "Friday 1 January". */
export function dueWords(day: string, today: string, open = true): string {
  const d = dayNo(day) - dayNo(today);
  if (open && d < 0) return d === -1 ? '1 day late' : `${-d} days late`;
  if (d === 0) return 'today';
  if (d === 1) return 'tomorrow';
  return dayWords(day);
}
const SIGNS = /^[£$€₹]$/;
export function shownValue(f: Field, v: string): string {
  if (v === '') return '';
  if (f.kind === 'date') return dayWords(v);
  if (f.kind === 'number') {
    const n = Number(v);
    const s = n.toLocaleString('en-GB', { maximumFractionDigits: 2, ...(f.unit !== undefined && SIGNS.test(f.unit) && !Number.isInteger(n) ? { minimumFractionDigits: 2 } : {}) }); // prettier-ignore
    return f.unit === undefined ? s : SIGNS.test(f.unit) ? `${f.unit}${s}` : `${s} ${f.unit}`;
  }
  return v;
}
/** "12 open, 3 late". */
export function sumWords(t: Track, lines: readonly Line[], today: string): string {
  const c = countsOf(t, lines, today);
  const all = c.open + c.over;
  if (all === 0) return `No ${t.one} yet`;
  if (t.stages.length === 0) return many(all, t.one);
  if (c.open === 0) return `Nothing open, ${many(c.over, t.one)} done with`;
  return [`${c.open} open`, ...(c.late > 0 ? [`${c.late} late`] : []), ...(c.today > 0 ? [`${c.today} today`] : [])].join(', ');
}
/** "Lamp (Mrs Kay)": enough to tell it from the others. */
export function lineWords(t: Track, l: Line): string {
  const title = lineTitle(t, l);
  const who = t.fields.find((f) => (f.kind === 'person' || f.kind === 'text') && (l.values[f.id] ?? '') !== '' && l.values[f.id] !== title);
  return who === undefined
    ? title
    : `${title} (${l.values[who.id]!.length > 40 ? `${l.values[who.id]!.slice(0, 38)}…` : l.values[who.id]!})`;
}
/** "Lamp (Mrs Kay) is in “Ready” since Tuesday, ready by Friday". */
export function whereWords(t: Track, l: Line, today: string): string {
  const stage = t.stages.find((s) => s.id === l.stage);
  const f = dueField(t);
  const due = f === undefined ? undefined : l.values[f.id];
  const parts = [
    stage === undefined
      ? `${lineWords(t, l)}, noted ${daysAgo(l.at, today)}`
      : `${lineWords(t, l)}: ${stage.name} since ${sinceWords(l.since, today)}`,
    ...(due !== undefined && due !== '' && stage?.end !== true
      ? [`${low(f!.name)} ${dueWords(due, today, standOf(t, l, today) === 'late')}`]
      : []),
  ];
  return `${parts.join(', ')}.`;
}
export const sinceWords = (at: string, today: string): string => {
  const d = dayNo(today) - dayNo(at.slice(0, 10));
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : d < 7 ? dayWords(at.slice(0, 10)) : `${dayWords(at.slice(0, 10))} (${d} days)`;
};
export { plural };
