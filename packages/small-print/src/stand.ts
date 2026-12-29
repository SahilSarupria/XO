/** ADR 0177 — where a paper stands today: when it ends, by when it has to be told, and every day in it, each with how it was worked out. */
import { rootsOf } from '@xo/roads';
import { NOT_THE_EVENT } from './lexicon/words.js';
import type { AnchorKey, Counted, Print, Side, Span, Term, Turned, When } from './model.js';
import { low } from './text.js';
import { add, anchorOf, lastDay, noticeBy, spanWords, type Rel } from './times.js';

export interface Around {
  readonly term: Term;
  readonly named: readonly {
    readonly words: ReadonlySet<string>;
    readonly day: string;
    readonly to?: string;
    readonly text: string;
    /** Among the first things said. */ readonly first?: true;
  }[];
  readonly turned: Turned;
  readonly letter?: boolean;
  /** The words turned to the reader. */
  readonly turn?: (s: string) => string;
  /** The day of the paper. */
  readonly day?: string;
  readonly today: string;
}
const CALLED: Readonly<Record<AnchorKey, string>> = {
  start: 'the start',
  end: 'the end',
  paper: 'the day of the paper',
  signed: 'the signing',
};
/** The day it starts, and whether anybody said so. */
export function startOf(t: Term, turned: Turned, day: string | undefined): { readonly day: string; readonly guessed?: true } | undefined {
  if (turned.start !== undefined) return { day: turned.start };
  if (t.start !== undefined) return { day: t.start.value };
  if (turned.signed !== undefined) return { day: turned.signed };
  return day === undefined ? undefined : { day, guessed: true };
}
export function firstEnd(t: Term, turned: Turned, day: string | undefined): string | undefined {
  if (t.end !== undefined && turned.start === undefined) return t.end.day;
  const s = startOf(t, turned, day);
  return s === undefined || t.length === undefined ? t.end?.day : lastDay(s.day, t.length.value);
}
/** "within 14 days of the date of this letter" as a day; as a rule where the day comes round again or is not known. */
export function resolve(r: Rel, a: Around): When {
  const said = r.said.trim();
  const to = (s: string): string => (a.turn === undefined ? s : low(a.turn(s)));
  const rule = (): When => ({ rule: r.from === '' ? `within ${spanWords(r.span)}` : `${r.dir === 'within' ? 'within ' : r.least === true ? 'at least ' : ''}${spanWords(r.span)} ${r.dir === 'before' ? 'before' : 'after'} ${to(r.from.replace(/^of\s+/i, ''))}`, said }); // prettier-ignore
  // "within 21 days", in a letter: from the day it was written, until somebody says when it came
  if (r.from === '' && r.dir === 'within' && a.letter === true && a.day !== undefined && r.span.unit !== 'year')
    return {
      day: add(a.turned.paper ?? a.day, r.span),
      by: true,
      counted: { from: 'paper', day: a.turned.paper ?? a.day, called: 'the day of the letter', span: r.span },
      said,
    };
  if (r.from === '' || /\b(?:each|every|any|an?|such|that|those|relevant|corresponding)\b/i.test(r.from.split(' ').slice(0, 3).join(' ')))
    return rule();
  const count = (from: Counted['from'], day: string, called: string): When => {
    const before = r.dir === 'before';
    return { day: before ? (r.least === true || r.dir === 'before' ? add(day, r.span, -1) : day) : add(day, r.span), ...(r.dir !== 'after' || before ? { by: true as const } : {}), counted: { from, day, called, span: r.span, ...(before ? { before: true as const } : {}) }, said }; // prettier-ignore
  };
  const k = anchorOf(r.from);
  if (k === 'paper' && a.day !== undefined) return count('paper', a.turned.paper ?? a.day, 'the day of the letter');
  if (k === 'signed') {
    const d = a.turned.signed ?? a.day;
    return d === undefined ? rule() : count('signed', d, 'the day it was signed');
  }
  if (k === 'start') {
    const d = startOf(a.term, a.turned, a.day);
    return d === undefined || d.guessed === true ? rule() : count('start', d.day, CALLED.start);
  }
  if (k === 'end') {
    const d = firstEnd(a.term, a.turned, a.day);
    return d === undefined ? rule() : count('end', d, CALLED.end);
  }
  // "before the event", and one thing stands at the top with its day
  if (
    /\b(?:event|conference|booking|party|course|workshop|trip|visit|wedding|function|performance|meeting|exhibition|fair|show|hire|stay|arrival|travel|tour|class|seminar|talk|concert|date)\b/i.test(
      r.from,
    ) &&
    !NOT_THE_EVENT.test(r.from)
  ) {
    const e = a.named.find((n) => n.first === true && n.day !== a.day);
    if (e !== undefined) return count('named', r.dir === 'before' ? e.day : (e.to ?? e.day), r.from);
  }
  // "the end of the project", which has to be finished by 31 August
  const of = /\bend of (?:the |your |our )?(\p{L}+(?: \p{L}+)?)$/iu.exec(r.from)?.[1];
  if (of !== undefined) {
    const own = rootsOf(of);
    const hit = a.named.filter(
      (n) =>
        own.length > 0 &&
        own.every((x) => n.words.has(x)) &&
        (n.to !== undefined || /\b(?:finish\w*|complet\w*|end(?:s|ed)?|until|last day)\b/i.test(n.text)),
    );
    if (hit.length === 1) return count('named', hit[0]!.to ?? hit[0]!.day, r.from);
  }
  const w = rootsOf(r.from).filter((x) => !/^(?:dat|day|tim|start|begin)$/.test(x));
  if (w.length > 0) {
    const hit = a.named.filter((n) => w.every((x) => n.words.has(x)));
    const days = new Set(hit.map((n) => n.day));
    if (days.size === 1) return count('named', hit[0]!.day, r.from);
  }
  return rule();
}
export interface Way {
  /** The last day of the period that runs, or would. */
  readonly end: string;
  /** The last day to say so, for it to end then. */
  readonly tell: string;
  readonly span: Span;
  readonly who: Side;
}
export interface Stand {
  readonly start?: string;
  readonly startGuessed?: true;
  /** Nobody can say when it ends before that is known. */
  readonly needs?: 'start';
  readonly end?: string;
  /** It goes on by itself: for how long each time. */
  readonly renews?: Span | true;
  /** Which period runs now: 1 is the first. */
  readonly period?: number;
  /** The next chance to end it by saying so in time. */
  readonly out?: Way;
  /** The one before, where its day has passed though the period still runs. */
  readonly missed?: Way;
  /** It can be ended whenever this long before is said. */
  /** `from`: not before that day, or not before the first stretch is over, where nobody knows the day. */
  readonly any?: { readonly span: Span; readonly who: Side; readonly ends: string; readonly from?: string; readonly first?: Span };
  readonly over?: true;
}
export function standOf(p: Pick<Print, 'term' | 'day'>, turned: Turned, today: string): Stand {
  const t = p.term;
  const s = startOf(t, turned, p.day);
  const first = firstEnd(t, turned, p.day);
  const step: Span | undefined = t.renews === undefined ? undefined : t.renews.value === true ? t.length?.value : t.renews.value;
  const notice = t.notice ?? [];
  const mine = [...notice].sort((a, b) => Number(a.who === 'them') - Number(b.who === 'them'));
  const atEnd = mine.find((n) => n.to === 'end' && n.who !== 'them');
  const any = mine.find((n) => n.to === 'any' && n.who !== 'them');
  const soon = any === undefined ? today : add(today, any.value);
  const wait = any?.after === true ? first : undefined;
  const free = any === undefined ? {} : { any: { span: any.value, who: any.who, ends: wait !== undefined && wait > soon ? wait : soon, ...(wait !== undefined && wait > today ? { from: wait } : {}), ...(any.after === true && first === undefined && t.length !== undefined ? { first: t.length.value } : {}) } }; // prettier-ignore
  const base = { ...(s !== undefined && (s.guessed !== true || t.length !== undefined) ? { start: s.day } : {}), ...(s?.guessed === true && t.length !== undefined && t.end === undefined ? { startGuessed: true as const } : {}), ...(t.renews !== undefined ? { renews: t.renews.value } : {}) }; // prettier-ignore
  if (first === undefined) return { ...base, ...(t.length !== undefined && s === undefined ? { needs: 'start' as const } : {}), ...free };
  const ends: string[] = [first];
  if (step !== undefined && s !== undefined)
    for (let k = 1; k < 200 && ends.at(-1)! < today; k++) ends.push(add(first, { n: step.n * k, unit: step.unit }));
  else if (step !== undefined)
    for (let k = 1; k < 200 && ends.at(-1)! < today; k++) ends.push(add(first, { n: step.n * k, unit: step.unit }));
  const end = ends.at(-1)!;
  const over = end < today && step === undefined;
  let out: Way | undefined;
  let missed: Way | undefined;
  if (atEnd !== undefined && !over) {
    const way = (e: string): Way => ({ end: e, tell: noticeBy(e, atEnd.value), span: atEnd.value, who: atEnd.who });
    out = way(end);
    if (out.tell < today) {
      missed = out;
      out = step === undefined ? undefined : way(add(first, { n: step.n * ends.length, unit: step.unit }));
    }
  }
  // a day before the end on which it may be ended comes first, while there is time to say so
  for (const b of [...(t.breaks ?? [])].sort((x, y) => x.day.localeCompare(y.day))) {
    const tell = noticeBy(b.day, b.value);
    if (b.who !== 'them' && b.day < end && tell >= today && (out === undefined || tell < out.tell))
      out = { end: b.day, tell, span: b.value, who: b.who };
  }
  return { ...base, end, period: ends.length, ...(over ? { over: true as const } : {}), ...(out !== undefined ? { out } : {}), ...(missed !== undefined ? { missed } : {}), ...free }; // prettier-ignore
}
export interface Flag {
  readonly day: string;
  readonly to?: string;
  readonly clock?: string;
  /** `tell`: the last day to say so. `may`: until then it can still be done. `end`, `start`: of the agreement. `do`: for this business. `they`: for the others. `day`: it happens. */
  readonly kind: 'tell' | 'end' | 'start' | 'do' | 'may' | 'they' | 'day' | 'renew';
  readonly what: string;
  readonly point?: string;
  readonly by?: true;
  readonly counted?: Counted;
}
/** A price is to be paid on its day only where it says so: "the rent goes up on 1 March" is news. */
const PAID = /\b(?:pay(?:able|ment)?|paid|due|settle|transfer|hand over)\b/i;
/** Every day in it, in order; one flag where two things say the same. */
export function flagsOf(p: Print, turned: Turned, today: string): Flag[] {
  const s = standOf(p, turned, today);
  const out: Flag[] = [];
  if (s.start !== undefined && s.startGuessed !== true && (p.term.start !== undefined || turned.start !== undefined)) out.push({ day: s.start, kind: 'start', what: 'It starts' });
  if (s.end !== undefined) out.push({ day: s.end, kind: s.renews !== undefined ? 'renew' : 'end', what: s.renews !== undefined ? 'It goes on by itself after this day' : 'It ends' });
  if (s.out !== undefined) out.push({ day: s.out.tell, kind: 'tell', by: true, what: `Last day to say that you end it`, counted: { from: 'end', day: s.out.end, called: 'the end', span: s.out.span, before: true } });
  for (const x of p.points) {
    if (x.when?.day === undefined || x.kind === 'not' || (x.kind === 'may' && (x.who === 'them' || x.when.by !== true))) continue;
    const same = out.find((f) => f.day === x.when!.day && (f.kind === 'start' || f.kind === 'end' || f.kind === 'renew') && (x.kind === 'day' || x.kind === 'cost'));
    if (same !== undefined) continue;
    if (x.kind === 'else' && p.points.some((y) => y.kind === 'do' && y.when?.day === x.when!.day)) continue;
    out.push({
      day: x.when.day, ...(x.when.to !== undefined ? { to: x.when.to } : {}), ...(x.when.clock !== undefined ? { clock: x.when.clock } : {}), ...(x.when.by === true ? { by: true as const } : {}),
      kind: x.kind === 'may' ? 'may' : x.kind === 'day' || (x.kind === 'cost' && (x.who === 'open' || !PAID.test(x.what))) ? 'day' : x.who === 'them' ? 'they' : x.who === 'us' || x.who === 'both' ? 'do' : 'day', what: x.what, point: x.id, ...(x.when.counted !== undefined ? { counted: x.when.counted } : {}),
    });
  }
  for (const x of p.points) for (const day of x.more ?? []) if (x.kind !== 'not' && x.kind !== 'may') out.push({ day, kind: x.who === 'them' ? 'they' : x.who === 'us' || x.who === 'both' ? 'do' : 'day', what: x.what, point: x.id });
  return out.sort((a, b) => a.day.localeCompare(b.day));
} // prettier-ignore
