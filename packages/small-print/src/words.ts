/** ADR 0177 — a paper in a few words: what it costs, how it ends, what is to be done by when; and where it is silent, that. */
import { dayNo, weekday } from '@xo/roads';
import type { Money, Point, Print, Topic, Turned } from './model.js';
import { standOf, type Stand } from './stand.js';
import { cap, low } from './text.js';
import { spanWords } from './times.js';
import { calledThem } from './turn.js';

const MON = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const DAYS = 'Sun Mon Tue Wed Thu Fri Sat'.split(' ');
/** "Fri 8 Jan", with the year where it is another one than now or some months off. */
export function dayWords(day: string, today: string): string {
  const far = Math.abs(dayNo(day) - dayNo(today)) > 200;
  return `${far ? '' : `${DAYS[weekday(day)]!} `}${Number(day.slice(8))} ${MON[Number(day.slice(5, 7)) - 1]!}${day.slice(0, 4) !== today.slice(0, 4) || far ? ` ${day.slice(0, 4)}` : ''}`;
}
/** "today", "in 3 days", "in 6 weeks", "5 days ago". */
/** "in 2 years" for 33 months would be a year too early. */
const years = (a: number): string => {
  const y = a / 365.25;
  return y % 1 < 0.17 ? `${Math.floor(y)} years` : `less than ${Math.ceil(y)} years`;
};
export function away(day: string, today: string): string {
  const n = dayNo(day) - dayNo(today);
  const a = Math.abs(n);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  const w = a < 14 ? `${a} days` : a < 60 ? `${Math.floor(a / 7)} weeks` : a < 700 ? `${Math.floor(a / 30.4)} months` : years(a);
  return n > 0 ? `in ${w}` : `${w} ago`;
} // prettier-ignore
export const amountWords = (m: Pick<Money, 'amount' | 'unit'>): string => {
  const n = m.amount % 1 === 0 ? m.amount.toFixed(0) : m.amount.toFixed(2);
  return `${m.unit}${n.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
};
export const moneyWords = (m: Money): string => `${amountWords(m)}${m.per !== undefined ? ` a ${m.per}` : ''}`.replace(/ a (hour|item|order|adult|user|annum|instal)/, ' an $1'); // prettier-ignore
export interface Tile {
  readonly topic: Topic;
  readonly big: string;
  readonly small?: string;
  /** Nothing stands on it in the paper. */
  readonly silent?: true;
  readonly points: readonly string[];
}
const cut = (s: string, n = 64): string => (s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n))} …`);
/** How it can be ended, from the notice it asks for. */
export function outWords(s: Stand, today: string): { big: string; small?: string } | undefined {
  if (s.out !== undefined)
    return {
      big: `Tell them by ${dayWords(s.out.tell, today)}`,
      small: `${s.missed !== undefined ? `The day for this period, ${dayWords(s.missed.tell, today)}, has passed. ` : ''}Then it ends on ${dayWords(s.out.end, today)}.`,
    };
  if (s.missed !== undefined) return { big: `The day has passed: ${dayWords(s.missed.tell, today)}`, small: `It runs until ${dayWords(s.missed.end, today)}.` }; // prettier-ignore
  if (s.any?.first !== undefined)
    return {
      big: `After the first ${spanWords(s.any.first)}, ${spanWords(s.any.span)} ahead`,
      small: 'It does not say which day that is.',
    };
  if (s.any?.from !== undefined) return { big: `Not before ${dayWords(s.any.from, today)}`, small: `Said ${spanWords(s.any.span)} ahead.` };
  if (s.any !== undefined)
    return { big: `Any time, ${spanWords(s.any.span)} ahead`, small: `Said today, it ends on ${dayWords(s.any.ends, today)}.` };
  return undefined;
}
export function tileOf(topic: Topic, p: Print, turned: Turned, today: string): Tile {
  const s = standOf(p, turned, today);
  const ids = p.topics[topic];
  const at = (id: string): Point => p.points.find((x) => x.id === id)!;
  const l = ids.map(at);
  const rest = l.length > 1 ? { small: `and ${l.length - 1} more` } : {};
  const base = { topic, points: ids };
  if (topic === 'cost') {
    // what comes round again comes first; and of "from £2,400 to £2,900" what it is from then on
    const every = [...l, ...p.topics.change.map(at)].flatMap((y) => (y.money ?? []).filter((z) => z.per !== undefined));
    const one = l.find((y) => (y.money?.length ?? 0) > 0);
    const [a, b] = one?.money ?? [];
    const x = every[0] ?? (a !== undefined && b !== undefined && a.unit === b.unit && /\bfrom\b.*\bto\b/i.test(one!.what) ? b : a);
    return x === undefined ? { ...base, big: 'No price found', silent: true } : { ...base, big: moneyWords(x), ...rest };
  }
  if (topic === 'change') {
    const x = l[0];
    if (x === undefined) return { ...base, big: 'Nothing found on it', silent: true };
    const [a, b] = x.money ?? [];
    const to = a?.was !== undefined ? a : b !== undefined && b.unit === a?.unit ? { ...b, was: a.amount } : a;
    if (to !== undefined) return { ...base, big: `${to.was !== undefined ? `${amountWords({ amount: to.was, unit: to.unit })} → ` : ''}${moneyWords(to)}`, ...(x.when?.day !== undefined ? { small: `from ${dayWords(x.when.day, today)}` } : rest) }; // prettier-ignore
    return {
      ...base,
      big: x.kind === 'may' && x.who === 'them' ? 'They may change it' : cut(x.what),
      ...(x.kind === 'may' ? { small: cut(x.what) } : rest),
    };
  }
  if (topic === 'ends') {
    if (s.end !== undefined) {
      const more =
        s.renews === undefined
          ? undefined
          : s.renews === true
            ? 'Then it goes on by itself.'
            : `Then ${spanWords(s.renews)} more, by itself.`;
      return { ...base, big: `${s.over === true ? 'It ended on ' : ''}${dayWords(s.end, today)}`, ...(more !== undefined ? { small: more } : { small: cap(away(s.end, today)) }) }; // prettier-ignore
    }
    if (p.term.length !== undefined)
      return { ...base, big: `${cap(spanWords(p.term.length.value))} from the start`, small: 'It does not say which day that is.' };
    return s.renews !== undefined ? { ...base, big: 'It goes on by itself' } : { ...base, big: 'No end found', silent: true };
  }
  if (topic === 'out') {
    const w = outWords(s, today);
    if (w !== undefined) return { ...base, ...w };
    const n = p.term.notice?.find((x) => x.who !== 'them');
    if (n !== undefined) return { ...base, big: `Tell them ${spanWords(n.value)} before the end` };
    return l[0] === undefined ? { ...base, big: 'Nothing found on it', silent: true } : { ...base, big: cut(l[0].what), ...rest };
  }
  const x = l[0];
  return x === undefined ? { ...base, big: 'Nothing found on it', silent: true } : { ...base, big: cut(x.what), ...rest };
}
/** The points for this business, those with a day first, in the order of the days. */
export const toDo = (p: Print): readonly Point[] =>
  p.points
    .filter((x) => x.kind === 'do' && (x.who === 'us' || x.who === 'both'))
    .sort((a, b) => (a.when?.day ?? '9').localeCompare(b.when?.day ?? '9'));
export const byThem = (p: Print): readonly Point[] => p.points.filter((x) => (x.kind === 'do' && x.who === 'them') || (x.kind === 'may' && x.who === 'them')); // prettier-ignore
export function pointWords(x: Point, p: Print, today: string): string {
  const who = x.who === 'us' ? 'You' : x.who === 'them' ? cap(calledThem(p.parties)) : x.who === 'both' ? 'Both sides' : '';
  // what follows if a day passes comes after it
  const when =
    x.when?.day !== undefined && x.kind !== 'else'
      ? x.when.to !== undefined
        ? `, from ${dayWords(x.when.day, today)} to ${dayWords(x.when.to, today)}`
        : `, ${x.when.by === true ? 'by' : 'on'} ${dayWords(x.when.day, today)}`
      : '';
  const verb = x.kind === 'do' ? 'have to' : x.kind === 'not' ? 'must not' : x.kind === 'may' ? 'may' : '';
  // "lends you a machine", as it stands there
  const does =
    x.who === 'them' &&
    x.kind === 'do' &&
    /^(?!(?:Pass|Discuss|Process|Address|Access|Assess|Guess|Miss|Dress|Focus)\b)\p{L}+s\b/u.test(x.what);
  if (does) return `${x.cond !== undefined ? `${x.cond}: ` : ''}${who} ${low(x.what)}${when}`;
  const plain = who === '' || verb === '' || x.kind === 'else' || x.kind === 'cost' || x.kind === 'day';
  const one = x.who === 'them' && !/s$|^They$/.test(who) && verb === 'have to' ? 'has to' : verb;
  return `${x.cond !== undefined ? `${x.cond}: ` : ''}${plain ? x.what : `${who} ${one} ${low(x.what)}`}${plain && when !== '' && x.what.includes(x.when!.said) ? '' : when}`;
}
