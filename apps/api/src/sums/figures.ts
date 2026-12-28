/**
 * ADR 0162 — a number of a sum out of the business's own lists: "our average hours a job". A program looks it up, says from which list and how, and does it again
 * whenever the sum is used, so that it is as old as the list and no older.
 */
import { draw, stemsOf, written as pictured, type Table } from '@xo/pictures';
import type { Figure, Kind, Quantity, Sum } from '@xo/reckoning';
import { quantityOf, quantityWords } from '@xo/reckoning';
import { askTables, listWords, tablesHere, todayOf } from '../pictures/service.js';
import type { Where } from '../ways/service.js';

export interface Found {
  readonly value: number;
  readonly kind: Kind;
  readonly shown: string;
  readonly from: Figure;
}
/** What a question about the lists here comes to, where it is one number. */
export async function figureFor(c: Where, ask: string, now = new Date(), given?: readonly Table[]): Promise<Found | undefined> {
  const tables = given ?? (await tablesHere({ workspace: c.workspace, dataConfig: c.dataConfig }, now));
  if (tables.length === 0) return undefined;
  const words = await listWords({ workspace: c.workspace, dataConfig: c.dataConfig });
  const plain = ask
    .replace(/\b(?:our|my|the usual)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[?.!\s]+$/, '')
    .trim();
  const d = askTables(plain, tables, words, todayOf(now)).drawn;
  // "average hours in Jobs" is one number, though a picture of it would have a bar for each job
  const table = tables.find((t) => t.id === d?.view.table);
  const one = d !== undefined && table !== undefined && d.view.by !== undefined && !/\b(?:by|each|every)\b/i.test(plain);
  const p = one
    ? draw(
        {
          table: d.view.table,
          as: 'number',
          of: d.view.of,
          where: d.view.where,
          ...(d.view.column !== undefined ? { column: d.view.column } : {}),
          ...(d.view.days !== undefined ? { days: d.view.days } : {}),
        },
        table,
        todayOf(now),
      )
    : d?.picture;
  if (p === undefined || typeof p.value !== 'number' || !Number.isFinite(p.value) || p.as !== 'number') return undefined;
  const value = Number(p.value.toFixed(4));
  return {
    value,
    kind: p.unit.kind === 'money' ? 'money' : p.unit.kind === 'percent' ? 'percent' : 'number',
    shown: pictured(value, p.unit),
    from: { asked: ask.slice(0, 200), list: p.from.name.slice(0, 120), words: p.read.slice(0, 240), at: now.toISOString() },
  };
}
export interface Suggested {
  readonly ask: string;
  readonly shown: string;
  readonly list: string;
  readonly value: number;
}
/** Figures of the lists here that this number could be: a column that is called like it, as an average or in all. */
export async function suggestedFor(c: Where, x: Quantity, now = new Date()): Promise<Suggested[]> {
  const tables = await tablesHere({ workspace: c.workspace, dataConfig: c.dataConfig }, now);
  const own = new Set(
    stemsOf(`${x.name} ${x.unit ?? ''} ${x.per !== undefined && x.per !== 'each' ? x.per : ''} ${x.hint ?? ''}`).filter(
      (s) => !['price', 'cost', 'number', 'amount', 'per'].includes(s),
    ),
  );
  const all: { readonly ask: string; readonly near: number; readonly table: Table }[] = [];
  for (const t of tables)
    for (const col of t.columns) {
      const kind: Kind | undefined =
        col.kind === 'money' ? 'money' : col.kind === 'percent' ? 'percent' : col.kind === 'number' ? 'number' : undefined;
      if (kind === undefined || (kind !== x.kind && !(kind === 'number' && x.kind === 'money'))) continue;
      const near = col.stems.filter((s) => own.has(s)).length * 2 + t.stems.filter((s) => own.has(s)).length + (kind === x.kind ? 0.5 : 0);
      all.push(
        { ask: `average ${col.name} in ${t.name}`, near: near + 0.1, table: t },
        { ask: `total ${col.name} in ${t.name}`, near, table: t },
      );
    }
  const out: Suggested[] = [];
  // only what is called like it: any other number of the lists would be a guess
  for (const s of all
    .filter((x) => x.near >= 2)
    .sort((a, b) => b.near - a.near)
    .slice(0, 12)) {
    const f = await figureFor(c, s.ask, now, [s.table]);
    if (f !== undefined && !out.some((o) => o.ask === s.ask)) out.push({ ask: s.ask, shown: f.shown, list: f.from.list, value: f.value });
    if (out.length === 4) break;
  }
  return out;
}
/** Every number that comes from a list, looked up again; and what each of them was before. */
export async function freshened(
  c: Where,
  s: Sum,
  now = new Date(),
): Promise<{ readonly sum: Sum; readonly was: ReadonlyMap<string, string>; readonly gone: readonly string[] }> {
  const was = new Map<string, string>();
  const gone: string[] = [];
  if (!s.quantities.some((x) => x.from !== undefined)) return { sum: s, was, gone };
  const tables = await tablesHere({ workspace: c.workspace, dataConfig: c.dataConfig }, now);
  const quantities: Quantity[] = [];
  for (const x of s.quantities) {
    const f = x.from === undefined ? undefined : await figureFor(c, x.from.asked, now, tables);
    if (x.from !== undefined && f === undefined) gone.push(x.name);
    if (f === undefined) {
      quantities.push(x);
      continue;
    }
    if (x.value !== undefined && Math.abs(f.value - x.value) > 1e-6) was.set(x.id, quantityWords(quantityOf(s, x.id)!, s.currency));
    quantities.push({ ...x, value: f.value, from: f.from });
  }
  return { sum: { ...s, quantities }, was, gone };
}
