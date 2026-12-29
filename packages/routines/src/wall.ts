/**
 * ADR 0170 — what the days show: done, done with something odd, begun, not done; how a reading went against its limits; what is left out again and again. It is
 * said of the steps, and never of the people who did them.
 */
import { withUnit } from './limits.js';
import type { Answer, Run, Step, When } from './model.js';
import { dueBetween, weekday, dayName, dayNo } from './when.js';

export type Stand = 'done' | 'odd' | 'part' | 'missed' | 'now' | 'ahead';
/** The steps that are asked on that day. */
export const stepsOn = (steps: readonly Step[], day: string): readonly Step[] =>
  steps.filter((s) => s.only === undefined || s.only.includes(weekday(day)));
export interface Slot {
  readonly day: string;
  readonly slot?: number;
  /** The time it is to be done by. */
  readonly by?: string;
}
export function slotsBetween(w: When, from: string, to: string): readonly Slot[] {
  if (w.kind === 'each' || w.kind === 'any') return [];
  const times = w.kind === 'days' ? w.times : undefined;
  return dueBetween(w, from, to).flatMap((day): Slot[] =>
    times === undefined ? [{ day, ...(w.by !== undefined ? { by: w.by } : {}) }] : times.map((by, slot) => ({ day, slot, by })),
  );
}
export const isWhole = (r: Pick<Run, 'answers'>, steps: readonly Step[]): boolean => steps.every((s) => r.answers[s.id] !== undefined);
export function standOf(r: Pick<Run, 'answers' | 'done' | 'closed'> | undefined, over: boolean): Stand {
  if (r === undefined) return over ? 'missed' : 'now';
  const odd = Object.values(r.answers).some((a) => a.odd === true);
  if (r.done !== undefined) return odd ? 'odd' : 'done';
  return over ? (Object.keys(r.answers).length === 0 ? 'missed' : 'part') : 'now';
}
/** Whether the time for it has passed: at its hour, or when the day is over. In the night after, it can still be done. */
export const isOver = (s: Slot, now: { readonly day: string; readonly time: string }): boolean =>
  now.day > s.day ? dayNo(now.day) - dayNo(s.day) > 1 || now.time >= '05:00' : false;
export const isLate = (s: Slot, now: { readonly day: string; readonly time: string }): boolean =>
  isOver(s, now) || (s.by !== undefined && (now.day > s.day || (now.day === s.day && now.time > s.by)));

export interface Reading {
  readonly day: string;
  readonly slot?: number;
  readonly value: number;
  readonly odd: boolean;
}
export const readings = (s: Step, runs: readonly Run[]): readonly Reading[] =>
  [...runs]
    .sort((a, b) => a.day.localeCompare(b.day) || (a.slot ?? 0) - (b.slot ?? 0) || a.at.localeCompare(b.at))
    .flatMap((r) => {
      const a = r.answers[s.id];
      const n = a?.value === undefined ? NaN : Number(a.value);
      return s.kind === 'number' && Number.isFinite(n)
        ? [{ day: r.day, ...(r.slot !== undefined ? { slot: r.slot } : {}), value: n, odd: a!.odd === true }]
        : [];
    });
export interface StepSeen {
  readonly step: string;
  readonly asked: number;
  readonly skipped: number;
  readonly odd: number;
  /** The reason that was given most, and how often. */
  readonly why?: { readonly said: string; readonly times: number };
}
const key = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // prettier-ignore
export const seenOf = (s: Step, runs: readonly Run[]): StepSeen => {
  const all = runs.flatMap((r): Answer[] => (r.answers[s.id] !== undefined ? [r.answers[s.id]!] : []));
  const skipped = all.filter((a) => a.skipped !== undefined);
  const said = new Map<string, { said: string; times: number }>();
  for (const a of skipped) {
    const k = key(a.skipped!);
    if (k === '') continue;
    said.set(k, { said: a.skipped!, times: (said.get(k)?.times ?? 0) + 1 });
  }
  const why = [...said.values()].sort((a, b) => b.times - a.times)[0];
  return {
    step: s.id,
    asked: all.length,
    skipped: skipped.length,
    odd: all.filter((a) => a.odd === true).length,
    ...(why !== undefined ? { why } : {}),
  };
};

/** A change to the routine that its own days speak for. A person says yes, or that it stays. */
export type Better =
  /** Left out nearly every time: does it belong here? */
  | { readonly kind: 'drop'; readonly step: string; readonly times: number; readonly of: number; readonly why?: string }
  /** Left out on the same day of the week, and hardly on others. */
  | { readonly kind: 'not_on'; readonly step: string; readonly day: number; readonly times: number; readonly of: number }
  /** Ticked every time, and never anything found: a reading or a photo would say more. */
  | { readonly kind: 'ask_more'; readonly step: string; readonly times: number; readonly as: 'photo' | 'number' }
  /** Out of its limits so often that the limits, or what they hold, are to be looked at. */
  | { readonly kind: 'limit'; readonly step: string; readonly times: number; readonly of: number }
  /** More steps in one go than people read through. */
  | { readonly kind: 'long'; readonly steps: number };
export const ENOUGH = { skipped: 6, ticked: 20, odd: 5, long: 12 } as const;
/** Something to look at: whether it is right, warm, full, closed. */
const LOOK = /^(?:check|control|inspect|verify|make sure|ensure|confirm|look at|see that|test)\b/i;
const FIGURED = /\b(?:temperature|pressure|level|stock|battery|weight|count|amount)\b/i;
export function betterOf(steps: readonly Step[], runs: readonly Run[], no: readonly string[] = []): readonly Better[] {
  const out: Better[] = [];
  const late = [...runs]
    .filter((r) => r.done !== undefined)
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(-40);
  for (const s of steps) {
    const x = seenOf(s, late);
    if (x.asked >= ENOUGH.skipped && x.skipped / x.asked >= 0.6) {
      out.push({
        kind: 'drop',
        step: s.id,
        times: x.skipped,
        of: x.asked,
        ...(x.why !== undefined && x.why.times * 2 >= x.skipped ? { why: x.why.said } : {}),
      });
      continue;
    }
    if (x.skipped >= 3) {
      const on = new Map<number, { all: number; skipped: number }>();
      for (const r of late) {
        const a = r.answers[s.id];
        if (a === undefined) continue;
        const d = weekday(r.day);
        const c = on.get(d) ?? { all: 0, skipped: 0 };
        on.set(d, { all: c.all + 1, skipped: c.skipped + (a.skipped !== undefined ? 1 : 0) });
      }
      const hit = [...on].find(([, c]) => c.all >= 3 && c.skipped === c.all && c.skipped >= x.skipped * 0.75);
      if (hit !== undefined && on.size >= 3) {
        out.push({ kind: 'not_on', step: s.id, day: hit[0], times: hit[1].skipped, of: hit[1].all });
        continue;
      }
    }
    if (s.kind === 'number' && x.odd >= ENOUGH.odd && x.odd / x.asked >= 0.4)
      out.push({ kind: 'limit', step: s.id, times: x.odd, of: x.asked });
    if (s.kind === 'tick' && x.asked >= ENOUGH.ticked && x.skipped === 0 && x.odd === 0 && LOOK.test(s.text))
      out.push({ kind: 'ask_more', step: s.id, times: x.asked, as: FIGURED.test(s.text) ? 'number' : 'photo' });
  }
  if (steps.length > ENOUGH.long) out.push({ kind: 'long', steps: steps.length });
  return out.filter((b) => !no.includes(betterKey(b))).slice(0, 3);
}
/** What was said no to is not brought up again. */
export const betterKey = (b: Better): string => ('step' in b ? `${b.kind}.${b.step}${b.kind === 'not_on' ? `.${b.day}` : ''}` : b.kind);
export function betterWords(b: Better, steps: readonly Step[]): { readonly says: string; readonly does: string } {
  const t = 'step' in b ? `“${steps.find((s) => s.id === b.step)?.text ?? ''}”` : '';
  switch (b.kind) {
    case 'drop':
      return {
        says: `${t} was left out ${b.times} of ${b.of} times${b.why !== undefined ? `, mostly: “${b.why}”` : ''}.`,
        does: 'Take it out',
      };
    case 'not_on':
      return { says: `${t} was left out on every ${dayName(b.day)}, ${b.times} of ${b.of}.`, does: `Not on ${dayName(b.day)}s` };
    case 'ask_more':
      return {
        says: `${t} was ticked ${b.times} times and nothing was ever found.`,
        does: b.as === 'number' ? 'Ask for the reading' : 'Ask for a photo',
      };
    case 'limit':
      return { says: `${t} was outside its limits ${b.times} of ${b.of} times.`, does: 'Set other limits' };
    case 'long':
      return { says: `${b.steps} steps are more than people go through with care.`, does: 'Look at them again' };
  }
}
/** "4.1 to 6.3 °C, 2 of 28 outside". */
export function readingsWords(s: Step, all: readonly Reading[]): string {
  if (all.length === 0) return '';
  const v = all.map((x) => x.value);
  const [lo, hi] = [Math.min(...v), Math.max(...v)];
  const odd = all.filter((x) => x.odd).length;
  return `${lo === hi ? withUnit(lo, s.unit) : `${lo} to ${withUnit(hi, s.unit)}`}${s.min !== undefined || s.max !== undefined ? `, ${odd === 0 ? 'never' : `${odd} of ${all.length}`} outside` : ''}`;
}
