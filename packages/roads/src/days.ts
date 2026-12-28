/** ADR 0153 — days, stretches of days and lengths of time the way plans write them: "5–9 Jan", "w/c 12 Jan", "Weeks 2-3", "8 weeks before", "~3 days". */
import { count, DAY_RE } from '@xo/placing';
import { dayNo, isoOf, weekday } from './model.js';

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
export const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const NTH = '(?:st|nd|rd|th)?';
const WEEKDAY = `(?:${DAY_RE}\\.?,?\\s+)?`;
/** One day with its month. */
export const DAY = `(?:${WEEKDAY}(?:20\\d{2}-\\d{2}-\\d{2}|(?:the\\s+)?\\d{1,2}${NTH}(?:\\s+of)?[\\s-]+${MONTH}(?![a-z])(?:,?[\\s-]+20\\d{2})?|${MONTH}(?![a-z])\\s+(?:the\\s+)?\\d{1,2}${NTH}(?!\\d|:\\d)(?:,?\\s+20\\d{2})?|\\d{1,2}/\\d{1,2}(?:/(?:20)?\\d{2})?(?![\\d/%])|\\d{1,2}\\.\\d{1,2}\\.(?:(?:20)?\\d{2})?(?![\\d%])))`;
const DASH = '\\s*(?:-|–|—|to|until|till|through|→|->)\\s*';
const NUM =
  '(?:\\d+(?:[.,]\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half\\s+an?|a\\s+few|a\\s+couple\\s+of)';

export interface DayRules {
  readonly today: string;
  /** 5/1 is 1 May where the month is written first. */
  readonly monthFirst?: boolean;
  /** Where "week 1" begins. */
  readonly first?: string;
  /** What "8 weeks before" counts back from. */
  readonly goal?: string;
}
const iso = (y: number, m: number, d: number): string | undefined => {
  const t = new Date(Date.UTC(y, m, d));
  return t.getUTCMonth() === m && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined;
};
/** The one of that name nearest to now, looking further ahead than back: a plan may have begun some months ago. */
const near = (m: number, d: number, today: string, y?: string): string | undefined => {
  if (y !== undefined) return iso(Number(y.length === 2 ? `20${y}` : y), m, d);
  const n = dayNo(today);
  const y0 = Number(today.slice(0, 4));
  return [y0 - 1, y0, y0 + 1]
    .flatMap((k) => iso(k, m, d) ?? [])
    .filter((x) => dayNo(x) >= n - 110)
    .sort()[0];
};
const month = (s: string): number => MONTHS.indexOf(s.toLowerCase().slice(0, 3));
export function oneDate(said: string, c: DayRules): string | undefined {
  const t = said
    .trim()
    .toLowerCase()
    .replace(new RegExp(`^${DAY_RE}\\.?,?\\s+(?=\\S)`, 'i'), '');
  let m = /^(20\d{2})-(\d{2})-(\d{2})$/.exec(t);
  if (m !== null) return iso(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = new RegExp(`^(?:the\\s+)?(\\d{1,2})${NTH}(?:\\s+of)?[\\s-]+(${MONTH})(?:,?[\\s-]+(20\\d{2}))?$`).exec(t);
  if (m !== null) return near(month(m[2]!), Number(m[1]), c.today, m[3]);
  m = new RegExp(`^(${MONTH})\\s+(?:the\\s+)?(\\d{1,2})${NTH}(?:,?\\s+(20\\d{2}))?$`).exec(t);
  if (m !== null) return near(month(m[1]!), Number(m[2]), c.today, m[3]);
  m = /^(\d{1,2})[/.](\d{1,2})(?:[/.]((?:20)?\d{2})?)?$/.exec(t);
  if (m !== null) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    const first = b > 12 ? true : a > 12 ? false : c.monthFirst === true;
    return first ? near(a - 1, b, c.today, m[3]) : near(b - 1, a, c.today, m[3]);
  }
  if (t === 'today') return c.today;
  if (t === 'tomorrow') return isoOf(dayNo(c.today) + 1);
  m = new RegExp(`^(?:(this|next)\\s+)?(${DAY_RE})$`, 'i').exec(said.trim());
  if (m !== null) {
    const d = 'sun mon tue wed thu fri sat'.split(' ').indexOf(m[2]!.toLowerCase().slice(0, 3));
    const ahead = (d - weekday(c.today) + 7) % 7 || 7;
    return isoOf(dayNo(c.today) + ahead + (m[1]?.toLowerCase() === 'next' && ahead < 5 && weekday(c.today) !== 0 ? 7 : 0));
  }
  return undefined;
}
const monday = (d: string): string => isoOf(dayNo(d) - ((weekday(d) + 6) % 7));

export interface Stretch {
  readonly from?: string;
  readonly to?: string;
  /** The words it was read from. */
  readonly said: string;
  readonly at: number;
  /** Counted from a week that nobody has put on the calendar. */
  readonly counted?: true;
  /** Counted from something, so that a day that is written beside it is worth more. */
  readonly rough?: true;
}
/** The first stretch of days said here. */
export function stretchIn(text: string, c: DayRules): Stretch | undefined {
  const hit = (re: string, f: (m: RegExpExecArray) => Omit<Stretch, 'said' | 'at'> | undefined): Stretch | undefined => {
    const m = new RegExp(`(?<![\\p{L}\\p{N}])(?:${re})(?![\\p{L}\\p{N}])`, 'iu').exec(text);
    const x = m === null ? undefined : f(m);
    return m === null || x === undefined ? undefined : { ...x, said: m[0], at: m.index };
  };
  const all: (Stretch | undefined)[] = [];
  // 5–9 Jan, 5th to 9th of January 2027
  all.push(
    hit(
      `(?:from\\s+|between\\s+)?${WEEKDAY}(\\d{1,2})${NTH}(?:${DASH}|\\s+and\\s+)${WEEKDAY}(\\d{1,2})${NTH}\\s+(?:of\\s+)?(${MONTH})(?:,?\\s+(20\\d{2}))?`,
      (m) => {
        const to = oneDate(`${m[2]} ${m[3]!.replace('.', '')}${m[4] !== undefined ? ` ${m[4]}` : ''}`, c);
        const from = to === undefined ? undefined : iso(Number(to.slice(0, 4)), Number(to.slice(5, 7)) - 1, Number(m[1]));
        return from !== undefined && from <= to! ? { from, to: to! } : undefined;
      },
    ),
  );
  // Jan 5–9, 2027
  all.push(
    hit(
      `(?:from\\s+|between\\s+)?${WEEKDAY}(${MONTH})\\s+(\\d{1,2})${NTH}(?:${DASH}|\\s+and\\s+)${WEEKDAY}(\\d{1,2})${NTH}(?!\\s*${MONTH})(?:,?\\s+(20\\d{2}))?`,
      (m) => {
        const from = oneDate(`${m[1]!.replace('.', '')} ${m[2]}${m[4] !== undefined ? ` ${m[4]}` : ''}`, c);
        const to = from === undefined ? undefined : iso(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, Number(m[3]));
        return to !== undefined && from! <= to ? { from: from!, to } : undefined;
      },
    ),
  );
  all.push(
    hit(
      `(?:from\\s+|between\\s+|starts?:?\\s+|starting\\s+)?(${DAY})(?:${DASH}|\\s+and\\s+|\\s*,\\s*(?:ends?|due|finish(?:es)?):?\\s+)(${DAY})`,
      (m) => {
        const to = oneDate(m[2]!.replace(/\.(?=\s|$)/g, ''), c);
        let from = oneDate(m[1]!.replace(/\.(?=\s|$)/g, ''), c);
        // the year may only be said at the end
        if (from !== undefined && to !== undefined && /20\d{2}/.test(m[2]!) && !/20\d{2}/.test(m[1]!))
          from = [Number(to.slice(0, 4)), Number(to.slice(0, 4)) - 1]
            .flatMap((y) => iso(y, Number(from!.slice(5, 7)) - 1, Number(from!.slice(8, 10))) ?? [])
            .find((x) => x <= to);
        return from !== undefined && to !== undefined && from <= to ? { from, to } : undefined;
      },
    ),
  );
  all.push(
    hit(`(?:w\\/c|w\\.c\\.|week\\s+(?:of|commencing|beginning|starting|from)|wk\\s+of)\\s+(?:the\\s+)?(${DAY})`, (m) => {
      const d = oneDate(m[1]!, c);
      return d === undefined ? undefined : { from: d, to: isoOf(dayNo(monday(d)) + 4) };
    }),
  );
  all.push(
    hit(`(?:w\\/e|week\\s+ending)\\s+(?:the\\s+)?(${DAY})`, (m) => {
      const d = oneDate(m[1]!, c);
      return d === undefined ? undefined : { from: monday(d), to: d };
    }),
  );
  all.push(
    hit(
      `(?:(by|before|until|till|due(?:\\s+(?:on|by))?|no\\s+later\\s+than|deadline:?|ends?:?|finish(?:es)?(?:\\s+by)?:?|complete(?:d)?\\s+by|end\\s+date:?)|(from|starts?(?:\\s+on)?:?|starting(?:\\s+on)?|begins?(?:\\s+on)?|beginning|as\\s+of|start\\s+date:?)|(on))?\\s*(${DAY})`,
      (m) => {
        const d = oneDate(m[4]!.replace(/\.(?=\s|$)/g, ''), c);
        if (d === undefined) return undefined;
        return m[1] !== undefined
          ? { to: /^before/i.test(m[1]) ? isoOf(dayNo(d) - 1) : d }
          : m[2] !== undefined
            ? { from: d }
            : { from: d, to: d };
      },
    ),
  );
  // early January, end of February, by the end of March, mid-May
  all.push(
    hit(
      `(?:(by|before|until|till)\\s+)?(?:the\\s+)?(early|beginning\\s+of|start\\s+of|mid(?:dle)?(?:\\s+of)?|late|end\\s+of)[\\s-]+(${MONTH})(?:\\s+(20\\d{2}))?`,
      (m) => {
        const a = near(month(m[3]!), 1, c.today, m[4]);
        if (a === undefined) return undefined;
        const end = isoOf(dayNo(`${isoOf(dayNo(a) + 35).slice(0, 8)}01`) - 1);
        const w = m[2]!.toLowerCase();
        const [from, to] = /^(?:early|beg|start)/.test(w)
          ? [a, isoOf(dayNo(a) + 9)]
          : /^mid/.test(w)
            ? [isoOf(dayNo(a) + 10), isoOf(dayNo(a) + 19)]
            : [isoOf(dayNo(end) - 9), end];
        return m[1] !== undefined ? { to } : { from, to };
      },
    ),
  );
  if (c.goal !== undefined) {
    const back = (n: string, u: string) => Math.round(count(n.replace(',', '.')) * (/^mo/i.test(u) ? 30 : /^w/i.test(u) ? 7 : 1));
    all.push(
      hit(`(?:T\\s*[-–−]\\s*)(\\d{1,3})\\s*(d(?:ays?)?|w(?:ee)?ks?|w|months?|mo)?`, (m) => ({
        from: isoOf(dayNo(c.goal!) - back(m[1]!, m[2] ?? 'd')),
        ...upTo(m[2] ?? 'd', dayNo(c.goal!) - back(m[1]!, m[2] ?? 'd')),
      })),
      hit(
        `(${NUM})(?:\\s*(?:-|–|to)\\s*(${NUM}))?\\s+(days?|weeks?|months?)\\s+(?:before|out|ahead|prior(?:\\s+to)?|to\\s+go|beforehand|earlier)`,
        (m) => {
          const a = dayNo(c.goal!) - back(m[1]!, m[3]!);
          const b = m[2] === undefined ? a : dayNo(c.goal!) - back(m[2], m[3]!);
          return { rough: true as const, from: isoOf(Math.min(a, b)), ...upTo(m[3]!, Math.max(a, b)) };
        },
      ),
      hit(`(?:the\\s+)?(day|week|month)\\s+(before|after)`, (m) => {
        const k = /^d/i.test(m[1]!) ? 1 : /^w/i.test(m[1]!) ? 7 : 30;
        const d = dayNo(c.goal!);
        return /^b/i.test(m[2]!)
          ? { rough: true as const, from: isoOf(d - k), to: isoOf(d - 1) }
          : { rough: true as const, from: isoOf(d + 1), to: isoOf(d + k) };
      }),
      hit(
        `(?:on\\s+)?(?:the\\s+)?(?:big\\s+|event\\s+|launch\\s+|opening\\s+|moving\\s+|move\\s+|wedding\\s+)?day\\s+(?:itself|of(?:\\s+the\\s+event)?)|(?:event|launch|opening|moving|move|wedding|fair|race|show)\\s+day|on\\s+the\\s+day`,
        () => ({ rough: true as const, from: c.goal!, to: c.goal! }),
      ),
    );
  }
  if (c.first !== undefined) {
    const w1 = dayNo(monday(c.first));
    all.push(
      hit(`(?:weeks?|wks?\\.?|w)\\s*(\\d{1,2})(?:\\s*(?:-|–|—|to|and|&|\\+)\\s*(?:weeks?\\s*|w)?(\\d{1,2}))?`, (m) => {
        const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
        // "week 0" is the one before the first
        return b < a || b > 104
          ? undefined
          : { from: isoOf(w1 + 7 * (a - 1)), to: isoOf(w1 + 7 * (b - 1) + 4), counted: true as const, rough: true as const };
      }),
      hit(`months?\\s*(\\d{1,2})(?:\\s*(?:-|–|—|to|and|&)\\s*(?:months?\\s*)?(\\d{1,2}))?`, (m) => {
        const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
        return b < a || a < 1 || b > 36
          ? undefined
          : { from: isoOf(w1 + 28 * (a - 1)), to: isoOf(w1 + 28 * b - 3), counted: true as const, rough: true as const };
      }),
      hit(`days?\\s*(\\d{1,3})(?:\\s*(?:-|–|—|to|and|&)\\s*(?:days?\\s*)?(\\d{1,3}))?`, (m) => {
        const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
        return b < a || a < 1 || b > 400
          ? undefined
          : { from: isoOf(dayNo(c.first!) + a - 1), to: isoOf(dayNo(c.first!) + b - 1), counted: true as const, rough: true as const };
      }),
    );
  }
  // January–March
  all.push(
    hit(`(?:from\\s+|between\\s+)?(${MONTH})(?:${DASH}|\\s+and\\s+)(${MONTH})(?:\\s+(20\\d{2}))?(?!\\s*\\d)`, (m) => {
      const a = near(month(m[1]!), 1, c.today, m[3]);
      const b = a === undefined ? undefined : near(month(m[2]!), 1, a, m[3]);
      if (a === undefined || b === undefined || b < a || month(m[1]!) < 0 || month(m[2]!) < 0) return undefined;
      return { from: a, to: isoOf(dayNo(`${isoOf(dayNo(b) + 35).slice(0, 8)}01`) - 1) };
    }),
  );
  // a whole month: "January", "in March"
  all.push(
    hit(
      `(?:(by|before|until)\\s+)?(?:in\\s+|during\\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)(?:\\s+(20\\d{2}))?`,
      (m) => {
        if (
          m[1] === undefined &&
          /^(?:march|august|may)$/i.test(m[2]!) &&
          text.trim().toLowerCase() !== m[2]!.toLowerCase() &&
          !/^in\b/i.test(m[0]) &&
          !(text[m.index - 1] === '(' && text[m.index + m[0].length] === ')')
        )
          return undefined;
        const a = near(month(m[2]!), 1, c.today, m[3]);
        if (a === undefined) return undefined;
        if (m[1] !== undefined && !/until/i.test(m[1])) return { to: isoOf(dayNo(a) - 1) };
        return { from: a, to: isoOf(dayNo(`${isoOf(dayNo(a) + 35).slice(0, 8)}01`) - 1) };
      },
    ),
  );
  // the one said first, and of two that begin together the longer
  return all
    .filter((x) => x !== undefined)
    .sort((a, b) => a.at - b.at || b.said.length - a.said.length)
    .reduce<Stretch | undefined>(
      (a, b) => (a === undefined || (b.at < a.at + a.said.length && b.said.length > a.said.length) ? b : a),
      undefined,
    );
}
const upTo = (unit: string, n: number): { to: string } => ({ to: isoOf(/^w/i.test(unit) ? n + 4 : /^m/i.test(unit) ? n + 25 : n) });

export interface Length {
  /** Working days. */
  readonly days: number;
  readonly said: string;
  readonly at: number;
}
const LENGTH = `(?:~|≈|about\\s+|approx(?:\\.|imately)?\\s+|around\\s+|up\\s+to\\s+|est(?:\\.|imated)?:?\\s+|allow\\s+|takes?\\s+|for\\s+|within\\s+|duration:?\\s+)*(${NUM})\\+?(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?[\\s-]*(?:full\\s+|working\\s+|business\\s+|work\\s+|calendar\\s+)?(min(?:ute)?s?|h(?:ou)?rs?|h|days?|d|w(?:ee)?ks?|w|months?|mos?)`;
/** How long something takes, in working days; of a range the longer. A week is as many days as are worked in one. */
export function lengthIn(text: string, week = 5, whole = false): Length | undefined {
  const m = new RegExp(
    whole
      ? `^\\s*(?:${LENGTH})\\.?\\s*(?:of\\s+work|long|total|max(?:imum)?|each|lead[\\s-]?time|turnaround|delivery(?:\\s+time)?|for\\s+\\p{L}+(?:\\s+\\p{L}+)?)?\\s*$`
      : `(?<![\\p{L}\\p{N}/.:-])(?:${LENGTH})(?![\\p{L}\\p{N}])`,
    'iu',
  ).exec(text);
  if (m === null) return undefined;
  const n = (w: string) => (/^half/i.test(w) ? 0.5 : count(w.replace(',', '.')));
  const k = Math.max(n(m[1]!), m[2] === undefined ? 0 : n(m[2]));
  const u = m[3]!.toLowerCase();
  if (!Number.isFinite(k) || k <= 0) return undefined;
  const days = /^mi/.test(u)
    ? 1
    : /^h/.test(u)
      ? Math.ceil(k / 8)
      : /^d/.test(u)
        ? // 14 or 28 days are two or four weeks of the calendar, unless it says working days
          k >= 14 && k % 7 === 0 && !/working|business|work\s/i.test(m[0])
          ? Math.ceil((k / 7) * week)
          : Math.ceil(k)
        : /^w/.test(u)
          ? Math.ceil(k * week)
          : Math.ceil(k * week * 4.3);
  return days > 250 ? undefined : { days: Math.max(1, days), said: m[0], at: m.index };
}
/** "6 weeks before" and "in 3 weeks" are days, not lengths. */
export const isLength = (text: string): boolean => lengthIn(text, 5, true) !== undefined;
