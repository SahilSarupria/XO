/** ADR 0131 — where a person may want to look next: a few other views of the same rows, each one tap away. */
import { adds, type Table } from './table.js';
import { stepFor } from './question.js';
import { checkView, draw, spanOf, type Step, type View } from './view.js';

export type NextKind = 'by' | 'time' | 'against' | 'moved' | 'finer' | 'coarser' | 'all' | 'last';
export interface NextView {
  readonly kind: NextKind;
  /** What the tap does, for a sentence of its own: a column, a step or a time. */
  readonly what: string;
  readonly view: View;
}
const STEPS: readonly Step[] = ['day', 'week', 'month', 'quarter', 'year'];
export function nextViews(v: View, t: Table, today: number): NextView[] {
  const out: NextView[] = [];
  const day = t.columns
    .filter((c) => c.kind === 'day')
    .sort((a, b) => b.values.filter((x) => x !== undefined).length - a.values.filter((x) => x !== undefined).length)[0];
  const at = v.days?.column ?? day?.name;
  const base: View = {
    table: v.table,
    as: v.as,
    of: v.of,
    ...(v.column !== undefined ? { column: v.column } : {}),
    where: v.where,
    ...(v.days !== undefined ? { days: v.days } : {}),
  };
  const measured: View = v.as === 'table' && v.by === undefined ? { ...base, ...figureOf(t) } : base;
  const timed = v.by !== undefined && (v.by.step !== undefined || t.columns.find((c) => c.name === v.by!.column)?.kind === 'month');
  const kinds = t.columns.filter(
    (c) =>
      c.kind === 'words' &&
      c.says.size >= 2 &&
      c.says.size <= 40 &&
      c.name !== v.by?.column &&
      !v.where.some((w) => w.column === c.name && 'is' in w && w.is.length === 1),
  );
  const put = (kind: NextKind, what: string, view: View) => {
    if (checkView(view, t).length === 0 && !out.some((x) => JSON.stringify(x.view) === JSON.stringify(view)))
      out.push({ kind, what, view });
  };
  if (v.against !== undefined && v.order !== 'change') {
    const by = v.by !== undefined && !timed ? v.by.column : kinds[0]?.name;
    if (by !== undefined && (v.of === 'sum' || v.of === 'count'))
      put('moved', by, { ...measured, as: 'bars', by: { column: by }, against: v.against, order: 'change' });
  }
  for (const k of kinds.slice(0, 2)) put('by', k.name, { ...measured, as: 'bars', by: { column: k.name } });
  if (!timed && at !== undefined) {
    const c = t.columns.find((x) => x.name === at)!;
    const days = c.values.filter((n): n is number => n !== undefined);
    const s = v.days !== undefined ? spanOf(v.days.period, today) : { from: -Infinity, to: Infinity };
    const [from, to] = [
      Math.max(
        s.from,
        days.reduce((a, b) => Math.min(a, b), Infinity),
      ),
      Math.min(
        s.to,
        days.reduce((a, b) => Math.max(a, b), -Infinity),
      ),
    ];
    if (c.kind === 'month') put('time', at, { ...measured, as: 'line', by: { column: at } });
    else if (to > from) put('time', at, { ...measured, as: 'line', by: { column: at, step: stepFor(to - from) } });
  }
  if (timed && v.by!.step !== undefined && v.by!.step !== 'weekday') {
    const i = STEPS.indexOf(v.by!.step);
    if (i > 0)
      put('finer', STEPS[i - 1]!, {
        ...base,
        ...(v.mean === true ? { mean: true as const } : {}),
        by: { column: v.by!.column, step: STEPS[i - 1]! },
      });
    if (i < STEPS.length - 1)
      put('coarser', STEPS[i + 1]!, {
        ...base,
        ...(v.mean === true ? { mean: true as const } : {}),
        by: { column: v.by!.column, step: STEPS[i + 1]! },
      });
  }
  if (v.days !== undefined && v.against === undefined && v.days.period.kind !== 'named' && !(v.as === 'table' && v.by === undefined)) {
    const next: View = { ...v, against: 'before' };
    const p = checkView(next, t).length === 0 ? draw(next, t, today) : undefined;
    if (p?.then !== undefined) put('against', p.then, next);
  }
  if (v.days === undefined && at !== undefined && t.columns.find((c) => c.name === at)?.kind === 'day')
    put('last', 'month', { ...v, days: { column: at, period: { kind: 'whole', unit: 'month', back: 1 } } });
  if (v.where.length > 0) put('all', '', { ...v, where: [] });
  return out.slice(0, 5);
}
/** From rows to a figure of them: what they add up to, or how many there are. */
function figureOf(t: Table): Pick<View, 'of' | 'column' | 'as'> {
  const money = t.columns.filter((c) => adds(c) && c.kind === 'money');
  return money.length === 1 ? { as: 'number', of: 'sum', column: money[0]!.name } : { as: 'number', of: 'count' };
}
