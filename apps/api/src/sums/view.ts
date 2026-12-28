/** ADR 0160 to 0163 — a sum as it is shown: the answer, the numbers to touch, how the lines are made of them, what moves it most, and the curve to pull along. */
import {
  boardOf,
  clean,
  curveOf,
  FINDS,
  levers,
  lineAt,
  lineOf,
  lineWords,
  OPEN,
  piecesOf,
  PLACES,
  quantityOf,
  quantityWords,
  rangeOf,
  says,
  solved,
  sumOf,
  valueOf,
  worked,
  written,
  worth,
  type Board,
  type Expr,
  type Find,
  type Kind,
  type Piece,
  type Place,
  type Quantity,
  type Sum,
  type Worked,
} from '@xo/reckoning';
import type { Enquiry, KeptSum } from './store.js';

export interface TileShown {
  readonly id: string;
  readonly name: string;
  readonly kind: Kind;
  /** "£12 per ticket", or "71 tickets" where it was found. */
  readonly words: string;
  readonly value?: number;
  readonly unit?: string;
  readonly per?: string;
  readonly whole?: true;
  readonly off?: true;
  readonly said?: string;
  readonly guess?: string;
  /** Looked up in the business's own lists. */
  readonly from?: { readonly asked: string; readonly list: string; readonly words: string; readonly at: string; readonly was?: string };
  /** The one that is found. */
  readonly found?: true;
  /** More of it leaves more, or less: so that one sees at a glance whether it was read as a cost or as what comes in. */
  readonly side?: 'in' | 'out';
  /** It can be found instead: "what price does it take?" */
  readonly turns?: true;
  readonly low: number;
  readonly high: number;
  readonly step: number;
}
export interface LineShown {
  readonly id: string;
  readonly name: string;
  readonly words?: string;
  readonly pieces: readonly Piece[];
  readonly answer?: true;
  /** What is left can be under nothing. */
  readonly short?: true;
}
export interface LeverShown {
  readonly id: string;
  readonly name: string;
  readonly up: string;
  readonly down: string;
  /** Which way is good for whoever asks; none where nobody can say. */
  readonly good?: 'up' | 'down';
  readonly size: number;
  /** How far a tenth more, and a tenth less, moves the answer, against the farthest of all. */
  readonly far: { readonly up: number; readonly down: number };
}
export interface CurveShown {
  readonly along: string;
  readonly name: string;
  readonly of: string;
  readonly kind: Kind;
  /** Each as [along, up, along in words, up in words]. */
  readonly points: readonly (readonly [number, number, string, string])[];
  readonly now?: readonly [number, number];
  readonly turn?: { readonly x: number; readonly words: string };
  /** What it has to come to; under it is short. */
  readonly level?: number;
}
/** What a line is made of, as a bar: what is put together, what comes in beside what goes out, one against another, or what is shared out. */
export interface BarShown {
  readonly name: string;
  readonly words: string;
  readonly parts: readonly {
    readonly name: string;
    readonly words: string;
    readonly size: number;
    readonly tile?: string;
    readonly off?: true;
  }[];
  /** Against the longest of them. */
  readonly size: number;
}
export interface SumShown {
  readonly sumId: string;
  readonly name: string;
  readonly at: string;
  readonly by: string;
  readonly how: KeptSum['how'];
  readonly handed?: string;
  readonly byModel?: true;
  readonly asked: string;
  readonly currency?: string;
  readonly says: string;
  readonly big?: { readonly words: string; readonly name: string };
  /** The answer cannot be had, or something has to be said first. */
  readonly open: readonly string[];
  readonly never?: true;
  readonly tiles: readonly TileShown[];
  readonly lines: readonly LineShown[];
  readonly goal?: { readonly name: string; readonly value: number; readonly words: string; readonly op: 'is' | 'least' | 'most' };
  readonly levers: readonly LeverShown[];
  readonly curves: readonly CurveShown[];
  readonly bars: readonly BarShown[];
  readonly unused: readonly string[];
  readonly unsure?: true;
  readonly board?: BoardShown;
  readonly kept?: { readonly at: string; readonly by: string };
  readonly calculator?: { readonly sumId: string; readonly name: string };
  readonly undo: boolean;
  readonly page?: PageShown;
  readonly enquiries: readonly Enquiry[];
}
export interface BoardShown {
  readonly find: Find;
  readonly over?: string;
  readonly chips: readonly {
    readonly id: string;
    readonly name: string;
    readonly said: string;
    readonly kind: Kind;
    readonly place: Place;
    readonly places: readonly Place[];
    readonly by: readonly string[];
  }[];
  readonly finds: readonly Find[];
  /** What the chips come to as they lie, or what is missing. */
  readonly comes?: string;
  readonly missing?: string;
}
export interface PageShown {
  readonly on: boolean;
  readonly title: string;
  readonly note?: string;
  readonly asks: readonly { readonly id: string; readonly label: string; readonly low: number; readonly high: number }[];
  readonly url?: string;
}
export interface SumLine {
  readonly sumId: string;
  readonly name: string;
  readonly at: string;
  readonly says: string;
  readonly kept?: true;
  readonly page?: true;
  /** Who asked on its page and was not looked at yet. */
  readonly waiting: number;
  readonly enquiries: number;
}

const unitOfAnswer = (s: Sum, id: string): { readonly kind: Kind; readonly unit?: string } => {
  const l = lineOf(s, id);
  if (l !== undefined) return { kind: l.kind, ...(l.unit !== undefined ? { unit: l.unit } : {}) };
  const q = quantityOf(s, id);
  return { kind: q?.kind ?? 'number', ...(q?.unit !== undefined ? { unit: q.unit } : {}) };
};
const signed = (n: number, s: Sum, id: string): string => {
  const u = unitOfAnswer(s, id);
  // of what there are only whole ones, about how many
  const whole = u.kind === 'number' && (quantityOf(s, id) ?? lineOf(s, id))?.whole === true && Math.abs(n) >= 1;
  return `${n < 0 ? '−' : '+'}${written(whole ? Math.round(Math.abs(n)) : Math.abs(n), u, s.currency)}`;
};
/** What is good for whoever asks: more left over, fewer to sell. Of a plain total nobody can say. */
function goodWay(s: Sum): 1 | -1 | 0 {
  if (s.free !== undefined) {
    const free = quantityOf(s, s.free)!;
    const line = lineOf(s, s.goal!.line)?.name ?? '';
    return line === 'Still there' ? 1 : free.kind === 'number' || free.kind === 'money' ? -1 : 0;
  }
  const l = lineOf(s, s.answer)?.name ?? '';
  return /^(?:Left over|Difference)$/.test(l) && !s.lines.some((x) => x.name === 'The second') ? 1 : 0;
}
export function tileOf(s: Sum, x: Quantity, w: Worked, was?: ReadonlyMap<string, string>): TileShown {
  const v = x.id === s.free ? w.values.get(x.id) : x.value;
  const range = rangeOf(x, v ?? 0);
  const { whole, off, said, guess, unit, per } = x;
  const goal = s.goal ?? (w.values.has(s.answer) ? { line: s.answer, op: 'is' as const, value: w.values.get(s.answer)! } : undefined);
  const turns =
    x.id !== s.free &&
    x.off !== true &&
    x.value !== undefined &&
    goal !== undefined &&
    lineOf(s, goal.line) !== undefined &&
    solved(s, x.id, goal, new Map(w.values.has(s.free ?? '') ? [[s.free!, w.values.get(s.free!)!]] : [])) !== undefined;
  // of money and shares only: how many there are is neither
  const left = s.goal?.line ?? s.lines.find((l) => l.name === 'Left over')?.id;
  const at = left === undefined || x.kind === 'number' || v === undefined || w.never === true ? undefined : w.values.get(left);
  const more =
    at === undefined
      ? undefined
      : lineAt(s, left!, new Map([...[...w.values].filter(([k]) => quantityOf(s, k) !== undefined), [x.id, v! * 1.1 + 0.01]]));
  const side =
    at === undefined || more === undefined || Math.abs(more - at) < 1e-9 ? undefined : more > at ? ('in' as const) : ('out' as const);
  return {
    id: x.id,
    name: x.name,
    kind: x.kind,
    words: v === undefined ? '?' : quantityWords({ ...x, value: v }, s.currency),
    ...(v !== undefined ? { value: v } : {}),
    ...(unit !== undefined ? { unit } : {}),
    ...(per !== undefined ? { per } : {}),
    ...(whole === true ? { whole: true as const } : {}),
    ...(off === true ? { off: true as const } : {}),
    ...(said !== undefined ? { said } : {}),
    ...(guess !== undefined ? { guess } : {}),
    ...(x.from !== undefined ? { from: { ...x.from, ...(was?.has(x.id) === true ? { was: was.get(x.id)! } : {}) } } : {}),
    ...(x.id === s.free ? { found: true as const } : {}),
    ...(turns ? { turns: true as const } : {}),
    ...(side !== undefined ? { side } : {}),
    low: range.low,
    high: range.high,
    step: range.step,
  };
}
export function curvesOf(s: Sum, w: Worked): CurveShown[] {
  const along = s.quantities.filter((x) => x.off !== true && (x.id === s.free || valueOf(x) !== undefined));
  // what one pulls at first: the one that is found, else how many there are, else what moves it most
  const top = levers(s).map((l) => l.id);
  const rank = (x: Quantity): number =>
    x.id === s.free ? -2 : x.kind === 'number' && x.whole === true ? -1 : top.includes(x.id) ? top.indexOf(x.id) : 99;
  return [...along]
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 8)
    .flatMap((x): CurveShown[] => {
      const c = curveOf(s, x.id);
      if (c === undefined || new Set(c.points.map((p) => p.y)).size < 2) return [];
      const u = unitOfAnswer(s, c.of);
      const up = (y: number): string => written(y, u, s.currency);
      const own = (v: number): string => written(v, x, s.currency);
      const name = lineOf(s, c.of)?.name ?? quantityOf(s, c.of)?.name ?? '';
      return [
        {
          along: x.id,
          name: x.name,
          of: name,
          kind: u.kind,
          points: c.points.map((p) => [p.x, p.y, own(p.x), up(p.y)] as const),
          ...(c.now !== undefined ? { now: [c.now.x, c.now.y] as const } : {}),
          ...(c.turn !== undefined && c.turn.x >= 0 && (c.level !== undefined || /^(?:Left over|Still there|More than)/.test(name))
            ? {
                turn: {
                  x: c.turn.x,
                  words: own(
                    x.whole === true && x.id === s.free ? (w.values.get(x.id) ?? Math.ceil(c.turn.x)) : clean(Number(c.turn.x.toFixed(2))),
                  ),
                },
              }
            : {}),
          ...(c.level !== undefined ? { level: c.level } : /^(?:Left over|Still there|More than)/.test(name) ? { level: 0 } : {}),
        },
      ];
    });
}
interface Part {
  readonly name: string;
  readonly n: number;
  readonly tile?: string;
}
/** What is put together in an expression, each with what it comes to: materials, six hours at £35, a tax on both. */
function partsOf(e: Expr, s: Sum, w: Worked, sign = 1): Part[] {
  const at = (x: Expr): number => (worth(x, s, w.values) ?? 0) * sign;
  if (typeof e === 'number') return e === 0 ? [] : [{ name: '', n: e * sign }];
  if ('line' in e) {
    const l = lineOf(s, e.line);
    return l === undefined ? [] : partsOf(l.expr, s, w, sign);
  }
  if ('q' in e) return [{ name: quantityOf(s, e.q)?.name ?? '', n: at(e), tile: e.q }];
  if ('op' in e && e.op === '+') return [...partsOf(e.a, s, w, sign), ...partsOf(e.b, s, w, sign)];
  if ('op' in e && e.op === '-') return [...partsOf(e.a, s, w, sign), ...partsOf(e.b, s, w, -sign)];
  // "20% on top", "15% off": what it is of, and what that is
  if (
    'op' in e &&
    e.op === '*' &&
    typeof e.b === 'object' &&
    'op' in e.b &&
    (e.b.op === '+' || e.b.op === '-') &&
    e.b.a === 1 &&
    typeof e.b.b === 'object' &&
    'share' in e.b.b
  ) {
    const p = e.b.b.share;
    const id = typeof p === 'object' && 'q' in p ? p.q : undefined;
    return [
      ...partsOf(e.a, s, w, sign),
      {
        name: id === undefined ? '' : (quantityOf(s, id)?.name ?? ''),
        n: at({ op: '*', a: e.a, b: e.b.b }) * (e.b.op === '+' ? 1 : -1),
        ...(id !== undefined ? { tile: id } : {}),
      },
    ];
  }
  // six hours at £35 are the hours; tickets at £12 are the tickets
  const used: Quantity[] = [];
  const walk = (x: Expr): void => {
    if (typeof x === 'number') return;
    if ('q' in x) used.push(quantityOf(s, x.q)!);
    else if ('line' in x) walk(lineOf(s, x.line)!.expr);
    else if ('share' in x) walk(x.share);
    else if ('up' in x) walk(x.up);
    else {
      walk(x.a);
      walk(x.b);
    }
  };
  walk(e);
  const money = used.find((x) => x.kind === 'money');
  const plain = money !== undefined && /^(?:price|cost|amount)\b/i.test(money.name);
  const named = (plain ? used.find((x) => x.kind === 'number') : undefined) ?? money ?? used[0];
  return [{ name: named?.name ?? '', n: at(e), ...(named !== undefined ? { tile: named.id } : {}) }];
}
export function barsOf(s: Sum, w: Worked): BarShown[] {
  if (w.never === true || w.open.length > 0) return [];
  const line = (name: string) => s.lines.find((l) => l.name === name);
  const shares = s.quantities.some((x) => x.name === 'To share out') && s.lines.length > 1;
  const two =
    line('The first') !== undefined && line('The second') !== undefined
      ? [line('The first')!, line('The second')!]
      : line('Comes in') !== undefined && line('Goes out') !== undefined
        ? [line('Comes in')!, line('Goes out')!]
        : line('Left before') !== undefined && line('Left now') !== undefined
          ? [line('Left before')!, line('Left now')!]
          : undefined;
  const answer = lineOf(s, s.answer);
  // what one of them has to cost is made of what all of them cost together
  const whole = (name: string, e: Expr, n: number) => {
    const parts = partsOf(e, s, w);
    if (parts.length > 1 || typeof e !== 'object' || !('op' in e) || e.op !== '/') return { name, n, parts };
    return { name: 'Together', n: worth(e.a, s, w.values) ?? 0, parts: partsOf(e.a, s, w) };
  };
  const made: { readonly name: string; readonly n: number; readonly parts: readonly Part[] }[] = shares
    ? [
        {
          name: 'To share out',
          n: worth({ q: s.quantities.find((x) => x.name === 'To share out')!.id }, s, w.values) ?? 0,
          parts: s.lines.map((l) => ({ name: l.name, n: w.values.get(l.id) ?? 0 })),
        },
      ]
    : two !== undefined
      ? two.map((l) => ({ name: l.name, n: w.values.get(l.id) ?? 0, parts: partsOf(l.expr, s, w) }))
      : answer?.kind === 'money'
        ? [whole(answer.name, answer.expr, w.values.get(answer.id) ?? 0)]
        : [];
  const all = made.filter((b) => b.n > 0);
  // one thing alone needs no picture
  if (all.length === 0 || (all.length === 1 && all[0]!.parts.filter((p) => p.n !== 0).length < 2)) return [];
  const most = Math.max(
    ...all.map((b) =>
      Math.max(
        b.n,
        b.parts.reduce((k, p) => k + Math.max(0, p.n), 0),
      ),
    ),
  );
  const kind = shares ? s.lines[0]! : { kind: 'money' as const };
  return all.map((b) => ({
    name: b.name,
    words: written(b.n, kind, s.currency),
    size: clean(b.n / most),
    parts: b.parts
      .filter((p) => Math.abs(p.n) > 0.004)
      .slice(0, 10)
      .map((p) => ({
        name: p.name,
        words: written(p.n, kind, s.currency),
        size: clean(Math.abs(p.n) / most),
        ...(p.tile !== undefined ? { tile: p.tile } : {}),
        ...(p.n < 0 ? { off: true as const } : {}),
      })),
  }));
}
export function boardShown(b: Board): BoardShown {
  const r = sumOf(b);
  return {
    find: b.find,
    ...(b.over !== undefined ? { over: b.over } : {}),
    chips: b.chips.map((c) => ({
      id: c.id,
      name: c.name,
      said: c.said,
      kind: c.kind,
      place: c.place,
      places: PLACES[c.kind],
      by: (c.by ?? []).filter((x) => x !== OPEN || b.find === 'many'),
    })),
    finds: FINDS,
    ...('missing' in r ? { missing: r.missing } : { comes: says(r.sum) }),
  };
}
export const boardFor = (r: Pick<KeptSum, 'board' | 'how' | 'asked' | 'sum'>): Board | undefined =>
  r.board ??
  (r.how === 'said' && r.asked.length < 1_000
    ? boardOf(r.asked, r.sum.currency !== undefined ? { currency: r.sum.currency } : {})
    : undefined);

export function pageShown(r: KeptSum, url?: string): PageShown | undefined {
  const p = r.page;
  if (p === undefined) return undefined;
  return {
    on: p.on,
    title: p.title,
    ...(p.note !== undefined ? { note: p.note } : {}),
    asks: p.asks.flatMap((a) => {
      const q = quantityOf(r.sum, a.id);
      if (q === undefined) return [];
      const range = rangeOf(q, q.value ?? 0);
      return [{ id: a.id, label: a.label ?? q.name, low: a.low ?? 0, high: a.high ?? range.high }];
    }),
    ...(url !== undefined && p.on ? { url } : {}),
  };
}
export function shape(
  r: KeptSum,
  o: {
    readonly url?: string;
    readonly was?: ReadonlyMap<string, string>;
    readonly calculator?: { readonly sumId: string; readonly name: string };
  } = {},
): SumShown {
  const s = r.sum;
  const w = worked(s);
  const good = goodWay(s);
  const all = levers(s);
  const longest = Math.max(1e-12, ...all.map((l) => Math.max(Math.abs(l.up), Math.abs(l.down))));
  const answer = lineOf(s, s.answer);
  const found = quantityOf(s, s.answer);
  const v = w.values.get(s.answer);
  const board = boardFor(r);
  const page = pageShown(r, o.url);
  return {
    sumId: r.sumId,
    name: s.name,
    at: r.at,
    by: r.by,
    how: r.how,
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    ...(r.byModel === true ? { byModel: true as const } : {}),
    asked: r.asked,
    ...(s.currency !== undefined ? { currency: s.currency } : {}),
    says: says(s, w),
    ...(v !== undefined
      ? {
          big: {
            words: answer !== undefined ? lineWords(answer, v, s.currency) : written(v, found!, s.currency),
            name: answer?.name ?? found!.name,
          },
        }
      : {}),
    open: w.open,
    ...(w.never === true ? { never: true as const } : {}),
    tiles: s.quantities.map((x) => tileOf(s, x, w, o.was)),
    lines: s.lines.map((l) => {
      const n = w.values.get(l.id);
      return {
        id: l.id,
        name: l.name,
        ...(n !== undefined ? { words: lineWords(l, n, s.currency) } : {}),
        pieces: piecesOf(l.expr),
        ...(l.id === s.answer ? { answer: true as const } : {}),
        ...(n !== undefined && n < 0 && /^(?:Left over|Still there|More than)/.test(l.name) ? { short: true as const } : {}),
      };
    }),
    ...(s.goal !== undefined
      ? {
          goal: {
            name: lineOf(s, s.goal.line)?.name ?? '',
            value: s.goal.value,
            words: written(s.goal.value, lineOf(s, s.goal.line) ?? { kind: 'money' }, s.currency),
            op: s.goal.op,
          },
        }
      : {}),
    levers: all.slice(0, 6).map((l) => ({
      id: l.id,
      name: quantityOf(s, l.id)!.name,
      up: signed(l.up, s, s.answer),
      down: signed(l.down, s, s.answer),
      ...(good !== 0 && Math.abs(l.up) + Math.abs(l.down) > 0
        ? { good: (l.up - l.down) * good > 0 ? ('up' as const) : ('down' as const) }
        : {}),
      size: l.size,
      far: { up: clean(Math.abs(l.up) / longest), down: clean(Math.abs(l.down) / longest) },
    })),
    curves: curvesOf(s, w),
    bars: barsOf(s, w),
    unused: s.unused ?? [],
    ...(r.unsure === true ? { unsure: true as const } : {}),
    ...(board !== undefined ? { board: boardShown(board) } : {}),
    ...(r.kept !== undefined ? { kept: r.kept } : {}),
    ...(o.calculator !== undefined ? { calculator: o.calculator } : {}),
    undo: r.past.length > 0,
    ...(page !== undefined ? { page } : {}),
    enquiries: [...r.enquiries].reverse().slice(0, 50),
  };
}
export const lineFor = (r: KeptSum): SumLine => ({
  sumId: r.sumId,
  name: r.sum.name,
  at: r.changed,
  says: says(r.sum),
  ...(r.kept !== undefined ? { kept: true as const } : {}),
  ...(r.page?.on === true ? { page: true as const } : {}),
  waiting: r.enquiries.filter((e) => e.seen === undefined).length,
  enquiries: r.enquiries.length,
});
