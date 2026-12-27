/** ADR 0148, 0149 — from the plan as it was said to who is where: its people from their list, what they had before, the search, and the second check. */
import {
  build,
  callsBy,
  checkPlan,
  mostFilled,
  named,
  nameId,
  solveInTurns,
  sortsOf,
  type Before,
  type Built,
  type Checked,
  type Placed,
  type PlanSpec,
  type Rule,
  type RowHere,
  type Side,
} from '@xo/placing';
import { columnFacts, emailColumn, type PlanWorkspace } from '@xo/understanding';
import type { Plan } from '@xo/whole-job';
import { seen, seeRows } from '../whole-jobs/rows.js';
import type { Placing } from './store.js';

const justRows = (s: Side): Plan => ({
  name: 'plan',
  about: s.about!,
  where: s.where,
  start: { kind: 'now' },
  stops: [{ id: 's1', when: { kind: 'then' }, who: 'all', do: 'tell', to: [] }],
});
/** Those a side of the plan means, as they are on their list today. */
export async function rowsFor(
  s: Side | undefined,
  ws: PlanWorkspace,
  day: string,
): Promise<readonly RowHere[] | { readonly blind: string }> {
  if (s === undefined) return [];
  if (s.about === undefined) return named(s.names ?? []).filter((x) => s.not?.includes(x.id) !== true);
  const d = ws.datasets.find((x) => x.id === s.about);
  if (d === undefined) return { blind: 'the list is not here any more' };
  const r = await seeRows(justRows(s), ws, day);
  if (!seen(r)) return r;
  const facts = columnFacts(d);
  const calls = callsBy(facts);
  const mail = emailColumn(facts)?.header;
  const all = [...r.rows.values()]
    .filter((x) => x.fits)
    .map((x): RowHere => {
      const values = r.items.get(x.row)?.[0] ?? {};
      const address = mail === undefined ? '' : (values[mail] ?? '').trim();
      return {
        id: x.row,
        label: calls(values) || (r.labels.get(x.row) ?? 'No name'),
        values,
        ...(address !== '' ? { mail: address } : {}),
      };
    });
  return all.filter(
    (x) =>
      s.not?.includes(x.id) !== true &&
      (s.only === undefined || s.only.includes(x.id) || s.only.some((y) => y.toLowerCase() === x.label.toLowerCase())),
  );
}
export const isBlind = (r: readonly RowHere[] | { readonly blind: string }): r is { readonly blind: string } => !Array.isArray(r);

/** What was read names people; what is kept names their rows, so that somebody who is renamed stays who they are. */
export function byRows(spec: PlanSpec, who: readonly RowHere[], places: readonly RowHere[]): PlanSpec {
  const of = (all: readonly RowHere[]) => {
    const m = new Map<string, string>();
    for (const r of all) {
      m.set(r.id, r.id);
      if (!m.has(r.label.trim().toLowerCase())) m.set(r.label.trim().toLowerCase(), r.id);
    }
    return (id: string) => m.get(id) ?? m.get(id.trim().toLowerCase()) ?? nameId(id);
  };
  const [w, p] = [of(who), of(places)];
  const rule = (r: Rule): Rule => {
    if ('who' in r && r.who !== undefined && 'ids' in r.who) return { ...r, who: { ids: r.who.ids.map(w) } } as Rule;
    if ('by' in r && 'ids' in r.by) return { ...r, by: { ids: r.by.ids.map(w) } } as Rule;
    return r;
  };
  return {
    ...spec,
    who: spec.who.only !== undefined ? { ...spec.who, only: spec.who.only.map(w) } : spec.who,
    ...(spec.places?.only !== undefined ? { places: { ...spec.places, only: spec.places.only.map(p) } } : {}),
    rules: spec.rules.map(rule),
  };
}

const WEEKS_BACK = 12;
/** What everybody had in the plans before this one that were used: so that the late ones, and the turns, go round. */
export function historyOf(
  spec: PlanSpec,
  ids: readonly string[],
  earlier: readonly Placing[],
): {
  readonly before?: Readonly<Record<string, Before>>;
  readonly met?: readonly (readonly [string, string])[];
  readonly from?: number;
} {
  const mine = earlier.filter(
    (x) =>
      x.used !== undefined &&
      x.spec.kind === spec.kind &&
      x.spec.who.about === spec.who.about &&
      (spec.who.about !== undefined || x.spec.name === spec.name),
  );
  if (spec.kind === 'groups') {
    const last = [...mine].sort((a, b) => b.used!.at.localeCompare(a.used!.at))[0];
    if (last === undefined) return {};
    const met = Object.values(last.placed)
      .filter((h) => h.length <= 12)
      .flatMap((h) => h.flatMap((a, i) => h.slice(i + 1).map((b) => [a, b] as const)));
    return met.length > 0 ? { met, from: 1 } : {};
  }
  if ((spec.kind !== 'shifts' && spec.kind !== 'turns') || spec.from === undefined) return {};
  const since = new Date(Date.parse(spec.from) - WEEKS_BACK * 7 * 86_400_000).toISOString().slice(0, 10);
  const near = mine.filter(
    (x) =>
      x.spec.from !== undefined &&
      x.spec.from < spec.from! &&
      (x.spec.to ?? x.spec.from) >= since &&
      (spec.kind === 'shifts' || x.spec.name === spec.name),
  );
  if (near.length === 0) return {};
  const all = new Map<string, { n: number; sorts: Record<string, number>; last?: string }>();
  for (const x of near) {
    const { places } = build(x.spec, { rows: [], today: x.spec.from!, places: [] }).problem;
    for (const pl of places) {
      if (pl.day === undefined || pl.day >= spec.from) continue;
      for (const u of x.placed[pl.id] ?? []) {
        const b = all.get(u) ?? { n: 0, sorts: {} };
        b.n++;
        for (const s of sortsOf(pl, places)) b.sorts[s] = (b.sorts[s] ?? 0) + 1;
        if (b.last === undefined || pl.day > b.last) b.last = pl.day;
        all.set(u, b);
      }
    }
  }
  if (all.size === 0) return {};
  // somebody new begins where the others are on average, and not with all that nobody wants
  const known = [...all.values()];
  const mean = (f: (b: (typeof known)[number]) => number) => known.reduce((a, b) => a + f(b), 0) / known.length;
  const names = [...new Set(known.flatMap((b) => Object.keys(b.sorts)))];
  const usual: Before = { n: mean((b) => b.n), sorts: Object.fromEntries(names.map((s) => [s, mean((b) => b.sorts[s] ?? 0)])) };
  return { before: Object.fromEntries(ids.map((id) => [id, all.get(id) ?? usual])), from: near.length };
}

export interface Worked {
  readonly built: Built;
  readonly rows: readonly RowHere[];
  readonly placeRows: readonly RowHere[];
  readonly history: ReturnType<typeof historyOf>;
}
/** The plan as a problem, with its people as they are now. */
export async function lay(
  spec: PlanSpec,
  ws: PlanWorkspace,
  day: string,
  earlier: readonly Placing[],
  heard?: Placing['heard'],
): Promise<Worked | { readonly blind: string }> {
  const [listed, placeRows] = await Promise.all([rowsFor(spec.who, ws, day), rowsFor(spec.places, ws, day)]);
  if (isBlind(listed)) return listed;
  const rows =
    heard === undefined
      ? listed
      : listed.map((r) => (heard.values[r.id] === undefined ? r : { ...r, values: { ...r.values, [heard.column]: heard.values[r.id]! } }));
  if (isBlind(placeRows)) return placeRows;
  const history = historyOf(
    spec,
    rows.map((r) => r.id),
    earlier,
  );
  const built = build(spec, { rows, places: placeRows, today: day, ...(history.before !== undefined ? { before: history.before } : {}) });
  return {
    built: history.met === undefined ? built : { ...built, problem: { ...built.problem, met: history.met } },
    rows,
    placeRows,
    history,
  };
}
export const gapsOf = (c: Checked): number => c.gaps.reduce((n, g) => n + g.missing, 0);

export async function search(
  w: Worked,
  o: { readonly pins?: Placed; readonly barred?: Placed; readonly was?: Placed; readonly seed?: number },
): Promise<{ readonly placed: Placed; readonly best: boolean }> {
  const p = w.built.problem;
  if (w.built.cannot !== undefined) return { placed: Object.fromEntries(p.places.map((x) => [x.id, []])), best: true };
  const how = {
    ...(o.pins !== undefined ? { fixed: o.pins } : {}),
    ...(o.barred !== undefined ? { barred: o.barred } : {}),
    ...(o.was !== undefined ? { was: o.was } : {}),
  };
  let placed = await solveInTurns(p, { ...how, ...(o.seed !== undefined ? { seed: o.seed } : {}) });
  const need = p.places.reduce((n, x) => n + x.min, 0);
  const empty = (x: Placed) => gapsOf(checkPlan(p, x)) + checkPlan(p, x).left.length;
  if (p.each === 'often') {
    const least = need - mostFilled(p);
    if (empty(placed) <= least) return { placed, best: true };
    const again = await solveInTurns(p, { ...how, effort: 3, seed: (o.seed ?? 7) + 101 });
    if (empty(again) < empty(placed)) placed = again;
    return { placed, best: empty(placed) <= least };
  }
  if (empty(placed) === 0) return { placed, best: true };
  const again = await solveInTurns(p, { ...how, effort: 3, seed: (o.seed ?? 7) + 101 });
  if (empty(again) < empty(placed)) placed = again;
  // more of them than there is room for: that many are left whatever is tried
  const room = p.places.reduce((n, x) => n + x.max, 0);
  return { placed, best: empty(placed) <= Math.max(0, p.units.length - room) };
}
