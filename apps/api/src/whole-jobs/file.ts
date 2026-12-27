/** ADR 0143 — the Excel file of a step: the rows of those it was for, as they are now, or the figures that were worked out before it. */
import { NotFoundError } from '@xo/errors';
import { excel, sheetNames, type SheetOut } from '@xo/list-work';
import { dateOrderOf, dayNumber, type PlanWorkspace } from '@xo/understanding';
import type { Picture } from '@xo/pictures';
import type { Where } from '../ways/service.js';
import { nowIn, seen, seeRows } from './rows.js';
import type { WholeJob } from './service.js';

const SHEETS = 60;
/** Smaller first: numbers as numbers, days as days, the rest as words. */
function compare(values: readonly string[]): (a: string, b: string) => number {
  const num = (v: string) => {
    const x = Number(v.replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, ''));
    return v.trim() === '' || Number.isNaN(x) ? undefined : x;
  };
  const { order } = dateOrderOf(values);
  const days = values.filter((v) => v.trim() !== '').every((v) => dayNumber(v, order) !== undefined);
  const nums = !days && values.filter((v) => v.trim() !== '').every((v) => /\d/.test(v) && num(v) !== undefined);
  const of = (v: string) => (days ? dayNumber(v, order) : nums ? num(v) : undefined);
  return (a, b) => {
    // what is empty stands last, whichever way it is sorted
    const [x, y] = [of(a), of(b)];
    if (days || nums) return x === undefined ? (y === undefined ? 0 : 1) : y === undefined ? -1 : x - y;
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  };
}
const ofPicture = (p: Picture): SheetOut =>
  p.columns !== undefined && p.rows !== undefined
    ? { name: 'Figures', head: p.columns, rows: p.rows }
    : {
        name: 'Figures',
        head: ['', p.title.slice(0, 200)],
        rows: [
          ...(p.points ?? []).map((x) => [x.label, x.value === null ? '' : String(x.value)]),
          ...(p.value !== undefined && p.value !== null && (p.points ?? []).length !== 1
            ? [[(p.points ?? []).length > 0 ? 'All' : '', String(p.value)]]
            : []),
        ],
      };

export async function fileOfNews(
  j: WholeJob,
  newsId: string,
  me: string,
  ws: () => Promise<PlanWorkspace>,
  now = new Date(),
): Promise<{ readonly name: string; readonly bytes: Buffer }> {
  const x = j.news.find((y) => y.id === newsId && (y.to.includes(me) || j.by === me));
  const s = j.plan.stops.find((y) => y.id === x?.stop);
  if (x === undefined || s === undefined) throw new NotFoundError('no such file');
  const name = `${
    j.name
      .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'List'
  }.xlsx`;
  if (j.plan.about === undefined || (s.do === 'file' && s.made === true)) {
    const made = [...(j.rounds.find((r) => r.id === x.round)?.made ?? [])].reverse().find((m) => m.picture !== undefined)?.picture;
    if (made === undefined) throw new NotFoundError('no such file');
    return { name, bytes: excel([ofPicture(made)]) };
  }
  const all = await seeRows(j.plan, await ws(), nowIn(j.timezone, now).day);
  if (!seen(all)) throw new NotFoundError('the list is not here any more');
  let rows = x.rows.flatMap((r) => all.items.get(r) ?? []);
  if (s.do === 'file' && s.sort !== undefined) {
    const { column, down } = s.sort;
    const by = compare(rows.map((r) => r[column] ?? ''));
    const [full, empty] = [rows.filter((r) => (r[column] ?? '').trim() !== ''), rows.filter((r) => (r[column] ?? '').trim() === '')];
    full.sort((a, b) => by(a[column] ?? '', b[column] ?? '') * (down === true ? -1 : 1));
    rows = [...full, ...empty];
  }
  const line = (r: Readonly<Record<string, string>>) => all.headers.map((h) => r[h] ?? '');
  const each = s.do === 'file' ? s.each : undefined;
  const values = each === undefined ? [] : [...new Set(rows.map((r) => (r[each] ?? '').trim()))].sort((a, b) => a.localeCompare(b));
  if (each !== undefined && values.length > 1 && values.length <= SHEETS) {
    const called = sheetNames(values.map((v) => (v === '' ? 'Empty' : v)));
    return {
      name,
      bytes: excel(
        values.map((v, i) => ({ name: called[i]!, head: all.headers, rows: rows.filter((r) => (r[each] ?? '').trim() === v).map(line) })),
      ),
    };
  }
  return { name, bytes: excel([{ name: sheetNames([j.name])[0]!, head: all.headers, rows: rows.map(line) }]) };
}
export type { Where };
