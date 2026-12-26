/** ADR 0112 — reads the terms of a due date from a request: a business's own, or a part of a firm's method (ADR 0113). */
import type { DutyTerms, Every } from '@xo/duties';
import { ErrorCode, XoError } from '@xo/errors';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
export const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};
export const day = (v: unknown, name: string): string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad(`"${name}" is a day, YYYY-MM-DD`);
const EVERY: readonly Every[] = ['month', 'quarter', 'half_year', 'year', 'once'];

export function parseDuty(b: Readonly<Record<string, unknown>>): DutyTerms {
  const every = EVERY.find((x) => x === b['every']) ?? bad(`"every" is one of ${EVERY.join(', ')}`);
  const due = b['due'] as Record<string, unknown> | undefined;
  if (
    due !== undefined &&
    (typeof due !== 'object' || due === null || typeof due['day'] !== 'number' || typeof due['monthsAfter'] !== 'number')
  )
    bad('"due" is { day, monthsAfter }');
  const starts = b['yearStarts'];
  if (starts !== undefined && typeof starts !== 'number') bad('"yearStarts" is a month, 1 to 12');
  const words = b['words'];
  if (
    words !== undefined &&
    (!Array.isArray(words) || words.length > 10 || words.some((w) => typeof w !== 'string' || w.trim() === '' || w.length > 80))
  )
    bad('"words" lists up to 10 words or phrases the document must hold');
  const once = every === 'once';
  return {
    title: text(b['title'], 'title', 160),
    every,
    ...(once
      ? { on: day(b['on'], 'on') }
      : due !== undefined
        ? { due: { day: due['day'] as number, monthsAfter: due['monthsAfter'] as number } }
        : {}),
    ...(starts !== undefined && !once ? { yearStarts: starts as number } : {}),
    from: b['from'] !== undefined ? day(b['from'], 'from') : new Date().toISOString().slice(0, 8) + '01',
    ...(b['until'] !== undefined ? { until: day(b['until'], 'until') } : {}),
    shownBy:
      b['document'] === true || words !== undefined
        ? { kind: 'document', words: ((words as string[] | undefined) ?? []).map((w) => w.trim()) }
        : { kind: 'word' },
    ...(b['note'] !== undefined ? { note: text(b['note'], 'note', 1000) } : {}),
  };
}
