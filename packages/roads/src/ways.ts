/**
 * ADR 0152 — a day that would be missed can still be made: each single change that would do it is tried, and those that would not are not shown.
 * XO says what would work out; whether two people can really paint at once is for whoever paints.
 */
import { Calendar, dayNo, isoOf, type Road, type Step } from './model.js';
import { lengthOf, lookAt, type RoadNow } from './look.js';

/** One thing done to a step, or to the days. */
export type Turn =
  /** Done in fewer days. */
  | { readonly kind: 'shorten'; readonly step: string; readonly days: number }
  /** Begun without waiting for the one before. */
  | { readonly kind: 'overlap'; readonly step: string; readonly on: string }
  /** Begun sooner than was said. */
  | { readonly kind: 'sooner'; readonly step: string; readonly from: string }
  | { readonly kind: 'drop'; readonly step: string }
  /** A day of the week that is worked as well. */
  | { readonly kind: 'days'; readonly work: readonly number[] }
  | { readonly kind: 'day'; readonly day: string };
export interface Way {
  readonly turns: readonly Turn[];
  /** What the day has to spare then. */
  readonly spare: number;
}
export function turned(r: Road, t: Turn, today: string): Road {
  const on = (id: string, f: (s: Step) => Step): Road => ({ ...r, steps: r.steps.map((s) => (s.id === id ? f(s) : s)) });
  if (t.kind === 'day') return { ...r, day: t.day };
  if (t.kind === 'days') return { ...r, work: [...new Set([...r.work, ...t.work])].sort((a, b) => a - b) };
  if (t.kind === 'drop') return on(t.step, (s) => ({ ...s, off: true }));
  if (t.kind === 'overlap') return on(t.step, (s) => ({ ...s, after: s.after.filter((l) => l.on !== t.on) }));
  if (t.kind === 'sooner')
    return on(t.step, ({ to, ...s }) => ({
      ...s,
      from: t.from,
      days: lengthOf({ ...s, ...(to !== undefined ? { to } : {}) }, new Calendar(r)),
    }));
  return shorter(r, t.step, t.days, today);
}
/** Done in so many days from when it begins; one that has begun, so many in all. */
function shorter(r: Road, id: string, days: number, today: string): Road {
  const c = new Calendar(r);
  // where somebody said until when it goes on, it is that time which is made shorter
  const at = r.steps.some((s) => s.id === id && s.until !== undefined) ? lookAt(r, today).steps.get(id)?.from : undefined;
  return {
    ...r,
    steps: r.steps.map((s) => {
      if (s.id !== id) return s;
      if (at !== undefined) return { ...s, until: days === 1 ? at : c.end(at, days) };
      const { until: _u, to, ...x } = s;
      const from = s.from ?? (to !== undefined && s.begun === undefined ? c.begin(to, lengthOf(s, c)) : undefined);
      return { ...x, days, ...(from !== undefined ? { from } : {}) };
    }),
  };
}
export function waysTo(r: Road, today: string, now: RoadNow = lookAt(r, today)): readonly Way[] {
  if (r.day === undefined || now.spare >= 0) return [];
  const c = new Calendar(r);
  const step = new Map(r.steps.map((s) => [s.id, s]));
  const open = now.string.map((id) => step.get(id)!).filter((s) => s.done === undefined && s.hard !== true);
  const after = (ts: readonly Turn[]) =>
    lookAt(
      ts.reduce((x, t) => turned(x, t, today), r),
      today,
    ).spare;
  const ways: Way[] = [];
  const take = (...turns: Turn[]): boolean => {
    const spare = after(turns);
    if (spare >= 0) ways.push({ turns, spare });
    return spare >= 0;
  };
  const least = (s: Step) => {
    // of one that is going, what is behind it cannot be made shorter
    const x = now.steps.get(s.id)!;
    const gone = x.from < today ? c.between(c.before(x.from), c.before(c.next(today))) : 0;
    return Math.max(1, gone + 1);
  };
  const sooner = (s: Step): Turn | undefined => {
    const x = now.steps.get(s.id)!;
    if (s.begun !== undefined || s.from === undefined || x.from !== s.from || x.from <= today) return undefined;
    const free = s.after.reduce(
      (a, l) => {
        const y = now.steps.get(l.on);
        return y === undefined || c.after(y.to) < a ? a : c.after(y.to);
      },
      c.next(r.start > today ? r.start : today),
    );
    return free < x.from ? { kind: 'sooner', step: s.id, from: free } : undefined;
  };
  for (const s of open) {
    const t = sooner(s);
    if (t?.kind !== 'sooner') continue;
    // not sooner than it needs to be
    let best = t;
    if (after([t]) < 0) continue;
    for (let n = dayNo(now.steps.get(s.id)!.from) - 1; n > dayNo(t.from); n--) {
      const y: Turn = { kind: 'sooner', step: s.id, from: isoOf(n) };
      if (c.works(isoOf(n)) && after([y]) >= 0) {
        best = y;
        break;
      }
    }
    take(best);
  }
  for (const s of open)
    for (const l of s.after) if (now.string.includes(l.on) && s.begun === undefined) take({ kind: 'overlap', step: s.id, on: l.on });
  if (!r.work.includes(6)) {
    if (!take({ kind: 'days', work: [6] }) && !r.work.includes(0)) take({ kind: 'days', work: [0, 6] });
  } else if (!r.work.includes(0)) take({ kind: 'days', work: [0] });
  for (const s of open) {
    const x = now.steps.get(s.id)!;
    if (x.days < 2 || after([{ kind: 'shorten', step: s.id, days: least(s) }]) < 0) continue;
    let days = x.days - 1;
    while (days > least(s) && after([{ kind: 'shorten', step: s.id, days }]) < 0) days--;
    take({ kind: 'shorten', step: s.id, days });
  }
  for (const s of open) take({ kind: 'drop', step: s.id });
  if (!ways.some((w) => w.turns[0]!.kind !== 'drop')) {
    // no one thing is enough: two of them
    const halves = open.flatMap((s): Turn[] => {
      const x = now.steps.get(s.id)!;
      const n = Math.max(least(s), Math.ceil(x.days / 2));
      return n < x.days ? [{ kind: 'shorten', step: s.id, days: n }] : [];
    });
    const cuts = open.flatMap((s) =>
      s.begun !== undefined
        ? []
        : s.after.filter((l) => now.string.includes(l.on)).map((l): Turn => ({ kind: 'overlap', step: s.id, on: l.on })),
    );
    const all: Turn[] = [...cuts, ...halves, ...(r.work.includes(6) ? [] : [{ kind: 'days', work: [6] } as Turn])];
    let n = 0;
    for (let i = 0; i < all.length && n < 3; i++) for (let j = i + 1; j < all.length && n < 3; j++) if (take(all[i]!, all[j]!)) n++;
  }
  ways.push(lateDay(r, now, today));
  const cost = (w: Way) =>
    w.turns.reduce((a, t) => {
      const x = 'step' in t ? now.steps.get(t.step)! : undefined;
      return (
        a +
        (t.kind === 'sooner'
          ? 1
          : // where the plan itself says that one waits for the other, that is given up last but one
            t.kind === 'overlap'
            ? step.get(t.step)!.after.find((l) => l.on === t.on)?.guess === true
              ? 2
              : 9
            : t.kind === 'days'
              ? 3 + t.work.length
              : t.kind === 'shorten'
                ? 3 + (4 * (x!.days - t.days)) / x!.days
                : t.kind === 'day'
                  ? 15
                  : // most of what the day hangs on is there because it is needed
                    20)
      );
    }, 0);
  return ways
    .map((w, i) => ({ w, i }))
    .sort((a, b) => cost(a.w) - cost(b.w) || a.i - b.i)
    .map((x) => x.w);
}
/** The first day that can be made as things stand. */
export function lateDay(r: Road, now: RoadNow, today: string): Way {
  const c = new Calendar(r);
  let day = r.day!;
  for (let i = 0; i < 400; i++) {
    day = i === 0 ? c.next(isoOf(dayNo(r.day!) + 1)) : c.after(day);
    const spare = lookAt({ ...r, day }, today).spare;
    if (spare >= 0) return { turns: [{ kind: 'day', day }], spare };
  }
  return { turns: [{ kind: 'day', day: isoOf(dayNo(now.finish) + 1) }], spare: 0 };
}
/** What moves when the plan becomes another one: each step that is done on another day, with by how much. */
export function moves(a: RoadNow, b: RoadNow, c: Calendar): readonly { readonly step: string; readonly by: number }[] {
  return [...b.steps].flatMap(([id, x]) => {
    const was = a.steps.get(id);
    const by = was === undefined ? 0 : c.between(was.to, x.to);
    return by === 0 ? [] : [{ step: id, by }];
  });
}
