/**
 * ADR 0164 to 0167 — the meetings of a workspace.
 *
 *   meetings/<mt_…>.json   one series of meetings: what was decided, who does what by when, what is open, from which line of the notes, and what became of it
 *
 * The notes themselves are not kept whole: each thing keeps the line it was read from, and what nothing was read from is kept as a list of lines.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Item, Match, Session } from '@xo/agreed';
import { NotFoundError } from '@xo/errors';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';

export const MEETINGS = { kept: 200, past: 20, rounds: 60, news: 60, sessions: 120, items: 600 } as const;
export const AGREED_PUBLIC_PREFIX = '/agreed/';

export interface KeptSession extends Session {
  readonly at: string;
  readonly by: string;
  readonly how: 'listed' | 'loose' | 'said';
  /** What the program saw between these notes and what was open. */
  readonly matches: readonly Match[];
  /** The assistant that handed the notes over. */
  readonly handed?: string;
  /** A model read lines the program could not. */
  readonly byModel?: true;
}
export interface News {
  readonly at: string;
  readonly who: string;
  readonly item: string;
  readonly did: 'done' | 'undone' | 'until' | 'stuck';
  readonly until?: string;
  readonly why?: string;
}
/** One time people were written to. */
export interface Round {
  readonly no: number;
  readonly at: string;
  readonly by: string;
  readonly jobId?: string;
  readonly to: readonly string[];
  readonly lines: Readonly<Record<string, readonly string[]>>;
  readonly pages: Readonly<Record<string, string>>;
}
export interface KeptMeeting {
  readonly schema: 'xo.meeting.v1';
  readonly meetingId: string;
  readonly at: string;
  readonly by: string;
  readonly changed: string;
  readonly timezone: string;
  readonly name: string;
  /** Nobody said what it is called. */
  readonly unnamed?: true;
  readonly items: readonly Item[];
  readonly sessions: readonly KeptSession[];
  /** The day of the next one. */
  readonly next?: string;
  /** A person says that this is what was agreed. */
  readonly kept?: { readonly at: string; readonly by: string };
  readonly ended?: { readonly at: string; readonly by: string };
  /** It may be the next one of a meeting that is kept: a person says. */
  readonly maybe?: string;
  /** These notes were put behind the ones of another meeting: whoever asks for them is shown that one. */
  readonly went?: string;
  readonly past: readonly { readonly at: string; readonly was: Pick<KeptMeeting, 'items' | 'sessions' | 'name' | 'next' | 'unnamed'> }[];
  readonly secret: string;
  readonly rounds: readonly Round[];
  readonly news: readonly News[];
  readonly seen?: string;
}
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newMeetingId = (): string => `mt_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const meetingKey = (id: string): string => {
  if (!/^mt_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('there is no such meeting');
  return `meetings/${id}.json`;
};
export async function getMeeting(c: Where, id: string): Promise<KeptMeeting> {
  const r = await readDoc<KeptMeeting>(state(c), meetingKey(id));
  if (r === undefined) throw new NotFoundError('there is no such meeting');
  return r.went !== undefined && r.went !== id ? getMeeting(c, r.went) : r;
}
export const allMeetings = async (c: Where): Promise<KeptMeeting[]> =>
  (await listDocs<KeptMeeting>(state(c), 'meetings'))
    .filter((r) => r.went === undefined)
    .sort((a, b) => b.changed.localeCompare(a.changed));
export async function changeMeeting(c: Where, id: string, f: (r: KeptMeeting) => KeptMeeting | Promise<KeptMeeting>): Promise<KeptMeeting> {
  id = (await getMeeting(c, id)).meetingId;
  const r = await updateDoc<KeptMeeting>(state(c), c.workspace.workspaceId, meetingKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('there is no such meeting');
    return f(now);
  });
  return r!;
}
export async function keepMeeting(c: Where, r: KeptMeeting): Promise<KeptMeeting> {
  await updateDoc<KeptMeeting>(state(c), c.workspace.workspaceId, meetingKey(r.meetingId), () => r);
  // notes nobody kept make room, the oldest first
  const loose = (await allMeetings(c)).filter((x) => x.kept === undefined && x.rounds.length === 0 && x.meetingId !== r.meetingId);
  for (const x of loose.slice(MEETINGS.kept)) await state(c).delete(meetingKey(x.meetingId));
  return r;
}

// ---- links -----------------------------------------------------------------------------------------------------------------------------------

export const personKey = (name: string): string => `p${createHash('sha256').update(name.trim().toLowerCase()).digest('hex').slice(0, 16)}`;
const mac = (r: Pick<KeptMeeting, 'meetingId' | 'secret'>, person: string): string =>
  createHmac('sha256', r.secret).update(`${r.meetingId}.${person}`).digest('base64url');
export const pathFor = (c: Where, r: Pick<KeptMeeting, 'meetingId' | 'secret'>, name: string): string =>
  `${AGREED_PUBLIC_PREFIX}${c.workspace.workspaceId}.${r.meetingId}.${personKey(name)}.${mac(r, personKey(name))}`;
/** Everybody with something to do here, by what they are called in the notes. */
export const peopleOf = (r: Pick<KeptMeeting, 'items'>): string[] =>
  [...new Set(r.items.filter((x) => x.kind === 'task' && x.off !== true && x.ask === undefined).flatMap((x) => x.who))].filter(
    (w) => w !== 'me' && w !== 'everyone',
  );
export interface Opened {
  readonly c: Where;
  readonly r: KeptMeeting;
  readonly who: string;
}
/** What a link opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openAgreed(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', meetingId = '', person = '', given = '', ...rest] = token.split('.');
  if (rest.length > 0 || !/^mt_[0-9a-f]{20}$/.test(meetingId) || !/^p[0-9a-f]{16}$/.test(person) || !/^[A-Za-z0-9_-]{43}$/.test(given))
    return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const r = await readDoc<KeptMeeting>(state(c), meetingKey(meetingId));
  if (r === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(r, person))];
  if (a.length !== b.length || !timingSafeEqual(a, b) || r.ended !== undefined || r.kept === undefined) return undefined;
  const who = peopleOf(r).find((n) => personKey(n) === person);
  return who === undefined ? undefined : { c, r, who };
}
