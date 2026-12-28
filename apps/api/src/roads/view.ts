/** ADR 0152 to 0155 — a plan as it is shown: where each step stands today, how much time there is, what to ask next, and what would make the day. */
import {
  before,
  factor,
  lookAt,
  meansFor,
  tookIn,
  waysTo,
  wayWords,
  type Before,
  type Means,
  type Road,
  type RoadNow,
  type Step,
  type Turn,
} from '@xo/roads';
import type { KeptRoad, News } from './store.js';

export interface StepShown {
  readonly id: string;
  readonly title: string;
  readonly part?: string;
  readonly who: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly latest: string;
  readonly days: number;
  /** Nobody said how long it takes: one day is taken. */
  readonly open?: true;
  readonly spare: number;
  readonly tight: boolean;
  readonly state: 'done' | 'going' | 'next' | 'later' | 'due' | 'late' | 'stuck';
  readonly moved?: number;
  readonly after: readonly { readonly on: string; readonly guess?: true }[];
  readonly event?: true;
  readonly hard?: true;
  readonly off?: true;
  readonly until?: string;
  readonly stuck?: string;
  readonly heard?: { readonly at: string; readonly by: string };
  readonly notes?: readonly string[];
  /** What it took before, here. */
  readonly took?: Before;
  /** XO can do it. */
  readonly means?: Means;
}
export interface RoadShown {
  readonly roadId: string;
  readonly name: string;
  readonly at: string;
  readonly by: string;
  readonly how: KeptRoad['how'];
  readonly today: string;
  readonly start: string;
  readonly day?: string;
  readonly before?: true;
  readonly used: boolean;
  readonly ended: boolean;
  readonly work: readonly number[];
  readonly closed: readonly string[];
  readonly spare: number;
  /** Only what is for the day itself is still to do. */
  readonly ready?: true;
  readonly finish: string;
  readonly limit: string;
  readonly count: { readonly of: number; readonly done: number; readonly due: number; readonly late: number; readonly stuck: number };
  readonly steps: readonly StepShown[];
  readonly parts: readonly string[];
  readonly people: readonly {
    readonly name: string;
    readonly open: number;
    readonly now: number;
    readonly heard?: string;
    readonly mail?: true;
    readonly page?: string;
  }[];
  readonly string: readonly string[];
  readonly ways: readonly { readonly words: string; readonly turns: readonly Turn[]; readonly spare: number }[];
  /** What nobody said, one thing after the other. */
  readonly asks: readonly { readonly kind: 'day' | 'long' | 'start' | 'order'; readonly step?: string }[];
  readonly guessed: readonly string[];
  readonly skipped: readonly string[];
  readonly unknown: readonly string[];
  readonly byModel?: true;
  /** The assistant that handed it over. */
  readonly handed?: string;
  readonly undo: boolean;
  /** How the time things took here stands to the time they were planned for. */
  readonly factor?: { readonly times: number; readonly steps: number };
  readonly news: readonly (News & { readonly title: string; readonly fresh: boolean })[];
  readonly sent?: {
    readonly at: string;
    readonly no: number;
    readonly jobId?: string;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
    readonly people: number;
  };
  /** Earlier plans here whose steps could be taken. */
  readonly earlier?: readonly { readonly roadId: string; readonly name: string; readonly steps: number }[];
}
export interface RoadLine {
  readonly roadId: string;
  readonly name: string;
  readonly at: string;
  readonly day?: string;
  readonly start: string;
  readonly today: string;
  readonly spare: number;
  readonly ready?: true;
  readonly count: RoadShown['count'];
  readonly used: boolean;
  /** An assistant handed it over, and nobody has taken it up yet. */
  readonly handed?: string;
  readonly ended: boolean;
  readonly next?: { readonly title: string; readonly to: string; readonly who: readonly string[] };
}
const stateOf = (s: Step, x: { from: string; spare: number; due: boolean }, today: string, ready: boolean): StepShown['state'] =>
  s.done !== undefined
    ? 'done'
    : s.stuck !== undefined
      ? 'stuck'
      : x.spare < 0
        ? 'late'
        : x.due
          ? 'due'
          : s.begun !== undefined || (x.from <= today && ready)
            ? 'going'
            : ready
              ? 'next'
              : 'later';
export function countOf(r: Road, now: RoadNow, used: boolean): RoadShown['count'] {
  const all = r.steps.filter((s) => s.off !== true);
  const open = all.filter((s) => s.done === undefined);
  return {
    of: all.length,
    done: all.length - open.length,
    due: used ? open.filter((s) => now.steps.get(s.id)?.due === true).length : 0,
    late: open.filter((s) => (now.steps.get(s.id)?.spare ?? 0) < 0).length,
    stuck: open.filter((s) => s.stuck !== undefined).length,
  };
}
export function shape(
  r: KeptRoad,
  today: string,
  o: {
    readonly others?: readonly KeptRoad[];
    readonly mail?: ReadonlySet<string>;
    readonly page?: (name: string) => string;
    readonly sent?: RoadShown['sent'];
  } = {},
): RoadShown {
  const now = lookAt(r, today);
  const past = (o.others ?? []).filter((x) => x.roadId !== r.roadId && x.used !== undefined).flatMap((x) => tookIn(x));
  const done = new Set(r.steps.filter((s) => s.done !== undefined || s.off === true).map((s) => s.id));
  const steps = r.steps.map((s): StepShown => {
    const x = now.steps.get(s.id);
    const took = s.done !== undefined || s.event === true || s.hard === true ? undefined : before(s, past);
    const means = s.done !== undefined ? undefined : meansFor(s.title);
    const at = x ?? {
      from: s.from ?? r.start,
      to: s.to ?? s.from ?? r.start,
      latest: s.to ?? r.start,
      days: s.days ?? 1,
      spare: 0,
      tight: false,
      due: false,
      moved: 0,
    };
    return {
      id: s.id,
      title: s.title,
      ...(s.part !== undefined ? { part: s.part } : {}),
      who: s.who,
      from: at.from,
      to: at.to,
      latest: at.latest,
      days: at.days,
      ...(s.days === undefined &&
      (s.from === undefined || s.to === undefined || s.loose === true) &&
      s.event !== true &&
      s.hard !== true &&
      s.done === undefined
        ? { open: true as const }
        : {}),
      spare: at.spare,
      tight: at.tight,
      state: stateOf(
        s,
        at,
        today,
        s.after.every((l) => done.has(l.on)),
      ),
      ...(r.used !== undefined && at.moved !== 0 ? { moved: at.moved } : {}),
      after: s.after.filter((l) => r.steps.some((y) => y.id === l.on)),
      ...(s.event === true ? { event: true as const } : {}),
      ...(s.hard === true ? { hard: true as const } : {}),
      ...(s.off === true ? { off: true as const } : {}),
      ...(s.until !== undefined ? { until: s.until } : {}),
      ...(s.stuck !== undefined ? { stuck: s.stuck } : {}),
      ...(s.heard !== undefined ? { heard: s.heard } : {}),
      ...(s.notes !== undefined && s.notes.length > 0 ? { notes: s.notes } : {}),
      ...(took !== undefined && took.days !== at.days ? { took } : {}),
      ...(means !== undefined ? { means } : {}),
    };
  });
  const open = steps.filter((s) => s.off !== true && s.state !== 'done');
  const names = [...new Set(r.steps.filter((s) => s.off !== true).flatMap((s) => s.who))];
  const parts = [...new Set(r.steps.flatMap((s) => (s.part !== undefined ? [s.part] : [])))];
  const f = factor(past);
  // the day first, then how long: what the day hangs on before what has time
  const long = open.filter((s) => s.open === true).sort((a, b) => Number(b.tight) - Number(a.tight) || a.spare - b.spare);
  const asks: RoadShown['asks'] =
    r.ended !== undefined || r.steps.length === 0
      ? []
      : [
          ...(r.day === undefined ? [{ kind: 'day' as const }] : []),
          ...(r.used === undefined && r.guessed.includes('start') ? [{ kind: 'start' as const }] : []),
          // where nobody gave any day, the lengths are what the plan is made of
          ...(r.steps.every((s) => s.hard === true || s.done !== undefined || (s.from === undefined && s.to === undefined))
            ? long.slice(0, 40).map((s) => ({ kind: 'long' as const, step: s.id }))
            : []),
        ];
  return {
    roadId: r.roadId,
    name: r.name,
    at: r.at,
    by: r.by,
    how: r.how,
    today,
    start: r.start,
    ...(r.day !== undefined ? { day: r.day } : {}),
    ...(r.before === true ? { before: true as const } : {}),
    used: r.used !== undefined,
    ended: r.ended !== undefined,
    work: r.work,
    closed: r.closed,
    spare: now.spare,
    finish: now.finish,
    limit: now.limit,
    ...(now.ready === true ? { ready: true as const } : {}),
    count: countOf(r, now, r.used !== undefined),
    steps,
    parts,
    people: names
      .map((name) => {
        const mine = open.filter((s) => s.who.includes(name));
        const heard = r.steps
          .flatMap((s) => (s.who.includes(name) && s.heard !== undefined && s.heard.by === name ? [s.heard.at] : []))
          .sort()
          .at(-1);
        return {
          name,
          open: mine.length,
          now: mine.filter((s) => s.state === 'going' || s.state === 'due' || s.state === 'late' || s.state === 'stuck').length,
          ...(heard !== undefined ? { heard } : {}),
          ...(o.mail?.has(name) === true ? { mail: true as const } : {}),
          ...(o.page !== undefined && r.used !== undefined && r.ended === undefined ? { page: o.page(name) } : {}),
        };
      })
      .sort((a, b) => b.open - a.open),
    string: now.string,
    ways: waysTo(r, today, now)
      .slice(0, 6)
      .map((w) => ({ words: wayWords(w, r, now), turns: w.turns, spare: w.spare })),
    asks,
    guessed: r.guessed,
    skipped: r.skipped,
    unknown: r.unknown,
    ...(r.byModel === true ? { byModel: true as const } : {}),
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    undo: r.past.length > 0,
    ...(f !== undefined && f.times !== 1 ? { factor: f } : {}),
    news: [...r.news]
      .reverse()
      .slice(0, 12)
      .map((n) => ({ ...n, title: r.steps.find((s) => s.id === n.step)?.title ?? '', fresh: r.seen === undefined || n.at > r.seen })),
    ...(o.sent !== undefined ? { sent: o.sent } : {}),
    ...(r.steps.length === 0
      ? {
          earlier: (o.others ?? [])
            .filter((x) => x.roadId !== r.roadId && x.used !== undefined && x.steps.length > 1)
            .slice(0, 3)
            .map((x) => ({ roadId: x.roadId, name: x.name, steps: x.steps.filter((s) => s.off !== true).length })),
        }
      : {}),
  };
}
export function lineOf(r: KeptRoad, today: string): RoadLine {
  const now = lookAt(r, today);
  const open = r.steps.filter((s) => s.off !== true && s.done === undefined);
  const next = [...open].sort((a, b) => now.steps.get(a.id)!.to.localeCompare(now.steps.get(b.id)!.to))[0];
  return {
    roadId: r.roadId,
    name: r.name,
    at: r.at,
    ...(r.day !== undefined ? { day: r.day } : {}),
    start: r.start,
    today,
    spare: now.spare,
    ...(now.ready === true ? { ready: true as const } : {}),
    count: countOf(r, now, r.used !== undefined),
    used: r.used !== undefined,
    ...(r.used === undefined && r.handed !== undefined ? { handed: r.handed } : {}),
    ended: r.ended !== undefined,
    ...(next !== undefined ? { next: { title: next.title, to: now.steps.get(next.id)!.to, who: next.who } } : {}),
  };
}
