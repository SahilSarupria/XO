/** ADR 0164 to 0166 — a meeting as it is shown: who has what in front of them, what lies in the middle, what a person is asked, and what became of last time. */
import {
  agendaOf,
  asText,
  carried,
  countWords,
  doneSince,
  isOpen,
  listOf,
  sinceWords,
  standOf,
  type Item,
  type Kind,
  type Match,
  type Stand,
} from '@xo/agreed';
import { dayWords } from '@xo/roads';
import { peopleOf, type KeptMeeting, type News } from './store.js';

export interface ItemShown {
  readonly id: string;
  readonly kind: Kind;
  readonly text: string;
  readonly about?: string;
  readonly who: readonly string[];
  readonly by?: string;
  /** "Fri 8 Jan", "tomorrow", "before the opening". */
  readonly when?: string;
  readonly stand: Stand;
  readonly line: string;
  readonly ask?: NonNullable<Item['ask']>;
  readonly done?: string;
  readonly stuck?: string;
  /** The day it had first, where it was moved. */
  readonly first?: string;
  /** In how many meetings it has been open. */
  readonly times: number;
  /** New in the last notes. */
  readonly fresh?: true;
  /** What was decided instead, or what answered it. */
  readonly now?: string;
  readonly heard?: { readonly at: string; readonly by: string };
}
export interface MatchShown {
  readonly at: number;
  readonly what: Match['what'];
  readonly item: string;
  readonly text: string;
  readonly words: string;
}
export interface MeetingShown {
  readonly meetingId: string;
  readonly name: string;
  readonly unnamed?: true;
  readonly day: string;
  readonly dayWords: string;
  readonly today: string;
  readonly next?: string;
  readonly nextWords?: string;
  readonly no: number;
  readonly days: readonly string[];
  readonly kept: boolean;
  readonly ended: boolean;
  readonly says: string;
  /** Around the table: "me" is whoever brought the notes. */
  readonly people: readonly {
    readonly name: string;
    readonly you?: true;
    readonly open: number;
    readonly done: number;
    readonly late: number;
    readonly mail?: true;
  }[];
  /** Others here who could take something. */
  readonly team: readonly string[];
  readonly items: readonly ItemShown[];
  /** What a person is asked, one after the other. */
  readonly asks: readonly string[];
  readonly left: readonly { readonly line: string; readonly why: string }[];
  readonly since?: {
    readonly no: number;
    readonly words: string;
    readonly matches: readonly MatchShown[];
    /** Finished since the time before. */ readonly done: readonly string[];
    readonly still: number;
  };
  readonly maybe?: { readonly meetingId: string; readonly name: string; readonly day: string; readonly open: number };
  readonly agenda: {
    readonly questions: readonly string[];
    readonly waiting: readonly string[];
    readonly due: readonly string[];
    readonly later: readonly string[];
    readonly text: string;
  };
  readonly text: string;
  readonly undo: boolean;
  readonly handed?: string;
  readonly byModel?: true;
  /** Written freely, without a heading that says what is what: more of it is read wrong, and a person is told to look. */
  readonly loose?: true;
  readonly news: readonly (News & { readonly text: string; readonly fresh: boolean })[];
  readonly sent?: {
    readonly at: string;
    readonly no: number;
    readonly jobId?: string;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
    readonly people: number;
  };
}
export interface MeetingLine {
  readonly meetingId: string;
  readonly name: string;
  readonly day: string;
  readonly next?: string;
  readonly today: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly says: string;
  readonly open: number;
  readonly late: number;
  readonly questions: number;
  readonly done: number;
  /** What is due next or late already. */
  readonly first?: { readonly text: string; readonly by?: string; readonly who: readonly string[]; readonly late: boolean };
}
const near = (by: string, today: string): string => {
  const n = Math.round((Date.parse(by) - Date.parse(today)) / 86_400_000);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : dayWords(by);
};
const wordsOf = (m: Match, items: readonly Item[], day: (d: string) => string): string => {
  const by = m.by === undefined ? undefined : items.find((x) => x.id === m.by)?.text;
  return m.what === 'done'
    ? 'Done'
    : m.what === 'moved'
      ? `Moved from ${day(m.from!)} to ${day(m.to!)}`
      : m.what === 'instead'
        ? `Now: ${by ?? 'decided differently'}`
        : m.what === 'answer'
          ? `Answered: ${by ?? ''}`
          : 'Came up again';
};
export function shape(
  r: KeptMeeting,
  today: string,
  me: string,
  o: {
    readonly team: readonly string[];
    readonly mail: ReadonlySet<string>;
    readonly maybe?: MeetingShown['maybe'];
    readonly sent?: MeetingShown['sent'];
  },
): MeetingShown {
  const last = r.sessions.at(-1)!;
  const on = r.items.filter((x) => x.off !== true);
  const sure = on.filter((x) => x.ask === undefined);
  const has = (name: string): Item[] =>
    sure.filter((x) => x.kind === 'task' && x.now === undefined && (x.who.includes(name) || x.who.includes('everyone')));
  const names = [
    ...new Set([...last.people, ...peopleOf(r), ...(sure.some((x) => x.kind === 'task' && x.who.includes('me')) ? ['me'] : [])]),
  ];
  const shown = (x: Item): ItemShown => ({
    id: x.id,
    kind: x.kind,
    text: x.text,
    ...(x.about !== undefined ? { about: x.about } : {}),
    who: x.who,
    ...(x.by !== undefined ? { by: x.by, when: near(x.by, today) } : x.byWords !== undefined ? { when: x.byWords } : {}),
    stand: standOf(x, today),
    line: x.line,
    ...(x.ask !== undefined ? { ask: x.ask } : {}),
    ...(x.done !== undefined ? { done: x.done } : {}),
    ...(x.stuck !== undefined ? { stuck: x.stuck } : {}),
    ...(x.was?.[0] !== undefined && x.was[0] !== x.by ? { first: dayWords(x.was[0]) } : {}),
    times: carried(x, r.sessions),
    ...(x.from === last.no && r.sessions.length > 1 ? { fresh: true as const } : {}),
    ...(x.now !== undefined ? { now: r.items.find((y) => y.id === x.now)?.text ?? '' } : {}),
    ...(x.heard !== undefined && x.heard.by !== r.by && !/^(?:usr_|id_)/.test(x.heard.by) ? { heard: x.heard } : {}),
  });
  const a = agendaOf(r.items, r.sessions, today, r.next);
  const text = (id: string): string => {
    const x = r.items.find((y) => y.id === id)!;
    return `- ${x.text}${x.who.length > 0 ? ` (${listOf(x.who)})` : ''}${x.by !== undefined ? `, ${standOf(x, today) === 'late' ? 'was due' : 'due'} ${dayWords(x.by)}` : ''}`;
  };
  const block = (head: string, ids: readonly string[]): string[] => (ids.length === 0 ? [] : ['', head, ...ids.map(text)]);
  const order = (x: Item): number => (x.kind === 'decision' ? 0 : x.kind === 'task' ? 1 : 2);
  return {
    meetingId: r.meetingId,
    name: r.name,
    ...(r.unnamed === true ? { unnamed: true as const } : {}),
    day: last.day,
    dayWords: dayWords(last.day),
    today,
    ...(r.next !== undefined ? { next: r.next, nextWords: dayWords(r.next) } : {}),
    no: r.sessions.length,
    days: r.sessions.map((s) => s.day),
    kept: r.kept !== undefined,
    ended: r.ended !== undefined,
    says: countWords(r.items),
    people: names.slice(0, 40).map((name) => {
      const mine = has(name);
      return {
        name,
        ...(name === 'me' && r.by === me ? { you: true as const } : {}),
        open: mine.filter((x) => x.done === undefined).length,
        done: mine.filter((x) => x.done !== undefined).length,
        late: mine.filter((x) => standOf(x, today) === 'late').length,
        ...(o.mail.has(name) ? { mail: true as const } : {}),
      };
    }),
    team: o.team.filter(
      (n) => !names.some((x) => x.toLowerCase() === n.toLowerCase() || x.toLowerCase() === n.toLowerCase().split(/\s+/)[0]),
    ),
    items: [...on].sort((x, y) => order(x) - order(y)).map(shown),
    asks: on.filter((x) => x.ask !== undefined).map((x) => x.id),
    left: last.left.map((l) => ({ line: l.line, why: l.why })),
    ...(r.sessions.length > 1
      ? {
          since: {
            no: last.no,
            words: sinceWords(last.matches, r.items, r.sessions),
            done: doneSince(r.items, r.sessions).map((x) => x.id),
            still: sure.filter((x) => x.kind === 'task' && isOpen(x) && x.from !== last.no).length,
            matches: last.matches.map((m, i) => ({
              at: i,
              what: m.what,
              item: m.item,
              text: r.items.find((x) => x.id === m.item)?.text ?? '',
              words: wordsOf(m, r.items, dayWords),
            })),
          },
        }
      : {}),
    ...(o.maybe !== undefined ? { maybe: o.maybe } : {}),
    agenda: {
      ...a,
      text: [
        `${r.name}${r.next !== undefined ? `, ${dayWords(r.next)}` : ''}`,
        ...block('To decide', a.questions),
        ...block('Not done yet', a.waiting),
        ...block(r.next !== undefined ? 'Due by then' : 'Under way', a.due),
        '',
        'Anything new',
        '- ',
      ].join('\n'),
    },
    text: asText(r.name, last.day, r.items, r.next),
    undo: r.past.length > 0,
    ...(last.handed !== undefined ? { handed: last.handed } : {}),
    ...(last.byModel === true ? { byModel: true as const } : {}),
    ...(last.how !== 'listed' && r.kept === undefined ? { loose: true as const } : {}),
    news: r.news
      .slice(-12)
      .reverse()
      .map((n) => ({ ...n, text: r.items.find((x) => x.id === n.item)?.text ?? '', fresh: r.seen === undefined || n.at > r.seen })),
    ...(o.sent !== undefined ? { sent: o.sent } : {}),
  };
}
export function lineOf(r: KeptMeeting, today: string, _me: string): MeetingLine {
  const sure = r.items.filter((x) => x.off !== true && x.ask === undefined);
  const open = sure.filter((x) => x.kind === 'task' && isOpen(x));
  const late = open.filter((x) => standOf(x, today) === 'late');
  const first = [...open].sort((a, b) => (a.by ?? '9').localeCompare(b.by ?? '9'))[0];
  const last = r.sessions.at(-1)!;
  return {
    meetingId: r.meetingId,
    name: r.name,
    day: last.day,
    ...(r.next !== undefined ? { next: r.next } : {}),
    today,
    kept: r.kept !== undefined,
    ...(r.kept === undefined && last.handed !== undefined ? { handed: last.handed } : {}),
    says: countWords(r.items),
    open: open.length,
    late: late.length,
    questions: sure.filter((x) => x.kind === 'open' && isOpen(x)).length,
    done: sure.filter((x) => x.kind === 'task' && x.done !== undefined).length,
    ...(first !== undefined
      ? {
          first: {
            text: first.text,
            ...(first.by !== undefined ? { by: first.by } : {}),
            who: first.who,
            late: standOf(first, today) === 'late',
          },
        }
      : {}),
  };
}
