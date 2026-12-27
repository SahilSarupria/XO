/**
 * ADR 0146 — an answer held against what makes sense, while the one who gives it is still there. What cannot be is said; what is only odd is
 * asked about once, and then taken as it was said. It never says anything that the list knows of somebody else.
 */
import { EMAIL, readAmount, readDay, readPhone, writeDay, type DayForm, type Order } from '@xo/list-work';
import { GATHER_LIMITS, type Ask } from './kinds.js';

export interface CheckContext {
  readonly today: string;
  /** What the list has for them now. */
  readonly had?: string;
  /** The numbers others have in that column, for what is far from all of them. */
  readonly others?: readonly number[];
  /** They were asked "is that right?" and said yes. */
  readonly sure?: boolean;
  /** Which way round days are written in the list. */
  readonly order?: Order;
}
export type Checked =
  /** `look`: it is odd, they said it is right all the same, and somebody here should see it. */
  | { readonly ok: true; readonly value: string; readonly look?: string }
  /** It cannot be taken as it is. */
  | { readonly ok: false; readonly problem: string }
  /** It may be right: they are asked. */
  | { readonly ok: false; readonly sure: string; readonly value: string };

const no = (problem: string): Checked => ({ ok: false, problem });
const DAY = 86_400_000;
const dayNo = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const dayWords = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const plain = (n: number): string => String(Math.round(n * 1e6) / 1e6);
export const NONE = 'None';

export function checkAnswer(a: Ask, raw: string, c: CheckContext): Checked {
  const s = raw
    .normalize('NFC')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  if (a.none === true && /^(?:none|no|nothing|n\/a|-)$/i.test(s)) return { ok: true, value: NONE };
  if (s === '')
    return no(
      a.kind === 'choice' && a.many === true
        ? `Tap one or more${a.none === true ? ', or “None of these”' : ''}`
        : 'There is nothing in the box yet',
    );
  const long = a.kind === 'long';
  if (s.length > (long ? GATHER_LIMITS.long : GATHER_LIMITS.text))
    return no(`That is very long: up to ${(long ? GATHER_LIMITS.long : GATHER_LIMITS.text).toLocaleString('en-GB')} characters`);
  const one = long ? s.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : s.replace(/\s+/g, ' ');
  const sure = (value: string, ask: string, look: string): Checked =>
    c.sure === true ? { ok: true, value, look } : { ok: false, sure: ask, value };
  switch (a.kind) {
    case 'date': {
      const d = readDay(one, c.order ?? 'dmy');
      if (d === undefined) return no('That is no day XO can read. Try it like 14 March 2027');
      const iso = writeDay(d.n, 'yyyy-mm-dd');
      const today = dayNo(c.today);
      if (d.n < dayNo('1900-01-01') || d.n > today + 366 * 80) return no('That day is too far away');
      if (a.day === 'born') {
        if (d.n > today) return no('That day is still to come');
        if (today - d.n < 366 * 2)
          return sure(iso, `${dayWords(iso)} is less than two years ago. Is that right?`, 'Less than two years ago');
        if (today - d.n > 366 * 105)
          return sure(iso, `${dayWords(iso)} is more than a hundred years ago. Is that right?`, 'More than a hundred years ago');
      }
      if (a.day === 'ends' && d.n < today)
        return sure(iso, `That was over on ${dayWords(iso)}. Do you have a newer one?`, `Over since ${dayWords(iso)}`);
      if (a.day === 'coming' && d.n < today) return sure(iso, `${dayWords(iso)} is over already. Is that right?`, 'A day that is over');
      return { ok: true, value: iso };
    }
    case 'time': {
      const m = /^(\d{1,2})(?:[:.h](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?$/i.exec(one);
      const h = m === null ? -1 : (Number(m[1]) % (m[3] !== undefined ? 12 : 24)) + (/^p/i.test(m[3] ?? '') ? 12 : 0);
      const min = Number(m?.[2] ?? 0);
      if (m === null || h > 23 || min > 59 || Number(m[1]) > 24 || (m[3] !== undefined && (Number(m[1]) > 12 || Number(m[1]) === 0)))
        return no('That is no time XO can read. Try it like 14:30');
      return { ok: true, value: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}` };
    }
    case 'number': {
      const m = /^([^\d-]{0,3})(-?[\d.,'\s]+)\s*(\p{L}{0,12}|%)?$/u.exec(one);
      const v = m === null ? undefined : readAmount(m[2]!.trim());
      const n = v?.n;
      // "3o" is a slip, "30 km" is a number
      if (n === undefined || !Number.isFinite(n) || /\d[oOlI]$/.test(one)) return no('That is no number');
      if (n < 0) return sure(plain(n), `${plain(n)} is less than nothing. Is that right?`, 'Less than nothing');
      const rest = (c.others ?? []).filter((x) => x > 0).sort((x, y) => x - y);
      if (rest.length >= 5 && n > 0) {
        const hi = rest[Math.floor(rest.length * 0.95)] ?? rest.at(-1)!;
        const lo = rest[Math.floor(rest.length * 0.05)]!;
        if (n > hi * 8 || n < lo / 8)
          return sure(
            plain(n),
            `${n.toLocaleString('en-GB')} is much ${n > hi ? 'more' : 'less'} than usual here. Is that right?`,
            `Much ${n > hi ? 'more' : 'less'} than usual`,
          );
      }
      return { ok: true, value: plain(n) };
    }
    case 'yes_no':
      return /^(?:yes|y|true|1)$/i.test(one)
        ? { ok: true, value: 'Yes' }
        : /^(?:no|n|false|0)$/i.test(one)
          ? { ok: true, value: 'No' }
          : no('Yes or no');
    case 'choice': {
      if (a.many === true) {
        // as many as they like, in the order they were asked in
        const said = one.split(/\s*,\s*/).filter((x) => x !== '');
        const hits = (a.choices ?? []).filter((x) => said.some((y) => y.toLowerCase() === x.toLowerCase()));
        return hits.length > 0 && hits.length === new Set(said.map((y) => y.toLowerCase())).size
          ? { ok: true, value: hits.join(', ') }
          : no('Please choose at least one of them');
      }
      const hit = (a.choices ?? []).find((x) => x.toLowerCase() === one.toLowerCase());
      if (hit !== undefined) return { ok: true, value: hit };
      return a.other === true && one.length <= GATHER_LIMITS.choice ? { ok: true, value: one } : no('Please choose one of them');
    }
    case 'email': {
      if (/^mailto:/i.test(one)) return checkAnswer(a, one.slice(7), c);
      if (!EMAIL.test(one) || one.length > 254)
        return no('That is no email address: it needs an @ and what follows it, like name@example.com');
      const near = /@(?:gmial|gmal|gamil|gmaill|hotmial|hotmal|yahooo|yaho|outlok|outloook|iclould|icoud)\.|\.(?:con|cmo|comm|ocm)$/i.exec(
        one,
      );
      return near !== null
        ? sure(one, `“${one.slice(one.indexOf('@'))}” looks mistyped. Is it right?`, 'The address looks mistyped')
        : { ok: true, value: one };
    }
    case 'phone': {
      const p = readPhone(one);
      return p === undefined ? no('That is no phone number: 7 to 15 figures, with or without a + in front') : { ok: true, value: one };
    }
    case 'long':
    case 'text':
      if (!/[\p{L}\p{N}]/u.test(one)) return no('Please write it in words or figures');
      return { ok: true, value: one };
    case 'file':
      return no('Please add a photo or a file');
  }
}

/** The answer written the way the list writes such things: its form of a day, its words for yes and no. */
export function inTheirWay(a: Ask, value: string, column: readonly string[]): string {
  const have = column.map((v) => v.trim()).filter((v) => v !== '');
  if (value === NONE && a.none === true) return NONE;
  if (a.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const forms = new Map<DayForm, number>();
    for (const v of have) {
      const d = readDay(v);
      if (d !== undefined && d.form !== 'serial') {
        // only where the figures say which way round it is
        const form = readDay(v, orderOf(have))!.form as DayForm;
        forms.set(form, (forms.get(form) ?? 0) + 1);
      }
    }
    const best = [...forms].sort((x, y) => y[1] - x[1])[0]?.[0];
    return best === undefined ? value : writeDay(dayNo(value), best);
  }
  if (a.kind === 'yes_no') {
    const yes = value === 'Yes';
    const re = yes ? /^(?:yes|y|true|✓|x)$/i : /^(?:no|n|false)$/i;
    return have.find((v) => re.test(v)) ?? (have.some((v) => /^[yn]$/i.test(v)) ? (yes ? 'Y' : 'N') : value);
  }
  // an address on four lines is one cell
  return value.replace(/([,.;:!?])?[ \t]*\n+[ \t]*/g, (_m, p: string | undefined) => (p === undefined ? ', ' : `${p} `));
}
/** Whether two ways of writing it say the same. */
export function sameAnswer(a: Ask, x: string, y: string, order: Order = 'dmy'): boolean {
  const p = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  if (p(x) === p(y)) return true;
  switch (a.kind) {
    case 'date': {
      const [m, n] = [readDay(x, order)?.n, readDay(y, order)?.n];
      return m !== undefined && m === n;
    }
    case 'number': {
      const [m, n] = [readAmount(x)?.n, readAmount(y)?.n];
      return m !== undefined && m === n;
    }
    case 'phone': {
      const [m, n] = [readPhone(x)?.own, readPhone(y)?.own];
      return m !== undefined && m === n;
    }
    case 'yes_no':
      return /^(?:yes|y|true|✓|x)$/i.test(x.trim()) === /^(?:yes|y|true|✓|x)$/i.test(y.trim());
    default:
      return (
        p(x)
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim() ===
        p(y)
          .replace(/[^\p{L}\p{N}]+/gu, ' ')
          .trim()
      );
  }
}
/** Which way round the days of a column are, where any of them tells. */
export function orderOf(column: readonly string[]): Order {
  let mdy = 0;
  let dmy = 0;
  for (const v of column) {
    const m = /^(\d{1,2})[-/](\d{1,2})[-/]\d{2,4}/.exec(v.trim());
    if (m === null) continue;
    if (Number(m[1]) > 12) dmy++;
    else if (Number(m[2]) > 12) mdy++;
  }
  return mdy > dmy ? 'mdy' : 'dmy';
}
