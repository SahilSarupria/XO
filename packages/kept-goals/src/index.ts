/**
 * A goal XO keeps until it is reached. A task is finished when its steps ran; a goal is reached when the number it is about got
 * there. So a goal has a measure read from the business's own records, the value it started from, a target and, usually, a day. From
 * its readings alone comes where it stands, whether it is on course, and what was achieved. A forecast is given only when there are
 * enough readings to give one.
 */
export type Direction = 'down_to' | 'up_to';

export type Unit =
  { readonly kind: 'money'; readonly currency: string } | { readonly kind: 'percent' } | { readonly kind: 'count'; readonly noun: string };

export interface Reading {
  readonly at: string;
  readonly value: number;
  /** Ids and counts of what it was read from, or who said so. */
  readonly basis: Readonly<Record<string, string | number>>;
}

export interface GoalTerms {
  readonly direction: Direction;
  readonly target: number;
  /** YYYY-MM-DD: the day it should be reached by. */
  readonly by?: string;
}

export type CourseState =
  | 'no_reading'
  /** Too few readings, or too close together, to say how it is going. */
  | 'too_early'
  | 'on_course'
  /** Moving the right way, but it would arrive after the day. */
  | 'behind'
  /** Not moving, or moving the wrong way. */
  | 'not_moving'
  /** The day has passed and it is not reached. */
  | 'missed'
  | 'reached'
  /** It was reached and is no longer. */
  | 'slipped';

export interface Course {
  readonly state: CourseState;
  readonly first?: Reading;
  readonly latest?: Reading;
  /** The way from the start to the target covered so far (0 to 1; below 0: further away than at the start). */
  readonly progress?: number;
  /** When the target was last reached and has held since. */
  readonly reachedAt?: string;
  /** How much it moves in a day, by its usual pace. */
  readonly perDay?: number;
  /** How much it would have to move in a day from now to arrive on the day. */
  readonly neededPerDay?: number;
  /** The day it would arrive at this pace. */
  readonly arrives?: string;
}

export const FORECAST_NEEDS = { readings: 4, days: 7 } as const;
const DAY = 86_400_000;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const meets = (t: GoalTerms, v: number): boolean => (t.direction === 'down_to' ? v <= t.target : v >= t.target);

/** The usual pace: the middle one of the slopes between every two readings, so one odd day does not decide it. */
function pace(readings: readonly Reading[]): number | undefined {
  const last = readings.slice(-60);
  if (last.length < FORECAST_NEEDS.readings) return undefined;
  if (Date.parse(last.at(-1)!.at) - Date.parse(last[0]!.at) < FORECAST_NEEDS.days * DAY) return undefined;
  const slopes: number[] = [];
  for (let i = 0; i < last.length; i++)
    for (let j = i + 1; j < last.length; j++) {
      const d = (Date.parse(last[j]!.at) - Date.parse(last[i]!.at)) / DAY;
      if (d >= 0.5) slopes.push((last[j]!.value - last[i]!.value) / d);
    }
  if (slopes.length === 0) return undefined;
  slopes.sort((a, b) => a - b);
  const m = slopes.length >> 1;
  return slopes.length % 2 === 1 ? slopes[m]! : (slopes[m - 1]! + slopes[m]!) / 2;
}

export function courseOf(t: GoalTerms, given: readonly Reading[], now: Date): Course {
  const readings = [...given].sort((a, b) => a.at.localeCompare(b.at));
  const first = readings[0];
  const latest = readings.at(-1);
  if (first === undefined || latest === undefined) return { state: 'no_reading' };
  const way = t.target - first.value;
  const progress = way === 0 ? 1 : Math.round(((latest.value - first.value) / way) * 1000) / 1000;
  const perDay = pace(readings);
  const base = { first, latest, progress, ...(perDay !== undefined ? { perDay } : {}) };
  if (meets(t, latest.value)) {
    let since = latest;
    for (let i = readings.length - 1; i >= 0 && meets(t, readings[i]!.value); i--) since = readings[i]!;
    return { ...base, state: 'reached', reachedAt: since.at };
  }
  const end = t.by !== undefined ? Date.parse(`${t.by}T23:59:59Z`) : undefined;
  const daysLeft = end !== undefined ? (end - now.getTime()) / DAY : undefined;
  const needed = daysLeft !== undefined && daysLeft > 0 ? { neededPerDay: (t.target - latest.value) / daysLeft } : {};
  if (readings.some((r) => meets(t, r.value))) return { ...base, ...needed, state: 'slipped' };
  if (daysLeft !== undefined && daysLeft <= 0) return { ...base, state: 'missed' };
  if (perDay === undefined) return { ...base, ...needed, state: 'too_early' };
  const toward = t.direction === 'down_to' ? perDay < 0 : perDay > 0;
  // a pace too small to arrive within ten years is not a pace
  const days = toward ? (t.target - latest.value) / perDay : Infinity;
  if (!Number.isFinite(days) || days > 3650) return { ...base, ...needed, state: 'not_moving' };
  const arrives = Date.parse(latest.at) + days * DAY;
  return { ...base, ...needed, arrives: dayOf(arrives), state: end === undefined || arrives <= end ? 'on_course' : 'behind' };
}

export function say(value: number, unit: Unit): string {
  if (unit.kind === 'percent') return `${Math.round(value * 10) / 10}%`;
  const locale = unit.kind === 'money' && unit.currency === 'INR' ? 'en-IN' : 'en-GB';
  if (unit.kind === 'money') {
    const n = Math.abs(value).toLocaleString(locale, { maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2 });
    return `${value < 0 ? '-' : ''}${unit.currency === 'INR' ? '₹' : `${unit.currency} `}${n}`;
  }
  return `${value.toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${unit.noun}`;
}

/** "2027-01-30" (or a time) as people write it: 30 Jan 2027. */
export const dayInWords = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** Where it stands, in one sentence. */
export function courseInWords(t: GoalTerms, unit: Unit, c: Course): string {
  const target = say(t.target, unit);
  const by = t.by !== undefined ? ` by ${dayInWords(t.by)}` : '';
  if (c.latest === undefined || c.first === undefined) return `Not measured yet. The target is ${target}${by}.`;
  const nowAt = say(c.latest.value, unit);
  switch (c.state) {
    case 'reached':
      return `Reached: ${nowAt} (the target was ${target}), and it has held since ${dayInWords(c.reachedAt!)}.`;
    case 'slipped':
      return `It was reached and has slipped back to ${nowAt} (target ${target}).`;
    case 'missed':
      return `Not reached by ${dayInWords(t.by!)}: ${nowAt} against a target of ${target}.`;
    case 'too_early':
      return `${nowAt} now, target ${target}${by}. Too early to say how it is going.`;
    case 'on_course':
      return `${nowAt} now, target ${target}${by}. At this pace it arrives around ${dayInWords(c.arrives!)}.`;
    case 'behind':
      return `${nowAt} now, target ${target}${by}. At this pace it arrives around ${dayInWords(c.arrives!)}, too late.`;
    default:
      return `${nowAt} now, target ${target}${by}. It is not moving toward the target.`;
  }
}

export interface Result {
  readonly from: number;
  readonly to: number;
  readonly change: number;
  readonly days: number;
  readonly readings: number;
  readonly startedAt: string;
  readonly endedAt: string;
}

/** What was achieved, from the first reading to the latest: the number a result can be judged, or charged, by. */
export function resultOf(given: readonly Reading[]): Result | undefined {
  const r = [...given].sort((a, b) => a.at.localeCompare(b.at));
  if (r.length < 2) return undefined;
  const a = r[0]!;
  const b = r.at(-1)!;
  return {
    from: a.value,
    to: b.value,
    change: Math.round((b.value - a.value) * 100) / 100,
    days: Math.max(0, Math.round((Date.parse(b.at) - Date.parse(a.at)) / DAY)),
    readings: r.length,
    startedAt: a.at,
    endedAt: b.at,
  };
}
