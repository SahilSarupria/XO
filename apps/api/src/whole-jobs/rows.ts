/** ADR 0143 — the rows of a job as they are now: who it is for, who still needs it, and what tells one from another, as fingerprints. */
import { createHash } from 'node:crypto';
import { columnFacts, dateOrderOf, dayNumber, type Dataset, type PlanWorkspace } from '@xo/understanding';
import { checkWant, isDate, rowsOfWant, type Cond, type Want } from '@xo/ways';
import { checkPlan, keyColumn, wantOf, type Now, type Plan, type RowNow } from '@xo/whole-job';

export const print = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
/** The one walker of a job that is about no list. */
export const ITSELF = 'itself';

export interface Seen {
  readonly rows: ReadonlyMap<string, RowNow>;
  /** What stands in the list for each: more than one where the same one comes on several rows. */
  readonly items: ReadonlyMap<string, readonly Readonly<Record<string, string>>[]>;
  readonly labels: ReadonlyMap<string, string>;
  readonly headers: readonly string[];
  readonly key?: string;
}
export interface Unseen {
  readonly blind: string;
}
/** The day and the hour where the business is. */
export function nowIn(timezone: string, at: Date): Now {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((x) => [x.type, x.value]),
  );
  return { day: `${p['year']}-${p['month']}-${p['day']}`, hour: Number(p['hour']) };
}
const wantFor = (p: Plan, where: readonly Cond[]): Want => ({ about: p.about!, where, act: 'list', when: { kind: 'now' } });

/** What people have done on pages of their own (ADR 0146): who is asked at all, who is done, and who wants to be reminded another day. */
export interface Sight {
  readonly within?: ReadonlySet<string>;
  readonly later?: ReadonlyMap<string, string>;
}
export async function seeRows(
  p: Plan,
  ws: PlanWorkspace,
  today: string,
  settled: ReadonlySet<string> = new Set(),
  sight: Sight = {},
): Promise<Seen | Unseen> {
  if (p.about === undefined)
    return {
      rows: new Map([[ITSELF, { row: ITSELF, fits: true, open: true, not: [], days: {} }]]),
      items: new Map(),
      labels: new Map(),
      headers: [],
    };
  const wrong = checkPlan(p, ws);
  if (wrong !== undefined) return { blind: wrong };
  const d = ws.datasets.find((x) => x.id === p.about)!;
  const all = await rowsOfWant(wantFor(p, []), ws, today);
  if (all === undefined) return { blind: 'the rows cannot be read any more' };
  const key = keyColumn(d)?.header;
  const known = (v: Readonly<Record<string, string>>): string => {
    const own = key === undefined ? '' : (v[key] ?? '').trim();
    // a row with nothing in that column is still somebody: known by all of it
    return print(own !== '' ? own : Object.values(v).join('\u0001'));
  };
  const among = async (want: Want): Promise<ReadonlySet<string> | undefined> => {
    if (checkWant(want, ws) !== undefined) return undefined;
    const b = await rowsOfWant(want, ws, today);
    return b === undefined ? undefined : new Set(b.items.map((x) => known(x.values)));
  };
  const [fits, open] = await Promise.all([among(wantOf(p)), p.open === undefined ? undefined : among(wantFor(p, p.open))]);
  if (fits === undefined || (p.open !== undefined && open === undefined)) return { blind: 'the rows cannot be read any more' };
  const only = new Map<string, ReadonlySet<string>>();
  for (const s of p.stops) if (s.only !== undefined) only.set(s.id, (await among(wantFor(p, s.only))) ?? new Set());
  const clocks = new Map(
    [...new Set(p.stops.flatMap((s) => (s.when.kind === 'day' ? [s.when.column] : [])))].map((c) => {
      const values = all.items.map((x) => x.values[c] ?? '');
      const { order } = dateOrderOf(values.filter((v) => v.trim() !== ''));
      return [c, order] as const;
    }),
  );
  const rows = new Map<string, RowNow>();
  const items = new Map<string, Readonly<Record<string, string>>[]>();
  const labels = new Map<string, string>();
  for (const x of all.items) {
    const row = known(x.values);
    items.set(row, [...(items.get(row) ?? []), x.values]);
    if (rows.has(row)) continue;
    const own = key === undefined ? '' : (x.values[key] ?? '').trim();
    labels.set(row, x.label.trim() !== '' ? x.label : own !== '' ? own : 'No name');
    rows.set(row, {
      row,
      fits: fits.has(row) && (sight.within === undefined || sight.within.has(row)),
      ...(sight.later?.has(row) === true ? { later: sight.later.get(row)! } : {}),
      open: (open === undefined || open.has(row)) && !settled.has(row),
      not: [...only].flatMap(([id, set]) => (set.has(row) ? [] : [id])),
      days: Object.fromEntries(
        [...clocks].map(([c, order]) => {
          const n = dayNumber(x.values[c] ?? '', order);
          return [c, n === undefined ? undefined : new Date(n * 86_400_000).toISOString().slice(0, 10)];
        }),
      ),
    });
  }
  return { rows, items, labels, headers: all.headers, ...(key !== undefined ? { key } : {}) };
}
export const seen = (s: Seen | Unseen): s is Seen => !('blind' in s);
/** The column that says where somebody is written to, and whether there is a phone. */
export function reachOf(d: Dataset): { readonly phone?: string } {
  const phone = columnFacts(d).find((f) => /\b(?:phone|mobile|tel|telephone|cell)\b/i.test(f.header) && f.filled > 0 && !isDate(f))?.header;
  return phone !== undefined ? { phone } : {};
}
