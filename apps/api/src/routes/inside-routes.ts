/**
 * ADR 0123 — XO inside the assistant a person already uses.
 *
 *   GET  /workspaces/:ws/inside                     whether it is on, the address to give an assistant, the caller's assistants (all, for who manages)
 *   POST /workspaces/:ws/inside                     { on, start?, hosts? }
 *   POST /workspaces/:ws/inside/links/:linkId/end   one's own, or anybody's for who manages
 *   POST /me/assistant                              { request }   what an assistant asked for when it sent the person here, and where they can say yes
 *   POST /workspaces/:ws/inside/allow               { request }   → where the browser goes back to
 *
 * Public, each proving itself: POST /inside is the address assistants use (Model Context Protocol, with the credential from signing in);
 * /inside/signin/… registers an app, sends the person to Studio, and gives and renews credentials (OAuth 2.1).
 */
import type { ResidencyPolicy } from '@xo/ai-core';
import { handle } from '@xo/desk';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { KnowledgePort } from '@xo/intelligence';
import { establishAuthenticatedPrincipal, type PermissionManager } from '@xo/permissions';
import { recordAudit } from '../audit/record.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { createRateLimiter } from '../auth/session/rate-limiter.js';
import { closedPage, htmlPage } from '../both-sides/page.js';
import { tooOften } from '../desk/service.js';
import { text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  endLink,
  exchangeCode,
  exchangeRefresh,
  hostFrom,
  hostOf,
  INSIDE_LIMITS,
  isLive,
  letIn,
  countUse,
  listLinks,
  openInside,
  readSettings,
  refuse,
  setSettings,
  standsInTheWay,
  whoIs,
  type Inside,
  type Link,
  type Where,
} from '../inside/service.js';
import {
  answerTo,
  clientIdFor,
  INSIDE_PATH,
  KNOWN,
  openRequest,
  readAuthorize,
  readRegistration,
  requestText,
  resourceAbout,
  sealingKey,
  SIGNIN_PATH,
  signinAbout,
} from '../inside/signin.js';
import { hostFor, toolsFor } from '../inside/tools.js';
import { listFacts, listHowTos } from '../team-memory/service.js';
import { fallbackWorkspaceManager, isWorkspaceAllowed } from '../workspace/authorizer.js';
import { permissionsOf, roleAllows, type WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  callerRole,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord, type WorkspaceStore } from '../workspace/workspace.js';
import { constructedWorkflowsStore, type ConstructedEngineDeps } from './constructed-workflow-routes.js';
import { calledBy, readBody } from './precedent-routes.js';

export const INSIDE_PUBLIC_PATHS: readonly string[] = [INSIDE_PATH];
export const INSIDE_PUBLIC_PREFIXES: readonly string[] = [`${INSIDE_PATH}/`, '/.well-known/'];
/** Where Studio asks the person. What was asked for travels after the #, so it is in no log. */
const LET_IN_PAGE = '/let-in';
/** A result of 40,000 characters, in any alphabet, with room around it. */
const MAX_MESSAGE = 262_144;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export interface InsideRouteDeps {
  readonly engine: ConstructedEngineDeps;
  readonly residency: ResidencyPolicy;
  readonly permissionManager?: PermissionManager;
  readonly knowledge: (w: WorkspaceRecord) => KnowledgePort;
  /** False once an operator switched the person's account off (UW-1). */
  readonly accountIsOn?: (identityId: string) => Promise<boolean>;
}

export function registerInsideRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  deps: InsideRouteDeps,
): void {
  const { env } = deps.engine;
  const trim = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
  const studio = trim(env['XO_PUBLIC_BASE_URL']);
  const api = studio === '' ? '' : trim(env['XO_PUBLIC_API_URL']) || `${studio}/api`;
  let key: Promise<Buffer> | undefined;
  const sealing = () => (key ??= sealingKey(dataConfig.dataRootDir, env));
  const base = '/workspaces/:workspaceId/inside';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig };
  };
  const cannotBe = standsInTheWay(deps.residency, api);
  const nameOfApp = (l: Pick<Link, 'app' | 'host'>) => KNOWN.find((k) => k.host === l.host)?.name ?? l.app;

  // ---- for the people here --------------------------------------------------------------------------------------------------------

  const shown = async (req: ApiRequest, c: Where) => {
    const me = callerIdentityId(req);
    const manages = roleAllows(callerRole(req, c.workspace), 'manage');
    const called = calledBy({ ...c, env }, me);
    const s = await readSettings(c);
    const all = (await listLinks(c)).filter((l) => isLive(l) && l.refresh !== undefined && roleOf(c.workspace, l.person) !== undefined);
    const month = new Date().toISOString().slice(0, 7);
    const people = new Map<string, Set<string>>();
    for (const l of all) people.set(nameOfApp(l), (people.get(nameOfApp(l)) ?? new Set()).add(l.person));
    return {
      on: s?.on === true && cannotBe === undefined,
      start: s?.start === true,
      hosts: s?.hosts ?? [],
      known: KNOWN.map((k) => k.host),
      cannotBe: cannotBe ?? null,
      address: api === '' ? null : `${api}${INSIDE_PATH}`,
      manages,
      can: toolsFor({ may: permissionsOf(callerRole(req, c.workspace)), start: s?.start === true }).map((t) => ({
        name: t.name,
        title: t.title,
      })),
      links: all
        .filter((l) => manages || l.person === me)
        .map((l) => ({
          linkId: l.linkId,
          person: called(l.person),
          app: nameOfApp(l),
          host: l.host,
          madeAt: l.madeAt,
          lastUsedAt: l.lastUsedAt ?? null,
          thisMonth: Object.values(l.used[month] ?? {}).reduce((n, x) => n + x, 0),
        })),
      // what stays when a person, or everybody, goes to another assistant
      assistants: [...people].map(([name, p]) => ({ name, people: p.size })).sort((a, b) => b.people - a.people),
      stays: {
        lines: (await listFacts(c)).length,
        howTos: (await listHowTos(c)).length,
        workflows: (await constructedWorkflowsStore(c.workspace, dataConfig).list()).filter((w) => w.replacedBy === undefined).length,
      },
      idleDays: INSIDE_LIMITS.idleDays,
    };
  };
  router.get(base, async (req) => json(200, await shown(req, await may(req, 'read'))));
  router.post(base, async (req) => {
    const c = await may(req, 'manage', 'switch on using XO from an assistant');
    const b = await readBody(req);
    if (typeof b['on'] !== 'boolean' || (b['start'] !== undefined && typeof b['start'] !== 'boolean'))
      return bad('"on" and "start" are true or false');
    if (b['on'] && cannotBe === 'stays_here')
      refuse('this instance keeps everything on its own machines, so nothing here is given to an outside assistant', 'stays_here');
    if (b['on'] && cannotBe === 'no_address')
      refuse('an assistant needs a public address for this XO: set XO_PUBLIC_BASE_URL first', 'no_address');
    const cur = await readSettings(c);
    const hosts =
      b['hosts'] === undefined ? (cur?.hosts ?? []) : Array.isArray(b['hosts']) ? b['hosts'].map(hostFrom) : bad('"hosts" is a list');
    const s = await setSettings(c, { on: b['on'], start: b['start'] ?? cur?.start ?? false, hosts }, callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'inside.switched',
      result: 'succeeded',
      target: { kind: 'workspace', id: c.workspace.workspaceId },
      detail: { on: s.on, start: s.start, hosts: s.hosts.length },
    });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/links/:linkId/end`, async (req) => {
    const c = await may(req, 'read');
    const me = callerIdentityId(req);
    const id = req.params['linkId'] ?? '';
    const l = (await listLinks(c)).find((x) => x.linkId === id);
    if (l === undefined || (l.person !== me && !roleAllows(callerRole(req, c.workspace), 'manage')))
      throw new NotFoundError('no such assistant');
    await endLink(c, id, me);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'inside.ended',
      result: 'succeeded',
      target: { kind: 'assistant', id },
      detail: { own: l.person === me },
    });
    return json(200, await shown(req, c));
  });

  const requestOf = async (req: ApiRequest) => {
    const s = openRequest(await sealing(), text((await readBody(req))['request'], 'request', 20_000));
    return s ?? refuse('this request is no longer good: go back to the assistant and connect again', 'over');
  };
  router.post('/me/assistant', async (req) => {
    const s = await requestOf(req);
    const me = callerIdentityId(req);
    const list = await workspaceStore.listByIdentity(me);
    const host = hostOf(s);
    const workspaces = [];
    for (const w of list.ok ? list.value : []) {
      const role = roleOf(w, me);
      if (role === undefined) continue;
      const set = await readSettings({ workspace: w, dataConfig });
      const on = set?.on === true && cannotBe === undefined;
      workspaces.push({
        workspaceId: w.workspaceId,
        name: w.name,
        on,
        letsIn: on && whoIs(host, set) !== undefined,
        manages: roleAllows(role, 'manage'),
        can: toolsFor({ may: permissionsOf(role), start: set?.start === true }).map((t) => ({ name: t.name, title: t.title })),
      });
    }
    const who = whoIs(host, undefined);
    return json(200, {
      app: s.app.name,
      host,
      known: who?.how === 'known' ? who.name : null,
      own: who?.how === 'own',
      no: answerTo(s, `${api}${SIGNIN_PATH}`),
      workspaces,
    });
  });
  router.post(`${base}/allow`, async (req) => {
    const c = await may(req, 'read');
    if (cannotBe !== undefined) refuse('using XO from an assistant is not switched on here', 'off');
    const s = await requestOf(req);
    const { link, code } = await letIn(c, s, callerIdentityId(req), req.principal);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'inside.let_in',
      result: 'succeeded',
      target: { kind: 'assistant', id: link.linkId },
      detail: { host: link.host },
    });
    return json(201, { to: answerTo(s, `${api}${SIGNIN_PATH}`, code) });
  });

  // ---- signing in, for the assistant ------------------------------------------------------------------------------------------------

  const quiet = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
  const answer = (status: number, b: unknown, more: Record<string, string> = {}): ApiResponse => ({
    ...json(status, b),
    headers: { ...quiet, ...more },
  });
  const problem = (status: number, error: string, error_description: string) => answer(status, { error, error_description });
  /** One address may be many people's (an assistant's own servers), so this only stops a flood. */
  const flood = createRateLimiter({ windowMs: 60_000, max: 600 });
  const open = (req: ApiRequest): ApiResponse | undefined =>
    cannotBe !== undefined
      ? problem(404, 'not_found', 'using XO from an assistant is not set up here')
      : flood.allow(req.remoteAddress ?? '')
        ? undefined
        : problem(429, 'slow_down', 'too many at once: wait a minute');
  const read = async (req: ApiRequest) =>
    (req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_MESSAGE) : await req.rawBody()).toString('utf8');

  for (const p of [
    `${INSIDE_PATH}/about`,
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/inside',
    '/.well-known/oauth-protected-resource/api/inside',
  ])
    router.get(p, async (req) => open(req) ?? answer(200, resourceAbout(api)));
  for (const p of [
    `${SIGNIN_PATH}/.well-known/openid-configuration`,
    '/.well-known/oauth-authorization-server/inside/signin',
    '/.well-known/oauth-authorization-server/api/inside/signin',
  ])
    router.get(p, async (req) => open(req) ?? answer(200, signinAbout(api)));
  router.get(`${SIGNIN_PATH}/keys`, async () => answer(200, { keys: [] }));

  router.post(`${SIGNIN_PATH}/register`, async (req) => {
    const shut = open(req);
    if (shut !== undefined) return shut;
    let b: unknown;
    try {
      b = JSON.parse(await read(req));
    } catch {
      return problem(400, 'invalid_client_metadata', 'not JSON');
    }
    const app = readRegistration(b);
    if ('error' in app) return problem(400, app.error, app.say);
    return answer(201, {
      client_id: clientIdFor(await sealing(), app),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: app.name,
      redirect_uris: app.redirects,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    });
  });
  router.get(`${SIGNIN_PATH}/authorize`, async (req): Promise<ApiResponse> => {
    if (cannotBe !== undefined) return closedPage();
    const r = readAuthorize(await sealing(), req.query, `${api}${INSIDE_PATH}`);
    if ('page' in r) return htmlPage(400, 'Nothing was let in', `<h1>Nothing was let in</h1><div class="card"><p>${r.page}</p></div>`);
    const to = 'back' in r ? r.back.toString() : `${studio}${LET_IN_PAGE}#${requestText(await sealing(), r.ok)}`;
    return { status: 302, headers: { location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }, body: Buffer.alloc(0) };
  });
  router.post(`${SIGNIN_PATH}/token`, async (req) => {
    const shut = open(req);
    if (shut !== undefined) return shut;
    const f = new URLSearchParams(await read(req));
    const clientId = f.get('client_id') ?? '';
    const grant = f.get('grant_type');
    if (grant !== 'authorization_code' && grant !== 'refresh_token')
      return problem(400, 'unsupported_grant_type', 'authorization_code or refresh_token');
    const r =
      grant === 'authorization_code'
        ? await exchangeCode(workspaceStore, dataConfig, {
            code: f.get('code') ?? '',
            verifier: f.get('code_verifier') ?? '',
            redirect: f.get('redirect_uri') ?? undefined,
            clientId,
          })
        : await exchangeRefresh(workspaceStore, dataConfig, { refresh: f.get('refresh_token') ?? '', clientId });
    if (!('ok' in r)) {
      if (r.ended !== undefined)
        await openWorkspaceAuditLog(r.ended.c.workspace, dataConfig).append({
          event: 'inside.ended',
          actor: { identityId: `assistant:${r.ended.linkId}`, kind: 'system' },
          result: 'succeeded',
          target: { kind: 'assistant', id: r.ended.linkId },
          detail: { own: false, twice: true },
        });
      return problem(400, 'invalid_grant', 'sign in again');
    }
    return answer(200, {
      access_token: r.ok.access,
      token_type: 'Bearer',
      expires_in: r.ok.seconds,
      refresh_token: r.ok.refresh,
      scope: 'xo',
    });
  });

  // ---- what an assistant asks -------------------------------------------------------------------------------------------------------

  const signInFirst = (why?: string) =>
    answer(
      401,
      { error: 'sign in first' },
      {
        'www-authenticate': `Bearer ${why !== undefined ? `error="${why}", ` : ''}resource_metadata="${api}${INSIDE_PATH}/about", scope="xo"`,
      },
    );
  router.get(INSIDE_PATH, async (req): Promise<ApiResponse> => {
    if (cannotBe !== undefined) return closedPage();
    const accept = String(req.headers['accept'] ?? '');
    return accept.includes('text/html')
      ? htmlPage(
          200,
          'XO, for your assistant',
          '<h1>This address is for your assistant</h1><div class="card"><p>Add it to Claude, ChatGPT or another assistant as a connector. It asks you to sign in to XO, and then works as you, with what you may see and do.</p></div>',
        )
      : answer(405, { error: 'an assistant asks here with POST; nothing is pushed to it' }, { allow: 'POST' });
  });
  router.post(INSIDE_PATH, async (req): Promise<ApiResponse> => {
    if (cannotBe !== undefined) return problem(404, 'not_found', 'using XO from an assistant is not set up here');
    const credential = /^Bearer\s+(\S{1,400})$/.exec(String(req.headers['authorization'] ?? '').trim())?.[1];
    if (credential === undefined) return signInFirst();
    const o = await openInside(workspaceStore, dataConfig, credential);
    if (o === undefined || (deps.accountIsOn !== undefined && !(await deps.accountIsOn(o.link.person))))
      return signInFirst('invalid_token');
    let message: unknown;
    try {
      message = JSON.parse(await read(req));
    } catch {
      return answer(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'not JSON' } });
    }
    const allowed: WorkspacePermission[] = [];
    const principal = {
      kind: o.link.principal?.kind ?? 'human',
      id: o.link.person,
      ...(o.link.principal?.orgId !== undefined ? { orgId: o.link.principal.orgId } : {}),
    };
    for (const p of permissionsOf(o.role))
      if (
        await isWorkspaceAllowed(deps.permissionManager ?? fallbackWorkspaceManager(), {
          principal,
          role: o.role,
          workspaceId: o.c.workspace.workspaceId,
          permission: p,
        } as never)
      )
        allowed.push(p);
    if (!allowed.includes('read')) return signInFirst('insufficient_scope');
    const established = establishAuthenticatedPrincipal(principal);
    const log = (
      i: Inside,
      e: {
        event: 'constructed_workflow.run_started' | 'team_memory.suggested' | 'side_by_side.compared';
        target: { kind: string; id: string };
        detail: Record<string, string | number | boolean>;
      },
    ) =>
      openWorkspaceAuditLog(i.c.workspace, dataConfig).append({
        ...e,
        actor: { identityId: i.link.person, kind: 'user' },
        result: 'succeeded',
      });
    const host = hostFor(
      { ...o, may: allowed, ...(established.ok ? { authenticated: established.value } : {}) },
      {
        engine: deps.engine,
        residency: deps.residency,
        studio,
        knowledge: (i) => deps.knowledge(i.c.workspace),
        started: async (i, workflowId, runId, state) => {
          await log(i, {
            event: 'constructed_workflow.run_started',
            target: { kind: 'constructed-workflow', id: workflowId },
            detail: { runId, state, assistant: i.link.linkId },
          });
        },
        suggested: async (i, characters) => {
          await log(i, { event: 'team_memory.suggested', target: { kind: 'assistant', id: i.link.linkId }, detail: { characters } });
        },
        compared: async (i, sideId, workflowId, t) => {
          await log(i, {
            event: 'side_by_side.compared',
            target: { kind: 'side-by-side', id: sideId },
            detail: {
              workflowId,
              rows: t.found.rows.both,
              cells: t.found.cells.compared,
              differences: t.differences.length,
              assistant: i.link.linkId,
            },
          });
        },
      },
    );
    const reply = await handle(message, {
      ...host,
      call: async (tool, args) => {
        if (tooOften(o.link.linkId)) return { text: 'Too many at once. Wait a minute, then ask again.', data: {}, failed: true };
        await countUse(o.c, o.link.linkId, tool);
        try {
          return await host.call(tool, args);
        } catch (e) {
          if (e instanceof XoError && e.code !== ErrorCode.UNKNOWN)
            return { text: `${e.message.charAt(0).toUpperCase()}${e.message.slice(1)}.`, data: {}, failed: true };
          throw e;
        }
      },
    });
    return reply === undefined ? { status: 202, headers: { 'cache-control': 'no-store' }, body: Buffer.alloc(0) } : answer(200, reply);
  });
}
