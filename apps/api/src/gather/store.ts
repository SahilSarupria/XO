/**
 * ADR 0146, 0147 — what is kept of asking people for something: what is asked, who is asked and how far each of them is.
 *
 *   gatherings/<ga_…>.json     what is asked, of whom, by when; every answer with its day; what stands in the list already
 *
 * A link opens one person's page and nothing else. It is worked out from a secret of the gathering, so it can be put in a reminder again
 * without being kept anywhere; a new secret ends every link there is. Files people send are documents of the workspace.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { NotFoundError } from '@xo/errors';
import type { Ask, Person } from '@xo/gather';
import type { Cond, Want } from '@xo/ways';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { workspaceStateStore } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const GATHER_PUBLIC_PREFIX = '/asked/';
export const KEPT = { gatherings: 100, files: 4, bytes: 15 * 1024 * 1024, aMinute: 40, aDay: 400, openADay: 4_000, daysAfter: 30 } as const;

export interface Gathering {
  readonly schema: 'xo.gathering.v1';
  readonly gatherId: string;
  readonly name: string;
  readonly asked: string;
  readonly by: string;
  readonly at: string;
  readonly timezone: string;
  /** People of a list, each with a page of their own; or one page anybody with the link may fill in. */
  readonly mode: 'list' | 'open';
  readonly about?: string;
  /** What the list is called. */
  readonly list?: string;
  /** The column its people are known by, and the one with their address. */
  readonly key?: string;
  readonly mail?: string;
  readonly where: readonly Cond[];
  readonly top?: Want['top'];
  readonly asks: readonly Ask[];
  readonly until?: string;
  readonly again?: number;
  readonly purpose?: string;
  readonly check?: true;
  /** Who asks, as their page says it. */
  readonly sender: string;
  /** What is usual in a column of numbers, and which way round its days are: so that a page needs no list. */
  readonly usual: Readonly<Record<string, readonly number[]>>;
  readonly order: Readonly<Record<string, 'dmy' | 'mdy'>>;
  readonly secret: string;
  readonly people: readonly Person[];
  readonly how: 'mail' | 'links';
  readonly jobId?: string;
  /** The last day the pages open. */
  readonly closes: string;
  /** Answers go into the list by themselves where its cell is empty. */
  readonly fill: boolean;
  readonly filled?: { readonly sourceId: string; readonly at: string; readonly cells: number };
  /** What the one who asked has seen: done and to be looked at, then. */
  readonly seen?: { readonly at: string; readonly done: number };
  readonly ended?: string;
}
export const state = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
export const newGatherId = (): string => `ga_${randomBytes(10).toString('hex')}`;
export const newSecret = (): string => randomBytes(32).toString('base64url');
export const gatherKey = (id: string): string => {
  if (!/^ga_[0-9a-f]{20}$/.test(id)) throw new NotFoundError('nothing like that is being asked for');
  return `gatherings/${id}.json`;
};
export async function getGathering(c: Where, id: string): Promise<Gathering> {
  const g = await readDoc<Gathering>(state(c), gatherKey(id));
  if (g === undefined) throw new NotFoundError('nothing like that is being asked for');
  return g;
}
export const allGatherings = async (c: Where): Promise<Gathering[]> =>
  (await listDocs<Gathering>(state(c), 'gatherings')).sort((a, b) => b.at.localeCompare(a.at));
export async function changeGathering(c: Where, id: string, f: (g: Gathering) => Gathering | Promise<Gathering>): Promise<Gathering> {
  const g = await updateDoc<Gathering>(state(c), c.workspace.workspaceId, gatherKey(id), async (now) => {
    if (now === undefined) throw new NotFoundError('nothing like that is being asked for');
    return f(now);
  });
  return g!;
}
export const changePerson = (g: Gathering, id: string, f: (p: Person) => Person): Gathering => ({
  ...g,
  people: g.people.map((p) => (p.id === id ? f(p) : p)),
});

// ---- links ----------------------------------------------------------------------------------------------------------------------------

/** The one page anybody may open, where there is no list. */
export const ANYBODY = 'open';
const mac = (g: Gathering, person: string): string => createHmac('sha256', g.secret).update(`${g.gatherId}.${person}`).digest('base64url');
export const tokenFor = (c: Where, g: Gathering, person: string): string =>
  `${c.workspace.workspaceId}.${g.gatherId}.${person}.${mac(g, person)}`;
export const pathFor = (c: Where, g: Gathering, person: string): string => `${GATHER_PUBLIC_PREFIX}${tokenFor(c, g, person)}`;
const trim = (s: string | undefined): string => (s ?? '').trim().replace(/\/+$/, '');
/** Where the pages stand on the internet, or nothing where nobody said: a letter needs a whole address. */
export const publicApi = (env: Where['env']): string | undefined => {
  const api = trim(env['XO_PUBLIC_API_URL']) || (trim(env['XO_PUBLIC_BASE_URL']) !== '' ? `${trim(env['XO_PUBLIC_BASE_URL'])}/api` : '');
  return api === '' ? undefined : api;
};

export interface Opened {
  readonly c: Where;
  readonly g: Gathering;
  /** None on the page anybody may open. */
  readonly person?: Person;
}
/** What a token opens, or nothing for any that opens nothing: the caller says one thing for all of them. */
export async function openPage(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Where['env'],
  token: string,
  today: string,
): Promise<Opened | undefined> {
  const [workspaceId = '', gatherId = '', person = '', given = '', ...rest] = token.split('.');
  if (
    rest.length > 0 ||
    !/^ga_[0-9a-f]{20}$/.test(gatherId) ||
    !/^(?:open|p[0-9a-z]{8,32})$/.test(person) ||
    !/^[A-Za-z0-9_-]{43}$/.test(given)
  )
    return undefined;
  const ws = await workspaces.get(workspaceId).catch(() => undefined);
  if (ws === undefined || !ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig, env };
  const g = await readDoc<Gathering>(state(c), gatherKey(gatherId));
  if (g === undefined) return undefined;
  const [a, b] = [Buffer.from(given), Buffer.from(mac(g, person))];
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  if (g.ended !== undefined || g.closes < today) return undefined;
  if (person === ANYBODY) return g.mode === 'open' ? { c, g } : undefined;
  const p = g.people.find((x) => x.id === person);
  return p === undefined ? undefined : { c, g, person: p };
}

const lately = new Map<string, number[]>();
/** Too many in a minute, or in a day, through one link. Kept in this process; a restart forgets it. */
export function tooMany(id: string, open: boolean, now = Date.now()): boolean {
  const day = (lately.get(id) ?? []).filter((t) => t > now - 86_400_000);
  if (
    day.length >= (open ? KEPT.openADay : KEPT.aDay) ||
    day.filter((t) => t > now - 60_000).length >= (open ? KEPT.aMinute * 3 : KEPT.aMinute)
  )
    return true;
  lately.set(id, [...day, now]);
  if (lately.size > 10_000) lately.delete(lately.keys().next().value!);
  return false;
}
