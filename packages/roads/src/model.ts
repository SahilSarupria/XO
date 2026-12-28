/**
 * ADR 0152 — the road to a day: steps, who does them, how long each takes, and what waits for what. Whatever anybody plans to have ready by a
 * day is this and nothing else, so there is one way to work it out for all of it.
 */
export interface Link {
  /** The step that has to be done first. */
  readonly on: string;
  /** Nobody said so: taken from the days, the order or the words, to be looked at. */
  readonly guess?: true;
}
export interface Step {
  readonly id: string;
  readonly title: string;
  /** The part of the plan it belongs to, where the plan has parts. */
  readonly part?: string;
  readonly who: readonly string[];
  /** Working days it takes; not there where nobody said. */
  readonly days?: number;
  /** Days somebody gave: it does not begin before, and is meant to be done by then. */
  readonly from?: string;
  readonly to?: string;
  /** Its days are a stretch in which it is done, like "weeks 3 to 6", and not how long it takes. */
  readonly loose?: true;
  /** Its day is its day, like an inspection that is booked: nothing moves it. */
  readonly hard?: true;
  readonly after: readonly Link[];
  /** Takes no time of its own: something is reached. */
  readonly event?: true;
  /** Left out by a person. */
  readonly off?: true;
  readonly notes?: readonly string[];
  // ---- how it goes ----
  readonly begun?: string;
  readonly done?: string;
  /** Whoever does it needs until then. */
  readonly until?: string;
  readonly stuck?: string;
  /** The last word on how it goes. */
  readonly heard?: { readonly at: string; readonly by: string };
  /** Where it stood when the plan was taken. */
  readonly was?: { readonly from: string; readonly to: string };
}
export interface Road {
  readonly name: string;
  /** The day it is all for. */
  readonly day?: string;
  /** Everything is ready the day before: it happens on that day. */
  readonly before?: true;
  /** No step begins earlier. */
  readonly start: string;
  /** Days of the week that are worked, Sunday is 0. */
  readonly work: readonly number[];
  readonly closed: readonly string[];
  readonly steps: readonly Step[];
}
export const ROAD_LIMITS = { steps: 150, days: 250, links: 12, span: 1_100 } as const;

// the same few hundred days are asked for thousands of times over
const NO = new Map<string, number>();
const ISO = new Map<number, string>();
export const dayNo = (iso: string): number => {
  let n = NO.get(iso);
  if (n === undefined) {
    n = Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
    if (NO.size > 20_000) NO.clear();
    NO.set(iso, n);
  }
  return n;
};
export const isoOf = (n: number): string => {
  let d = ISO.get(n);
  if (d === undefined) {
    d = new Date(n * 86_400_000).toISOString().slice(0, 10);
    if (ISO.size > 20_000) ISO.clear();
    ISO.set(n, d);
  }
  return d;
};
/** Sunday is 0. The first day counted from, 1 January 1970, was a Thursday. */
export const weekday = (iso: string): number => (((dayNo(iso) + 4) % 7) + 7) % 7;

/** Which days are worked, and counting in them. */
export class Calendar {
  private readonly closed: ReadonlySet<string>;
  private readonly on: ReadonlySet<number>;
  /** Closed days that would have been worked. */
  private readonly shut: readonly number[];
  constructor(r: Pick<Road, 'work' | 'closed'>) {
    this.closed = new Set(r.closed);
    this.on = new Set(r.work.length > 0 ? r.work : [1, 2, 3, 4, 5]);
    this.shut = [...this.closed].filter((d) => this.on.has(weekday(d))).map(dayNo);
  }
  works(iso: string): boolean {
    return this.on.has(weekday(iso)) && !this.closed.has(iso);
  }
  /** The first day that is worked, from this one on. */
  next(iso: string): string {
    let n = dayNo(iso);
    for (let i = 0; i < 800 && !this.works(isoOf(n)); i++) n++;
    return isoOf(n);
  }
  back(iso: string): string {
    let n = dayNo(iso);
    for (let i = 0; i < 800 && !this.works(isoOf(n)); i++) n--;
    return isoOf(n);
  }
  after(iso: string): string {
    return this.next(isoOf(dayNo(iso) + 1));
  }
  before(iso: string): string {
    return this.back(isoOf(dayNo(iso) - 1));
  }
  /** The last day of something that takes so many days and begins then. */
  end(from: string, days: number): string {
    let d = this.next(from);
    for (let k = 1; k < days; k++) d = this.after(d);
    return d;
  }
  /** The day it has to begin to be done by then. */
  begin(to: string, days: number): string {
    let d = this.back(to);
    for (let k = 1; k < days; k++) d = this.before(d);
    return d;
  }
  /** How many days are worked up to and with this one, from some day long ago. */
  private upTo(n: number): number {
    const weeks = Math.floor((n + 4) / 7);
    const rest = n + 4 - weeks * 7;
    let k = weeks * this.on.size;
    for (const d of this.on) if (d <= rest) k++;
    for (const d of this.shut) if (d <= n) k--;
    return k;
  }
  /** Working days from one to the other: how far the second is behind the first; below nothing where it is ahead. */
  between(a: string, b: string): number {
    return this.upTo(dayNo(b)) - this.upTo(dayNo(a));
  }
}
