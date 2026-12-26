/** ADR 0124 to 0126 — sentences about two results side by side, lines in doubt, and copies. */
import type { DifferenceView, SideView, TimeView, TodayWith } from '../platform/wire-side';
import type { CopyFor, CopyView, DoubtView } from '../platform/wire-memory';
import { formatDate, formatNumber } from './locale';

/** Whose the other result is, as a heading and as an owner. */
export const OTHER: Readonly<Record<TodayWith, string>> = { claude: 'Claude', chatgpt: 'ChatGPT', other: 'The other one', hand: 'You' };
export const theirResult: Readonly<Record<TodayWith, string>> = {
  claude: 'Claude’s result',
  chatgpt: 'ChatGPT’s result',
  other: 'the other assistant’s result',
  hand: 'your result',
};
const count = (n: number, one: string, many: string) => (n === 1 ? one : `${formatNumber(n)} ${many}`);

export function standingInWords(s: Pick<SideView, 'inARow' | 'need' | 'times' | 'toSay' | 'ready' | 'changed'>): string {
  if (s.ready)
    return s.need === 1
      ? 'XO was right. You decide whether it takes over.'
      : `XO was right ${formatNumber(s.inARow)} times in a row. You decide whether it takes over.`;
  if (s.toSay > 0) return `${count(s.toSay, 'One difference waits', 'differences wait')} for you to say who was right.`;
  if (s.times === 0) return `Hand over a result to begin. You asked for ${count(s.need, 'one time', 'times in a row')}.`;
  return `Right ${formatNumber(s.inARow)} of ${formatNumber(s.need)} times in a row.${s.changed && s.inARow === 0 ? ' The workflow was changed, so the count began again.' : ''}`;
}
/** What was compared, and how it came out. */
export function comparedInWords(t: TimeView): string {
  const { rows, cells } = t.found;
  const what =
    cells.compared > 0
      ? `${count(cells.compared, 'One value', 'values')} compared in ${count(rows.both, 'one row', 'rows')}`
      : `${count(rows.both, 'One row is', 'rows are')} in both`;
  const n = t.differences.length;
  return `${what}. ${n === 0 ? 'Nothing differs.' : n === 1 ? 'One thing differs.' : `${formatNumber(n)} things differ.`}`;
}
/** So few rows in both that it may be the wrong file or another day. */
export const hardlyTheSame = (t: TimeView): boolean => {
  const few = Math.min(t.found.rows.ours, t.found.rows.theirs);
  return few >= 4 && t.found.rows.both / few < 0.5;
};
export function notComparedInWords(t: TimeView, today: TodayWith): string[] {
  const { ours, theirs, wording } = t.found.notCompared;
  const named = (xs: readonly string[]) => `${xs.slice(0, 6).join(', ')}${xs.length > 6 ? ` and ${formatNumber(xs.length - 6)} more` : ''}`;
  return [
    ...(theirs.length > 0 ? [`Only in ${theirResult[today]}: ${named(theirs)}`] : []),
    ...(ours.length > 0 ? [`Only in XO’s: ${named(ours)}`] : []),
    ...(wording.length > 0 ? [`Wording, which XO does not judge: ${named(wording)}`] : []),
    ...(t.found.totals > 0 ? [count(t.found.totals, 'One line that only adds up the others', 'lines that only add up the others')] : []),
    ...t.cannot.map((c) => `XO could not work out: ${c}`),
  ];
}
export function groupTitle(ds: readonly DifferenceView[], today: TodayWith): string {
  const d = ds[0]!;
  const n = ds.length;
  if (d.kind === 'cell') return `${d.column ?? 'A value'}: ${count(n, 'one row differs', 'rows differ')}`;
  return d.kind === 'only_ours'
    ? `Only in XO’s result: ${count(n, 'one row', 'rows')}`
    : `Only in ${theirResult[today]}: ${count(n, 'one row', 'rows')}`;
}
export const STATE: Readonly<Record<TimeView['state'], string>> = {
  right: 'XO was right',
  wrong: 'XO was wrong',
  waiting: 'Waits for you',
  again: 'The same as before, so it does not count',
  before: 'Before the workflow was changed',
};
/** How XO goes on once it is let: by itself, or when somebody starts it. */
export function thenInWords(s: Pick<SideView, 'starts' | 'startsOnNew' | 'onlyNew'>): string {
  const when = [s.starts ?? '', s.startsOnNew ? 'when new documents arrive' : ''].filter((x) => x !== '').join(', and ');
  return `${when !== '' ? `It then starts by itself ${when}.` : 'It then starts when somebody starts it.'}${
    s.onlyNew ? ' Documents that came until today count as done.' : ''
  } Whatever you want to approve still waits for you.`;
}

export function doubtInWords(d: DoubtView): string {
  switch (d.why) {
    case 'newer':
      return `“${d.source}”, added on ${formatDate(d.asOf)}, says: “${d.says}”`;
    case 'other':
      return `The team also remembers: “${d.says}”`;
    case 'passed':
      return `The day it speaks of, ${formatDate(d.day)}, has passed.`;
    case 'for_now':
      return `It was said for the time being, on ${formatDate(d.since)}.`;
    case 'long':
      return `Nobody has said so since ${formatDate(d.since)}.`;
  }
}
export const COPY_FOR: Readonly<Record<CopyFor, string>> = { claude: 'Claude', chatgpt: 'ChatGPT', other: 'another assistant' };
/** What changed here since a copy was taken; nothing where it is as it was. */
export function copyInWords(c: CopyView): string | undefined {
  const parts = [
    ...(c.linesChanged ? ['what we know'] : []),
    ...(c.changed.length > 0
      ? [
          c.changed
            .slice(0, 3)
            .map((x) => `“${x}”`)
            .join(', ') + (c.changed.length > 3 ? ` and ${formatNumber(c.changed.length - 3)} more` : ''),
        ]
      : []),
    ...(c.gone > 0 ? [count(c.gone, 'one way of working was taken out', 'ways of working were taken out')] : []),
  ];
  return parts.length === 0 ? undefined : parts.join(', ');
}
