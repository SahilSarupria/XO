/**
 * ADR 0139 — a request the words alone do not settle, as a model reads it: names of steps with columns, held against the lists here one by
 * one. What does not fit is left out and said; nothing in it is a value of a cell, and no cell ever comes from it.
 */
import type { Cond } from '@xo/ways';
import type { Job } from './ask.js';
import { columnsOf, type Col, type List } from './list.js';
import type { Op, Step } from './steps.js';
import { alignLists, keysOf, likeColumns } from './two.js';
import { DAY_FORMS, fold, spaced, type DayForm } from './values.js';

export const PROPOSED = [
  'clean',
  'doubles',
  'keep_rows',
  'leave_out_rows',
  'sort_up',
  'sort_down',
  'first_rows',
  'only_columns',
  'without_columns',
  'rename',
  'new_column',
  'empty_column',
  'add_up_by',
  'sheet_for_each',
  'split_name',
  'join_columns',
  'replace',
  'fill_gaps',
  'days_as',
  'bring_columns',
  'add_below',
  'compare',
  'look_like',
] as const;
export const TESTS_SAID = [
  'is',
  'is_not',
  'contains',
  'over',
  'under',
  'at_least',
  'at_most',
  'empty',
  'filled',
  'before',
  'after',
  '',
] as const;
export const HOW_SAID = [
  '',
  'times',
  'plus',
  'minus',
  'divided_by',
  'percent_more',
  'percent_less',
  'days_between',
  'sum',
  'average',
  'count',
  'most',
  'least',
] as const;
const OPS: Readonly<Record<string, Op>> = {
  times: 'times',
  plus: 'plus',
  minus: 'minus',
  divided_by: 'over',
  percent_more: 'more',
  percent_less: 'less',
  days_between: 'days',
};

const s = (o: Readonly<Record<string, unknown>>, k: string): string => (typeof o[k] === 'string' ? spaced(o[k] as string) : '');
const list = (o: Readonly<Record<string, unknown>>, k: string): string[] =>
  Array.isArray(o[k])
    ? (o[k] as unknown[])
        .filter((x): x is string => typeof x === 'string')
        .map(spaced)
        .slice(0, 40)
    : [];

/** What a model said, as a job on these lists; `left` is what did not fit them. */
export function jobFrom(raw: unknown, lists: readonly List[]): { readonly job: Job; readonly left: readonly string[] } | undefined {
  const main = lists[0];
  if (main === undefined || typeof raw !== 'object' || raw === null) return undefined;
  const said = (raw as { steps?: unknown }).steps;
  if (!Array.isArray(said)) return undefined;
  const left: string[] = [];
  const steps: Step[] = [];
  const tidy: Job['tidy'][number][] = [];
  let compare: Job | undefined;
  let head = [...main.head];
  const own = columnsOf(main);
  const find = (n: string): string | undefined => head.find((h) => fold(h) === fold(n)) ?? undefined;
  const kind = (n: string): Col | undefined => own.find((c) => c.name === n);
  for (const x of said.slice(0, 20)) {
    if (typeof x !== 'object' || x === null) continue;
    const o = x as Record<string, unknown>;
    const what = s(o, 'do');
    const cols = list(o, 'columns').map(find);
    const by = list(o, 'by').map(find);
    const ok = cols.filter((c): c is string => c !== undefined);
    const drop = () =>
      left.push(
        [what.replace(/_/g, ' '), ...list(o, 'columns'), s(o, 'value'), s(o, 'to')]
          .filter((v) => v !== '')
          .join(' ')
          .slice(0, 160),
      );
    const missed = cols.some((c) => c === undefined);
    const other = lists[Number(s(o, 'list').replace(/\D/g, '')) - 1];
    const to = s(o, 'to').slice(0, 60);
    const n = Number(s(o, 'value').replace(/[^\d.-]/g, ''));
    const add = (step: Step) => steps.push(step);
    if (what === 'clean') {
      if (missed) drop();
      tidy.push(ok.length > 0 ? { columns: ok, about: ['spaces', 'names', 'case', 'days', 'amounts', 'phones', 'one_way'] } : {});
    } else if (what === 'doubles') tidy.push({ about: ['doubles'] });
    else if (what === 'keep_rows' || what === 'leave_out_rows') {
      const c = condOf(ok[0], s(o, 'test'), s(o, 'value'), kind, main);
      if (c === undefined) drop();
      else add({ do: what === 'keep_rows' ? 'keep' : 'leave', where: [c] });
    } else if (what === 'sort_up' || what === 'sort_down') {
      if (ok.length === 0) drop();
      else add({ do: 'order', by: ok.slice(0, 3).map((column) => ({ column, ...(what === 'sort_down' ? { down: true as const } : {}) })) });
    } else if (what === 'first_rows') {
      if (!(Number.isInteger(n) && n > 0)) drop();
      else add({ do: 'top', n });
    } else if (what === 'only_columns' || what === 'without_columns') {
      if (ok.length === 0) drop();
      else {
        if (missed) drop();
        add({ do: what === 'only_columns' ? 'only' : 'without', columns: ok });
        head = what === 'only_columns' ? ok : head.filter((h) => !ok.includes(h));
      }
    } else if (what === 'rename') {
      if (ok[0] === undefined || to === '') drop();
      else {
        add({ do: 'rename', column: ok[0], to });
        head = head.map((h) => (h === ok[0] ? to : h));
      }
    } else if (what === 'empty_column') {
      if (to === '') drop();
      else {
        add({ do: 'blank', to });
        head = [...head, to];
      }
    } else if (what === 'new_column') {
      const op = OPS[s(o, 'how')];
      const [a, b] = ok;
      const byNumber = b === undefined && Number.isFinite(n) && s(o, 'value') !== '';
      if (op === undefined || a === undefined || missed || (b === undefined && !byNumber && op !== 'days')) drop();
      else {
        const name = to !== '' ? to : `${a} ${s(o, 'how').replace(/_/g, ' ')}`;
        add({ do: 'work_out', to: name, a, op, b: b ?? (op === 'days' ? 0 : n) });
        head = [...head, name];
      }
    } else if (what === 'add_up_by') {
      const g = by.filter((c): c is string => c !== undefined);
      const as = (['average', 'count', 'most', 'least'] as const).find((y) => y === s(o, 'how')) ?? ('sum' as const);
      if (g.length === 0) drop();
      else {
        const of: Extract<Step, { do: 'sum_up' }>['of'] =
          as === 'count' || ok.length === 0
            ? [{ as: 'count' as const, to: 'How many' }]
            : ok.slice(0, 5).map((c) => ({ as, column: c, to: as === 'sum' ? c : `${as.charAt(0).toUpperCase()}${as.slice(1)} ${c}` }));
        add({ do: 'sum_up', by: g.slice(0, 2), of });
        head = [...g.slice(0, 2), ...of.map((y) => y.to)];
      }
    } else if (what === 'sheet_for_each') {
      const c = ok[0] ?? by.find((y) => y !== undefined);
      if (c === undefined) drop();
      else add({ do: 'sheets', by: c });
    } else if (what === 'split_name') {
      if (ok[0] === undefined) drop();
      else {
        add({ do: 'split', column: ok[0], into: ['First name', 'Last name'], by: 'name' });
        head = head.flatMap((h) => (h === ok[0] ? ['First name', 'Last name'] : [h]));
      }
    } else if (what === 'join_columns') {
      if (ok.length < 2 || missed) drop();
      else {
        const name = to !== '' ? to : ok.join(' and ');
        add({ do: 'join', columns: ok.slice(0, 6), to: name, with: ' ' });
        head = [...head.filter((h) => !ok.includes(h)), name];
      }
    } else if (what === 'replace') {
      const of = s(o, 'value');
      const there = main.rows.some((r) => r.cells.some((c, k) => (ok[0] === undefined || main.head[k] === ok[0]) && fold(c) === fold(of)));
      if (of === '' || !there) drop();
      else add({ do: 'replace', ...(ok[0] !== undefined ? { column: ok[0] } : {}), of, say: to });
    } else if (what === 'fill_gaps') {
      if (ok[0] === undefined) drop();
      else add({ do: 'fill', column: ok[0], ...(to !== '' ? { say: to } : {}) });
    } else if (what === 'days_as') {
      const days = (ok.length > 0 ? ok : own.filter((c) => c.is === 'day').map((c) => c.name)).filter((c) => kind(c)?.is === 'day');
      if (days.length === 0 || !(DAY_FORMS as readonly string[]).includes(to)) drop();
      else for (const column of days) add({ do: 'days', column, as: to as DayForm });
    } else if (other !== undefined && other !== main) {
      if (what === 'bring_columns') {
        const key = keysOf(main, other, { there: true })[0];
        const want = list(o, 'columns').flatMap((c) => other.head.filter((h) => fold(h) === fold(c)));
        const all = want.length > 0 ? want : other.head.filter((h) => h !== key?.b);
        if (key === undefined || all.length === 0) drop();
        else {
          const names = all.map((c) => ({ from: c, to: find(c) === undefined ? c : `${c} (${other.name})` }));
          add({ do: 'bring', list: other.key, here: key.a, there: key.b, columns: names });
          head = [...head, ...names.map((y) => y.to)];
        }
      } else if (what === 'add_below') add({ do: 'under', list: other.key, columns: alignLists(main, other).map });
      else if (what === 'look_like') {
        const c = likeColumns(other, main).columns;
        if (!c.some((y) => y.from !== undefined)) drop();
        else {
          add({ do: 'like', list: other.key, columns: c });
          head = c.map((y) => y.to);
        }
      } else if (what === 'compare')
        compare = { is: 'compare', on: 0, against: lists.indexOf(other), want: 'all', tidy: [], steps: [], unread: [] };
      else drop();
    } else drop();
  }
  if (compare !== undefined) return { job: compare, left };
  if (steps.length === 0 && tidy.length === 0) return undefined;
  return { job: { is: 'work', on: 0, tidy, steps, unread: [] }, left };
}

function condOf(column: string | undefined, test: string, value: string, kind: (n: string) => Col | undefined, l: List): Cond | undefined {
  if (column === undefined) return undefined;
  const c = kind(column);
  if (test === 'empty' || test === 'filled') return { column, test: test === 'empty' ? 'empty' : 'not_empty' };
  if (value === '') return undefined;
  if (test === 'before' || test === 'after')
    return c?.is === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? { column, test: test === 'before' ? 'date_before' : 'date_after', value }
      : undefined;
  if (test === 'over' || test === 'under' || test === 'at_least' || test === 'at_most') {
    const n = Number(value.replace(/[^\d.-]/g, ''));
    return c?.is === 'amount' && Number.isFinite(n) && /\d/.test(value)
      ? { column, test: ({ over: 'above', under: 'below', at_least: 'at_least', at_most: 'at_most' } as const)[test], value: n }
      : undefined;
  }
  const k = l.head.indexOf(column);
  const says = l.rows.map((r) => spaced(r.cells[k] ?? ''));
  if (test === 'contains') return says.some((v) => fold(v).includes(fold(value))) ? { column, test: 'contains', value } : undefined;
  // several values with a comma or "or" between are any of them; one the column does not have would find nothing and look like an answer
  const parts = says.some((v) => fold(v) === fold(value)) ? [value] : value.split(/\s*(?:,|\bor\b)\s*/i).filter((v) => v !== '');
  const known = parts.map((p) => says.find((v) => fold(v) === fold(p)));
  if (known.some((v) => v === undefined) || (test !== 'is' && test !== 'is_not')) return undefined;
  const all = [...new Set(known as string[])];
  return { column, test: test === 'is' ? 'equals' : 'not_equals', value: all[0]!, ...(all.length > 1 ? { or: all } : {}) };
}
