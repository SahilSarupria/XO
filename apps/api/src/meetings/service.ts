/**
 * ADR 0164 to 0166 — what was agreed, kept and followed. A person says what counts; what somebody does, moves or finishes is said in a sentence and can be taken
 * back; the next notes are laid against what is open. Nothing is agreed by XO, and nobody is written to without a yes.
 */
import {
  agendaOf,
  apartAgain,
  carried,
  countWords,
  follows,
  isOpen,
  join,
  listOf,
  nextId,
  readAgreed,
  same,
  settled,
  standOf,
  type Agreed,
  type Item,
  type Kind,
  type Match,
  type MeetingChange,
} from '@xo/agreed';
import { ErrorCode, XoError } from '@xo/errors';
import { dayNo, dayWords, plural } from '@xo/roads';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import { sentOf } from './letters.js';
import { colleagues, listedFor, peopleHere } from '../roads/people.js';
import {
  allMeetings,
  changeMeeting,
  getMeeting,
  keepMeeting,
  MEETINGS,
  newMeetingId,
  newSecret,
  pathFor,
  peopleOf,
  type KeptMeeting,
  type KeptSession,
  type News,
} from './store.js';
import { shape, type MeetingLine, type MeetingShown, lineOf } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
export const dayOf = (r: Pick<KeptMeeting, 'timezone'>, now = new Date()): string => nowIn(r.timezone, now).day;
const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export type Act =
  | MeetingChange
  /** What a line that was asked about is, or that it is nothing. */
  | { readonly kind: 'settle'; readonly item: string; readonly as: Kind | 'off'; readonly who?: readonly string[] }
  | { readonly kind: 'settle_all' }
  /** A line nothing was read from is something after all. */
  | { readonly kind: 'take'; readonly line: string; readonly as: Kind }
  | { readonly kind: 'text'; readonly item: string; readonly text: string }
  /** What the program saw between two meetings was not so. */
  | { readonly kind: 'apart'; readonly no: number; readonly match: number };

export interface Found {
  readonly meetingId: string;
  readonly name: string;
  readonly day: string;
  readonly id: string;
  readonly kind: Kind;
  readonly text: string;
  readonly line: string;
  readonly who: readonly string[];
  readonly by?: string;
  readonly done?: string;
  /** What was decided instead later. */
  readonly now?: string;
}
export interface Changed {
  readonly meeting: KeptMeeting;
  readonly said: string;
  readonly item?: string;
  readonly who?: string;
  /** Nothing was changed. */
  readonly quiet?: true;
  readonly show?: 'letters' | 'agenda' | 'open' | 'late' | 'decided' | 'people';
  readonly lit?: readonly string[];
  /** The same asked of the other meetings here. */
  readonly found?: readonly Found[];
  readonly ask?: readonly string[];
}

// ---- notes come in ---------------------------------------------------------------------------------------------------------------------------

export async function startMeeting(
  c: Where,
  by: string,
  read: Agreed,
  o: { readonly timezone: string; readonly handed?: string; readonly byModel?: boolean; readonly now?: Date },
): Promise<KeptMeeting> {
  const now = o.now ?? new Date();
  const day = read.day ?? nowIn(o.timezone, now).day;
  const j = join([], read, 1, day);
  const kept = (await allMeetings(c)).filter((r) => r.kept !== undefined && r.ended === undefined);
  const like = kept
    .map((r) => ({ r, v: follows({ name: r.name, people: r.sessions.at(-1)?.people ?? [], items: r.items }, read) }))
    .sort((a, b) => b.v - a.v)[0];
  const session: KeptSession = {
    no: 1,
    day,
    people: read.people,
    left: j.left,
    at: now.toISOString(),
    by,
    how: read.how,
    matches: [],
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    ...(o.byModel === true ? { byModel: true as const } : {}),
  };
  return keepMeeting(c, {
    schema: 'xo.meeting.v1',
    meetingId: newMeetingId(),
    at: now.toISOString(),
    by,
    changed: now.toISOString(),
    timezone: o.timezone,
    name: (read.name ?? 'Meeting').slice(0, 80),
    ...(read.name === undefined ? { unnamed: true as const } : {}),
    items: j.items,
    sessions: [session],
    ...(read.next !== undefined ? { next: read.next } : {}),
    // the same meeting again, a week later: a person says whether it is
    ...(like !== undefined && like.v >= 1.8 && (like.r.sessions.at(-1)?.day ?? '') <= day ? { maybe: like.r.meetingId } : {}),
    past: [],
    secret: newSecret(),
    rounds: [],
    news: [],
  });
}
/** These notes are the next ones of a meeting that is kept: laid against what was open there. */
export async function joinMeeting(c: Where, id: string, yes: boolean, now = new Date()): Promise<Changed> {
  const r = await getMeeting(c, id);
  if (!yes) {
    const meeting = await changeMeeting(c, id, (x) => {
      const { maybe: _m, ...rest } = x;
      return { ...rest, changed: now.toISOString() };
    });
    return { meeting, said: 'A meeting of its own.' };
  }
  if (r.maybe === undefined) return refuse('These notes stand for themselves already.', 'no_other');
  const s = r.sessions[0]!;
  // what was read, with what a person has settled since
  const read: Agreed = {
    name: r.name,
    day: s.day,
    people: s.people,
    items: r.items
      .filter((x) => x.off !== true)
      .map((x) => ({
        kind: x.kind,
        text: x.text,
        ...(x.about !== undefined ? { about: x.about } : {}),
        who: x.who,
        ...(x.by !== undefined ? { by: x.by } : {}),
        ...(x.byWords !== undefined ? { byWords: x.byWords } : {}),
        line: x.line,
        no: 0,
        ...(x.ask !== undefined ? { ask: x.ask } : {}),
        ...(x.done !== undefined ? { done: true as const } : {}),
      })),
    left: s.left,
    how: s.how,
  };
  const meeting = await changeMeeting(c, r.maybe, (x) => {
    if (x.ended !== undefined) return refuse('That meeting is closed.', 'ended');
    if (x.sessions.length >= MEETINGS.sessions) return refuse('This meeting has very many notes already. Begin a new one.', 'too_many');
    const no = (x.sessions.at(-1)?.no ?? 0) + 1;
    const j = join(x.items, read, no, s.day);
    if (j.items.length > MEETINGS.items) return refuse('This meeting holds very much already. Begin a new one.', 'too_many');
    return {
      ...x,
      items: j.items,
      sessions: [...x.sessions, { ...s, no, left: j.left, matches: j.matches }],
      next: r.next,
      past: [...x.past, { at: now.toISOString(), was: wasOf(x) }].slice(-MEETINGS.past),
      changed: now.toISOString(),
    } as KeptMeeting;
  });
  // the conversation they were brought in goes on with the meeting they belong to
  await changeMeeting(c, id, ({ maybe: _m, next: _n, unnamed: _u, ...x }) => ({
    ...x,
    items: [],
    sessions: [{ ...s, left: [], matches: [] }],
    past: [],
    news: [],
    went: meeting.meetingId,
    changed: now.toISOString(),
  }));
  return { meeting, said: `The notes of ${dayWords(s.day)} go on from ${dayWords(meeting.sessions.at(-2)!.day)}.` };
}
const wasOf = (r: KeptMeeting): KeptMeeting['past'][number]['was'] => ({
  items: r.items,
  sessions: r.sessions,
  name: r.name,
  ...(r.next !== undefined ? { next: r.next } : {}),
  ...(r.unnamed === true ? { unnamed: true as const } : {}),
});

// ---- shown -----------------------------------------------------------------------------------------------------------------------------------

export async function showMeeting(c: Where, r: KeptMeeting, me: string, o: { readonly now?: Date } = {}): Promise<MeetingShown> {
  const today = dayOf(r, o.now);
  const ws = await worldWith(c, me);
  const names = peopleOf(r);
  const listed = names.length === 0 ? undefined : await listedFor(names, ws, today);
  const team = (await colleagues(ws, today, 24)).map((p) => p.name);
  const other = r.maybe === undefined ? undefined : await getMeeting(c, r.maybe).catch(() => undefined);
  const sent = await sentOf(c, r, me);
  return shape(r, today, me, {
    team,
    mail: new Set([...(listed?.rows ?? [])].filter(([, x]) => x.mail !== undefined).map(([n]) => n)),
    ...(other !== undefined && other.ended === undefined
      ? {
          maybe: {
            meetingId: other.meetingId,
            name: other.name,
            day: other.sessions.at(-1)!.day,
            open: other.items.filter((x) => isOpen(x) && x.kind !== 'decision' && x.ask === undefined).length,
          },
        }
      : {}),
    ...(sent !== undefined ? { sent } : {}),
  });
}
export async function listMeetings(c: Where, me: string, now = new Date()): Promise<readonly MeetingLine[]> {
  return (await allMeetings(c))
    .filter((r) => (r.kept !== undefined || r.sessions[0]?.handed !== undefined) && r.ended === undefined)
    .map((r) => lineOf(r, dayOf(r, now), me));
}

// ---- changed ---------------------------------------------------------------------------------------------------------------------------------

const at = (r: Pick<KeptMeeting, 'items'>, id: string): Item =>
  r.items.find((x) => x.id === id) ?? refuse('That is not in the notes any more.', 'no_item');
const on = (r: KeptMeeting, ids: readonly string[], f: (x: Item) => Item): readonly Item[] =>
  r.items.map((x) => (ids.includes(x.id) ? f(x) : x));
const without = <K extends keyof Item>(x: Item, ...keys: K[]): Item => {
  const y = { ...x } as Record<string, unknown>;
  for (const k of keys) delete y[k];
  return y as unknown as Item;
};
const called = (r: KeptMeeting, ids: readonly string[]): string => {
  const t = ids.map((id) => `“${at(r, id).text}”`);
  return t.length > 3 ? plural(t.length, 'thing') : listOf(t);
};
/** Changes the notes and keeps how they were. */
const store = (c: Where, id: string, f: (r: KeptMeeting) => Partial<KeptMeeting>, now: Date): Promise<KeptMeeting> =>
  changeMeeting(c, id, (r) => {
    if (r.ended !== undefined) return refuse('This meeting is closed.', 'ended');
    const next = f(r);
    if ((next.items?.length ?? 0) > MEETINGS.items) return refuse('This meeting holds very much already. Begin a new one.', 'too_many');
    return { ...r, ...next, changed: now.toISOString(), past: [...r.past, { at: now.toISOString(), was: wasOf(r) }].slice(-MEETINGS.past) };
  });
/** Something that counts now may answer a question or take the place of a decision. */
function linked(
  items: readonly Item[],
  ids: readonly string[],
  sessions: readonly KeptSession[],
): { items: readonly Item[]; sessions: readonly KeptSession[]; said: string } {
  let out = items;
  let ses = sessions;
  const said: string[] = [];
  for (const id of ids) {
    const m = settled(out, id);
    if (m === undefined) continue;
    const old = out.find((x) => x.id === m.item)!;
    out = out.map((x) => (x.id === m.item ? { ...x, now: id } : x));
    ses = ses.map((s, i) => (i === ses.length - 1 ? { ...s, matches: [...s.matches, m] } : s));
    said.push(m.what === 'answer' ? `That answers “${old.text}”.` : `It takes the place of “${old.text}”.`);
  }
  return { items: out, sessions: ses, said: said.join(' ') };
}
export async function doAll(
  c: Where,
  me: string,
  id: string,
  all: readonly Act[],
  missed: readonly string[] = [],
  now = new Date(),
): Promise<Changed> {
  const left = missed.length === 0 ? '' : ` Not clear: ${listOf(missed.map((x) => `“${x}”`))}.`;
  if (all.length === 1) {
    const did = await doTo(c, me, id, all[0]!, now);
    return { ...did, said: `${did.said}${left}` };
  }
  const r = await getMeeting(c, id);
  const said: string[] = [];
  let last: Changed | undefined;
  for (const x of all)
    try {
      last = await doTo(c, me, id, x, now);
      said.push(last.said);
    } catch (e) {
      // one that cannot be done keeps none of the others back
      if (!(e instanceof XoError)) throw e;
      said.push(e.message);
    }
  if (last === undefined) return refuse(said.join(' '), 'none');
  // one step back takes all of it back
  const meeting = await changeMeeting(c, id, (y) => ({
    ...y,
    past: [...r.past, { at: now.toISOString(), was: wasOf(r) }].slice(-MEETINGS.past),
  }));
  return { meeting, said: `${said.join(' ')}${left}` };
}
export async function doTo(c: Where, me: string, id: string, x: Act, now = new Date()): Promise<Changed> {
  const r = await getMeeting(c, id);
  const today = dayOf(r, now);
  const heard = { at: now.toISOString(), by: me };
  const done = async (f: (y: KeptMeeting) => Partial<KeptMeeting>, said: (y: KeptMeeting) => string, item?: string): Promise<Changed> => {
    const meeting = await store(c, id, f, now);
    return { meeting, said: said(meeting), ...(item !== undefined ? { item } : {}) };
  };
  switch (x.kind) {
    case 'undo': {
      if (r.past.length === 0) return refuse('There is nothing to take back.', 'nothing');
      const meeting = await changeMeeting(c, id, (y) => {
        const p = y.past.at(-1);
        if (p === undefined) return y;
        const { next: _n, unnamed: _u, ...rest } = y;
        return { ...rest, ...p.was, past: y.past.slice(0, -1), changed: now.toISOString() };
      });
      return { meeting, said: 'As it was before.' };
    }
    case 'settle': {
      const it = at(r, x.item);
      const as = x.as;
      if (as === 'off')
        return done(
          (y) => ({ items: on(y, [x.item], (i) => ({ ...without(i, 'ask'), off: true as const })) }),
          () => `“${it.text}” is left out.`,
        );
      let more = '';
      return done(
        (y) => {
          const items = on(y, [x.item], (i) => ({
            ...without(i, 'ask', ...(as === 'task' ? [] : (['byWords'] as const))),
            kind: as,
            ...(x.who !== undefined ? { who: x.who.slice(0, 6) } : {}),
          }));
          const l = linked(items, [x.item], y.sessions);
          more = l.said;
          return { items: l.items, sessions: l.sessions };
        },
        () =>
          `${as === 'task' ? `“${it.text}” is to do.` : as === 'decision' ? `“${it.text}” is decided.` : `“${it.text}” is open.`}${more === '' ? '' : ` ${more}`}`,
        x.item,
      );
    }
    case 'settle_all': {
      const ids = r.items.filter((i) => i.ask !== undefined && i.off !== true).map((i) => i.id);
      if (ids.length === 0) return refuse('Nothing is left to say.', 'nothing');
      let more = '';
      return done(
        (y) => {
          const l = linked(
            on(y, ids, (i) => without(i, 'ask')),
            ids,
            y.sessions,
          );
          more = l.said;
          return { items: l.items, sessions: l.sessions };
        },
        () => `${plural(ids.length, 'line')} taken as shown.${more === '' ? '' : ` ${more}`}`,
      );
    }
    case 'take': {
      const s = r.sessions.at(-1)!;
      const l = s.left.find((y) => y.line === x.line) ?? refuse('That line is not among those left out.', 'no_line');
      const label = x.as === 'task' ? 'Action' : x.as === 'decision' ? 'Decision' : 'Open';
      const read = readAgreed(
        `${label}: ${l.line.replace(/^[^:]{2,20}:\s*(?=\S)/, (m) => (/^(?:idea|info|fyi|note)\b/i.test(m) ? '' : m))}`,
        { today: s.day, people: [...s.people, ...peopleOf(r)] },
      );
      const f = read.items.find((y) => y.kind === x.as) ?? { kind: x.as, text: upper(l.line).slice(0, 240), who: [], line: l.line, no: 0 };
      const nid = nextId(r.items)(x.as);
      return done(
        (y) => ({
          items: [
            ...y.items,
            {
              id: nid,
              kind: x.as,
              text: f.text,
              ...(f.about !== undefined ? { about: f.about } : {}),
              who: f.who,
              ...(f.by !== undefined ? { by: f.by } : {}),
              ...(f.byWords !== undefined ? { byWords: f.byWords } : {}),
              line: l.line,
              from: s.no,
            },
          ],
          sessions: y.sessions.map((z) => (z.no === s.no ? { ...z, left: z.left.filter((q) => q !== l && q.line !== l.line) } : z)),
        }),
        () => `“${f.text}” is in.`,
        nid,
      );
    }
    case 'add': {
      const nid = nextId(r.items)(x.found.kind);
      const f = x.found;
      let more = '';
      return done(
        (y) => {
          const items: Item[] = [
            ...y.items,
            {
              id: nid,
              kind: f.kind,
              text: f.text.slice(0, 240),
              who: f.who,
              ...(f.by !== undefined ? { by: f.by } : {}),
              ...(f.byWords !== undefined ? { byWords: f.byWords } : {}),
              line: f.line,
              from: y.sessions.at(-1)!.no,
              added: true,
            },
          ];
          const l = linked(items, [nid], y.sessions);
          more = l.said;
          return { items: l.items, sessions: l.sessions };
        },
        () =>
          `${f.kind === 'task' ? `“${f.text}” is to do${f.who.length > 0 ? ` for ${listOf(f.who)}` : ''}${f.by !== undefined ? ` by ${dayWords(f.by)}` : ''}.` : f.kind === 'decision' ? `“${f.text}” is decided.` : `“${f.text}” is open.`}${more === '' ? '' : ` ${more}`}`,
        nid,
      );
    }
    case 'text': {
      at(r, x.item);
      return done(
        (y) => ({ items: on(y, [x.item], (i) => ({ ...i, text: x.text.trim().slice(0, 240) })) }),
        () => 'Written again.',
        x.item,
      );
    }
    case 'done':
      return done(
        (y) => ({ items: on(y, x.items, (i) => ({ ...without(i, 'stuck', 'off'), done: today, heard })) }),
        (y) => `${upper(called(y, x.items))} ${x.items.length === 1 ? 'is' : 'are'} done.${restWords(y, today)}`,
        x.items[0],
      );
    case 'undone':
      return done(
        (y) => ({ items: on(y, x.items, (i) => ({ ...without(i, 'done', 'doneIn'), heard })) }),
        (y) => `${upper(called(y, x.items))} ${x.items.length === 1 ? 'is' : 'are'} not done yet.`,
        x.items[0],
      );
    case 'begun':
      return done(
        (y) => ({ items: on(y, x.items, (i) => ({ ...without(i, 'stuck'), heard })) }),
        (y) => `${upper(called(y, x.items))} ${x.items.length === 1 ? 'is' : 'are'} under way.`,
        x.items[0],
      );
    case 'drop':
      return done(
        (y) => ({ items: on(y, x.items, (i) => ({ ...i, off: true as const })) }),
        () => `${upper(called(r, x.items))} ${x.items.length === 1 ? 'is' : 'are'} left out.`,
      );
    case 'back':
      return done(
        (y) => ({ items: on(y, x.items, (i) => without(i, 'off')) }),
        (y) => `${upper(called(y, x.items))} ${x.items.length === 1 ? 'is' : 'are'} in it again.`,
        x.items[0],
      );
    case 'by': {
      const it = at(r, x.item);
      if (x.by !== undefined && x.by < today) return refuse('That day has passed.', 'passed');
      if (x.by !== undefined && dayNo(x.by) - dayNo(today) > 1_100) return refuse('That is more than three years away.', 'far');
      return done(
        (y) => ({
          items: on(y, [x.item], (i) => ({
            ...without(i, 'by', 'byWords', 'stuck'),
            ...(x.by !== undefined ? { by: x.by } : {}),
            // the first day said stays known, once people hold on to it
            ...(y.kept !== undefined && i.by !== undefined && i.by !== x.by ? { was: [...(i.was ?? []), i.by].slice(-12) } : {}),
            heard,
          })),
        }),
        () =>
          x.by === undefined
            ? `“${it.text}” has no day.`
            : `“${it.text}” is due on ${dayWords(x.by)}${it.by !== undefined && it.by !== x.by ? ` instead of ${dayWords(it.by)}` : ''}.`,
        x.item,
      );
    }
    case 'who': {
      const names = named(r, x.who);
      return done(
        (y) => ({ items: on(y, x.items, (i) => ({ ...(i.ask === 'who' ? without(i, 'ask') : i), who: names.slice(0, 6) })) }),
        (y) =>
          names.length === 0
            ? `Nobody has ${called(y, x.items)} now.`
            : `${upper(listOf(names.map((n) => (n === 'me' ? 'you' : n))))} ${names.length === 1 && names[0] !== 'me' && names[0] !== 'everyone' ? 'has' : names[0] === 'everyone' ? 'has' : 'have'} ${called(y, x.items)} now.`,
        x.items[0],
      );
    }
    case 'stuck':
      return done(
        (y) => ({ items: on(y, [x.item], (i) => ({ ...i, stuck: x.why.slice(0, 200), heard })) }),
        (y) => `“${at(y, x.item).text}” is stuck. Say when it goes on, or what it waits for.`,
        x.item,
      );
    case 'answer': {
      const q = at(r, x.item);
      const nid = nextId(r.items)('decision');
      const text = `${q.text.replace(/\?+$/, '?')} ${upper(x.text)}`.slice(0, 240);
      return done(
        (y) => ({
          items: [
            ...on(y, [x.item], (i) => ({ ...i, now: nid })),
            { id: nid, kind: 'decision', text, who: [], line: x.text.slice(0, 400), from: y.sessions.at(-1)!.no, added: true },
          ],
        }),
        () => `Answered: ${text}.`.replace(/([.?!])\.$/, '$1'),
        nid,
      );
    }
    case 'meet':
      if (x.day < today) return refuse('That day has passed.', 'passed');
      return done(
        () => ({ next: x.day }),
        () => `The next meeting is on ${dayWords(x.day)}.`,
      );
    case 'name': {
      const name = x.name.trim().slice(0, 80);
      return done(
        (y) => ({ name: name === '' ? y.name : upper(name), unnamed: undefined }) as unknown as Partial<KeptMeeting>,
        (y) => `It is called “${y.name}” now.`,
      );
    }
    case 'apart': {
      const s = r.sessions.find((y) => y.no === x.no) ?? refuse('There are no such notes.', 'no_session');
      const m = s.matches[x.match] ?? refuse('That was taken back already.', 'no_match');
      return done(
        (y) => ({
          items: parted(y, m, s),
          sessions: y.sessions.map((z) => (z.no === s.no ? { ...z, matches: z.matches.filter((_q, i) => i !== x.match) } : z)),
        }),
        (y) => `“${at(y, m.item).text}” is as it was before these notes.`,
        m.item,
      );
    }
    case 'tell':
    case 'ask':
      return {
        meeting: r,
        quiet: true,
        said: '',
        show: 'letters',
        ...(x.kind === 'ask' && x.who !== undefined ? { ask: named(r, x.who) } : {}),
      };
    default:
      return answer(c, me, r, x, today);
  }
}
const parted = (r: KeptMeeting, m: Match, s: KeptSession): readonly Item[] => apartAgain(r.items, m, undefined, s.no);
/** People as the notes call them: "Asha" there is "Asha Ward" on a list. */
export const named = (r: KeptMeeting, said: readonly string[]): string[] => {
  const all = [...new Set([...r.sessions.flatMap((s) => s.people), ...r.items.flatMap((x) => x.who)])];
  const first = (n: string) => n.trim().toLowerCase().split(/\s+/)[0]!;
  return said.map((x) =>
    /^(?:me|i|myself)$/i.test(x)
      ? 'me'
      : /^(?:everyone|everybody|all)$/i.test(x)
        ? 'everyone'
        : (all.find((n) => n.toLowerCase() === x.toLowerCase()) ??
          all.find((n) => first(n) === first(x) && (!/\s/.test(n) || !/\s/.test(x))) ??
          x),
  );
};
const restWords = (r: KeptMeeting, today: string): string => {
  const open = r.items.filter((x) => x.kind === 'task' && isOpen(x) && x.ask === undefined);
  const late = open.filter((x) => standOf(x, today) === 'late').length;
  return open.length === 0 ? ' Nothing is left to do.' : ` ${open.length} still to do${late > 0 ? `, ${late} of them late` : ''}.`;
};
/** Asked, and nothing changes. */
async function answer(c: Where, me: string, r: KeptMeeting, x: MeetingChange, today: string): Promise<Changed> {
  const quiet = { meeting: r, quiet: true as const };
  const on = r.items.filter((i) => i.off !== true && i.ask === undefined);
  const open = on.filter((i) => isOpen(i) && i.kind === 'task');
  const mine = r.by === me;
  const line = (i: Item): string => `“${i.text}”${i.by !== undefined ? ` by ${dayWords(i.by)}` : ''}`;
  if (x.kind === 'late') {
    const late = open.filter((i) => ['late', 'stuck'].includes(standOf(i, today)));
    return {
      ...quiet,
      show: 'late',
      lit: late.map((i) => i.id),
      said:
        late.length === 0
          ? 'Nothing is late.'
          : `${plural(late.length, 'thing')} ${late.length === 1 ? 'is' : 'are'} late: ${listOf(late.slice(0, 4).map((i) => `“${i.text}”${i.who.length > 0 ? ` (${listOf(i.who)})` : ''}`))}.`,
    };
  }
  if (x.kind === 'agenda') {
    const a = agendaOf(r.items, r.sessions, today, r.next);
    const n = a.questions.length + a.waiting.length + a.due.length;
    return {
      ...quiet,
      show: 'agenda',
      said: n === 0 ? 'Nothing is open from last time.' : `${plural(n, 'thing')} from last time to begin with.`,
    };
  }
  if (x.kind === 'has') {
    if (x.who === undefined || x.who === '')
      return { ...quiet, show: 'people', said: `${countWords(r.items)}.`.replace(/^\.$/, 'Nothing yet.') };
    const who = named(r, [x.who])[0]!;
    const has = open.filter((i) => i.who.includes(who) || i.who.includes('everyone'));
    const name = who === 'me' ? (mine ? 'You have' : 'Whoever brought the notes has') : `${who} has`;
    return {
      ...quiet,
      who,
      lit: has.map((i) => i.id),
      said:
        has.length === 0
          ? `${name} nothing to do from this meeting.`
          : `${name} ${plural(has.length, 'thing')} to do: ${listOf(has.slice(0, 5).map(line))}.`,
    };
  }
  if (x.kind === 'open' || x.kind === 'decided') {
    const want = (i: Item): boolean => (x.kind === 'decided' ? i.kind === 'decision' : isOpen(i) && i.kind !== 'decision');
    const all = on.filter((i) => want(i) && (x.about === undefined || touches(i, x.about)));
    const others = await foundIn(c, x.kind, x.about, r.meetingId);
    const own = all.filter((i) => i.now === undefined);
    return {
      ...quiet,
      show: x.kind,
      lit: all.map((i) => i.id),
      ...(others.length > 0 && x.about !== undefined ? { found: others } : {}),
      said:
        own.length === 0
          ? x.about !== undefined
            ? `Nothing about “${x.about}” ${x.kind === 'decided' ? 'was decided' : 'is open'} here.${others.length > 0 ? ' Another meeting has something:' : ''}`
            : x.kind === 'decided'
              ? 'Nothing was decided.'
              : 'Nothing is open.'
          : x.about !== undefined
            ? `${listOf(own.slice(0, 4).map((i) => `“${i.text}”`))}.`
            : x.kind === 'decided'
              ? `${plural(own.length, 'thing')} ${own.length === 1 ? 'was' : 'were'} decided.`
              : `${plural(own.length, 'thing')} ${own.length === 1 ? 'is' : 'are'} open.`,
    };
  }
  if (x.kind === 'next') {
    const soon = open
      .filter((i) => i.by !== undefined)
      .sort((a, b) => a.by!.localeCompare(b.by!))
      .slice(0, 5);
    return {
      ...quiet,
      lit: soon.map((i) => i.id),
      said:
        soon.length === 0
          ? 'Nothing has a day yet.'
          : `Next: ${listOf(soon.map((i) => `${line(i)}${i.who.length > 0 ? ` (${listOf(i.who)})` : ''}`))}.`,
    };
  }
  const doneN = on.filter((i) => i.kind === 'task' && i.done !== undefined).length;
  return {
    ...quiet,
    said: `${doneN} of ${on.filter((i) => i.kind === 'task').length} done.${restWords(r, today)}${open.some((i) => carried(i, r.sessions) >= 3) ? ` ${plural(open.filter((i) => carried(i, r.sessions) >= 3).length, 'thing')} came up in three meetings or more.` : ''}`,
  };
}
/** Is it about this? Most words that were said stand in it, or in the line it was read from. */
export const touches = (i: Pick<Item, 'text' | 'about' | 'line'>, about: string): boolean =>
  same(about, `${i.text} ${i.about ?? ''} ${i.line}`) >= 0.6;
/** What was decided, or is open, in all meetings that are kept here; the newest first. */
export async function foundIn(
  c: Where,
  what: 'decided' | 'open' | 'has',
  about: string | undefined,
  but?: string,
): Promise<readonly Found[]> {
  const out: Found[] = [];
  for (const r of await allMeetings(c)) {
    if (r.kept === undefined || r.meetingId === but) continue;
    for (const i of r.items) {
      if (i.off === true || i.ask !== undefined) continue;
      if (what === 'decided' ? i.kind !== 'decision' : i.kind === 'decision' || !isOpen(i)) continue;
      if (
        what === 'has'
          ? !i.who.some(
              (w) => w.toLowerCase() === about?.toLowerCase() || w.toLowerCase().split(/\s+/)[0] === about?.toLowerCase().split(/\s+/)[0],
            )
          : about !== undefined && !touches(i, about)
      )
        continue;
      const s = r.sessions.find((y) => y.no === i.from);
      const now = i.now === undefined ? undefined : r.items.find((y) => y.id === i.now)?.text;
      out.push({
        meetingId: r.meetingId,
        name: r.name,
        day: s?.day ?? r.at.slice(0, 10),
        id: i.id,
        kind: i.kind,
        text: i.text,
        line: i.line,
        who: i.who,
        ...(i.by !== undefined ? { by: i.by } : {}),
        ...(i.done !== undefined ? { done: i.done } : {}),
        ...(now !== undefined ? { now } : {}),
      });
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day)).slice(0, 12);
}

/** A person says that this is what was agreed: from now on it is followed. */
export async function useMeeting(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptMeeting> {
  return changeMeeting(c, id, (r) => {
    if (r.ended !== undefined) return refuse('This meeting is closed.', 'ended');
    if (!yes) {
      const { kept: _k, ...rest } = r;
      return { ...rest, changed: now.toISOString() };
    }
    if (r.maybe !== undefined) return refuse('Say first whether these are the next notes of the same meeting.', 'maybe');
    const n = r.items.filter((x) => x.off !== true && x.ask !== undefined).length;
    if (n > 0) return refuse(`${plural(n, 'line')} ${n === 1 ? 'waits' : 'wait'} for a word from you first.`, 'asks');
    if (r.items.every((x) => x.off === true)) return refuse('There is nothing in it yet.', 'nothing');
    return { ...r, kept: r.kept ?? { at: now.toISOString(), by }, changed: now.toISOString() };
  });
}
export const endMeeting = (c: Where, id: string, by: string, now = new Date()): Promise<KeptMeeting> =>
  changeMeeting(c, id, (r) => (r.ended !== undefined ? r : { ...r, ended: { at: now.toISOString(), by }, changed: now.toISOString() }));
export const seenMeeting = (c: Where, id: string, now = new Date()): Promise<KeptMeeting> =>
  changeMeeting(c, id, (r) => ({ ...r, seen: now.toISOString() }));

/** What somebody says on their own page. */
export async function hear(c: Where, id: string, who: string, n: Omit<News, 'at' | 'who'>, now = new Date()): Promise<KeptMeeting> {
  return changeMeeting(c, id, (r) => {
    const s = r.items.find((x) => x.id === n.item && x.off !== true && x.ask === undefined && x.kind === 'task');
    if (r.ended !== undefined || s === undefined || !(s.who.includes(who) || s.who.includes('everyone')))
      return refuse('That is not yours any more.', 'not_yours');
    const heard = { at: now.toISOString(), by: who };
    const next: Item =
      n.did === 'done'
        ? { ...without(s, 'stuck'), done: dayOf(r, now), heard }
        : n.did === 'undone'
          ? { ...without(s, 'done', 'doneIn'), heard }
          : n.did === 'until'
            ? {
                ...without(s, 'stuck', 'done', 'byWords'),
                ...(s.by !== undefined && s.by !== n.until ? { was: [...(s.was ?? []), s.by].slice(-12) } : {}),
                by: n.until!,
                heard,
              }
            : { ...without(s, 'done'), stuck: (n.why ?? '').slice(0, 200) || 'No reason given', heard };
    return {
      ...r,
      changed: now.toISOString(),
      items: r.items.map((x) => (x.id === s.id ? next : x)),
      past: [...r.past, { at: now.toISOString(), was: wasOf(r) }].slice(-MEETINGS.past),
      news: [...r.news, { at: now.toISOString(), who, ...n }].slice(-MEETINGS.news),
    };
  });
}
/** Notes a person kept, each meeting once: a finished piece of work. */
export const meetingsIn = async (c: Where): Promise<readonly { readonly at: string }[]> =>
  (await allMeetings(c)).flatMap((r) =>
    r.kept === undefined ? [] : [{ at: r.kept.at }, ...r.sessions.slice(1).map((s) => ({ at: s.at }))],
  );
export { pathFor, peopleHere };
