/** ADR 0142 — the words on the line: short ones, because the picture says the rest. */
import { scheduleWords } from '@xo/understanding';
import { condWords } from '@xo/ways';
import type { Plan, Stop, StopWhen } from './plan.js';

const low = (s: string) => (/^\p{Lu}[\p{Ll}\s]/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
const DAY = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;
export const daysWords = (d: number): string => (d % 7 === 0 && d >= 7 && d <= 28 ? n(d / 7, 'week') : n(d, 'day'));

const YES = /^(?:yes|y|true|done|x)$/i;
const NO = /^(?:no|n|false|none)$/i;
/** "not paid yet", "still Ready", "no date yet", "still under its reorder level". */
export function openWords(p: Pick<Plan, 'open' | 'answer' | 'gather'>): string {
  if (p.gather !== undefined) return 'still to answer';
  const c = p.open?.[0];
  if (c === undefined) return p.answer === true ? 'no answer yet' : 'on the line';
  const k = low(c.column);
  const v = String(c.value ?? '');
  const said = /ed$|^paid$|^done$|^sent$|^back$/i.test(k.split(' ')[0] ?? '');
  if (c.test === 'empty' || (c.test === 'equals' && NO.test(v)) || (c.test === 'not_equals' && YES.test(v)))
    return said ? `not ${k} yet` : `no ${k} yet`;
  if (c.test === 'not_empty' || (c.test === 'equals' && YES.test(v))) return `still ${k}`;
  if (c.test === 'equals') return `still ${(c.or ?? [v]).join(' or ')}`;
  if (c.test === 'not_equals') return `not ${(c.or ?? [v]).join(' or ')} yet`;
  return `still ${condWords(c).replace(/^.*? is /, '')}`;
}
/** "paid", "not Ready any more", "back over its reorder level". */
export function doneWords(p: Pick<Plan, 'open' | 'answer' | 'gather'>): string {
  if (p.gather !== undefined) return 'answered';
  const c = p.open?.[0];
  if (c === undefined) return p.answer === true ? 'answered' : 'done';
  const k = low(c.column);
  const v = String(c.value ?? '');
  if (c.test === 'empty' || (c.test === 'equals' && NO.test(v)) || (c.test === 'not_equals' && YES.test(v)))
    return /ed$|^paid$|^done$|^sent$|^back$/i.test(k.split(' ')[0] ?? '') ? k : `${k} is in`;
  if (c.test === 'equals') return `not ${(c.or ?? [v]).join(' or ')} any more`;
  if (c.test === 'not_equals') return (c.or ?? [v]).join(' or ');
  if (c.test === 'not_empty') return `no ${k} any more`;
  return c.test === 'below' || c.test === 'at_most' ? `${k} is back up` : `${k} is down`;
}
export function whenWordsOf(w: StopWhen, p: Pick<Plan, 'open' | 'answer' | 'gather'>): string {
  switch (w.kind) {
    case 'then':
      return 'Right away';
    case 'after':
      return `${daysWords(w.days)} later`;
    case 'on':
      return `On ${DAY[w.weekday]}`;
    case 'of_month':
      return `On the ${w.day}${w.day % 10 === 1 && w.day !== 11 ? 'st' : w.day % 10 === 2 && w.day !== 12 ? 'nd' : w.day % 10 === 3 && w.day !== 13 ? 'rd' : 'th'}`;
    case 'asked':
      return `${w.words.charAt(0).toUpperCase()}${w.words.slice(1)} (you say so)`;
    case 'date':
      return new Date(`${w.day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    case 'day':
      return w.days === 0
        ? `On the day: ${low(w.column)}`
        : `${daysWords(Math.abs(w.days))} ${w.days < 0 ? 'before' : 'after'}: ${low(w.column)}`;
    case 'done':
      return `Once ${doneWords(p)}`;
  }
}
export const startWords = (p: Plan): string =>
  p.start.kind === 'every' ? scheduleWords(p.start.schedule) : p.start.kind === 'each' ? 'each one as they come' : 'once';
/** What is done at a stop. */
export function titleOf(s: Stop, p: Pick<Plan, 'open' | 'answer'>, names: (id: string) => string = () => 'somebody'): string {
  switch (s.do) {
    case 'write':
      return s.letter === 'order'
        ? 'Order them'
        : s.letter === 'sorry'
          ? 'Say sorry'
          : s.letter === 'thank'
            ? 'Say thank you'
            : s.letter === 'welcome'
              ? 'Welcome them'
              : s.letter === 'remind'
                ? s.who === 'open'
                  ? 'Remind who is left'
                  : 'Remind them'
                : s.who === 'open'
                  ? 'Email who is left'
                  : 'Email them';
    case 'tell': {
      const who = s.to.map(names);
      const to = who.length === 0 ? 'you' : who.length > 3 ? 'the team' : who.join(' and ');
      return s.who === 'open' ? `Tell ${to} who is left` : s.who === 'done' ? `Tell ${to}: ${doneWords(p)}` : `Tell ${to}`;
    }
    case 'file':
      return s.who === 'open' ? 'A file of who is left' : 'An Excel file';
    case 'call':
      return 'A list to call';
    case 'page':
      return 'A page';
    case 'figure':
      return 'The figures';
    case 'tidy':
      return 'Put the list right';
  }
}

/** "add up last week's takings by shop" as the question a picture answers. */
export const figureAsk = (ask: string): string =>
  ask
    .replace(
      /^\s*(?:please\s+)?(?:add\s+up|tot(?:al)?\s+up|sum\s+up|calculate|compute|work\s+out|add\s+together)\s+(?:the\s+|our\s+|my\s+)?(?:total\s+(?:of\s+)?)?/i,
      'total ',
    )
    .replace(/^\s*(?:please\s+)?count\s+(?:up\s+)?(?:the\s+|our\s+|my\s+)?/i, 'how many ')
    .replace(
      /^\s*(?:please\s+)?(?:make|draw|give\s+me|show\s+me|prepare|get)\s+(?:a|an|the)\s+(?:figures?|numbers?)\s+(?:of|for)\s+/i,
      'total ',
    );
