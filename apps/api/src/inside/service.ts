/**
 * ADR 0123 — XO inside the assistant a person already uses. Whoever manages the workspace switches it on and says whose assistants may
 * be used; then each person signs in from their own, as themselves, and it can do what they may do, less what only a person decides.
 *
 *   inside/settings.json        whether it is on, whether work may be started from an assistant, whose assistants besides the known ones
 *   inside/links/<il_…>.json    one person's one assistant: digests of its credentials, when it was last used, how often for what
 *
 * What holds: the person's place in the workspace is looked up at every call, so it ends the moment they leave; a credential is kept only
 * as a digest and lasts an hour; one that was already exchanged and comes again ends the link, because two are holding it.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ResidencyPolicy } from '@xo/ai-core';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord, type WorkspaceRole, type WorkspaceStore } from '../workspace/workspace.js';
import { KNOWN, LOOPBACK, provesChallenge, returnAddress, sameReturn, type SignIn } from './signin.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const INSIDE_LIMITS = {
  accessSeconds: 3600,
  codeMinutes: 5,
  /** Not used for this long, a link stops by itself. */
  idleDays: 90,
  days: 365,
  each: 10,
  hosts: 20,
  /** A credential exchanged a moment ago may come once more: the answer to the exchange can be lost on the way. */
  graceSeconds: 60,
} as const;

export interface Settings {
  readonly schema: 'xo.inside-settings.v1';
  readonly on: boolean;
  /** Whether a person may start work from their assistant. */
  readonly start: boolean;
  /** Whose assistants besides the known ones, by the address they return to. */
  readonly hosts: readonly string[];
  readonly by: string;
  readonly at: string;
}
export interface Link {
  readonly schema: 'xo.inside-link.v1';
  readonly linkId: string;
  readonly person: string;
  /** Who the person was signed in as when they said yes. */
  readonly principal?: { readonly kind: string; readonly orgId?: string };
  /** What the app calls itself, and the address it returns to, which is what can be known of it. */
  readonly app: string;
  readonly host: string;
  readonly clientId: string;
  readonly madeAt: string;
  readonly endsAt: string;
  readonly code?: { readonly sha: string; readonly until: string; readonly challenge: string; readonly redirect: string };
  readonly access?: { readonly sha: string; readonly until: string };
  readonly refresh?: { readonly sha: string };
  readonly before?: { readonly sha: string; readonly at: string };
  readonly lastUsedAt?: string;
  /** By month, how often for what. Never what was asked. */
  readonly used: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly ended?: { readonly at: string; readonly by: string; readonly why?: 'twice' };
}

const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const SETTINGS = 'inside/settings.json';
const LINK = /^il_[0-9a-f]{20}$/;
const linkKey = (id: string) => {
  if (!LINK.test(id)) throw new NotFoundError('no such assistant');
  return `inside/links/${id}.json`;
};
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (secret: string, digest: string | undefined) =>
  digest !== undefined && timingSafeEqual(Buffer.from(sha(secret), 'hex'), Buffer.from(digest, 'hex'));
const secret = () => randomBytes(32).toString('base64url');
const later = (now: Date, seconds: number) => new Date(now.getTime() + seconds * 1000).toISOString();
export const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};

export const readSettings = async (c: Where): Promise<Settings | undefined> => readDoc<Settings>(store(c), SETTINGS);
/** What keeps it from being switched on here, if anything. */
export const standsInTheWay = (residency: ResidencyPolicy, api: string): 'stays_here' | 'no_address' | undefined =>
  residency.mode === 'strict_local' ? 'stays_here' : api === '' ? 'no_address' : undefined;

export async function setSettings(
  c: Where,
  i: { readonly on: boolean; readonly start: boolean; readonly hosts: readonly string[] },
  by: string,
  now = new Date(),
): Promise<Settings> {
  if (i.hosts.length > INSIDE_LIMITS.hosts)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, `up to ${INSIDE_LIMITS.hosts} other assistants are let in`);
  const s: Settings = {
    schema: 'xo.inside-settings.v1',
    on: i.on,
    start: i.start,
    hosts: [...new Set(i.hosts)],
    by,
    at: now.toISOString(),
  };
  await updateDoc<Settings>(store(c), c.workspace.workspaceId, SETTINGS, () => s);
  return s;
}
/** `someone.example`, from what a person typed: an address or a bare name. */
export function hostFrom(v: unknown): string {
  const t = typeof v === 'string' ? v.trim().toLowerCase() : '';
  const u = returnAddress(/^https?:\/\//.test(t) ? t : `https://${t}`);
  if (u === undefined || !u.hostname.includes('.') || u.port !== '')
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'an assistant is named by its web address, for example assistant.example.com');
  return u.hostname;
}
export const hostOf = (s: Pick<SignIn, 'redirect'>): string => new URL(s.redirect).hostname;
/** Who it is by the address it returns to: a known one, one a manager here let in, a program on the person's own computer, or neither. */
export function whoIs(
  host: string,
  settings: Settings | undefined,
): { readonly name: string; readonly how: 'known' | 'added' | 'own' } | undefined {
  const k = KNOWN.find((x) => x.host === host);
  if (k !== undefined) return { name: k.name, how: 'known' };
  if (LOOPBACK.has(host)) return { name: 'A program on this computer', how: 'own' };
  return settings?.hosts.includes(host) === true ? { name: host, how: 'added' } : undefined;
}

export const isLive = (l: Link, now = Date.now()): boolean =>
  l.ended === undefined &&
  Date.parse(l.endsAt) > now &&
  Date.parse(l.lastUsedAt ?? l.madeAt) + INSIDE_LIMITS.idleDays * 86_400_000 > now &&
  // allowed, and never fetched by the assistant
  (l.refresh !== undefined || (l.code !== undefined && Date.parse(l.code.until) > now));
export const listLinks = async (c: Where): Promise<Link[]> =>
  (await listDocs<Link>(store(c), 'inside/links')).sort((a, b) => (b.lastUsedAt ?? b.madeAt).localeCompare(a.lastUsedAt ?? a.madeAt));
async function change(c: Where, id: string, compute: (l: Link) => Link): Promise<Link> {
  return (await updateDoc<Link>(store(c), c.workspace.workspaceId, linkKey(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such assistant');
    return compute(cur);
  }))!;
}
export const endLink = (c: Where, id: string, by: string, why?: 'twice', now = new Date()): Promise<Link> =>
  change(c, id, (l) => {
    const { code: _c, access: _a, refresh: _r, before: _b, ...rest } = l;
    return l.ended !== undefined ? l : { ...rest, ended: { at: now.toISOString(), by, ...(why !== undefined ? { why } : {}) } };
  });

const token = (kind: 'xog' | 'xoa' | 'xof', c: Where, linkId: string, s: string) => `${kind}.${c.workspace.workspaceId}.${linkId}.${s}`;
function parts(kind: string, t: string): { readonly workspaceId: string; readonly linkId: string; readonly secret: string } | undefined {
  const [k, workspaceId = '', linkId = '', s = '', ...rest] = t.split('.');
  return k === kind && rest.length === 0 && /^ws_[0-9a-f]{32}$/.test(workspaceId) && LINK.test(linkId) && /^[A-Za-z0-9_-]{43}$/.test(s)
    ? { workspaceId, linkId, secret: s }
    : undefined;
}

/** A person's yes. The code goes back to the assistant through their browser, works once and for five minutes. */
export async function letIn(
  c: Where,
  s: SignIn,
  person: string,
  as?: { readonly kind: string; readonly orgId?: string },
  now = new Date(),
): Promise<{ readonly link: Link; readonly code: string }> {
  const settings = await readSettings(c);
  if (settings?.on !== true) refuse('this workspace has not switched on using XO from an assistant', 'off');
  const host = hostOf(s);
  const who = whoIs(host, settings);
  if (who === undefined) refuse(`${host} is not an assistant this workspace lets in`, 'not_let_in');
  const mine = (await listLinks(c)).filter((l) => l.person === person && isLive(l, now.getTime()));
  // the same assistant signing in again takes the place of its earlier sign-in; on one's own computer several programs may differ
  for (const l of mine.filter((l) => l.host === host && l.app === s.app.name)) await endLink(c, l.linkId, person, undefined, now);
  if (mine.length >= INSIDE_LIMITS.each) refuse(`up to ${INSIDE_LIMITS.each} assistants each: end one first`, 'too_many');
  const one = secret();
  const link: Link = {
    schema: 'xo.inside-link.v1',
    linkId: `il_${randomBytes(10).toString('hex')}`,
    person,
    ...(as !== undefined ? { principal: { kind: as.kind, ...(as.orgId !== undefined ? { orgId: as.orgId } : {}) } } : {}),
    app: s.app.name,
    host,
    clientId: sha(s.clientId),
    madeAt: now.toISOString(),
    endsAt: later(now, INSIDE_LIMITS.days * 86_400),
    code: { sha: sha(one), until: later(now, INSIDE_LIMITS.codeMinutes * 60), challenge: s.challenge, redirect: s.redirect },
    used: {},
  };
  await updateDoc<Link>(store(c), c.workspace.workspaceId, linkKey(link.linkId), () => link);
  return { link, code: token('xog', c, link.linkId, one) };
}

export interface Credentials {
  readonly access: string;
  readonly refresh: string;
  readonly seconds: number;
}
type Exchange =
  | { readonly ok: Credentials; readonly c: Where; readonly link: Link }
  | { readonly refused: 'invalid_grant'; readonly ended?: { readonly c: Where; readonly linkId: string } };
const no: Exchange = { refused: 'invalid_grant' };

async function find(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  p: ReturnType<typeof parts>,
): Promise<{ readonly c: Where; readonly link: Link; readonly secret: string } | undefined> {
  if (p === undefined) return undefined;
  const ws = await workspaces.get(p.workspaceId);
  if (!ws.ok) return undefined;
  const c: Where = { workspace: ws.value, dataConfig };
  const link = await readDoc<Link>(store(c), linkKey(p.linkId));
  return link === undefined ? undefined : { c, link, secret: p.secret };
}
/** New credentials, for the ones that are given up. `holds` is asked again on the record as it is written: two at once, one wins. */
async function renew(c: Where, id: string, holds: (l: Link) => boolean, now: Date): Promise<Exchange> {
  const [a, r] = [secret(), secret()];
  let ok = false;
  const link = await change(c, id, (l) => {
    ok = isLive(l, now.getTime()) && holds(l);
    if (!ok) return l;
    const { code: _c, ...rest } = l;
    return {
      ...rest,
      access: { sha: sha(a), until: later(now, INSIDE_LIMITS.accessSeconds) },
      refresh: { sha: sha(r) },
      ...(l.refresh !== undefined ? { before: { sha: l.refresh.sha, at: now.toISOString() } } : {}),
    };
  });
  return ok
    ? { ok: { access: token('xoa', c, id, a), refresh: token('xof', c, id, r), seconds: INSIDE_LIMITS.accessSeconds }, c, link }
    : no;
}
export async function exchangeCode(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  i: { readonly code: string; readonly verifier: string; readonly redirect: string | undefined; readonly clientId: string },
  now = new Date(),
): Promise<Exchange> {
  const f = await find(workspaces, dataConfig, parts('xog', i.code));
  if (f === undefined || sha(i.clientId) !== f.link.clientId) return no;
  // a code that comes after it was exchanged: somebody else has it too, so what it opened is closed (OAuth 2.1, 4.1.3)
  if (f.link.code === undefined) {
    if (f.link.ended !== undefined) return no;
    await endLink(f.c, f.link.linkId, 'xo', 'twice', now);
    return { refused: 'invalid_grant', ended: { c: f.c, linkId: f.link.linkId } };
  }
  return renew(
    f.c,
    f.link.linkId,
    (l) =>
      l.code !== undefined &&
      Date.parse(l.code.until) > now.getTime() &&
      same(f.secret, l.code.sha) &&
      (i.redirect === undefined || sameReturn(l.code.redirect, i.redirect)) &&
      provesChallenge(i.verifier, l.code.challenge),
    now,
  );
}
export async function exchangeRefresh(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  i: { readonly refresh: string; readonly clientId: string },
  now = new Date(),
): Promise<Exchange> {
  const f = await find(workspaces, dataConfig, parts('xof', i.refresh));
  if (f === undefined || sha(i.clientId) !== f.link.clientId || !isLive(f.link, now.getTime())) return no;
  if (roleOf(f.c.workspace, f.link.person) === undefined || (await readSettings(f.c))?.on !== true) return no;
  const lost = (l: Link) =>
    l.before !== undefined && same(f.secret, l.before.sha) && Date.parse(l.before.at) + INSIDE_LIMITS.graceSeconds * 1000 > now.getTime();
  if (!same(f.secret, f.link.refresh?.sha) && !lost(f.link)) {
    if (!same(f.secret, f.link.before?.sha)) return no;
    await endLink(f.c, f.link.linkId, 'xo', 'twice', now);
    return { refused: 'invalid_grant', ended: { c: f.c, linkId: f.link.linkId } };
  }
  return renew(f.c, f.link.linkId, (l) => same(f.secret, l.refresh?.sha) || lost(l), now);
}

export interface Inside {
  readonly c: Where;
  readonly link: Link;
  readonly role: WorkspaceRole;
  readonly settings: Settings;
}
/** Who is asking, or undefined for anything that lets nobody in: the caller says one thing for all of them. */
export async function openInside(
  workspaces: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  access: string,
  now = new Date(),
): Promise<Inside | undefined> {
  const f = await find(workspaces, dataConfig, parts('xoa', access));
  if (f === undefined || !isLive(f.link, now.getTime())) return undefined;
  if (f.link.access === undefined || Date.parse(f.link.access.until) <= now.getTime() || !same(f.secret, f.link.access.sha))
    return undefined;
  const settings = await readSettings(f.c);
  if (settings?.on !== true || whoIs(f.link.host, settings) === undefined) return undefined;
  const role = roleOf(f.c.workspace, f.link.person, now.getTime());
  return role === undefined ? undefined : { c: f.c, link: f.link, role, settings };
}
export const countUse = (c: Where, id: string, tool: string, now = new Date()): Promise<Link> =>
  change(c, id, (l) => {
    const month = now.toISOString().slice(0, 7);
    const m = l.used[month] ?? {};
    return {
      ...l,
      lastUsedAt: now.toISOString(),
      used: Object.fromEntries(
        Object.entries({ ...l.used, [month]: { ...m, [tool]: (m[tool] ?? 0) + 1 } })
          .sort(([a], [b]) => b.localeCompare(a))
          .slice(0, 13),
      ),
    };
  });
