/** ADR 0164 — what is said about a meeting, in a few words. */
import { dayWords, plural } from '@xo/roads';
import type { Match, Item, Session } from './series.js';
import { carried, isOpen, standOf } from './series.js';

export const listOf = (all: readonly string[]): string =>
  all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`;
/** "2 decided, 5 to do, 1 open". */
export function countWords(items: readonly Item[]): string {
  const on = items.filter((x) => x.off !== true && x.ask === undefined);
  const n = (k: Item['kind']): number => on.filter((x) => x.kind === k && x.now === undefined).length;
  const todo = on.filter((x) => x.kind === 'task' && x.done === undefined).length;
  const bits = [
    ...(n('decision') > 0 ? [`${n('decision')} decided`] : []),
    ...(todo > 0 ? [`${todo} to do`] : []),
    ...(n('task') > todo ? [`${n('task') - todo} done`] : []),
    ...(n('open') > 0 ? [`${n('open')} open`] : []),
  ];
  return listOf(bits);
}
/** What became of the last meeting, in one sentence. */
/** What was finished since the meeting before the last one, by its notes or by a word in between. */
export const doneSince = (items: readonly Item[], sessions: readonly Session[]): readonly Item[] => {
  const [before, last] = [sessions.at(-2), sessions.at(-1)];
  return before === undefined
    ? []
    : items.filter((x) => x.kind === 'task' && x.off !== true && x.done !== undefined && x.from !== last!.no && x.done >= before.day);
};
export function sinceWords(matches: readonly Match[], items: readonly Item[], sessions: readonly Session[]): string {
  const of = (w: Match['what']): number => matches.filter((m) => m.what === w).length;
  const done = Math.max(of('done'), doneSince(items, sessions).length);
  const late = items.filter((x) => x.kind === 'task' && isOpen(x) && x.from !== sessions.at(-1)?.no);
  const long = late.filter((x) => carried(x, sessions) >= 3).length;
  const bits = [
    ...(done > 0 ? [`${plural(done, 'thing')} done`] : []),
    ...(of('moved') > 0 ? [`${of('moved')} moved to another day`] : []),
    ...(of('instead') > 0 ? [`${plural(of('instead'), 'thing')} decided differently`] : []),
    ...(of('answer') > 0 ? [`${plural(of('answer'), 'question')} answered`] : []),
    ...(late.length > 0 ? [`${late.length} still open${long > 0 ? `, ${long} of them for the third time or more` : ''}`] : []),
  ];
  return bits.length === 0 ? '' : `Since last time: ${listOf(bits)}.`;
}
/** What the next meeting begins with: what is late or was carried along, what is open, and what is due by then. */
export interface Agenda {
  readonly questions: readonly string[];
  readonly waiting: readonly string[];
  readonly due: readonly string[];
  /** Open too, and due only after it. */
  readonly later: readonly string[];
}
export function agendaOf(items: readonly Item[], sessions: readonly Session[], today: string, day?: string): Agenda {
  const open = items.filter((x) => isOpen(x) && x.ask === undefined);
  const tasks = open.filter((x) => x.kind === 'task');
  const waiting = tasks.filter(
    // what has no day is asked about, whoever has it
    (x) => ['late', 'stuck'].includes(standOf(x, today)) || carried(x, sessions) >= 2 || x.by === undefined,
  );
  const rest = tasks.filter((x) => !waiting.includes(x));
  const due = rest.filter((x) => day === undefined || x.by! <= day);
  const later = rest.filter((x) => !due.includes(x));
  const sort = (l: readonly Item[]): string[] =>
    [...l].sort((a, b) => carried(b, sessions) - carried(a, sessions) || (a.by ?? '9').localeCompare(b.by ?? '9')).map((x) => x.id);
  return { questions: sort(open.filter((x) => x.kind === 'open')), waiting: sort(waiting), due: sort(due), later: sort(later) };
}
const whoWords = (x: Item): string => listOf(x.who.map((w) => (w === 'everyone' ? 'everyone' : w)));
/** The whole of it as text, to be pasted anywhere. */
export function asText(name: string, day: string, items: readonly Item[], next?: string): string {
  const on = items.filter((x) => x.off !== true && x.ask === undefined && x.now === undefined);
  const line = (x: Item): string =>
    `- ${x.text}${x.about !== undefined ? ` (${x.about})` : ''}${x.who.length > 0 ? `: ${whoWords(x)}` : x.kind === 'task' ? ': nobody yet' : ''}${x.by !== undefined ? `, by ${dayWords(x.by)}` : x.byWords !== undefined ? `, ${x.byWords}` : ''}${x.done !== undefined ? ' (done)' : ''}`;
  const part = (head: string, k: Item['kind']): string[] => {
    const l = on.filter((x) => x.kind === k);
    return l.length === 0 ? [] : ['', head, ...l.map((x) => (k === 'task' ? line(x) : `- ${x.text}`))];
  };
  return [
    `${name}, ${dayWords(day)}`,
    ...part('Decided', 'decision'),
    ...part('To do', 'task'),
    ...part('Still open', 'open'),
    ...(next !== undefined ? ['', `Next meeting: ${dayWords(next)}`] : []),
  ].join('\n');
}
