/**
 * ADR 0144 — many papers together. Papers of one sender are laid out alike, so what one of them says plainly tells where to look on the
 * others; what stands on all of them is the sender's own and no value.
 */
import { known as knownName, summed } from './check.js';
import { asTaught, type Taught } from './teach.js';
import { candidates, frameOf, know, readFrom, type Doubt, type Known, type Read } from './match.js';
import type { Paper } from './page.js';
import type { Order } from './values.js';
import { norm, type Want } from './want.js';

export interface PaperIn {
  readonly id: string;
  readonly paper: Paper;
}

const alike = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n / Math.max(1, Math.min(a.size, b.size));
};
export interface Group {
  readonly of: readonly Known[];
  /** What stands on every one of them. */
  readonly still: ReadonlySet<string>;
}
export function groupsOf(all: readonly Known[]): Group[] {
  const groups: { of: Known[]; frames: Set<string>[] }[] = [];
  for (const k of all) {
    const f = frameOf(k);
    const g = groups.find((x) => x.frames.some((y) => alike(f, y) >= 0.5 && Math.min(f.size, y.size) >= 3));
    if (g !== undefined) {
      g.of.push(k);
      g.frames.push(f);
    } else groups.push({ of: [k], frames: [f] });
  }
  return groups.map((g) => ({
    of: g.of,
    still:
      g.of.length < 2
        ? new Set<string>()
        : new Set([...g.frames[0]!].filter((t) => g.frames.filter((f) => f.has(t)).length >= g.frames.length * 0.8)),
  }));
}
export interface Row {
  readonly id: string;
  readonly values: readonly (Read | undefined)[];
}

/** Whether these papers write the day or the month first: the ones where only one of the two is possible say it. */
export function orderIn(all: readonly PaperIn[]): Order | undefined {
  let dmy = 0;
  let mdy = 0;
  for (const { paper } of all)
    for (const p of paper.read)
      for (const w of p.words) {
        const m = /^\D*(\d{1,2})[/.-](\d{1,2})[/.-](?:\d{4}|\d{2})\D*$/.exec(w.text);
        if (m === null) continue;
        if (+m[1]! > 12 && +m[2]! <= 12) dmy++;
        if (+m[2]! > 12 && +m[1]! <= 12) mdy++;
      }
  return dmy === mdy ? undefined : dmy > mdy ? 'DMY' : 'MDY';
}

const NOBODY: ReadonlyMap<string, string> = new Map();
export interface PileOptions {
  /** How this business writes its days, for papers that do not say it themselves. */
  readonly order?: Order;
  readonly taught?: readonly Taught[];
  /** Names that are on this business's own lists, by how they are plainly written. */
  readonly names?: ReadonlyMap<string, string>;
}
/** Papers of one make write their days alike; what none of them says, all of them together or the business does. */
export function knowPile(papers: readonly PaperIn[], order?: Order): { readonly known: Known[]; readonly sure: ReadonlySet<string> } {
  const first = papers.map((p) => know(p.id, p.paper, order ?? 'DMY'));
  const byId = new Map(papers.map((p) => [p.id, p]));
  const all = orderIn(papers);
  const sure = new Set<string>();
  const out = new Map<string, Known>();
  for (const g of groupsOf(first)) {
    const own = orderIn(g.of.map((k) => byId.get(k.id)!));
    const use = own ?? order ?? all ?? 'DMY';
    for (const k of g.of) {
      out.set(k.id, use === (order ?? 'DMY') ? k : know(k.id, byId.get(k.id)!.paper, use));
      if (own !== undefined || order !== undefined || all !== undefined) sure.add(k.id);
    }
  }
  return { known: papers.map((p) => out.get(p.id)!), sure };
}
export function readPile(papers: readonly PaperIn[], wants: readonly Want[], o: PileOptions = {}): Row[] {
  const { known, sure } = knowPile(papers, o.order);
  return readKnown(known, wants, { ...o, sure });
}
export function readKnown(
  known: readonly Known[],
  wants: readonly Want[],
  o: PileOptions & { readonly sure?: ReadonlySet<string> } = {},
): Row[] {
  const rows = new Map<string, (Read | undefined)[]>();
  for (const g of groupsOf(known)) {
    const lists = wants.map((w) => g.of.map((k) => candidates(k, w, g.of.length > 1 ? g.still : undefined)));
    const picked = lists.map((perPaper) => {
      if (g.of.length < 2) return perPaper;
      // the label that says it best over all of them is the one that is meant on each
      const votes = new Map<string, number>();
      for (const list of perPaper) {
        const once = new Set<string>();
        for (const c of list.slice(0, 5)) {
          const n = norm(c.label);
          if (n === '' || once.has(n)) continue;
          once.add(n);
          votes.set(n, (votes.get(n) ?? 0) + c.score);
        }
      }
      const [best, n] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
      const share = n / g.of.length;
      return perPaper.map((list) => {
        const i = list.findIndex((c) => norm(c.label) === best);
        if (i <= 0 || share < 0.45 || list[0]!.score - list[i]!.score > 0.25) return list;
        return [{ ...list[i]!, score: Math.max(list[i]!.score, list[0]!.score) }, ...list.slice(0, i), ...list.slice(i + 1)];
      });
    });
    for (const [n, k] of g.of.entries()) {
      const spots = new Set<string>();
      const values: (Read | undefined)[] = wants.map(() => undefined);
      // the surest first, so that one value is not given to two columns while another waits
      const shown = wants.map((w) => (o.taught === undefined || o.taught.length === 0 ? undefined : asTaught(k, w, o.taught)));
      shown.forEach((r, i) => {
        if (r !== undefined) values[i] = r;
      });
      const by = wants
        .map((_, i) => i)
        .filter((i) => shown[i] === undefined)
        .sort((a, b) => (picked[b]![n]![0]?.score ?? 0) - (picked[a]![n]![0]?.score ?? 0));
      for (const i of by) {
        const list = picked[i]![n]!;
        const at = (c: (typeof list)[number]) => `${c.page}|${c.words[0]?.l}|${c.words[0]?.t}`;
        const free = list.filter((c) => !spots.has(at(c)));
        const use =
          free[0] !== undefined && (list[0] === undefined || list[0].score - free[0].score < 0.3)
            ? free
            : free.filter((c) => c.score >= 0.6);
        const r = readFrom(use, { orderKnown: o.sure?.has(k.id) === true });
        if (r !== undefined && use[0] !== undefined) spots.add(at(use[0]));
        values[i] = r;
      }
      const picture = k.laid.from === 'picture';
      rows.set(
        k.id,
        summed(
          values.map((r, i) => knownName(r, o.names ?? NOBODY, picture, wants[i])),
          wants,
        ) as (Read | undefined)[],
      );
    }
  }
  return known.map((k) => ({ id: k.id, values: rows.get(k.id) ?? wants.map(() => undefined) }));
}
export type { Doubt };
