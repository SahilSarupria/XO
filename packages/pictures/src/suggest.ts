/** ADR 0131 — what is worth looking at in a table nobody has asked about yet: a few pictures, from what its columns hold. */
import { adds, type Column, type Table } from './table.js';
import { stepFor } from './question.js';
import type { View } from './view.js';

const filled = (c: Column) => c.values.filter((v) => v !== undefined).length;
/** What one of something costs or scores is not added up; a price beside a day is what somebody paid that day, and is. */
const oneOf = (c: Column, dated: boolean): boolean =>
  /\b(?:unit|each|per|rate|rating|score|age)\b/i.test(c.name) || (!dated && /\bprices?\b/i.test(c.name));
export function suggestViews(t: Table): View[] {
  if (t.rows < 3) return [];
  const dated = t.columns.some((c) => c.kind === 'day');
  const nums = t.columns
    .filter((c) => adds(c) && filled(c) > 0)
    .sort(
      (a, b) =>
        Number(oneOf(a, dated)) - Number(oneOf(b, dated)) ||
        Number(b.kind === 'money') - Number(a.kind === 'money') ||
        Number(a.kind === 'percent') - Number(b.kind === 'percent'),
    );
  const kinds = t.columns
    .filter((c) => c.kind === 'words' && c.says.size >= 2 && c.says.size <= 25 && c.says.size <= t.rows / 1.5)
    .sort((a, b) => Math.abs(a.says.size - 6) - Math.abs(b.says.size - 6));
  const day = t.columns.filter((c) => c.kind === 'day').sort((a, b) => filled(b) - filled(a))[0];
  const main = nums[0];
  const measure =
    main === undefined
      ? { of: 'count' as const }
      : { of: main.kind === 'percent' || oneOf(main, dated) ? ('average' as const) : ('sum' as const), column: main.name };
  const count = { of: 'count' as const };
  // where there is no money, how many there are says more than what their numbers add up to
  const first = (main?.kind === 'money' && !oneOf(main, dated)) || kinds.length === 0 ? measure : count;
  const out: View[] = [];
  const on = { table: t.id, where: [] };
  if (day !== undefined) {
    const v = day.values.filter((n): n is number => n !== undefined);
    const long = v.reduce((a, b) => Math.max(a, b)) - v.reduce((a, b) => Math.min(a, b));
    const step = stepFor(long);
    // one on each day is a flat line that says nothing
    const flat = first === count && step === 'day' && new Set(v).size === v.length;
    if (new Set(v).size >= 3 && !flat) out.push({ ...on, as: 'line', ...first, by: { column: day.name, step } });
  }
  for (const k of kinds.slice(0, 2)) out.push({ ...on, as: 'bars', ...first, by: { column: k.name } });
  if (main !== undefined && kinds[0] !== undefined)
    out.push({ ...on, as: 'bars', ...(first === count ? measure : count), by: { column: kinds[0].name } });
  if (main !== undefined && kinds[0] === undefined && !oneOf(main, dated)) out.push({ ...on, as: 'number', ...measure });
  return out;
}
