/**
 * ADR 0147 — what they said, taken together: how many in all, how many of each. Added up here from the answers that stand; an answer that
 * somebody has yet to look at is left out and counted beside it, and words that are all different are not made into a picture.
 */
import { readAmount } from '@xo/list-work';
import { dayWords } from './check.js';
import type { Ask } from './kinds.js';
import { stateOf, type Person } from './people.js';

export interface Tally {
  readonly ask: string;
  /** How many answers are in it. */
  readonly n: number;
  /** Left out: somebody has yet to look at them. */
  readonly look?: number;
  readonly sum?: number;
  readonly mean?: number;
  readonly bars?: readonly { readonly label: string; readonly count: number }[];
  /** Answers under none of the bars. */
  readonly rest?: number;
}
const MOST = 8;
const round = (x: number): number => Math.round(x * 1e6) / 1e6;

export function tallyOf(people: readonly Person[], asks: readonly Ask[]): Tally[] {
  const out: Tally[] = [];
  for (const a of asks) {
    if (a.kind === 'file' || a.kind === 'long' || a.kind === 'email' || a.kind === 'phone' || a.day === 'born' || a.day === 'ends')
      continue;
    const mine = people
      .filter((p) => p.off === undefined)
      .flatMap((p) => p.pieces.filter((x) => x.ask === a.id).map((x) => ({ p, id: x.id })));
    const values = mine
      .filter((x) => stateOf(x.p, x.id) === 'in')
      .flatMap((x) => (x.p.answers[x.id]!.value !== undefined ? [x.p.answers[x.id]!.value!] : []));
    const look = mine.filter((x) => stateOf(x.p, x.id) === 'look').length;
    const base = { ask: a.id, n: values.length, ...(look > 0 ? { look } : {}) };
    if (values.length < 2) continue;
    if (a.kind === 'number') {
      const all = values.flatMap((v) => {
        const k = readAmount(v)?.n;
        return k === undefined ? [] : [k];
      });
      if (all.length < 2) continue;
      const sum = round(all.reduce((x, y) => x + y, 0));
      out.push({ ...base, n: all.length, sum, mean: round(sum / all.length) });
      continue;
    }
    const by = new Map<string, { label: string; count: number }>();
    for (const c of a.choices ?? (a.kind === 'yes_no' ? ['Yes', 'No'] : [])) by.set(c.toLowerCase(), { label: c, count: 0 });
    const own = by.size;
    // several answers of one person count for each of these
    for (const v of a.many === true ? values.flatMap((x) => x.split(/\s*,\s*/)) : values) {
      const k = v.trim().toLowerCase();
      const b = by.get(k) ?? { label: a.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayWords(v) : v.trim(), count: 0 };
      by.set(k, { ...b, count: b.count + 1 });
    }
    const said = [...by.entries()].map(([key, b], i) => ({ key, ...b, i }));
    if (a.kind === 'date' || a.kind === 'time') said.sort((x, y) => x.key.localeCompare(y.key));
    else said.sort((x, y) => (x.i < own && y.i < own ? x.i - y.i : x.i < own ? -1 : y.i < own ? 1 : y.count - x.count || x.i - y.i));
    // words of their own that hardly ever come twice are read one by one
    const free = own === 0;
    if (free && (said.length > MOST || said.length > values.length / 2)) continue;
    const shown = said.slice(0, Math.max(own, MOST));
    const rest = a.many === true ? 0 : values.length - shown.reduce((k, b) => k + b.count, 0);
    // "from 1 to 5": what it comes to on average is the first thing anybody asks
    const marks =
      (a.choices ?? []).length >= 3 && a.choices!.every((c) => /^\d{1,2}$/.test(c)) && values.every((v) => /^\d{1,2}$/.test(v.trim()));
    out.push({
      ...base,
      ...(marks ? { mean: round(values.reduce((k, v) => k + Number(v), 0) / values.length) } : {}),
      bars: shown.map((b) => ({ label: b.label, count: b.count })),
      ...(rest > 0 ? { rest } : {}),
    });
  }
  return out;
}
/** Those who came by the open page more than once: the same address or number on two answers. */
export function twiceIn(people: readonly Person[], asks: readonly Ask[]): number {
  const key = asks.find((a) => a.kind === 'email') ?? asks.find((a) => a.kind === 'phone');
  if (key === undefined) return 0;
  const n = new Map<string, number>();
  for (const p of people)
    for (const x of p.pieces) {
      const v = x.ask === key.id ? p.answers[x.id]?.value?.trim().toLowerCase() : undefined;
      if (v !== undefined && v !== '' && v !== 'none') n.set(v, (n.get(v) ?? 0) + 1);
    }
  return [...n.values()].filter((k) => k > 1).length;
}
