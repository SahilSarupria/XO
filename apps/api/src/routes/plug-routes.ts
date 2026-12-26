/**
 * ADR 0130 — apps plugged in by the address of their connector for assistants.
 *
 *   GET  /workspaces/:ws/plugs                          the apps, what is kept from each and how current it is (read)
 *   POST /workspaces/:ws/plugs                          plug one in by its address, with a key where it wants one (manage, recent sign-in)
 *   POST /workspaces/:ws/plugs/signed-in                what the app sent back with the person who began to sign in (manage)
 *   GET  /workspaces/:ws/plugs/:id                      one app: what it offers to look up, and what each asks for (read)
 *   POST /workspaces/:ws/plugs/:id/sign-in              begin to sign in: where to go (manage, recent sign-in)
 *   POST /workspaces/:ws/plugs/:id/client               a client id the app gave a person (manage, recent sign-in)
 *   POST /workspaces/:ws/plugs/:id/look-again           what the app offers now (manage)
 *   POST /workspaces/:ws/plugs/:id/try                  look something up once, to see it; nothing is kept (manage)
 *   POST /workspaces/:ws/plugs/:id/look-ups             keep a look-up as a document that stays up to date (manage)
 *   POST /workspaces/:ws/plugs/:id/look-ups/:lid/end    stop it; its document stops being current (manage)
 *   POST /workspaces/:ws/plugs/:id/end                  take the app out, with all it brought (manage, recent sign-in)
 *   GET  /plugs/client                                  who XO is, for whoever signs people in to an app (public)
 *
 * Nothing here changes anything in an app. The address and every key, token and answer in transit stay out of the audit log.
 */
import { freshnessOf, type SourceConnection } from '@xo/connect';
import { mcpClientMetadata, type McpTool } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import { fieldsOf, FILLED_LIMITS, movesWithTime, type Answer, type Filled } from '@xo/look-ups';
import { actorFor, recordAudit } from '../audit/record.js';
import type { AuditService } from '../audit/audit-service.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { checkConnections } from '../plans/enforce.js';
import {
  beginSignIn,
  changePlug,
  CLIENT_DOCUMENT_PATH,
  dropLookUp,
  endSignIn,
  getPlug,
  keepLookUp,
  listPlugs,
  lookAgain,
  mayAsk,
  nameOfTool,
  plugIn,
  PLUG_LIMITS,
  setClient,
  SIGNED_IN_PATH,
  studioOf,
  takeOut,
  tryLookUp,
  type Plug,
  type Where,
} from '../plugs/service.js';
import { readerFor } from '../source-connections/readers.js';
import { FsSourceConnectionStore, newConnectionId } from '../source-connections/store.js';
import { retireConnection, syncConnection, type SyncDeps } from '../source-connections/sync.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

export const PLUG_PUBLIC_PATHS: readonly string[] = [CLIENT_DOCUMENT_PATH];
const SHOWN = { rows: 20, words: 4000 } as const;
/** How often a look-up is made again, in minutes. */
const EVERY = { hour: 60, day: 24 * 60, week: 7 * 24 * 60 } as const;
type Every = keyof typeof EVERY;

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const text = (v: unknown, name: string, max: number): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t !== '' && t.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(t)
    ? t
    : bad(`"${name}" is text of up to ${max} characters`);
};
/** Becomes a file's name. */
const fileName = (v: unknown): string => {
  const t = text(v, 'name', 80).replace(/\s+/g, ' ');
  return /[\\/:*?"<>|]|^\.|\.$/.test(t) ? bad('"name" becomes the name of a document: leave out \\ / : * ? " < > |') : t;
};
const filled = (v: unknown): Filled => {
  if (v === undefined) return {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('"filled" holds a text for each field');
  const all = Object.entries(v);
  if (all.length > FILLED_LIMITS.fields || all.some(([k, x]) => k.length > 200 || typeof x !== 'string' || x.length > FILLED_LIMITS.value))
    return bad(`"filled" holds up to ${FILLED_LIMITS.fields} fields, each a text of up to ${FILLED_LIMITS.value} characters`);
  return Object.fromEntries(all.filter(([, x]) => (x as string).trim() !== '')) as Filled;
};

export function registerPlugRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const base = '/workspaces/:workspaceId/plugs';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const recent = (req: ApiRequest, c: Where) => requireRecentAuthentication(req, c.workspace, dataConfig, 'app.connect');
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'app.connected' | 'app.signed_in' | 'app.changed' | 'app.removed',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'app', id }, detail });
  const connections = (c: Where) => new FsSourceConnectionStore(c.workspace, dataConfig);
  const sync = (req: ApiRequest, c: Where): SyncDeps => ({
    workspace: c.workspace,
    dataConfig,
    readerFor: (x) => readerFor({ workspace: c.workspace, dataConfig, env, ...(audit !== undefined ? { audit } : {}) }, x),
    actor: actorFor(req, c.workspace),
  });
  const head = (req: ApiRequest, c: Where, p: Plug, x: SourceConnection | undefined) => {
    const called = calledBy(c, callerIdentityId(req));
    const every = x?.sync.mode === 'interval' ? x.sync.everyMinutes : undefined;
    return {
      plugId: p.plugId,
      name: p.name,
      host: p.host,
      way: p.way,
      state: p.state,
      by: called(p.by),
      at: p.at,
      signedIn: p.signedInBy !== undefined ? { by: called(p.signedInBy), at: p.signedInAt! } : null,
      offers: p.tools.filter((t) => t.says !== 'changes').length,
      leftOut: p.tools.filter((t) => t.says === 'changes').length,
      every: (Object.keys(EVERY) as Every[]).find((k) => EVERY[k] === every) ?? null,
      connectionId: x?.connectionId ?? null,
      asOf: x?.lastSuccessfulSyncAt ?? null,
      freshness: x !== undefined ? freshnessOf(x, new Date()).state : null,
      lookUps: p.lookUps.map((l) => {
        const item = x?.items.find((i) => i.key === l.lookUpId);
        return {
          lookUpId: l.lookUpId,
          name: l.name,
          as: l.as,
          part: l.part === true,
          moves: Object.values(l.filled).some(movesWithTime),
          by: called(l.by),
          at: l.at,
          sourceId: item?.sourceId ?? null,
          changedAt: item?.syncedAt ?? null,
          problem: x?.lastSync?.problems?.find((m) => m.startsWith(`“${l.name}”`)) ?? null,
        };
      }),
      problem: x?.lastSync?.outcome === 'failed' ? (x.lastSync.problem ?? null) : null,
    };
  };
  const one = async (req: ApiRequest, c: Where, p: Plug) => {
    const x = p.connectionId !== undefined ? await connections(c).get(p.connectionId) : undefined;
    const offer = (t: McpTool) => ({
      tool: t.name,
      name: nameOfTool(t),
      about: t.description?.replace(/\s+/g, ' ').slice(0, 400) ?? null,
      // the app says so itself, a person said so, or nobody did
      reads: t.says === 'reads' ? 'app' : mayAsk(p, t) ? 'person' : 'unsaid',
      fields: fieldsOf(t.inputSchema).map((f) => ({ ...f, about: f.about ?? null, choices: f.choices ?? [], usual: f.usual ?? null })),
    });
    return { ...head(req, c, p, x), tools: p.tools.filter((t) => t.says !== 'changes').map(offer), toolsAt: p.toolsAt ?? null };
  };
  const seen = (a: Answer) => ({
    kind: a.kind,
    more: a.more,
    columns: a.kind === 'rows' ? a.headers : [],
    rows: a.kind === 'rows' ? a.rows.slice(0, SHOWN.rows) : [],
    count: a.kind === 'rows' ? a.rows.length : 0,
    text: a.kind === 'words' ? a.text.slice(0, SHOWN.words) : null,
  });

  router.get(CLIENT_DOCUMENT_PATH, async () => {
    const studio = studioOf(env);
    if (studio === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'this instance has no public address');
    return json(200, { client_id: `${studio}/api${CLIENT_DOCUMENT_PATH}`, ...mcpClientMetadata(`${studio}${SIGNED_IN_PATH}`, studio) });
  });
  router.get(base, async (req) => {
    const c = await may(req, 'read');
    const all = await connections(c).list();
    return json(200, {
      apps: (await listPlugs(c)).map((p) =>
        head(
          req,
          c,
          p,
          all.find((x) => x.connectionId === p.connectionId),
        ),
      ),
      room: PLUG_LIMITS.apps,
      /** Whether an app that wants a sign-in can send people back here. */
      canSignIn: studioOf(env) !== undefined,
    });
  });
  router.post(base, async (req) => {
    const c = await may(req, 'manage', 'plug in an app');
    await recent(req, c);
    await checkConnections(dataConfig, c.workspace, audit);
    const b = await readBody(req);
    const header = b['header'] !== undefined ? text(b['header'], 'header', 64) : undefined;
    if (header !== undefined && !/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(header)) return bad('"header" is the name of a header');
    const p = await plugIn(
      c,
      {
        address: text(b['address'], 'address', 2000),
        ...(b['name'] !== undefined ? { name: text(b['name'], 'name', PLUG_LIMITS.name) } : {}),
        ...(b['key'] !== undefined ? { key: text(b['key'], 'key', 4096) } : {}),
        ...(header !== undefined ? { header } : {}),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'app.connected', p.plugId, { way: p.way });
    return json(201, await one(req, c, p));
  });
  router.post(`${base}/signed-in`, async (req) => {
    const c = await may(req, 'manage', 'sign in to an app');
    const b = await readBody(req);
    const p = await endSignIn(
      c,
      {
        state: text(b['state'], 'state', 300),
        code: text(b['code'], 'code', 4096),
        ...(b['iss'] !== undefined ? { iss: text(b['iss'], 'iss', 2000) } : {}),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'app.signed_in', p.plugId, { offers: p.tools.length });
    return json(200, await one(req, c, p));
  });
  const id = (req: ApiRequest) => req.params['plugId'] ?? '';
  router.get(`${base}/:plugId`, async (req) => {
    const c = await may(req, 'read');
    return json(200, await one(req, c, await getPlug(c, id(req))));
  });
  router.post(`${base}/:plugId/sign-in`, async (req) => {
    const c = await may(req, 'manage', 'sign in to an app');
    await recent(req, c);
    return json(200, { address: await beginSignIn(c, id(req), callerIdentityId(req)) });
  });
  router.post(`${base}/:plugId/client`, async (req) => {
    const c = await may(req, 'manage', 'sign in to an app');
    await recent(req, c);
    const b = await readBody(req);
    const p = await setClient(c, id(req), {
      clientId: text(b['clientId'], 'clientId', 2000),
      ...(b['clientSecret'] !== undefined ? { clientSecret: text(b['clientSecret'], 'clientSecret', 4096) } : {}),
    });
    await audited(req, c, 'app.changed', p.plugId, { client: true });
    return json(200, await one(req, c, p));
  });
  router.post(`${base}/:plugId/look-again`, async (req) => {
    const c = await may(req, 'manage', 'see what an app offers');
    return json(200, await one(req, c, await lookAgain(c, id(req))));
  });
  router.post(`${base}/:plugId/try`, async (req) => {
    const c = await may(req, 'manage', 'look something up in an app');
    const b = await readBody(req);
    const a = await tryLookUp(c, id(req), { tool: text(b['tool'], 'tool', 200), filled: filled(b['filled']) }, b['onlyReads'] === true);
    return json(200, seen(a));
  });
  router.post(`${base}/:plugId/look-ups`, async (req) => {
    const c = await may(req, 'manage', 'keep a look-up from an app');
    const b = await readBody(req);
    const every = b['every'] === undefined ? undefined : (b['every'] as Every);
    if (every !== undefined && !Object.hasOwn(EVERY, every)) return bad('"every" is hour, day or week');
    const i = { tool: text(b['tool'], 'tool', 200), filled: filled(b['filled']) };
    const name = fileName(b['name']);
    // looked up once more, so that what is kept is what there is, and its kind and columns are known
    const a = await tryLookUp(c, id(req), i, b['onlyReads'] === true);
    if (a.kind === 'nothing')
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'the app finds nothing with this now, so XO cannot tell what the document would look like',
        {
          context: { reason: 'nothing' },
        },
      );
    if (a.more && b['part'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'the app holds more than it gives at once: ask for less, or say that a part is enough',
        {
          context: { reason: 'more' },
        },
      );
    const { plug, lookUp } = await keepLookUp(
      c,
      id(req),
      {
        ...i,
        name,
        as: a.kind,
        ...(b['part'] === true ? { part: true as const } : {}),
        ...(a.kind === 'rows' ? { headers: a.headers } : {}),
      },
      b['onlyReads'] === true,
      callerIdentityId(req),
    );
    const at = new Date();
    let connectionId = plug.connectionId;
    if (connectionId === undefined) {
      const x = await connections(c).create({
        connectionId: newConnectionId(),
        kind: 'app',
        displayName: plug.name,
        app: { plugId: plug.plugId },
        sync: { mode: 'interval', everyMinutes: EVERY[every ?? 'day'] },
        paused: false,
        createdAt: at.toISOString(),
        createdBy: callerIdentityId(req),
        updatedAt: at.toISOString(),
        items: [],
        retired: [],
        proposals: [],
        decisions: [],
      });
      connectionId = x.connectionId;
      await changePlug(c, plug.plugId, (p) => ({ ...p, connectionId: x.connectionId }));
    } else if (every !== undefined)
      await connections(c).update(connectionId, undefined, at, (x) => ({ ...x, sync: { mode: 'interval', everyMinutes: EVERY[every] } }));
    await audited(req, c, 'app.changed', plug.plugId, { lookUp: lookUp.lookUpId, kept: true });
    await syncConnection(sync(req, c), connectionId, at);
    return json(201, await one(req, c, await getPlug(c, plug.plugId)));
  });
  router.post(`${base}/:plugId/look-ups/:lookUpId/end`, async (req) => {
    const c = await may(req, 'manage', 'stop a look-up from an app');
    const lookUpId = req.params['lookUpId'] ?? '';
    const p = await dropLookUp(c, id(req), lookUpId);
    await audited(req, c, 'app.changed', p.plugId, { lookUp: lookUpId, kept: false });
    if (p.connectionId !== undefined) await syncConnection(sync(req, c), p.connectionId);
    return json(200, await one(req, c, await getPlug(c, p.plugId)));
  });
  router.post(`${base}/:plugId/end`, async (req) => {
    const c = await may(req, 'manage', 'take an app out');
    await recent(req, c);
    const p = await takeOut(c, id(req));
    if (p.connectionId !== undefined) {
      const x = await connections(c).get(p.connectionId);
      if (x !== undefined && x.retiredAt === undefined) await retireConnection(sync(req, c), p.connectionId, undefined);
    }
    await audited(req, c, 'app.removed', p.plugId, { lookUps: p.lookUps.length });
    return json(200, {});
  });
}
