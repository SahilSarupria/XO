/** ADR 0169 — an answer held against what is right, while whoever gives it still stands there: a reading out of its limits, a "no" that should be a "yes". */
import { limitWords, within, withUnit } from './limits.js';
import { LIMITS, type Answer, type Step } from './model.js';

export type Took =
  | { readonly ok: true; readonly value?: string; readonly odd?: true; readonly why?: string }
  | { readonly ok: false; readonly problem: string };
const plain = (n: number): string => String(Math.round(n * 1e6) / 1e6);
/** "4,5", "4.5 °C", "1 250": a figure as people type it. */
export function figureIn(raw: string): number | undefined {
  const m = /^\D{0,3}?([-−–]?\s?\d[\d.,' ]*)\s*(?:\p{L}{0,12}|[°%€£$₹].{0,3})$/u.exec(raw.normalize('NFKC').trim());
  if (m === null) return undefined;
  let t = m[1]!.replace(/[−–]/g, '-').replace(/[\s']/g, '');
  if (/^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
  else if (/^-?\d{1,3}(?:\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(',', '.');
  const n = /^-?\d+(?:\.\d+)?$/.test(t) ? Number(t) : NaN;
  return Number.isFinite(n) && Math.abs(n) < 1e12 ? n : undefined;
}
export function take(s: Step, raw: string): Took {
  const t = raw
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  switch (s.kind) {
    case 'tick':
      return { ok: true };
    case 'photo':
      return { ok: false, problem: 'Take a photo or choose one' };
    case 'number': {
      if (t === '') return { ok: false, problem: 'Type the figure you read' };
      const n = figureIn(t);
      if (n === undefined) return { ok: false, problem: `“${t.slice(0, 40)}” is no figure XO can read. Type it like 4.5` };
      return within(n, s)
        ? { ok: true, value: plain(n) }
        : { ok: true, value: plain(n), odd: true, why: `${withUnit(plain(n), s.unit)} is not ${limitWords(s)}` };
    }
    case 'yes_no': {
      const v = /^(?:yes|y|true|1)$/i.test(t) ? 'Yes' : /^(?:no|n|false|0)$/i.test(t) ? 'No' : undefined;
      if (v === undefined) return { ok: false, problem: 'Tap yes or no' };
      return s.odd?.includes(v) === true ? { ok: true, value: v, odd: true, why: `“${s.text}” ${v}` } : { ok: true, value: v };
    }
    case 'choice': {
      const v = (s.choices ?? []).find((c) => c.toLowerCase() === t.toLowerCase());
      if (v === undefined) return { ok: false, problem: 'Tap one of them' };
      return s.odd?.includes(v) === true ? { ok: true, value: v, odd: true, why: `“${s.text}” ${v}` } : { ok: true, value: v };
    }
    case 'words':
      return t === ''
        ? { ok: false, problem: 'Write a few words, or skip it' }
        : { ok: true, value: t.replace(/\r\n?/g, '\n').slice(0, LIMITS.words) };
  }
}
/** What was answered, in as few words as it takes. */
export function answerWords(s: Step, a: Answer): string {
  if (a.skipped !== undefined) return a.skipped === '' ? 'not done' : `not done: ${a.skipped}`;
  if (s.kind === 'number' && a.value !== undefined) return withUnit(a.value, s.unit);
  if (a.files !== undefined) return a.files.length === 1 ? 'a photo' : `${a.files.length} photos`;
  return a.value ?? 'done';
}
