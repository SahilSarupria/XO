/** ADR 0168 — "every evening before 10 pm", "Mon–Fri", "1st of every month", "after each guest": when a routine comes round. */
import type { When } from './model.js';

const DAY = 86_400_000;
export const dayNo = (iso: string): number => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY);
export const isoOf = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10);
/** Monday 1 to Sunday 7. */
export const weekday = (iso: string): number => ((new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
export const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7] as const;
const WD = String.raw`(mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?|sat(?:urdays?)?|sun(?:days?)?)`;
const NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const dayName = (n: number): string => NAMES[n - 1]!;
const wdOf = (s: string): number => 1 + ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(s.slice(0, 3).toLowerCase());
const NUMBER: Readonly<Record<string, number>> = {
  other: 2,
  second: 2,
  two: 2,
  three: 3,
  third: 3,
  four: 4,
  fourth: 4,
  five: 5,
  six: 6,
  twelve: 12,
};

const timesOf = (t: string): RegExpExecArray[] =>
  [
    /\b(?:(?:not later than|no later than|before|by|until|till|at|around|from)\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|o'?clock|h\b|uhr)(?![\p{L}\d])/iu,
    /\b(?:(?:not later than|no later than|before|by|until|till|at|around|from)\s+)?([01]?\d|2[0-3])[:.]([0-5]\d)\b(?!\s*[%€£$°]|[.:]\d|\s*(?:bar|kg|l|ml|m|cm)\b)/i,
    /\b(?:not later than|no later than|before|by|until|till|at)\s+(\d{1,2})\b(?!\s*(?:[°%€£$:.,/-]?\d|[°%€£$:/-]|(?:deg|bar|kg|cm|mm|km|per|min|mins|minutes|hours|days|weeks|people|and|to|or)\b))/iu,
  ]
    .map((r) => r.exec(t))
    .filter((x) => x !== null)
    .sort((x, y) => x.index - y.index);
const SEVERAL =
  /(?:\bat\s+)?(?:\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?\s*(?:,|and|&|\+|\/)\s*(?:at\s+)?){1,5}\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)?\b/i;
/** "at 9:00, 13:00 and 17:00", "7am and 3pm": more than one time a day. */
export function timesIn(text: string): readonly string[] {
  const m = SEVERAL.exec(text);
  if (m === null || !/[:.]\d{2}|\d\s*[ap]m\b/i.test(m[0])) return [];
  const l = m[0]
    .replace(/^at\s+/i, '')
    .split(/\s*(?:,|and|&|\+|\/)\s*(?:at\s+)?/i)
    .flatMap((x) => {
      const y = timeIn(/[:.]|[ap]m/i.test(x) ? x : `at ${x}`);
      return y === undefined ? [] : [y.by];
    });
  return l.length >= 2 && new Set(l).size === l.length ? [...l].sort() : [];
}
/** A time of day the thing is to be done by: "before 10 pm", "at 5", "by 6:30 AM". */
export function timeIn(text: string): { readonly by: string; readonly said: string; readonly at: number } | undefined {
  const t = text.replace(/\bnoon\b/gi, '12:00').replace(/\bmidnight\b/gi, '23:59');
  // the first one that is said: "every morning at 7 …, children counted by 8:30"
  const m = timesOf(t)[0];
  if (m === undefined) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  const half = m[3]?.toLowerCase() ?? '';
  if (/^p/.test(half) && h < 12) h += 12;
  if (/^a/.test(half) && h === 12) h = 0;
  // "every day at 5": in the evening, where an hour of the night would be odd
  if (half === '' && m[2] === undefined && h >= 1 && h <= 5 && !/\bmorning\b/i.test(text)) h += 12;
  if (h > 23 || min > 59) return undefined;
  return { by: `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`, said: m[0], at: m.index };
}
const uniq = (l: readonly number[]): number[] => [...new Set(l)].sort((a, b) => a - b);
const range = (a: number, b: number): number[] => {
  const out: number[] = [];
  for (let d = a; ; d = (d % 7) + 1) {
    out.push(d);
    if (d === b || out.length > 7) return uniq(out);
  }
};
/** Days of the week that are named in it. */
export function daysIn(text: string): { readonly days: readonly number[]; readonly said: string } | undefined {
  const r = new RegExp(String.raw`\b${WD}\b\.?\s*(?:-|–|—|to|through|until|till)\s*\b${WD}\b`, 'i').exec(text);
  if (r !== null) return { days: range(wdOf(r[1]!), wdOf(r[2]!)), said: r[0] };
  const all = [...text.matchAll(new RegExp(String.raw`\b${WD}\b\.?`, 'gi'))].filter(
    (m) => !/^(?:sat|sun|wed|fri|mon)$/.test(m[0]) || /[&,/]|\band\b|\bevery\b|\bon\b/i.test(text),
  );
  if (all.length === 0) return undefined;
  const [first, last] = [all[0]!, all.at(-1)!];
  return { days: uniq(all.map((m) => wdOf(m[1]!))), said: text.slice(first.index, last.index + last[0].length) };
}
/** Words for the one it is done for: "for every new colleague", "when a customer brings something". */
const EACH: readonly RegExp[] = [
  /\b(?:for|with)\s+(?:every|each)\s+(?:single\s+)?(new\s+[\p{L}-]+(?:\s+(?:member|starter|joiner|employee|colleague|hire|client|customer|tenant|student|volunteer|patient))?)\b/iu,
  /\b(?:for\s+)?(?:every|each|any)\s+(new\s+(?!year\b|month\b|week\b|day\b)[\p{L}-]+(?:\s+(?:member|starter|joiner|employee|colleague|hire|client|customer|tenant|student|volunteer|patient))?)\b/iu,
  /\b(?:after|before|for|on|with|at|during|per)\s+(?:every|each)\s+(?:single\s+)?(?!day\b|morning\b|evening\b|night\b|week\b|month\b|year\b|quarter\b|hour\b|time\b|other\b|one\b|step\b|\d)([\p{L}-]+(?:\s+(?!and\b|or\b|we\b|i\b|the\b|you\b|with\b|at\b|by\b|in\b|on\b|of\b|to\b|for\b|is\b|has\b)[\p{L}-]+(?=\s*(?:[:,.;]|$)))?)/iu,
  /\bwhen(?:ever)?\s+(?:a|an|some|the)\s+(new\s+[\p{L}-]+|customer|client|guest|visitor|patient|delivery|order|parcel|tenant|student|member|supplier|call|complaint|booking|vehicle|car|machine|child|animal|event|project)\b/iu,
  /\b(?:routine|checklist|steps|process|list|procedure|sop)\s+for\s+(new\s+[\p{L}-]+s)\b/iu,
  /^(?:onboard(?:ing)?|welcom(?:e|ing)|taking on|setting up)\s+(?:of\s+)?(?:a|an|our|each|every)?\s*(new\s+[\p{L}-]+)/iu,
  /\bper\s+(?!day\b|week\b|month\b|year\b|hour\b|minute\b|person\b|cent\b|shift\b)([\p{L}-]+)/iu,
  /\bwhen(?:ever)?\s+we\s+(?:\p{L}+\s+){1,3}(?:for|to|at)\s+(?:a|an)\s+([\p{L}-]+)/iu,
  /\b(?:before|after)\s+(?:a|an)\s+((?:(?!week\b|month\b|while\b|day\b|year\b|few\b)[\p{L}-]+\s+)??[\p{L}-]+)(?=\s+(?:with|for|of|in|at|we|i|the)\b|\s*[:,.]|\s*$)/iu,
];
const one = (s: string): string =>
  s
    .toLowerCase()
    .replace(/^(new\s+)?people$/, '$1person')
    .replace(/([^s])ies$/, '$1y')
    .replace(/(?<=[^su])s$/, '');

export interface Timed {
  readonly when?: When;
  readonly said: string;
  /** How often is said, and on which days is not. */
  readonly often?: string;
}
export function whenIn(text: string): Timed | undefined {
  const t = text.normalize('NFKC').replace(/[’‘]/g, "'");
  const time = timeIn(t);
  const more = timesIn(t);
  const by = time !== undefined ? { by: time.by } : {};
  const day = more.length >= 2 ? { times: more } : by;
  const got = (when: When, said: string): Timed => ({ when, said });
  let m: RegExpExecArray | null;
  // every two weeks, every 3 months, every other Friday
  m = new RegExp(
    String.raw`\b(?:every|each|once every)\s+(\d{1,2}|other|second|two|three|third|four|fourth|six|twelve)\s*(?:-\s*)?(days?|weeks?|months?|years?|${WD.slice(1, -1)})\b|\b(biweekly|fortnightly|every fortnight|bimonthly|quarterly|every quarter|(?:once a|every|half[- ]?)\s?-?year(?:ly)?|yearly|annually|annual|twice a year)\b`,
    'i',
  ).exec(t);
  if (m !== null) {
    const w = (m[3] ?? '').toLowerCase();
    const unit = (m[2] ?? '').toLowerCase();
    const n = w !== '' ? 0 : (NUMBER[m[1]!.toLowerCase()] ?? Number(m[1]));
    if (w !== '') {
      if (/fortnight|biweekly/.test(w)) return got({ kind: 'days', days: [1], every: 2, ...by }, m[0]);
      const every = /quarter/.test(w) ? 3 : /bimonth/.test(w) ? 2 : /half|twice/.test(w) ? 6 : 12;
      return got({ kind: 'month', on: 1, every, ...by }, m[0]);
    }
    if (/^week/.test(unit)) return got({ kind: 'days', days: daysIn(t)?.days ?? [1], every: n, ...by }, m[0]);
    if (/^month/.test(unit)) return got({ kind: 'month', on: 1, every: n, ...by }, m[0]);
    if (/^year/.test(unit)) return got({ kind: 'month', on: 1, every: Math.min(12 * n, 24), ...by }, m[0]);
    if (/^day/.test(unit)) return n === 7 ? got({ kind: 'days', days: [1], ...by }, m[0]) : { said: m[0], often: m[0] };
    return got({ kind: 'days', days: [wdOf(unit)], every: n, ...by }, m[0]);
  }
  m = /\b(twice|two times|three times|3 times|2 times|(?:2|3)x|four times)\s+(?:(?:a|per)\s+)?(day|week|month|dai)(?:ly)?\b/i.exec(t);
  if (m !== null) {
    const often = m[0].toLowerCase();
    if (!/^da/i.test(m[2]!)) return { said: m[0], often };
    return { when: { kind: 'days', days: [...EVERY_DAY], ...day }, said: m[0], ...(more.length >= 2 ? {} : { often }) };
  }
  // "the first Monday of the month"
  m = new RegExp(
    String.raw`\b(?:every\s+)?(?:the\s+)?(first|1st|second|2nd|third|3rd|fourth|4th|last)\s+${WD}\s+(?:of|in)\s+(?:the|each|every)\s+(month|quarter|year)\b`,
    'i',
  ).exec(t);
  if (m !== null) {
    const place: Readonly<Record<string, number>> = { first: 1, '1st': 1, second: 2, '2nd': 2, third: 3, '3rd': 3, fourth: 4, '4th': 4 };
    const every = /quarter/i.test(m[3]!) ? 3 : /year/i.test(m[3]!) ? 12 : 1;
    return got({ kind: 'month', on: place[m[1]!.toLowerCase()] ?? 'last', wd: wdOf(m[2]!), ...(every > 1 ? { every } : {}), ...by }, m[0]);
  }
  // of the month
  m =
    /\b(?:the\s+)?(last|first|1st)\s+(?:working\s+|business\s+)?day\s+of\s+(?:the|each|every)\s+month\b|\b(?:at\s+)?(?:the\s+)?(end|start|beginning)\s+of\s+(?:the|each|every)\s+month\b|\bmonth[- ]end\b/i.exec(
      t,
    );
  if (m !== null)
    return got({ kind: 'month', on: /^(?:first|1st)$/i.test(m[1] ?? '') || /start|beginning/i.test(m[2] ?? '') ? 1 : 'last', ...by }, m[0]);
  m = /\b(?:on\s+)?(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:day\s+)?of\s+(?:the|each|every)\s+month\b/i.exec(t);
  if (m !== null && Number(m[1]) >= 1 && Number(m[1]) <= 31) return got({ kind: 'month', on: Number(m[1]), ...by }, m[0]);
  for (const r of EACH) {
    m = r.exec(t);
    if (m !== null) {
      const of = one(m[1]!);
      if (/^(?:shift|class|lesson|day)$/.test(of) && /shift/.test(of) === false) continue;
      return got({ kind: 'each', of }, m[0]);
    }
  }
  if (/\b(?:end of|every|each|per)\s+(?:the\s+)?(?:every\s+)?shift\b/i.test(t))
    return got({ kind: 'each', of: 'shift' }, /\b(?:end of|every|each|per)\s+(?:the\s+)?(?:every\s+)?shift\b/i.exec(t)![0]);
  // days of the week
  const plain = /\b(?:every|each|on|daily|weekly|days?|(?:mon|tues|wednes|thurs|fri|satur|sun)days)\b|[-–&(]|\bto\b/i.test(t);
  const wd = daysIn(t);
  const except = /\b(?:except|but not|not on|closed on|apart from|excluding)\s+(?:on\s+)?(.{3,30})$/i.exec(t);
  if (except !== null && /\b(?:every ?day|daily|each day|days)\b/i.test(t)) {
    const off = /weekend/i.test(except[1]!) ? [6, 7] : (daysIn(except[1]!)?.days ?? []);
    if (off.length > 0) return got({ kind: 'days', days: EVERY_DAY.filter((d) => !off.includes(d)), ...by }, t.trim());
  }
  if (wd !== undefined && plain && !/\b(?:first|last|1st|2nd|second|third)\s+\w+day of\b/i.test(t)) {
    const ends = /\bweekends?\b/i.test(t) ? [6, 7] : [];
    const said = new RegExp(
      String.raw`(?:\b(?:on\s+)?(?:every|each|on)\s+)?${wd.said.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\s+(?:morning|afternoon|evening|night)s?\b)?`,
      'i',
    ).exec(t);
    return got({ kind: 'days', days: uniq([...wd.days, ...ends]), ...day }, said?.[0] ?? wd.said);
  }
  m = /\b(?:every|each)\s+(?:operating|opening|open|trading)\s+day\b/i.exec(t);
  if (m !== null) return got({ kind: 'days', days: [...EVERY_DAY], ...day }, m[0]);
  m = /\b(?:every|each|on)?\s*(?:weekdays?|working days?|business days?|work ?days?)\b/i.exec(t);
  if (m !== null && !/\bwithin\b|\b\d+\s+(?:working|business)\b/i.test(t))
    return got({ kind: 'days', days: [1, 2, 3, 4, 5], ...day }, m[0].trim());
  m = /\b(?:every|each|on)\s+weekends?\b/i.exec(t);
  if (m !== null) return got({ kind: 'days', days: [6, 7], ...by }, m[0]);
  m =
    /\b(?:every(?:\s+single)?|each)\s+(day|morning|evening|night|noon|afternoon)\b|\beveryday\b|\bdaily\b|\b(?:in the|at the end of the)\s+(?:day|morning|evening)\b(?=\s*[:,]|\s*$)|\bnightly\b/i.exec(
      t,
    );
  if (m !== null) return got({ kind: 'days', days: [...EVERY_DAY], ...day }, m[0]);
  m = /\b(?:every|each|once a|once per)\s+week\b|\bweekly\b/i.exec(t);
  if (m !== null) return { when: { kind: 'days', days: [1], ...by }, said: m[0], often: 'once a week' };
  m = /\b(?:every|each|once a|once per)\s+month\b|\bmonthly\b/i.exec(t);
  if (m !== null) return got({ kind: 'month', on: 1, ...by }, m[0]);
  // "Take readings at 9:00, 13:00 and 17:00"
  if (more.length >= 2) return got({ kind: 'days', days: [...EVERY_DAY], times: more }, SEVERAL.exec(t)?.[0] ?? t);
  return undefined;
}

// ---- when it is due ----------------------------------------------------------------------------------------------------------------------------

const lastWorking = (y: number, mo: number): number => {
  let n = Math.floor(Date.UTC(y, mo + 1, 0) / DAY);
  while (weekday(isoOf(n)) > 5) n--;
  return n;
};
/** Whether it comes round on that day. What is done for each new one, or whenever, is due on none. */
export function isDue(w: When, day: string): boolean {
  if (w.kind === 'days') {
    if (!w.days.includes(weekday(day))) return false;
    if (w.every === undefined || w.every <= 1) return true;
    const from = dayNo(w.from ?? day);
    const monday = (n: number): number => n - (weekday(isoOf(n)) - 1);
    return ((monday(dayNo(day)) - monday(from)) / 7) % w.every === 0;
  }
  if (w.kind === 'month') {
    const [y, mo] = [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1];
    if (w.every !== undefined && w.every > 1) {
      const from = w.from ?? day;
      const months = (y - Number(from.slice(0, 4))) * 12 + mo - (Number(from.slice(5, 7)) - 1);
      if (((months % w.every) + w.every) % w.every !== 0) return false;
    }
    const n = dayNo(day);
    if (w.wd !== undefined) {
      if (weekday(day) !== w.wd) return false;
      const d = Number(day.slice(8, 10));
      return w.on === 'last' ? new Date(Date.UTC(y, mo, d + 7)).getUTCMonth() !== mo : Math.ceil(d / 7) === w.on;
    }
    if (w.on === 'last') return n === lastWorking(y, mo);
    const end = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
    return Number(day.slice(8, 10)) === Math.min(w.on, end);
  }
  return false;
}
export function dueBetween(w: When, from: string, to: string): string[] {
  const out: string[] = [];
  for (let n = dayNo(from); n <= dayNo(to) && out.length < 800; n++) if (isDue(w, isoOf(n))) out.push(isoOf(n));
  return out;
}
export const nextDue = (w: When, after: string, inside = 800): string | undefined => {
  for (let n = dayNo(after) + 1; n <= dayNo(after) + inside; n++) if (isDue(w, isoOf(n))) return isoOf(n);
  return undefined;
};
const list = (l: readonly string[]): string => (l.length < 2 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l.at(-1)!}`);
export const clock = (by: string): string => by.replace(/^0/, '');
/** "Every day by 22:00", "Mondays", "On the last working day of a month", "For each new colleague". */
export function whenWords(w: When): string {
  const by =
    'times' in w && w.times !== undefined ? ` at ${list(w.times.map(clock))}` : 'by' in w && w.by !== undefined ? ` by ${clock(w.by)}` : '';
  if (w.kind === 'each') return `For each ${w.of}`;
  if (w.kind === 'any') return 'Whenever it is needed';
  if (w.kind === 'month') {
    const day =
      w.wd !== undefined
        ? `the ${w.on === 'last' ? 'last' : (['first', 'second', 'third', 'fourth'][w.on - 1] ?? 'first')} ${dayName(w.wd)}`
        : w.on === 'last'
          ? 'the last working day'
          : `the ${nth(w.on)}`;
    return w.every === undefined || w.every === 1
      ? `On ${day} of a month${by}`
      : w.every === 12 && w.wd === undefined
        ? `Once a year${by}`
        : `Every ${w.every} months, on ${day}${by}`;
  }
  const d = w.days;
  const every = w.every !== undefined && w.every > 1 ? `Every ${w.every === 2 ? 'other' : nth(w.every)} week, ` : '';
  const what =
    d.length === 7
      ? 'Every day'
      : d.join() === '1,2,3,4,5'
        ? 'Monday to Friday'
        : d.join() === '6,7'
          ? 'Weekends'
          : d.length === 6
            ? `Every day but ${dayName(EVERY_DAY.find((x) => !d.includes(x))!)}`
            : list(d.map((x) => `${dayName(x)}s`));
  return `${every !== '' ? `${every}${list(d.map(dayName))}` : what}${by}`;
}
const nth = (n: number): string => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
