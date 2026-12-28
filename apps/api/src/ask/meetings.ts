/**
 * ADR 0164 to 0166 — the part of the Ask box that takes the notes of a meeting, wherever they were written, and what is said and asked about it later: "the grinder
 * is ordered", "what did we decide about the prices?", "prepare the next team meeting".
 */
import { asksAgreed, notesIn, readMeetingChange, same, type Agreed, type MeetingChange } from '@xo/agreed';
import { XoError } from '@xo/errors';
import { rootsOf } from '@xo/roads';
import type { GovernedDeps } from '../chat/governed.js';
import { recordMeeting } from '../meetings/audit.js';
import { linesByModel } from '../meetings/model.js';
import { doAll, doTo, foundIn, showMeeting, startMeeting, type Changed } from '../meetings/service.js';
import { allMeetings, getMeeting, type KeptMeeting } from '../meetings/store.js';
import { peopleHere } from '../roads/people.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { worldWith } from '../whole-jobs/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { monthFirst } from './roads.js';
import { asksWhatGoes, asksWhatWasDone } from './ways.js';

export interface MeetingAskOptions {
  readonly timezone: string;
  /** The meeting the last answer was. */
  readonly last?: string | undefined;
  /** The last answer was something else that is spoken of on: only notes and plain questions about a meeting are taken here. */
  readonly beside?: boolean;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export async function meetingAnswer(
  c: Where,
  me: string,
  r: KeptMeeting,
  more: Partial<Omit<Changed, 'meeting'>> = {},
  now = new Date(),
): Promise<AskAnswer> {
  return {
    kind: 'meeting',
    meetingId: r.meetingId,
    name: r.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.item !== undefined ? { item: more.item } : {}),
    ...(more.who !== undefined ? { who: more.who } : {}),
    ...(more.show !== undefined ? { open: more.show } : {}),
    ...(more.lit !== undefined ? { lit: more.lit } : {}),
    ...(more.ask !== undefined ? { ask: more.ask } : {}),
    ...(more.found !== undefined ? { found: more.found } : {}),
    meeting: await showMeeting(c, r, me, { now }),
  };
}
/** Notes are read; the lines the program could not place may be looked at by the workspace's model, and every one of those is asked about. */
export async function keepNotes(
  c: Where,
  me: string,
  read: Agreed,
  o: MeetingAskOptions & { readonly handed?: string },
): Promise<KeptMeeting> {
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  let got = read;
  const lines = read.left.filter((l) => l.why !== 'done').length;
  if (lines >= 2 && o.model !== undefined) {
    const model = await o.model();
    if (model !== undefined) {
      o.onModel?.();
      got = (await linesByModel(model, read, read.day ?? today)) ?? read;
    }
  }
  const r = await startMeeting(c, me, got, {
    timezone: o.timezone,
    now,
    ...(o.handed !== undefined ? { handed: o.handed } : {}),
    ...(got !== read ? { byModel: true } : {}),
  });
  await recordMeeting(c, me, 'meeting.made', r.meetingId, {
    how: o.handed !== undefined ? 'handed' : read.how,
    items: r.items.length,
    left: r.sessions[0]!.left.length,
  });
  return r;
}
const MEETING = /\b(?:meeting|minutes|notes|call|stand-?up|sync|huddle|retro|last\s+time|agreed|agree|decided?|decisions?)\b/i;
/** Which one is meant: by the words of its name; "the last meeting" is the newest. */
export function meetingNamed(text: string, all: readonly KeptMeeting[]): KeptMeeting | undefined {
  if (all.length === 0) return undefined;
  const said = rootsOf(text);
  const small = new Set(rootsOf('meeting weekly call sync notes team next last our the'));
  const hits = all
    .map((r) => ({ r, n: rootsOf(r.name).filter((w) => !small.has(w) && said.includes(w)).length }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n);
  if (hits[0] !== undefined) return hits[0].r;
  // "the team meeting", where one of them is called so
  const plain = all.find((r) => new RegExp(`\\b${r.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text));
  return plain;
}
const NOTES_FILE = /\b(?:notes?|minutes|meeting|transcript|protocol|recap|who does what|to-?dos?|action|agreed|decided|keep)\b/i;
export async function meetingFromFile(
  c: Where,
  me: string,
  text: string,
  body: string,
  o: MeetingAskOptions,
): Promise<AskAnswer | undefined> {
  if (text.length > 300 || (text !== '' && !NOTES_FILE.test(text))) return undefined;
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  const n = notesIn(body, { today, monthFirst: monthFirst(o.timezone), people: peopleHere(await worldWith(c, me), today) });
  if (n === undefined || (!n.sure && text === '')) return undefined;
  return meetingAnswer(c, me, await keepNotes(c, me, n.read, o), {}, now);
}

export async function askForMeeting(c: Where, me: string, text: string, o: MeetingAskOptions): Promise<AskAnswer | undefined> {
  if (asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined) return undefined;
  const now = o.now ?? new Date();
  const today = nowIn(o.timezone, now).day;
  const long = text.includes('\n') || text.length > 160;
  if (long) {
    const people = peopleHere(await worldWith(c, me), today);
    const n = notesIn(text, { today, monthFirst: monthFirst(o.timezone), people });
    if (n !== undefined && (n.sure || o.beside !== true)) return meetingAnswer(c, me, await keepNotes(c, me, n.read, o), {}, now);
  }
  if (text.length > 700 || o.beside === true) return o.beside === true ? asked(c, me, text, now) : undefined;
  if (o.last !== undefined) {
    const last = await getMeeting(c, o.last).catch(() => undefined);
    if (last !== undefined && last.ended === undefined) {
      const x = readMeetingChange(text, last.items, {
        today: nowIn(last.timezone, now).day,
        monthFirst: monthFirst(o.timezone),
        people: [...last.sessions.flatMap((s) => s.people), ...peopleHere(await worldWith(c, me), today)],
      });
      if (x.changes.length > 0) return changed(c, me, last, x.changes, x.missed, now);
      if (speaksOf(text, last))
        return meetingAnswer(
          c,
          me,
          last,
          {
            said: 'XO did not see what to change. Say it with the thing, like “the grinder is ordered” or “Anna needs until Friday”, or tap it.',
            quiet: true,
          },
          now,
        );
    }
  }
  return asked(c, me, text, now);
}
/** A question about what was agreed, in any conversation: only where a meeting that is kept has something to say to it. */
async function asked(c: Where, me: string, text: string, now: Date): Promise<AskAnswer | undefined> {
  if (text.length > 200) return undefined;
  const q = asksAgreed(text);
  if (q === undefined) return undefined;
  const all = (await allMeetings(c)).filter((r) => r.kept !== undefined && r.ended === undefined);
  if (all.length === 0) return undefined;
  const one = meetingNamed(text, all);
  const said = MEETING.test(text);
  if (q.kind === 'decided' || q.kind === 'open') {
    if (!said && one === undefined) return undefined;
    const found = await foundIn(c, q.kind, q.about);
    if (q.about !== undefined && found.length === 0) {
      // it was plainly asked what was decided, and nothing was
      const r = one ?? all[0]!;
      return q.kind === 'decided'
        ? meetingAnswer(
            c,
            me,
            r,
            {
              quiet: true,
              show: 'decided',
              lit: [],
              said: `Nothing about “${q.about}” was decided in ${all.length === 1 ? `“${r.name}”` : `any of the ${all.length} meetings kept here`}.`,
            },
            now,
          )
        : undefined;
    }
    const r = one ?? (q.about === undefined ? all[0]! : (all.find((y) => y.meetingId === found[0]!.meetingId) ?? all[0]!));
    return changed(c, me, r, [q], [], now);
  }
  if (q.kind === 'agenda') {
    const r = one ?? (all.length === 1 && said ? all[0] : undefined);
    return r === undefined ? undefined : changed(c, me, r, [q], [], now);
  }
  if (q.kind === 'has') {
    const mine = q.who === 'me';
    if (q.who === undefined || q.who === '') return said || one !== undefined ? changed(c, me, one ?? all[0]!, [q], [], now) : undefined;
    const has = all.filter((r) =>
      r.items.some(
        (x) =>
          x.kind === 'task' &&
          x.done === undefined &&
          x.off !== true &&
          x.ask === undefined &&
          x.who.some((w) =>
            mine
              ? w === 'me' && r.by === me
              : same(w, q.who!) === 1 || w.toLowerCase().split(/\s+/)[0] === q.who!.toLowerCase().split(/\s+/)[0],
          ),
      ),
    );
    // somebody of a meeting who has nothing left is answered too
    const there = mine
      ? undefined
      : all.find((r) =>
          r.items.some(
            (x) =>
              x.kind === 'task' &&
              x.off !== true &&
              x.who.some((w) => w.toLowerCase().split(/\s+/)[0] === q.who!.toLowerCase().split(/\s+/)[0]),
          ),
        );
    const r = has.find((x) => x.meetingId === one?.meetingId) ?? has[0] ?? there;
    return r === undefined || (mine && !said) ? undefined : changed(c, me, r, [q], [], now);
  }
  if (q.kind === 'late' || q.kind === 'how') return one !== undefined ? changed(c, me, one, [q], [], now) : undefined;
  return undefined;
}
/** How far something is, said wherever the conversation was: only where one meeting plainly has it. */
export async function meetingNews(c: Where, me: string, text: string, o: MeetingAskOptions): Promise<AskAnswer | undefined> {
  if (text.length > 300 || text.includes('\n') || /\?\s*$/.test(text)) return undefined;
  if (
    !/\b(?:done|finished|ready|longer|stuck|later|\p{L}{2,}ed|built|made|found|bought|paid|sent|written|chosen|spoke|told|until|by)\b/iu.test(
      text,
    )
  )
    return undefined;
  const now = o.now ?? new Date();
  const hits = (await allMeetings(c))
    .filter((r) => r.kept !== undefined && r.ended === undefined)
    .flatMap((r) => {
      const x = readMeetingChange(text, r.items, { today: nowIn(r.timezone, now).day, people: r.sessions.flatMap((s) => s.people) });
      const ids = x.changes.flatMap((y) => ('items' in y ? y.items : 'item' in y ? [y.item] : []));
      return x.changes.length > 0 &&
        x.changes.every((y) => y.kind === 'done' || y.kind === 'by' || y.kind === 'stuck') &&
        ids.length > 0 &&
        ids.every((i) => plainly(text, r, i))
        ? [{ r, x }]
        : [];
    });
  return hits.length === 1 ? changed(c, me, hits[0]!.r, hits[0]!.x.changes, hits[0]!.x.missed, now) : undefined;
}
async function changed(
  c: Where,
  me: string,
  r: KeptMeeting,
  all: readonly MeetingChange[],
  missed: readonly string[],
  now: Date,
): Promise<AskAnswer> {
  try {
    const did =
      all.length === 1 && missed.length === 0
        ? await doTo(c, me, r.meetingId, all[0]!, now)
        : await doAll(c, me, r.meetingId, all, missed, now);
    if (did.quiet !== true) for (const x of all) await recordMeeting(c, me, 'meeting.changed', did.meeting.meetingId, { how: x.kind });
    const { meeting, ...more } = did;
    return await meetingAnswer(c, me, meeting, more, now);
  } catch (e) {
    // it was plainly meant for this meeting, and cannot be done: that is the answer
    if (e instanceof XoError) return meetingAnswer(c, me, r, { said: e.message, quiet: true }, now);
    throw e;
  }
}
/** Something in it is named: a thing to do, a person of it. */
function speaksOf(text: string, r: KeptMeeting): boolean {
  if (
    text.length > 200 ||
    /^(?:write|draft|make|create|show me (?:a|the) (?:chart|picture)|how (?:much|many)|chart|plot|translate|send an?\s+email)\b/i.test(text)
  )
    return false;
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return (
    r.items.some((x) => x.off !== true && x.kind === 'task' && same(x.text, text) >= 0.6) ||
    r.items.some((x) => x.who.some((w) => w !== 'me' && words.includes(w.toLowerCase().split(/\s+/)[0]!)))
  );
}
/** Nearly all the words of the thing were said, and more than one. */
function plainly(text: string, r: KeptMeeting, id: string): boolean {
  const own = [...new Set(rootsOf(r.items.find((x) => x.id === id)?.text ?? ''))];
  const said = new Set(rootsOf(text));
  const got = own.filter((w) => said.has(w)).length;
  return got >= 2 && got >= own.length * 0.6;
}
