/**
 * Work that comes back (ADR 0112): a return every month, a renewal every year, a check every quarter. A duty says how often, by which
 * day, and what shows it was done. From it come its occurrences, what is late today, and, over the years, how it has been kept.
 *
 * Nothing here knows any law or trade: whoever keeps the duty writes its days, and moves one when an authority does.
 */
export type Every = 'month' | 'quarter' | 'half_year' | 'year' | 'once';

export interface DutyTerms {
  readonly title: string;
  readonly every: Every;
  /** For what comes back: this day of the month, so many months after the period's last month (0: in it). A 31st is the last day. */
  readonly due?: { readonly day: number; readonly monthsAfter: number };
  /** For what happens once: its day. */
  readonly on?: string;
  /** The month a year starts in (4 for April), for quarters, half years and years. */
  readonly yearStarts?: number;
  /** YYYY-MM-DD: periods that end on this day or later count. */
  readonly from: string;
  /** Nothing after this day. */
  readonly until?: string;
  /** What shows it was done: a document, holding all of these words; or a person's word is enough. */
  readonly shownBy: { readonly kind: 'document'; readonly words: readonly string[] } | { readonly kind: 'word' };
  /** What to know about doing it. */
  readonly note?: string;
}

export interface Done {
  /** The day it was done. */
  readonly on: string;
  readonly recordedAt: string;
  readonly by: string;
  /** The day it was due when it was done: a day changed later does not change what was kept. */
  readonly due: string;
  readonly shown: { readonly kind: 'document'; readonly sourceId: string } | { readonly kind: 'word'; readonly note?: string };
}
export interface Mark {
  readonly done?: Done;
  /** An authority, or whoever it is for, moved the day. */
  readonly moved?: { readonly to: string; readonly why: string; readonly by: string; readonly at: string };
  readonly notNeeded?: { readonly why: string; readonly by: string; readonly at: string };
}
export type Marks = Readonly<Record<string, Mark>>;

export type OccurrenceState = 'done' | 'done_late' | 'not_needed' | 'late' | 'due_soon' | 'ahead';
export interface Occurrence {
  /** `2026-11`, `2026-Q3`, `2026-H1`, `2026`, or the day of something that happens once. */
  readonly period: string;
  /** The period's first and last day. */
  readonly first: string;
  readonly last: string;
  readonly due: string;
  readonly state: OccurrenceState;
  /** Days until it is due; below 0: late by so many. */
  readonly days: number;
  readonly mark?: Mark;
}

export const DUTY_LIMITS = { soonDays: 7, maxOccurrences: 600 } as const;

const DAY = 86_400_000;
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
/** The day `day` of the month `m` (0 is January, over 11 runs into the next year), or its last day when it has fewer. */
const dayIn = (y: number, m: number, day: number) => {
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(y, m, Math.min(day, last));
};
const between = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);
const MONTHS: Readonly<Record<Exclude<Every, 'once'>, number>> = { month: 1, quarter: 3, half_year: 6, year: 12 };

/** What is wrong with a duty's terms, in words; undefined when nothing is. */
export function problemWith(t: DutyTerms): string | undefined {
  if (t.every === 'once') return t.on === undefined ? 'say on which day it is due' : undefined;
  if (t.due === undefined) return 'say by which day of the month it is due';
  if (!Number.isInteger(t.due.day) || t.due.day < 1 || t.due.day > 31) return 'the day of the month is from 1 to 31';
  if (!Number.isInteger(t.due.monthsAfter) || t.due.monthsAfter < 0 || t.due.monthsAfter > 24)
    return 'it is due from 0 to 24 months after its period';
  if (t.yearStarts !== undefined && (!Number.isInteger(t.yearStarts) || t.yearStarts < 1 || t.yearStarts > 12))
    return 'a year starts in a month from 1 to 12';
  if (t.until !== undefined && t.until < t.from) return 'it ends before it starts';
  return undefined;
}

const SHAPE: Readonly<Record<Exclude<Every, 'once'>, RegExp>> = {
  month: /^\d{4}-\d{2}$/,
  quarter: /^\d{4}-Q\d$/,
  half_year: /^\d{4}-H\d$/,
  year: /^\d{4}$/,
};

/** Every period up to the first that is still to come; and past it, up to the last one somebody has settled already. */
function periods(t: DutyTerms, marks: Marks, until: string): { period: string; first: string; last: string; due: string }[] {
  if (t.every === 'once') return [{ period: t.on!, first: t.on!, last: t.on!, due: t.on! }];
  const step = MONTHS[t.every];
  const start = t.every === 'month' ? 0 : (t.yearStarts ?? 1) - 1;
  const [fy, fm] = [Number(t.from.slice(0, 4)), Number(t.from.slice(5, 7)) - 1];
  // the period the first day falls in: periods are counted from the month a year starts in
  const into = (((fm - start) % 12) + 12) % 12;
  const yearOf = fm < start ? fy - 1 : fy;
  const out: { period: string; first: string; last: string; due: string }[] = [];
  const settled = new Set(
    Object.entries(marks)
      .filter(([p, m]) => (m.done !== undefined || m.notNeeded !== undefined) && SHAPE[t.every as Exclude<Every, 'once'>].test(p))
      .map(([p]) => p),
  );
  for (let n = Math.floor(into / step); out.length < DUTY_LIMITS.maxOccurrences; n++) {
    const m = start + n * step;
    const first = iso(yearOf, m, 1);
    const last = iso(yearOf, m + step, 0);
    if (t.until !== undefined && first > t.until) break;
    const due = dayIn(yearOf, m + step - 1 + t.due!.monthsAfter, t.due!.day);
    // the year a period is named after is the one its year started in
    const y = yearOf + Math.floor((n * step) / 12);
    const k = (n % (12 / step)) + 1;
    const period =
      t.every === 'month' ? first.slice(0, 7) : t.every === 'quarter' ? `${y}-Q${k}` : t.every === 'half_year' ? `${y}-H${k}` : `${y}`;
    // settled before the day this starts from: those are not listed
    if (out.length === 0) for (const p of settled) if (p < period) settled.delete(p);
    out.push({ period, first, last, due });
    if (due > until && !settled.has(period) && settled.size === 0) break;
    settled.delete(period);
  }
  return out.filter((p) => p.last >= t.from);
}

/** Every time it was or is due, up to the next one, oldest first. */
export function occurrences(t: DutyTerms, marks: Marks, today: string): Occurrence[] {
  if (problemWith(t) !== undefined) return [];
  return periods(t, marks, today).map((p): Occurrence => {
    const mark = marks[p.period];
    const due = mark?.done?.due ?? mark?.moved?.to ?? p.due;
    const days = between(today, due);
    const state: OccurrenceState =
      mark?.done !== undefined
        ? mark.done.on <= due
          ? 'done'
          : 'done_late'
        : mark?.notNeeded !== undefined
          ? 'not_needed'
          : days < 0
            ? 'late'
            : days <= DUTY_LIMITS.soonDays
              ? 'due_soon'
              : 'ahead';
    return { ...p, due, state, days, ...(mark !== undefined ? { mark } : {}) };
  });
}

export interface Kept {
  /** Times it was due and is over: done, or late and still not done. */
  readonly times: number;
  readonly onTime: number;
  readonly doneLate: number;
  readonly stillLate: number;
  /** On time without a break, up to now. */
  readonly inARow: number;
}
/** How it has been kept over the days from `since` on. */
export function keptSince(all: readonly Occurrence[], since: string): Kept {
  const over = all.filter((o) => o.due >= since && (o.state === 'done' || o.state === 'done_late' || o.state === 'late'));
  let inARow = 0;
  for (const o of [...over].reverse()) {
    if (o.state !== 'done') break;
    inARow++;
  }
  return {
    times: over.length,
    onTime: over.filter((o) => o.state === 'done').length,
    doneLate: over.filter((o) => o.state === 'done_late').length,
    stillLate: over.filter((o) => o.state === 'late').length,
    inARow,
  };
}

/** The words a document must hold that it does not. Letters and digits only, so spacing and case do not matter. */
export function wordsMissing(text: string, words: readonly string[]): string[] {
  const plain = (s: string) =>
    s
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const t = ` ${plain(text)} `;
  return words.filter((w) => plain(w) !== '' && !t.includes(` ${plain(w)} `));
}
