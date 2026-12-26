/**
 * What usually comes, and has stopped (ADR 0120). A customer who leaves seldom says so: the orders just stop. From the days something
 * came before, this says how often it comes, and from which day its absence is out of the ordinary.
 *
 * It predicts nothing. Where the days have no rhythm it says so and watches nothing, because an alarm about a customer who buys at
 * random is an alarm about nothing. The bounds below were chosen on simulated companies (`test/rhythm.test.ts` keeps the measurement).
 */
export const RHYTHM = {
  /** Fewer gaps than this say nothing about how often. */
  gaps: 4,
  /** Only the latest gaps count: a company that changed from weekly to monthly is a monthly one. */
  window: 12,
  /** Steady: the longest gap is at most this many times the usual one. */
  steady: 2.2,
  /** Quiet: this many usual gaps, or this many times the longest, whichever is later. */
  usual: 2.25,
  longest: 1.5,
  /** With fewer gaps than this, half a usual gap more. */
  few: 8,
} as const;

const DAY = 86_400_000;
const at = (d: string) => Date.parse(`${d}T00:00:00Z`);
export const daysBetween = (a: string, b: string): number => Math.round((at(b) - at(a)) / DAY);
export const addDays = (d: string, n: number): string => new Date(at(d) + n * DAY).toISOString().slice(0, 10);

export type State =
  /** Too few times to say, or no rhythm: not watched. */
  'too_few' | 'irregular' | 'steady' | 'quiet';
export interface Rhythm {
  readonly state: State;
  readonly times: number;
  readonly last: string;
  /** Days between one and the next, usually. */
  readonly usual?: number;
  /** From this day its absence is out of the ordinary. */
  readonly quietFrom?: string;
  /** How many would usually have come since the last. */
  readonly missed?: number;
  /** The same stretch of the year was empty a year before as well. */
  readonly lastYearToo?: boolean;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * `days`: when it came, in any order; the same day twice counts once. `today`: how far the records reach, which is not always today:
 * nothing is missing from a stretch nobody has recorded yet.
 */
export function rhythmOf(days: readonly string[], today: string): Rhythm | undefined {
  const all = [...new Set(days)].filter((d) => d <= today).sort();
  const last = all.at(-1);
  if (last === undefined) return undefined;
  const base = { times: all.length, last };
  const gaps = all
    .slice(1)
    .map((d, i) => daysBetween(all[i]!, d))
    .slice(-RHYTHM.window);
  if (gaps.length < RHYTHM.gaps) return { ...base, state: 'too_few' };
  const [usual, longest] = [median(gaps), Math.max(...gaps)];
  if (longest > RHYTHM.steady * usual) return { ...base, state: 'irregular', usual: Math.round(usual) };
  const wait = Math.ceil(Math.max(RHYTHM.usual * usual, RHYTHM.longest * longest + (gaps.length < RHYTHM.few ? usual / 2 : 0)));
  const quietFrom = addDays(last, wait);
  const since = daysBetween(last, today);
  if (today < quietFrom) return { ...base, state: 'steady', usual: Math.round(usual), quietFrom };
  // a shop closed every winter: from the last day on, the same stretch a year earlier held nothing either
  const [from, to] = [addDays(last, -365 + Math.ceil(usual / 2)), addDays(today, -365)];
  const lastYearToo = all[0]! < from && from < to && !all.some((d) => d > from && d <= to);
  return {
    ...base,
    state: 'quiet',
    usual: Math.round(usual),
    quietFrom,
    missed: Math.max(1, Math.floor(since / usual)),
    ...(lastYearToo ? { lastYearToo } : {}),
  };
}

/** `about every month`, `about every week`, `about every 12 days`. */
export function everyInWords(usual: number): string {
  if (usual <= 1) return 'nearly every day';
  if (usual >= 6 && usual <= 8) return 'about every week';
  if (usual >= 13 && usual <= 16) return 'about every two weeks';
  if (usual >= 27 && usual <= 33) return 'about every month';
  if (usual >= 85 && usual <= 97) return 'about every three months';
  return `about every ${usual} days`;
}
