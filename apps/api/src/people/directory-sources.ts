/**
 * K9 — reading a directory into a `DirectorySnapshot`:
 *
 *  - Google Workspace: Admin SDK Directory API, `users.list` (customer=my_customer, projection=full): each user's primary address,
 *    name, `organizations` (title, department) and `relations` (type manager: the manager's address); suspended and archived
 *    accounts are left out. No out-of-office: Google offers none to a directory reader.
 *  - Microsoft Entra ID: Microsoft Graph `GET /users` with jobTitle, department, accountEnabled and `$expand=manager`; then, for
 *    the people others report to (those an approval can reach), `POST /me/calendar/getSchedule` over the next 14 days, whose
 *    free/busy "oof" items are their time away.
 *  - SCIM: what the organization's directory provisioned (the enterprise extension's department and manager, and the title).
 *
 * Every request goes through the workspace's credential broker with the `directory.read` capability, over the pinned egress
 * transport to the provider's own hosts only; the token never reaches this module. Listings are bounded.
 */
import { CredentialError, OAUTH_PROVIDERS, egress, revealSecret, type EgressPolicy } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import { workspaceBroker, type CredentialsConfig } from '../credentials/credentials.js';
import { scimStoreFor } from '../organizations/scim-store.js';
import type { AuditService } from '../audit/audit-service.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { DirectoryPerson, DirectorySnapshot } from './directory.js';

export const DIRECTORY_HOSTS = { google: ['admin.googleapis.com'], microsoft: ['graph.microsoft.com'] } as const;
const GOOGLE_USERS = 'https://admin.googleapis.com/admin/directory/v1/users';
const GRAPH = 'https://graph.microsoft.com/v1.0';
/** 200 pages of 500 (Google) or 100 (Microsoft): a directory of up to 100,000 or 20,000 accounts. */
const MAX_PAGES = 200;
export const AWAY_WINDOW_DAYS = 14;
const SCHEDULE_BATCH = 20;
const JSON_MAX = 16 * 1024 * 1024;
const TIMEOUT_MS = 60_000;

export class DirectoryError extends Error {
  constructor(
    readonly reason: 'credential_unusable' | 'not_permitted' | 'unavailable' | 'too_large',
    message: string,
  ) {
    super(message);
  }
}

export interface DirectoryHttp {
  getJson(url: string): Promise<unknown>;
  postJson(url: string, body: unknown): Promise<unknown>;
}

/** Authorised directory HTTP for one credential with the `directory.read` capability. */
export async function directoryHttp(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig; readonly audit?: AuditService },
  credentialId: string,
  provider: 'google' | 'microsoft',
): Promise<DirectoryHttp> {
  const cfg: CredentialsConfig | undefined = await ctx.dataConfig.credentials?.();
  if (cfg === undefined)
    throw new DirectoryError('credential_unusable', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)');
  const broker = workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, cfg, ctx.audit);
  const scopes = OAUTH_PROVIDERS[provider].capabilityScopes['directory.read']!;
  const need = { scopes, purpose: 'people-directory:read' };
  const policy: EgressPolicy = { allowedHosts: DIRECTORY_HOSTS[provider], maxRequestBytes: 64 * 1024, maxResponseBytes: JSON_MAX };
  const call = async (url: string, method: 'GET' | 'POST', body?: unknown): Promise<unknown> => {
    let r;
    try {
      r = await broker.use(credentialId, need, async (h) => {
        if (h.accessToken === undefined) throw new DirectoryError('credential_unusable', 'the credential has no access token');
        return egress(
          {
            url,
            method,
            headers: {
              authorization: `Bearer ${revealSecret(h.accessToken)}`,
              accept: 'application/json',
              ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
          policy,
          cfg.oauth ?? {},
        );
      });
    } catch (e) {
      if (e instanceof DirectoryError) throw e;
      if (e instanceof CredentialError)
        throw new DirectoryError('credential_unusable', `the directory's credential cannot be used: ${e.message}`);
      throw new DirectoryError('unavailable', `the directory could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (r.status === 401) throw new DirectoryError('credential_unusable', 'the directory refused the credential (401); reconnect it');
    if (r.status === 403)
      throw new DirectoryError(
        'not_permitted',
        provider === 'google'
          ? 'Google refused (403): the account that connected must be a Workspace administrator allowed to read users'
          : 'Microsoft refused (403): an administrator must consent to User.Read.All and Calendars.ReadBasic for XO',
      );
    if (r.status !== 200) throw new DirectoryError('unavailable', `the directory answered ${r.status}`);
    try {
      return JSON.parse(r.body) as unknown;
    } catch {
      throw new DirectoryError('unavailable', 'the directory answered something that is not JSON');
    }
  };
  return { getJson: (url) => call(url, 'GET'), postJson: (url, body) => call(url, 'POST', body) };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const email = (v: unknown): string | undefined => {
  const s = str(v)?.toLowerCase();
  return s !== undefined && /^[^\s@]+@[^\s@]+$/.test(s) && s.length <= 320 ? s : undefined;
};
/** Optional text fields, bounded, present only when there is text. */
function fields(f: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(f)) if (v !== undefined) out[k] = v.slice(0, 200);
  return out;
}

/** Google Workspace's people, from the Admin SDK Directory API. */
export async function readGoogleDirectory(http: DirectoryHttp, now: Date): Promise<DirectorySnapshot> {
  const raw: { id: string; email: string; name?: string; title?: string; team?: string; managerEmail?: string }[] = [];
  let inactive = 0;
  let token: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new DirectoryError('too_large', `the directory has more than ${MAX_PAGES * 500} accounts`);
    const u = new URL(GOOGLE_USERS);
    u.searchParams.set('customer', 'my_customer');
    u.searchParams.set('projection', 'full');
    u.searchParams.set('maxResults', '500');
    if (token !== undefined) u.searchParams.set('pageToken', token);
    const body = obj(await http.getJson(u.toString()));
    for (const x of list(body['users']).map(obj)) {
      const id = str(x['id']);
      const mail = email(x['primaryEmail']);
      if (id === undefined || mail === undefined) continue;
      if (x['suspended'] === true || x['archived'] === true) {
        inactive++;
        continue;
      }
      const orgs = list(x['organizations']).map(obj);
      const org = orgs.find((o) => o['primary'] === true) ?? orgs[0] ?? {};
      const manager = list(x['relations'])
        .map(obj)
        .find((r) => str(r['type'])?.toLowerCase() === 'manager');
      raw.push({
        id,
        email: mail,
        ...fields({ name: str(obj(x['name'])['fullName']), title: str(org['title']), team: str(org['department']) }),
        ...fields({ managerEmail: email(manager?.['value']) }),
      });
    }
    token = str(body['nextPageToken']);
    if (token === undefined) break;
  }
  const keyOf = new Map(raw.map((r) => [r.email, `google:${r.id}`]));
  const people: DirectoryPerson[] = raw.map((r) => ({
    key: `google:${r.id}`,
    email: r.email,
    ...(r.name !== undefined ? { name: r.name } : {}),
    ...(r.title !== undefined ? { title: r.title } : {}),
    ...(r.team !== undefined ? { team: r.team } : {}),
    ...(r.managerEmail !== undefined && keyOf.has(r.managerEmail) ? { managerKey: keyOf.get(r.managerEmail)! } : {}),
  }));
  return { source: 'google', syncedAt: now.toISOString(), people, inactive };
}

/** Microsoft Entra ID's people from Microsoft Graph, with the time away of everyone others report to. */
export async function readMicrosoftDirectory(http: DirectoryHttp, now: Date): Promise<DirectorySnapshot> {
  const people: DirectoryPerson[] = [];
  let inactive = 0;
  let next: string | undefined =
    `${GRAPH}/users?$select=id,displayName,mail,userPrincipalName,jobTitle,department,accountEnabled&$expand=manager($select=id)&$top=100`;
  for (let page = 0; next !== undefined; page++) {
    if (page >= MAX_PAGES) throw new DirectoryError('too_large', `the directory has more than ${MAX_PAGES * 100} accounts`);
    if (!next.startsWith(`${GRAPH}/users`)) throw new DirectoryError('unavailable', 'Microsoft Graph pointed the next page elsewhere');
    const body = obj(await http.getJson(next));
    for (const x of list(body['value']).map(obj)) {
      const id = str(x['id']);
      const mail = email(x['mail']) ?? email(x['userPrincipalName']);
      if (id === undefined || mail === undefined) continue;
      if (x['accountEnabled'] === false) {
        inactive++;
        continue;
      }
      const managerId = str(obj(x['manager'])['id']);
      people.push({
        key: `microsoft:${id}`,
        email: mail,
        ...fields({ name: str(x['displayName']), title: str(x['jobTitle']), team: str(x['department']) }),
        ...(managerId !== undefined ? { managerKey: `microsoft:${managerId}` } : {}),
      });
    }
    next = str(body['@odata.nextLink']);
  }
  const known = new Set(people.map((p) => p.key));
  const cleaned: DirectoryPerson[] = people.map((p) => {
    if (p.managerKey === undefined || known.has(p.managerKey)) return p;
    const { managerKey: _gone, ...rest } = p;
    return rest;
  });
  // time away, for the people an approval can reach: everyone someone reports to
  const leads = cleaned.filter((p) => cleaned.some((q) => q.managerKey === p.key));
  const from = new Date(now.getTime() - (now.getTime() % 3_600_000));
  const until = new Date(from.getTime() + AWAY_WINDOW_DAYS * 86_400_000);
  const away = new Map<string, { from: string; until: string }[]>();
  const iso = (d: Date) => d.toISOString().slice(0, 19);
  for (let i = 0; i < leads.length; i += SCHEDULE_BATCH) {
    const batch = leads.slice(i, i + SCHEDULE_BATCH);
    const body = obj(
      await http.postJson(`${GRAPH}/me/calendar/getSchedule`, {
        schedules: batch.map((p) => p.email),
        startTime: { dateTime: iso(from), timeZone: 'UTC' },
        endTime: { dateTime: iso(until), timeZone: 'UTC' },
        availabilityViewInterval: 60,
      }),
    );
    for (const s of list(body['value']).map(obj)) {
      const who = email(s['scheduleId']);
      if (who === undefined) continue;
      const spans = list(s['scheduleItems'])
        .map(obj)
        .filter((it) => str(it['status'])?.toLowerCase() === 'oof')
        .map((it) => ({ from: graphTime(obj(it['start'])), until: graphTime(obj(it['end'])) }))
        .filter((a): a is { from: string; until: string } => a.from !== undefined && a.until !== undefined && a.from < a.until);
      if (spans.length > 0) away.set(who, spans);
    }
  }
  return {
    source: 'microsoft',
    syncedAt: now.toISOString(),
    people: cleaned.map((p) => {
      const a = away.get(p.email);
      return a !== undefined ? { ...p, away: a } : p;
    }),
    inactive,
    awayChecked: { from: from.toISOString(), until: until.toISOString(), people: leads.length },
  };
}

/** A Graph dateTimeTimeZone in UTC (what XO asks for) as an ISO time; anything else is not trusted. */
function graphTime(t: Record<string, unknown>): string | undefined {
  const dt = str(t['dateTime']);
  const tz = str(t['timeZone']) ?? 'UTC';
  if (dt === undefined || tz.toUpperCase() !== 'UTC') return undefined;
  const ms = Date.parse(`${dt.replace(/(\.\d{3})\d*$/, '$1')}Z`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

/** The organization's people as its SCIM provisioning sends them (active users only). */
export async function readScimDirectory(dataRootDir: string, orgId: string, now: Date): Promise<DirectorySnapshot | undefined> {
  const store = scimStoreFor(dataRootDir, orgId);
  if (!(await store.enabled())) return undefined;
  const users = await store.listUsers();
  const active = users.filter((u) => u.active);
  const ids = new Set(active.map((u) => u.id));
  return {
    source: 'scim',
    syncedAt: now.toISOString(),
    inactive: users.length - active.length,
    people: active
      .map((u) => {
        const mail = email(u.emails?.find((e) => e.primary === true)?.value ?? u.emails?.[0]?.value ?? u.userName);
        if (mail === undefined) return undefined;
        const name = u.displayName ?? u.name?.formatted ?? ([u.name?.givenName, u.name?.familyName].filter(Boolean).join(' ') || undefined);
        const person: DirectoryPerson = {
          key: `scim:${u.id}`,
          email: mail,
          ...fields({ name, title: u.title, team: u.department }),
          ...(u.managerId !== undefined && ids.has(u.managerId) ? { managerKey: `scim:${u.managerId}` } : {}),
        };
        return person;
      })
      .filter((p): p is DirectoryPerson => p !== undefined),
  };
}

/** A directory that cannot be read, as the API's answer: what to do about it is in the message, why in `reason`. */
export function directoryProblem(e: DirectoryError): XoError {
  return new XoError(ErrorCode.PRECONDITION_FAILED, e.message, { context: { reason: e.reason } });
}
