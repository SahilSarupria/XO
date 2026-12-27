/**
 * ADR 0148 — the most places that could be filled at all. Some rules are left out of this count (days in a row, rest, who is kept apart), so
 * the number can only be too high: where a plan reaches it, no other plan under these rules fills more, and that may be said.
 */
import { dayNo, isFree, isPicked, isSpot, weekOf, type Problem } from './model.js';

/** The largest flow through a small network. */
class Flow {
  private readonly to: number[] = [];
  private readonly cap: number[] = [];
  private readonly out: number[][] = [];
  node(): number {
    return this.out.push([]) - 1;
  }
  edge(a: number, b: number, c: number): void {
    this.out[a]!.push(this.to.length);
    this.to.push(b);
    this.cap.push(c);
    this.out[b]!.push(this.to.length);
    this.to.push(a);
    this.cap.push(0);
  }
  most(s: number, t: number): number {
    let total = 0;
    for (;;) {
      const level = new Int32Array(this.out.length).fill(-1);
      level[s] = 0;
      const queue = [s];
      for (const v of queue)
        for (const e of this.out[v]!)
          if (this.cap[e]! > 0 && level[this.to[e]!]! < 0) {
            queue.push(this.to[e]!);
            level[this.to[e]!] = level[v]! + 1;
          }
      if (level[t]! < 0) return total;
      const next = new Int32Array(this.out.length);
      const push = (v: number, f: number): number => {
        if (v === t) return f;
        for (; next[v]! < this.out[v]!.length; next[v]!++) {
          const e = this.out[v]![next[v]!]!;
          const w = this.to[e]!;
          if (this.cap[e]! <= 0 || level[w] !== level[v]! + 1) continue;
          const got = push(w, Math.min(f, this.cap[e]!));
          if (got > 0) {
            this.cap[e]! -= got;
            this.cap[e ^ 1]! += got;
            return got;
          }
        }
        return 0;
      };
      for (let f = push(s, 1e9); f > 0; f = push(s, 1e9)) total += f;
    }
  }
}

/** At most so many of the places that are needed can be filled. */
export function mostFilled(p: Problem): number {
  const f = new Flow();
  const s = f.node();
  const t = f.node();
  const rules = p.rules.filter((r) => r.off !== true);
  const places = p.places.filter((x) => x.min > 0);
  const node = new Map(places.map((x) => [x.id, f.node()]));
  for (const x of places) f.edge(node.get(x.id)!, t, x.min);
  for (const u of p.units) {
    const mosts = rules.flatMap((r) =>
      r.kind === 'most' && r.where === undefined && (r.who === undefined || isPicked(r.who, u)) ? [r] : [],
    );
    const all = Math.min(p.each === 'once' ? 1 : 1e6, u.most ?? 1e6, ...mosts.filter((r) => r.per === 'all').map((r) => r.n));
    const per = Math.min(1e6, ...mosts.filter((r) => r.per === 'week').map((r) => r.n));
    const me = f.node();
    f.edge(s, me, all);
    const weeks = new Map<number, number>();
    const days = new Map<string, number>();
    for (const x of places) {
      if (!isFree(u.free, x)) continue;
      if (
        rules.some(
          (r) =>
            (r.kind === 'not' && isPicked(r.who, u) && isSpot(r.where, x)) ||
            (r.kind === 'only' && isPicked(r.who, u) && !isSpot(r.where, x)),
        )
      )
        continue;
      const w = x.day === undefined ? 0 : weekOf(x.day);
      if (!weeks.has(w)) {
        weeks.set(w, f.node());
        f.edge(me, weeks.get(w)!, per);
      }
      const d = x.day === undefined || !p.oneADay ? `${w}:${x.id}` : `${dayNo(x.day)}`;
      if (!days.has(d)) {
        days.set(d, f.node());
        f.edge(weeks.get(w)!, days.get(d)!, 1);
      }
      f.edge(days.get(d)!, node.get(x.id)!, 1);
    }
  }
  return f.most(s, t);
}
