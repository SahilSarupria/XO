/** ADR 0149 — days, spans of days and times of the day as people say them. Every reading says which words it was read from. */
import { dayNo, isoOf, weekday } from './model.js';

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
export const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
export const DAY_RE = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday|s)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?';
const MONTH_RE =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export const NUM_RE =
  '(?<![A-Za-z0-9])(?:\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|a\\s+couple\\s+of|a\\s+few)(?![A-Za-z0-9])';
const COUNT: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  once: 1,
  twice: 2,
};
export const count = (w: string): number => {
  const s = w.toLowerCase().replace(/\s+/g, ' ').trim();
  return COUNT[s] ?? (/couple/.test(s) ? 2 : /few/.test(s) ? 3 : Number(s));
};
export const dayOf = (w: string): number => DAY_SHORT.findIndex((d) => d.toLowerCase() === w.toLowerCase().slice(0, 3));

const monday = (n: number): number => n - ((((n + 3) % 7) + 7) % 7);
const lastOfMonth = (y: number, m: number): string => new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
const iso = (y: number, m: number, d: number): string | undefined => {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === ((m % 12) + 12) % 12 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined;
};

/** One day: "4 January", "January 4th", "the 14th", "2027-01-04", "Friday", "next Friday", "tomorrow". */
const DATE_RE = `(?:\\d{4}-\\d{2}-\\d{2}|(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_RE}\\b\\.?(?:,?\\s+20\\d{2})?|${MONTH_RE}\\.?\\s+(?:the\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+20\\d{2})?|the\\s+\\d{1,2}(?:st|nd|rd|th)\\b)`;
const ONE_RE = `(?:${DATE_RE}|(?:(?:this|next|the\\s+coming)\\s+)?${DAY_RE}\\b|today|tonight|tomorrow)`;
export function oneDay(said: string, today: string, after?: string): string | undefined {
  const t = said.trim().toLowerCase();
  const base = after ?? today;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Number.isNaN(Date.parse(t)) ? undefined : t;
  if (/^(?:today|tonight)$/.test(t)) return today;
  if (t === 'tomorrow') return isoOf(dayNo(today) + 1);
  let m = new RegExp(`^(?:(this|next|the\\s+coming)\\s+)?(${DAY_RE})$`).exec(t);
  if (m !== null) {
    const d = dayOf(m[2]!);
    const n = dayNo(base);
    const ahead = (d - weekday(base) + 7) % 7 || (after === undefined ? 7 : 0);
    // "next Friday", said early in the week, is the one of the week after
    const far = m[1] === 'next' && ahead < 5 && weekday(base) !== 0 ? 7 : 0;
    return isoOf(n + ahead + far);
  }
  const y0 = Number(base.slice(0, 4));
  const near = (mo: number, d: number, y: string | undefined): string | undefined => {
    if (y !== undefined) return iso(Number(y), mo, d);
    const a = iso(y0, mo, d);
    return a !== undefined && a >= base ? a : iso(y0 + 1, mo, d);
  };
  m = new RegExp(`^(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\.?(?:,?\\s+(20\\d{2}))?$`).exec(t);
  if (m !== null) return near(MONTHS.indexOf(m[2]!.slice(0, 3)), Number(m[1]), m[3]);
  m = new RegExp(`^(${MONTH_RE})\\.?\\s+(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?$`).exec(t);
  if (m !== null) return near(MONTHS.indexOf(m[1]!.slice(0, 3)), Number(m[2]), m[3]);
  m = /^the\s+(\d{1,2})(?:st|nd|rd|th)$/.exec(t);
  if (m !== null) {
    const mo = Number(base.slice(5, 7)) - 1;
    for (const k of [0, 1, 2]) {
      const a = iso(y0, mo + k, Number(m[1]));
      if (a !== undefined && a >= base) return a;
    }
  }
  return undefined;
}

export interface Span {
  readonly from: string;
  readonly to: string;
  readonly said: string;
  /** Only its beginning was open: "until March". */
  readonly until?: true;
  /** One day, or a few days said by name. */
  readonly days?: readonly number[];
}
/** Which days it is about. The end of a month that is said without a day is its last, but "until March" ends with February. */
export function spanIn(text: string, today: string): Span | undefined {
  const n = dayNo(today);
  const next = monday(n) + 7;
  const find = (re: string): RegExpExecArray | null =>
    new RegExp(`(?:\\b(?:for|in|on|over|during|from|of)\\s+)?(?:the\\s+)?${re}`, 'i').exec(text);
  const span = (from: number | string, to: number | string, m: RegExpExecArray, more: Partial<Span> = {}): Span => ({
    from: typeof from === 'number' ? isoOf(from) : from,
    to: typeof to === 'number' ? isoOf(to) : to,
    said: m[0],
    ...more,
  });
  let m = find(
    `(?:between\\s+|from\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|to|until|till|and|through)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b(?:,?\\s+(20\\d{2}))?`,
  );
  if (m !== null) {
    const y = m[4] ?? '';
    const b = oneDay(`${m[2]} ${m[3]} ${y}`, today);
    const a = b === undefined ? undefined : iso(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(m[1]));
    if (a !== undefined && b !== undefined && a <= b) return span(a, b, m);
  }
  m = find(`(?:between\\s+|from\\s+)?(${DATE_RE})\\s*(?:-|–|to|until|till|and|through|up\\s+to)\\s*(${DATE_RE})`);
  if (m !== null) {
    const a = oneDay(m[1]!, today);
    const b = a === undefined ? undefined : oneDay(m[2]!, today, a);
    // one that has begun already is still the one that is meant
    const end = oneDay(m[2]!, today);
    const begun =
      a === undefined || end === undefined || end >= a
        ? undefined
        : iso(Number(a.slice(0, 4)) - 1, Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10)));
    if (begun !== undefined && end !== undefined && dayNo(end) - dayNo(begun) < 60) return span(begun < today ? today : begun, end, m);
    if (a !== undefined && b !== undefined && a <= b) return span(a, b, m);
  }
  m = find(`week\\s+(?:of|from|beginning|commencing|starting|begins?|starts?)\\s+(?:on\\s+)?(${ONE_RE})`);
  if (m !== null) {
    const a = oneDay(m[1]!, today);
    if (a !== undefined) return span(a, dayNo(a) + 6, m);
  }
  m =
    find(`next\\s+(${NUM_RE})\\s+(day|week|fortnight|month)s?\\b`) ??
    find(`(${NUM_RE})\\s+(day|week|fortnight|month)s?\\b(?=\\s+(?:rota|roster|schedule|plan|starting|from|beginning))`) ??
    find(`(?<=\\bfor\\s+(?:the\\s+)?)(${NUM_RE})\\s+(day|week|fortnight|month)s\\b`);
  if (m !== null) {
    const k = count(m[1]!);
    const u = m[2]!.toLowerCase();
    if (u === 'day') return span(n + 1, n + k, m);
    if (u === 'month') return span(next, dayNo(today) + 30 * k, m);
    return span(next, next + k * (u === 'week' ? 7 : 14) - 1, m);
  }
  m = find(`(this|next|coming)\\s+(week|fortnight|month|quarter|year)\\b(?:['’]s)?`);
  if (m !== null) {
    const [y, mo] = [Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1];
    const now = /this/i.test(m[1]!);
    const u = m[2]!.toLowerCase();
    if (u === 'week') return now ? span(n, next - 1, m) : span(next, next + 6, m);
    if (u === 'fortnight') return span(next, next + 13, m);
    if (u === 'month') return now ? span(today, lastOfMonth(y, mo), m) : span(iso(y, mo + 1, 1)!, lastOfMonth(y, mo + 1), m);
    const q = Math.floor(mo / 3) + (now ? 0 : 1);
    if (u === 'quarter') return span(now ? today : iso(y, q * 3, 1)!, lastOfMonth(y, q * 3 + 2), m);
    return now ? span(today, `${y}-12-31`, m) : span(`${y + 1}-01-01`, `${y + 1}-12-31`, m);
  }
  m = find(
    `(?:up\\s+)?(?:until|till|til|to\\s+the\\s+end\\s+of|through\\s+(?:to\\s+)?)\\s*(?:the\\s+)?(end\\s+of\\s+)?(?:(${ONE_RE})|(${MONTH_RE})\\b|(easter|christmas|summer|new\\s+year))`,
  );
  if (m !== null) {
    const day = m[2] !== undefined ? oneDay(m[2], today) : undefined;
    if (day !== undefined) return span(n + 1, day, m, { until: true });
    if (m[3] !== undefined) {
      const mo = MONTHS.indexOf(m[3].toLowerCase().slice(0, 3));
      const y = Number(today.slice(0, 4)) + (mo <= Number(today.slice(5, 7)) - 1 ? 1 : 0);
      const end = m[1] !== undefined || /through|end\s+of/i.test(m[0]);
      return span(n + 1, end ? lastOfMonth(y, mo) : dayNo(iso(y, mo, 1)!) - 1, m, { until: true });
    }
    const to = feast(m[4]!.toLowerCase(), today);
    if (to !== undefined) return span(n + 1, to, m, { until: true });
  }
  m = find(`(${DATE_RE})`);
  if (m !== null) {
    const a = oneDay(m[1]!, today);
    if (a !== undefined) return span(a, a, m, { days: [weekday(a)] });
  }
  // "in January and February"
  m = find(`(${MONTH_RE})\\s*(?:and|to|-|–|until|through)\\s*(${MONTH_RE})\\b(?!\\s*\\d)`);
  if (m !== null && /[A-Z]/.test(m[1]!)) {
    const at = (w: string) => MONTHS.indexOf(w.toLowerCase().slice(0, 3));
    const now = Number(today.slice(5, 7)) - 1;
    const y = Number(today.slice(0, 4)) + (at(m[1]!) < now ? 1 : 0);
    const first = iso(y, at(m[1]!), 1)!;
    return span(first < today ? today : first, lastOfMonth(y + (at(m[2]!) < at(m[1]!) ? 1 : 0), at(m[2]!)), m);
  }
  m = find(`(${MONTH_RE})\\b(?:\\s+(20\\d{2}))?(?!\\s*\\d)`);
  // "may" and "mar" are words of their own: a month begins with a capital or stands after "in"
  if (m !== null && (/^(?:for|in|during|over|of)\s/i.test(m[0]) || /[A-Z]/.test(m[1]!)) && !/^(?:may|mar|sep|dec|jan)$/.test(m[1]!)) {
    const mo = MONTHS.indexOf(m[1]!.toLowerCase().slice(0, 3));
    const now = Number(today.slice(5, 7)) - 1;
    const y = m[2] !== undefined ? Number(m[2]) : Number(today.slice(0, 4)) + (mo < now ? 1 : 0);
    const first = iso(y, mo, 1)!;
    return span(first < today ? today : first, lastOfMonth(y, mo), m);
  }
  // "weekend rota for the next six weeks" is about the weeks, and its days are the weekends
  m = find(`(?:(this|next)\\s+)?(?:coming\\s+)?weekend\\b(?!s)`);
  if (m !== null && !/\b(?:at|every|each)\s+(?:the\s+)?weekend/i.test(text)) {
    const sat = monday(n) + 5 + (m[1]?.toLowerCase() === 'next' && weekday(today) !== 0 ? 7 : 0);
    const from = sat < n ? sat + 7 : sat;
    return span(from, from + 1, m, { days: [6, 0] });
  }
  m = find('(today|tonight|tomorrow)\\b');
  if (m !== null) {
    const a = oneDay(m[1]!, today)!;
    return span(a, a, m, { days: [weekday(a)] });
  }
  return undefined;
}
/** Days that are not the same every year. */
function feast(w: string, today: string): string | undefined {
  const y = Number(today.slice(0, 4));
  const soon = (f: (y: number) => string) => (f(y) > today ? f(y) : f(y + 1));
  if (w === 'christmas') return soon((k) => `${k}-12-24`);
  if (/^new/.test(w)) return soon((k) => `${k}-12-31`);
  if (w === 'summer') return soon((k) => `${k}-05-31`);
  return soon((k) => {
    const [a, b, c] = [k % 19, Math.floor(k / 100), k % 100];
    const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
    const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
    const q = Math.floor((a + 11 * h + 22 * l) / 451);
    return isoOf(dayNo(iso(k, Math.floor((h + l - 7 * q + 114) / 31) - 1, ((h + l - 7 * q + 114) % 31) + 1)!) - 2);
  });
}

export interface Weekdays {
  readonly days: readonly number[];
  readonly said: string;
}
const range = (a: number, b: number): number[] => {
  const out = [a];
  for (let d = a; d !== b;) out.push((d = (d + 1) % 7));
  return out;
};
/** "Monday to Friday", "weekdays", "Tuesdays and Thursdays", "every day". */
export function weekdaysIn(text: string): Weekdays | undefined {
  const lead = '(?:\\b(?:on|every|each|from|for|over|all|at|open|only|just|and)\\s+)*(?:the\\s+)?';
  let m = new RegExp(`${lead}\\b(${DAY_RE})\\s*(?:-|–|to|until|till|through)\\s*(${DAY_RE})\\b(?:\\s+inclusive)?`, 'i').exec(text);
  if (m !== null) return { days: range(dayOf(m[1]!), dayOf(m[2]!)), said: m[0] };
  m = new RegExp(`${lead}\\b(week\\s?days?|working\\s+days?|business\\s+days?)\\b`, 'i').exec(text);
  if (m !== null) return { days: [1, 2, 3, 4, 5], said: m[0] };
  m = new RegExp(`${lead}\\b(week-?ends?)\\b`, 'i').exec(text);
  if (m !== null) return { days: [6, 0], said: m[0] };
  m = new RegExp(`${lead}\\b${DAY_RE}\\b(?:\\s*(?:,|and|&|or|\\+|/)+\\s*(?:on\\s+)?${DAY_RE}\\b)*`, 'i').exec(text);
  if (m !== null) {
    const ds = [...m[0].matchAll(new RegExp(`\\b${DAY_RE}\\b`, 'gi'))].map((x) => dayOf(x[0]));
    return { days: [...new Set(ds)], said: m[0] };
  }
  m = /\b(?:every|each|per)\s+(?:single\s+)?day\b|\b(?:daily|seven\s+days(?:\s+a\s+week)?|7\s+days(?:\s+a\s+week)?|all\s+week)\b/i.exec(
    text,
  );
  if (m !== null) return { days: [1, 2, 3, 4, 5, 6, 0], said: m[0] };
  return undefined;
}

export interface Hours {
  readonly from: number;
  readonly to: number;
  readonly said: string;
}
const CLOCK = "(\\d{1,2})(?:[:.h](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.|o'?clock)?|(noon|midday|midnight)";
function clock(h: string | undefined, m: string | undefined, ap: string | undefined, word: string | undefined): number | undefined {
  if (word !== undefined) return /midnight/i.test(word) ? 1440 : 720;
  const [x, y] = [Number(h), Number(m ?? 0)];
  if (!(x <= 24 && y < 60)) return undefined;
  if (ap !== undefined && /^p/i.test(ap) && x < 12) return (x + 12) * 60 + y;
  if (ap !== undefined && /^a/i.test(ap) && x === 12) return y;
  return x * 60 + y;
}
/** "9 to 5", "9am-5pm", "07:00–15:00", "between 10 and 4": every one of them, in the order they are said. */
export function hoursIn(text: string, sure = false): readonly Hours[] {
  const re = new RegExp(
    `(?:\\b(?:from|between|open)\\s+)?(?<![\\d/.-])(?:${CLOCK})\\s*(?:-|–|to|until|till|til|and)\\s*(?:${CLOCK})(?![\\d/]|(?:st|nd|rd|th)\\b|\\s*(?:of\\s+)?${MONTH_RE}\\b)`,
    'gi',
  );
  const COUNTED =
    /^\s*(?:people|persons|staff|shifts?|per|on|each|of|minutes?|days?|weeks?|guests?|groups?|teams?|tables?|times?|hours?|in\s+the|for\s+the)\b/i;
  const out: Hours[] = [];
  for (const m of text.matchAll(re)) {
    const plain =
      m[2] === undefined && m[3] === undefined && m[4] === undefined && m[6] === undefined && m[7] === undefined && m[8] === undefined;
    // "2 and 3" are no hours; "9 to 5" and "between 9 and 5" are
    if (plain && /\sand\s/i.test(m[0]) && !/between/i.test(m[0])) continue;
    // "2 to 3 on Saturday" are people, unless it is plain that hours are meant
    if (plain && !sure && !/\b(?:from|between|open)\b/i.test(m[0]) && COUNTED.test(text.slice(m.index + m[0].length))) continue;
    let a = clock(m[1], m[2], m[3], m[4]);
    let b = clock(m[5], m[6], m[7], m[8]);
    if (a === undefined || b === undefined) continue;
    // "1 to 5" is after noon; "9 to 5" ends after noon; "2-4pm" is all after noon
    if (m[3] === undefined && m[7] !== undefined && /^p/i.test(m[7]) && a < 720 && a + 720 < b) a += 720;
    if (m[3] === undefined && m[7] === undefined && a < 7 * 60 && a > 0 && m[2]?.length !== 2) a += 720;
    if (m[7] === undefined && b <= a && b <= 720) b += 720;
    if (b === a) continue;
    out.push({ from: a % 1440, to: b > 1440 ? b - 1440 : b, said: m[0] });
  }
  return out;
}
const pad = (n: number): string => String(n).padStart(2, '0');
export const timeWords = (m: number): string => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;
export const dayWords = (day: string): string =>
  `${DAY_SHORT[weekday(day)]!} ${Number(day.slice(8, 10))} ${MONTH_SHORT[Number(day.slice(5, 7)) - 1]!}`;
export const longDay = (day: string): string =>
  `${DAY_NAMES[weekday(day)]!} ${Number(day.slice(8, 10))} ${MONTH_SHORT[Number(day.slice(5, 7)) - 1]!}`;
/** Days in the order of a week that begins on Monday: "Mon–Fri", "Sat and Sun", "Tue, Thu and Sat". */
export function daysWords(days: readonly number[], long = false): string {
  const names = long ? DAY_NAMES : DAY_SHORT;
  const s = [...new Set(days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (s.length === 7) return 'every day';
  const run = s.length > 2 && s.every((d, i) => i === 0 || (d + 6) % 7 === ((s[i - 1]! + 6) % 7) + 1);
  if (run) return `${names[s[0]!]!}–${names[s.at(-1)!]!}`;
  const w = s.map((d) => names[d]!);
  return w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)!}`;
}
