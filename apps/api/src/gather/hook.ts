/** ADR 0146 — what a whole job needs to know of people's pages: who is asked, who is done, who wants a reminder when, and each one's link. */
import { complete, LEFT_COLUMN, leftWords, PAGE_COLUMN, type Person } from '@xo/gather';
import { readDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { print, type Sight } from '../whole-jobs/rows.js';
import { gatherKey, pathFor, publicApi, state, type Gathering } from './store.js';

export interface PagesSeen extends Sight {
  readonly settled: ReadonlySet<string>;
  /** The same as long as nobody did anything. */
  readonly mark: string;
}
/** The day they asked for comes first; then the one from which somebody here has asked them once more. */
const dayFor = (p: Person): string | undefined => p.later ?? p.nudge;
export async function sightOf(c: Where, gatherId: string): Promise<PagesSeen> {
  const g = await readDoc<Gathering>(state(c), gatherKey(gatherId));
  const people = g?.people ?? [];
  const done = people.filter(complete);
  return {
    within: new Set(people.flatMap((p) => p.rows)),
    settled: new Set(done.flatMap((p) => p.rows)),
    later: new Map(people.flatMap((p) => (dayFor(p) !== undefined ? p.rows.map((r) => [r, dayFor(p)!] as const) : []))),
    mark: print(`${done.map((p) => p.id).join()}|${people.map((p) => dayFor(p) ?? '').join()}|${g?.ended ?? ''}`),
  };
}
/** The columns that are only there while letters are written: by the value somebody is known by. */
export async function pageColumns(
  c: Where,
  gatherId: string,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[]> {
  const g = await readDoc<Gathering>(state(c), gatherKey(gatherId));
  const page: Record<string, string> = {};
  const left: Record<string, string> = {};
  const base = publicApi(c.env) ?? '';
  for (const v of values) {
    const p = g?.people.find((x) => x.rows.includes(print(v.trim())));
    if (g === undefined || p === undefined) continue;
    page[v] = `${base}${pathFor(c, g, p.id)}`;
    left[v] = leftWords(p, g.asks, { named: g.asks.some((a) => a.check === true) });
  }
  return [
    { header: PAGE_COLUMN, values: page },
    { header: LEFT_COLUMN, values: left },
  ];
}
