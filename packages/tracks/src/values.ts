/** ADR 0173 — a value as it is kept, whatever way it was said: days as 2027-01-05, figures as 1250.5, yes and no. */
import { whenIn } from '@xo/agreed';
import { dayNo, isoOf, weekday } from '@xo/roads';
import { LIMITS, type Field } from './model.js';
import { cap, rootsOf, squash } from './names.js';

export const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+/u;
export const PHONE = /(?<![\p{L}\d.])(?:\+|00|0)\d[\d\s()/-]{5,18}\d(?![\p{L}\d])/u;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: string): boolean => ISO.test(v) && Number.isFinite(dayNo(v)) && isoOf(dayNo(v)) === v;
const MONEY =
  /(?:([£$€₹])\s?(\d[\d.,\s]*\d|\d)(k)?)|(?:(\d[\d.,]*\d|\d)(k)?\s?([£$€₹]|(?:eur|usd|gbp|inr|euros?|dollars?|pounds?|rupees?)\b))/i;
export const money = (s: string): { readonly value: string; readonly said: string } | undefined => {
  const m = MONEY.exec(s);
  if (m === null) return undefined;
  const n = figure(m[2] ?? m[4]!);
  return n === undefined ? undefined : { value: String((m[3] ?? m[5]) !== undefined ? n * 1000 : n), said: m[0] };
};
/** "1,250.50", "1.250,50", "1 250". */
export function figure(s: string): number | undefined {
  let t = s.trim().replace(/\s+/g, '');
  if (!/^-?\d[\d.,]*$/.test(t)) return undefined;
  const [c, d] = [t.lastIndexOf(','), t.lastIndexOf('.')];
  if (c >= 0 && d >= 0) t = c > d ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  else if (c >= 0) t = /,\d{3}(?:,|$)/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  else if (/^\d{1,3}(?:\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
/** A day said now: what lies ahead, and what was a day ago. */
export function dayIn(text: string, today: string): { readonly day: string; readonly said: string; readonly at: number } | undefined {
  const n = dayNo(today);
  const back =
    /\b(yesterday|the day before yesterday|last (?:mon|tues|wednes|thurs|fri|satur|sun)day|(\d{1,2}|a|two|three) (days?|weeks?) ago)\b/i.exec(
      text,
    );
  if (back !== null) {
    const w = back[1]!.toLowerCase();
    let d = 1;
    if (/before/.test(w)) d = 2;
    else if (back[2] !== undefined) d = (Number(back[2]) || ({ a: 1, two: 2, three: 3 }[back[2].toLowerCase()] ?? 1)) * (/^w/i.test(back[3]!) ? 7 : 1); // prettier-ignore
    else if (/^last/.test(w)) d = (weekday(today) - ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(w.slice(5, 8)) + 7) % 7 || 7; // prettier-ignore
    return { day: isoOf(n - d), said: back[0], at: back.index };
  }
  const x = whenIn(text, { today });
  if (x?.by === undefined) return undefined;
  return { day: x.by, said: x.said, at: x.at };
}
const YES = /^(?:y|yes|yep|true|x|ok|done|✓|✔|✅|1|ja|paid|signed|sent|returned)$/i;
const NO = /^(?:n|no|nope|false|not yet|0|✗|❌|-|nein|open|unpaid|not .+)$/i;
/** A value typed or read for a field, or why it is none. */
export function valueFor(f: Field, raw: string, today: string): { readonly value: string } | { readonly problem: string } {
  const v = squash(raw).slice(0, LIMITS.value);
  if (v === '') return { value: '' };
  switch (f.kind) {
    case 'date': {
      if (isDay(v)) return { value: v };
      const x = dayIn(/^\d{1,2}(?:st|nd|rd|th)$/i.test(v) ? `on the ${v}` : v, today);
      return x === undefined ? { problem: `“${v}” is no day XO knows` } : { value: x.day };
    }
    case 'number': {
      const m = money(v);
      if (m !== undefined) return { value: m.value };
      const n = figure(/-?\d[\d.,\s]*\d|-?\d/.exec(v)?.[0] ?? '');
      return n === undefined ? { problem: `“${v}” is no figure` } : { value: String(n) };
    }
    case 'yes_no':
      return YES.test(v) ? { value: 'Yes' } : NO.test(v) ? { value: 'No' } : { problem: `“${v}” is neither yes nor no` };
    case 'choice': {
      const c = f.choices?.find((x) => x.toLowerCase() === v.toLowerCase()) ?? f.choices?.find((x) => rootsOf(x).join() === rootsOf(v).join() && rootsOf(v).length > 0); // prettier-ignore
      return { value: c ?? cap(v) };
    }
    case 'contact':
      return { value: v };
    default:
      return { value: v };
  }
}
