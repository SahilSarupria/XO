/** ADR 0112: how a due date and its periods are said. */
import type { DutyTermsView, KeptView, OccurrenceView } from '../platform/wire-lasting';
import { formatDate, formatMonth, formatNumber } from './locale';

/** The same words at the start of a line. */
export const sentence = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const ordinal = (n: number): string => {
  const t = n % 100;
  return `${n}${t > 10 && t < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
};
/** For something yearly: the month it is due in (1 to 12), from the month its year starts in and how long after it ends. */
export const yearlyMonth = (yearStarts: number, monthsAfter: number): number => ((yearStarts + 10 + monthsAfter) % 12) + 1;
const monthNamed = (m: number) => new Date(Date.UTC(2026, m - 1, 1)).toLocaleDateString('en', { month: 'long', timeZone: 'UTC' });
const EVERY = { month: 'Every month', quarter: 'Every quarter', half_year: 'Every half year', year: 'Every year' } as const;
const AFTER = { month: 'month', quarter: 'quarter', half_year: 'half year', year: 'year' } as const;

/** "Every quarter, by the 20th of the month after it ends". */
export function dutyInWords(t: DutyTermsView): string {
  if (t.every === 'once' || t.due === null) return `Once, by ${t.on !== null ? formatDate(t.on) : 'its day'}`;
  const { day, monthsAfter } = t.due;
  const by = day >= 31 ? 'the last day' : `the ${ordinal(day)}`;
  if (t.every === 'month')
    return `Every month, by ${by} of ${monthsAfter === 0 ? 'the same month' : monthsAfter === 1 ? 'the month after' : `the month ${monthsAfter} months after`}`;
  if (t.every === 'year') return `Every year, by ${by} of ${monthNamed(yearlyMonth(t.yearStarts ?? 1, monthsAfter))}`;
  const of =
    monthsAfter === 0
      ? `its last month`
      : monthsAfter === 1
        ? 'the month after it ends'
        : `the ${ordinal(monthsAfter)} month after the ${AFTER[t.every]} ends`;
  return `${EVERY[t.every]}, by ${by} of ${of}`;
}
/** "November 2026", "July 2026 to September 2026", or the day. */
export function periodInWords(o: Pick<OccurrenceView, 'first' | 'last' | 'period'>): string {
  if (o.first === o.last) return formatDate(o.first);
  const [a, b] = [formatMonth(Date.parse(o.first)), formatMonth(Date.parse(o.last))];
  return a === b ? a : `${a} to ${b}`;
}
/** A period as a firm sees it, by its name alone: `2026-11`, `2026-Q3`. */
export const periodName = (p: string): string => {
  if (/^\d{4}-\d{2}$/.test(p)) return formatMonth(Date.parse(`${p}-01`));
  const part = /^(\d{4})-(Q|H)(\d)$/.exec(p);
  if (part !== null) return `${part[2] === 'Q' ? 'quarter' : 'half'} ${part[3]} of ${part[1]}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(p) ? formatDate(p) : p;
};
export function whenInWords(days: number): string {
  if (days === 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days > 0) return `due in ${formatNumber(days)} days`;
  return days === -1 ? '1 day late' : `${formatNumber(-days)} days late`;
}
export function keptInWords(k: KeptView): string {
  if (k.times === 0) return 'None has fallen due yet';
  if (k.onTime === k.times) return k.times === 1 ? 'The one so far was on time' : `All ${formatNumber(k.times)} in a year were on time`;
  return `${formatNumber(k.onTime)} of ${formatNumber(k.times)} in a year were on time`;
}
