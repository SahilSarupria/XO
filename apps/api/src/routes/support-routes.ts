/**
 * O9 and M7 — running XO for customers: a public status page, support requests with escalation to engineering, and support access
 * that only an organization's owner can grant.
 *
 * Status (public, no sign-in, no customer data):
 *   GET   /status                                   components (API, knowledge store, scheduler, backups, mail) and open incidents;
 *                                                   HTML for a browser, JSON otherwise
 *   POST  /instance/incidents                       operators: { title, impact: minor | major | critical, message }
 *   PATCH /instance/incidents/:incidentId           operators: { status: investigating | identified | monitoring | resolved, message }
 *
 * Support requests (M7: response times by severity in docs/SUPPORT_POLICY.md):
 *   POST  /support/requests                         any signed-in person: { severity: 1-4, subject, description, workspaceId? }
 *   GET   /support/requests                         their own requests
 *   GET   /instance/support/requests                operators: every request, with its first-response due time
 *   PATCH /instance/support/requests/:requestId     operators: { status, note }
 *   A severity 1 or 2 request is escalated at once to engineering's on-call hook (XO_ONCALL_WEBHOOK, signed) and mailed to
 *   XO_SUPPORT_EMAIL; every request is mailed there.
 *
 * Support access (O9: "support tooling with access the customer consents to"):
 *   POST   /organizations/:orgId/support-access              owner, recent sign-in: { supportIdentityId, role: viewer | reviewer,
 *                                                             hours (1-72), reason, ticket } lets that person into every
 *                                                             workspace of the organization until it ends; audited
 *   GET    /organizations/:orgId/support-access              owner or admin: live and past grants
 *   DELETE /organizations/:orgId/support-access/:grantId     owner: ends it now
 *   Only identities in XO_SUPPORT_IDENTITIES may be granted. A grant past its time gives nothing, swept or not.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { egress } from '@xo/connectors';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { DEFAULT_STEP_UP_MAX_AGE_MINUTES } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import type { SystemMail } from '../lifecycle/system-mail.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf } from '../organizations/organization.js';
import { orgAudit } from './organization-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceMember, WorkspaceStore } from '../workspace/workspace.js';
import { isInstanceOperator } from '../instance/operators.js';

export const SUPPORT_PUBLIC_PATHS = ['/status'] as const;

/** M7: first-response targets by severity, in minutes (docs/SUPPORT_POLICY.md). */
export const RESPONSE_MINUTES: Readonly<Record<1 | 2 | 3 | 4, number>> = { 1: 30, 2: 120, 3: 480, 4: 1440 };

async function atomicJson(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, path);
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

async function readAll<T>(dir: string): Promise<T[]> {
  const out: T[] = [];
  for (const n of (await readdir(dir).catch(() => [] as string[])).filter((x) => x.endsWith('.json')).sort()) {
    const v = await readJson<T>(join(dir, n));
    if (v !== undefined) out.push(v);
  }
  return out;
}

interface Incident {
  readonly incidentId: string;
  readonly title: string;
  readonly impact: 'minor' | 'major' | 'critical';
  readonly status: 'investigating' | 'identified' | 'monitoring' | 'resolved';
  readonly startedAt: string;
  readonly resolvedAt?: string;
  readonly updates: readonly { readonly at: string; readonly status: string; readonly message: string }[];
}

interface SupportRequest {
  readonly requestId: string;
  readonly severity: 1 | 2 | 3 | 4;
  readonly subject: string;
  readonly description: string;
  readonly workspaceId?: string;
  readonly openedBy: string;
  readonly openedAt: string;
  readonly respondBy: string;
  readonly status: 'open' | 'acknowledged' | 'waiting_on_customer' | 'resolved';
  readonly escalated: { readonly oncall: boolean; readonly mailed: boolean };
  readonly notes: readonly { readonly at: string; readonly by: string; readonly note: string; readonly status: string }[];
}

interface SupportGrant {
  readonly grantId: string;
  readonly orgId: string;
  readonly supportIdentityId: string;
  readonly role: 'viewer' | 'reviewer';
  readonly reason: string;
  readonly ticket: string;
  readonly grantedBy: string;
  readonly grantedAt: string;
  readonly expiresAt: string;
  readonly endedAt?: string;
  readonly workspaces: readonly string[];
}

export function supportIdentities(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> {
  return new Set(
    (env['XO_SUPPORT_IDENTITIES'] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== ''),
  );
}

/** Removes support memberships past their time from every workspace (the scheduler calls it; access already ended at expiry). */
export async function sweepSupportGrants(workspaceStore: WorkspaceStore, dataRootDir: string, now = new Date()): Promise<number> {
  let removed = 0;
  const orgs = await organizationStoreFor(dataRootDir).list();
  for (const o of orgs) {
    if (workspaceStore.listByOrg === undefined) break;
    const ws = await workspaceStore.listByOrg(o.orgId);
    if (!ws.ok) continue;
    for (const w of ws.value) {
      const keep = (w.members ?? []).filter((m) => m.support === undefined || Date.parse(m.support.expiresAt) > now.getTime());
      if (keep.length === (w.members ?? []).length) continue;
      const u = await workspaceStore.update(w.workspaceId, { members: keep });
      if (u.ok) removed += (w.members ?? []).length - keep.length;
    }
  }
  return removed;
}

export function registerSupportRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly mail: SystemMail | undefined;
    /** Tests: the on-call hook on loopback. */
    readonly oncallEgress?: { readonly allowPrivateNetwork?: boolean; readonly allowedPorts?: readonly number[] };
    readonly startedAt?: Date;
  },
): void {
  const { dataConfig, env } = deps;
  const root = dataConfig.dataRootDir;
  const incidentsDir = join(root, '_instance', 'incidents');
  const requestsDir = join(root, '_instance', 'support-requests');
  const grantsDir = join(root, '_instance', 'support-grants');
  const orgs = organizationStoreFor(root);
  const supportEmail = (env['XO_SUPPORT_EMAIL'] ?? '').trim();
  const oncall = (env['XO_ONCALL_WEBHOOK'] ?? '').trim();
  const oncallSecret = (env['XO_ONCALL_WEBHOOK_SECRET'] ?? '').trim();
  if (oncall !== '' && !/^https?:\/\//.test(oncall)) throw new Error('XO_ONCALL_WEBHOOK must be an https address');
  if (oncall !== '' && oncallSecret.length < 24)
    throw new Error('XO_ONCALL_WEBHOOK_SECRET must be at least 24 characters when XO_ONCALL_WEBHOOK is set');

  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const me = (req: ApiRequest): string => {
    if (req.identity === undefined) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'sign in first');
    return req.identity.identityId;
  };
  const operator = async (req: ApiRequest): Promise<string> => {
    const id = me(req);
    if (!(await isInstanceOperator(env, dataConfig.dataRootDir, id))) throw new NotFoundError('route');
    return id;
  };
  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const r = await req.json();
    if (!r.ok) throw r.error;
    const v = r.value ?? {};
    if (typeof v !== 'object' || v === null || Array.isArray(v))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the body must be a JSON object');
    return v as Record<string, unknown>;
  }
  const text = (v: unknown, field: string, min: number, max: number): string => {
    if (typeof v !== 'string' || v.trim().length < min || v.length > max)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"${field}" must be ${min} to ${max} characters`);
    return v.trim();
  };
  function recent(req: ApiRequest, action: string): void {
    const auth = req.authentication;
    if (auth === undefined || auth.credential === 'api-key') return;
    const max = req.stepUpMaxAgeMinutes ?? DEFAULT_STEP_UP_MAX_AGE_MINUTES;
    if (max === 0) return;
    const at = auth.authenticatedAt !== undefined ? Date.parse(auth.authenticatedAt) : Number.NaN;
    if (Number.isFinite(at) && Date.now() - at <= max * 60_000) return;
    throw new AuthError(ErrorCode.AUTH_STEP_UP_REQUIRED, `sign in again to ${action}: this needs a sign-in from the last ${max} minutes`);
  }

  // ---- status ----------------------------------------------------------------------------------------------------------------

  async function components(): Promise<{ name: string; state: 'operational' | 'degraded' | 'unknown'; detail?: string }[]> {
    const out: { name: string; state: 'operational' | 'degraded' | 'unknown'; detail?: string }[] = [{ name: 'API', state: 'operational' }];
    const kb = dataConfig.knowledgeStore?.kind ?? 'sqlite';
    out.push({ name: 'Knowledge store', state: 'operational', detail: kb });
    const backup = await stat(join(root, '_instance', 'backups', 'last.json')).catch(() => undefined);
    out.push(
      backup === undefined
        ? { name: 'Backups', state: 'unknown', detail: 'no backup recorded on this instance' }
        : { name: 'Backups', state: Date.now() - backup.mtimeMs < 36 * 3_600_000 ? 'operational' : 'degraded' },
    );
    out.push({
      name: 'Email from XO',
      state: deps.mail !== undefined ? 'operational' : 'unknown',
      ...(deps.mail === undefined ? { detail: 'not configured' } : {}),
    });
    return out;
  }

  router.get(
    '/status',
    guarded(async (req) => {
      const incidents = (await readAll<Incident>(incidentsDir)).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      const open = incidents.filter((i) => i.status !== 'resolved');
      const recentResolved = incidents.filter(
        (i) => i.status === 'resolved' && Date.now() - Date.parse(i.resolvedAt ?? i.startedAt) < 14 * 86_400_000,
      );
      const comps = await components();
      const overall = open.some((i) => i.impact === 'critical') ? 'major_outage' : open.length > 0 ? 'degraded' : 'operational';
      const view = {
        overall,
        updatedAt: new Date().toISOString(),
        ...(deps.startedAt !== undefined ? { upSince: deps.startedAt.toISOString() } : {}),
        components: comps,
        incidents: [...open, ...recentResolved].map((i) => ({ ...i })),
      };
      const accept = String(req.headers['accept'] ?? '');
      if (!accept.includes('text/html')) return json(200, view, { 'cache-control': 'no-store' });
      const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
      const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>XO status</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:2rem auto;padding:0 1rem;color:#1b1b1f}h1{font-size:1.4rem}.ok{color:#0a6b3d}.bad{color:#a4161a}li{margin:.3rem 0}.u{color:#555;font-size:.9rem}</style></head>
<body><h1>XO status: <span class="${overall === 'operational' ? 'ok' : 'bad'}">${esc(overall.replace('_', ' '))}</span></h1>
<h2>Components</h2><ul>${comps.map((c) => `<li>${esc(c.name)}: ${esc(c.state)}${c.detail !== undefined ? ` <span class="u">(${esc(c.detail)})</span>` : ''}</li>`).join('')}</ul>
<h2>Incidents</h2>${view.incidents.length === 0 ? '<p>No incidents in the last 14 days.</p>' : view.incidents.map((i) => `<h3>${esc(i.title)} (${esc(i.impact)}, ${esc(i.status)})</h3><ul>${i.updates.map((u) => `<li><span class="u">${esc(u.at)}</span> ${esc(u.status)}: ${esc(u.message)}</li>`).join('')}</ul>`).join('')}
<p class="u">Updated ${esc(view.updatedAt)}</p></body></html>`;
      return {
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        body: Buffer.from(html, 'utf8'),
      };
    }),
  );

  router.post(
    '/instance/incidents',
    guarded(async (req) => {
      await operator(req);
      const b = await body(req);
      const impact = b['impact'];
      if (impact !== 'minor' && impact !== 'major' && impact !== 'critical')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"impact" must be minor, major or critical');
      const now = new Date().toISOString();
      const i: Incident = {
        incidentId: `inc_${randomBytes(8).toString('hex')}`,
        title: text(b['title'], 'title', 3, 140),
        impact,
        status: 'investigating',
        startedAt: now,
        updates: [{ at: now, status: 'investigating', message: text(b['message'], 'message', 3, 2000) }],
      };
      await atomicJson(join(incidentsDir, `${i.incidentId}.json`), i);
      return json(201, { incident: i });
    }),
  );

  router.patch(
    '/instance/incidents/:incidentId',
    guarded(async (req) => {
      await operator(req);
      const id = req.params['incidentId'] ?? '';
      if (!/^inc_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`incident "${id}"`);
      const cur = await readJson<Incident>(join(incidentsDir, `${id}.json`));
      if (cur === undefined) throw new NotFoundError(`incident "${id}"`);
      const b = await body(req);
      const status = b['status'];
      if (status !== 'investigating' && status !== 'identified' && status !== 'monitoring' && status !== 'resolved')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"status" must be investigating, identified, monitoring or resolved');
      const now = new Date().toISOString();
      const next: Incident = {
        ...cur,
        status,
        ...(status === 'resolved' ? { resolvedAt: now } : {}),
        updates: [...cur.updates, { at: now, status, message: text(b['message'], 'message', 3, 2000) }],
      };
      await atomicJson(join(incidentsDir, `${id}.json`), next);
      return json(200, { incident: next });
    }),
  );

  // ---- support requests --------------------------------------------------------------------------------------------------------

  async function escalate(r: SupportRequest): Promise<{ oncall: boolean; mailed: boolean }> {
    let mailed = false;
    let paged = false;
    if (deps.mail !== undefined && supportEmail !== '') {
      try {
        await deps.mail.send({
          to: supportEmail,
          subject: `[XO support S${r.severity}] ${r.subject}`.slice(0, 200),
          text: `Request ${r.requestId}, severity ${r.severity}, first response due ${r.respondBy}.\nOpened by ${r.openedBy}${r.workspaceId !== undefined ? ` for workspace ${r.workspaceId}` : ''}.\n\n${r.description}`,
        });
        mailed = true;
      } catch {
        mailed = false;
      }
    }
    if (oncall !== '' && r.severity <= 2) {
      // the page carries ids and the severity, never the customer's description
      const payload = JSON.stringify({
        kind: 'xo.support.escalation',
        requestId: r.requestId,
        severity: r.severity,
        respondBy: r.respondBy,
        openedAt: r.openedAt,
      });
      const t = Math.floor(Date.now() / 1000);
      const sig = createHmac('sha256', oncallSecret).update(`${t}.${payload}`).digest('hex');
      const url = new URL(oncall);
      try {
        const res = await egress(
          {
            url: url.toString(),
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-xo-signature': `t=${t},v1=${sig}` },
            body: payload,
            signal: AbortSignal.timeout(10_000),
          },
          {
            allowedHosts: [url.hostname],
            maxRequestBytes: 10_000,
            maxResponseBytes: 10_000,
            ...(deps.oncallEgress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
            ...(url.port !== '' ? { allowedPorts: [Number(url.port)] } : {}),
          },
        );
        paged = res.status < 300;
      } catch {
        paged = false;
      }
    }
    return { oncall: paged, mailed };
  }

  router.post(
    '/support/requests',
    guarded(async (req) => {
      const who = me(req);
      const b = await body(req);
      const severity = b['severity'];
      if (severity !== 1 && severity !== 2 && severity !== 3 && severity !== 4)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"severity" must be 1 (down) to 4 (question)');
      const ws = b['workspaceId'];
      if (ws !== undefined) {
        const w = await deps.workspaceStore.get(String(ws));
        if (!w.ok || (w.value.identityId !== who && !(w.value.members ?? []).some((m) => m.identityId === who)))
          throw new NotFoundError(`workspace "${String(ws)}"`);
      }
      const now = new Date();
      const base: SupportRequest = {
        requestId: `sup_${randomBytes(8).toString('hex')}`,
        severity,
        subject: text(b['subject'], 'subject', 3, 140),
        description: text(b['description'], 'description', 10, 10_000),
        ...(typeof ws === 'string' ? { workspaceId: ws } : {}),
        openedBy: who,
        openedAt: now.toISOString(),
        respondBy: new Date(now.getTime() + RESPONSE_MINUTES[severity] * 60_000).toISOString(),
        status: 'open',
        escalated: { oncall: false, mailed: false },
        notes: [],
      };
      const r = { ...base, escalated: await escalate(base) };
      await atomicJson(join(requestsDir, `${r.requestId}.json`), r);
      return json(201, { request: r });
    }),
  );

  router.get(
    '/support/requests',
    guarded(async (req) => {
      const who = me(req);
      return json(200, { requests: (await readAll<SupportRequest>(requestsDir)).filter((r) => r.openedBy === who) });
    }),
  );

  router.get(
    '/instance/support/requests',
    guarded(async (req) => {
      await operator(req);
      const now = Date.now();
      return json(200, {
        requests: (await readAll<SupportRequest>(requestsDir)).map((r) => ({
          ...r,
          responseOverdue: r.status === 'open' && Date.parse(r.respondBy) < now,
        })),
      });
    }),
  );

  router.patch(
    '/instance/support/requests/:requestId',
    guarded(async (req) => {
      const by = await operator(req);
      const id = req.params['requestId'] ?? '';
      if (!/^sup_[0-9a-f]{16}$/.test(id)) throw new NotFoundError(`support request "${id}"`);
      const cur = await readJson<SupportRequest>(join(requestsDir, `${id}.json`));
      if (cur === undefined) throw new NotFoundError(`support request "${id}"`);
      const b = await body(req);
      const status = b['status'];
      if (status !== 'acknowledged' && status !== 'waiting_on_customer' && status !== 'resolved' && status !== 'open')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"status" must be open, acknowledged, waiting_on_customer or resolved');
      const next: SupportRequest = {
        ...cur,
        status,
        notes: [...cur.notes, { at: new Date().toISOString(), by, status, note: text(b['note'], 'note', 1, 4000) }],
      };
      await atomicJson(join(requestsDir, `${id}.json`), next);
      return json(200, { request: next });
    }),
  );

  // ---- support access, with the owner's consent ----------------------------------------------------------------------------

  async function orgFor(req: ApiRequest, roles: readonly string[], action: string) {
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined ? undefined : orgRoleOf(org, me(req));
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    if (!roles.includes(role))
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, `your role in this organization (${role}) cannot ${action}`);
    return { org, role };
  }
  const workspacesOf = async (orgId: string) => {
    if (deps.workspaceStore.listByOrg === undefined) return [];
    const r = await deps.workspaceStore.listByOrg(orgId);
    if (!r.ok) throw r.error;
    return r.value;
  };

  router.post(
    '/organizations/:orgId/support-access',
    guarded(async (req) => {
      const { org, role } = await orgFor(req, ['owner'], 'let support in');
      recent(req, 'let support in');
      const b = await body(req);
      const who = text(b['supportIdentityId'], 'supportIdentityId', 1, 128);
      if (!supportIdentities(env).has(who))
        throw new XoError(
          ErrorCode.INVALID_ARGUMENT,
          'that person is not on XO support (XO_SUPPORT_IDENTITIES): only XO support can be granted this way',
        );
      const sRole = b['role'] ?? 'viewer';
      if (sRole !== 'viewer' && sRole !== 'reviewer') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"role" must be viewer or reviewer');
      const hours = b['hours'] ?? 4;
      if (typeof hours !== 'number' || !Number.isInteger(hours) || hours < 1 || hours > 72)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"hours" must be 1 to 72');
      const now = new Date();
      const grant: SupportGrant = {
        grantId: `sga_${randomBytes(8).toString('hex')}`,
        orgId: org.orgId,
        supportIdentityId: who,
        role: sRole,
        reason: text(b['reason'], 'reason', 5, 500),
        ticket: text(b['ticket'], 'ticket', 2, 80),
        grantedBy: me(req),
        grantedAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + hours * 3_600_000).toISOString(),
        workspaces: [],
      };
      const done: string[] = [];
      for (const w of await workspacesOf(org.orgId)) {
        const member: WorkspaceMember = {
          identityId: who,
          role: sRole,
          displayName: 'XO support',
          addedBy: me(req),
          addedAt: grant.grantedAt,
          support: { grantId: grant.grantId, expiresAt: grant.expiresAt, ticket: grant.ticket },
        };
        const members = [...(w.members ?? []).filter((m) => m.identityId !== who), member];
        const u = await deps.workspaceStore.update(w.workspaceId, { members });
        if (u.ok) done.push(w.workspaceId);
      }
      const saved = { ...grant, workspaces: done };
      await atomicJson(join(grantsDir, `${grant.grantId}.json`), saved);
      await orgAudit(dataConfig, org.orgId, me(req), req.principal?.kind === 'service' ? 'service' : 'user', role, {
        event: 'organization.support_access_granted',
        result: 'succeeded',
        target: { kind: 'member', id: who },
        detail: { grantId: grant.grantId, hours, workspaces: done.length, role: sRole },
      });
      return json(201, { grant: saved });
    }),
  );

  router.get(
    '/organizations/:orgId/support-access',
    guarded(async (req) => {
      const { org } = await orgFor(req, ['owner', 'admin'], 'see support access');
      const now = Date.now();
      return json(200, {
        grants: (await readAll<SupportGrant>(grantsDir))
          .filter((g) => g.orgId === org.orgId)
          .map((g) => ({ ...g, live: g.endedAt === undefined && Date.parse(g.expiresAt) > now })),
      });
    }),
  );

  router.delete(
    '/organizations/:orgId/support-access/:grantId',
    guarded(async (req) => {
      const { org, role } = await orgFor(req, ['owner'], 'end support access');
      const id = req.params['grantId'] ?? '';
      const g = /^sga_[0-9a-f]{16}$/.test(id) ? await readJson<SupportGrant>(join(grantsDir, `${id}.json`)) : undefined;
      if (g === undefined || g.orgId !== org.orgId) throw new NotFoundError(`support grant "${id}"`);
      for (const wid of g.workspaces) {
        const w = await deps.workspaceStore.get(wid);
        if (!w.ok) continue;
        await deps.workspaceStore.update(wid, { members: (w.value.members ?? []).filter((m) => m.support?.grantId !== g.grantId) });
      }
      const ended = { ...g, endedAt: new Date().toISOString() };
      await atomicJson(join(grantsDir, `${id}.json`), ended);
      await orgAudit(dataConfig, org.orgId, me(req), req.principal?.kind === 'service' ? 'service' : 'user', role, {
        event: 'organization.support_access_ended',
        result: 'succeeded',
        target: { kind: 'member', id: g.supportIdentityId },
        detail: { grantId: g.grantId },
      });
      return json(200, { grant: ended });
    }),
  );
}
