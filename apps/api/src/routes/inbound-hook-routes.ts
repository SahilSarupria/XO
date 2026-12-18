/**
 * C5 — inbound webhooks per system (`inbound/hooks.ts`).
 *
 *   POST   /workspaces/:ws/inbound-hooks             { name, scheme, secret?, workflowId }   manage role, recent sign-in
 *   GET    /workspaces/:ws/inbound-hooks             read role: the hooks, never their secrets
 *   DELETE /workspaces/:ws/inbound-hooks/:hookId     manage role
 *   POST   /hooks/:hookId                            public: the system's delivery, proved by its signature only
 *
 * An accepted delivery starts the workflow the hook names (a plan XO built from a goal); while its last run still waits, it is
 * queued (RT10). What started the run is recorded as "webhook" with the hook's id; the body's fields (flattened, scalars only)
 * are the run's inputs and are kept with that run (G9), nothing else of it.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import {
  HOOK_SCHEMES,
  addHook,
  isHookId,
  listHooks,
  noteDelivery,
  receiveDelivery,
  removeHook,
  workspaceOfHook,
  type HookScheme,
} from '../inbound/hooks.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const HOOK_PUBLIC_PREFIX = '/hooks/';
const MAX_BODY = 1024 * 1024;

const guarded =
  (h: (req: ApiRequest) => Promise<ApiResponse>) =>
  async (req: ApiRequest): Promise<ApiResponse> => {
    try {
      return await h(req);
    } catch (e) {
      return errorToResponse(e);
    }
  };

export function registerInboundHookRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): void {
  const { workspaceStore, dataConfig, env } = deps;
  const who = (req: ApiRequest) => req.identity?.identityId ?? req.principal?.id ?? 'unknown';

  router.post(
    '/workspaces/:workspaceId/inbound-hooks',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'add an inbound webhook' });
      await requireRecentAuthentication(req, w, dataConfig, 'add an inbound webhook');
      const b = await req.json<Record<string, unknown>>();
      if (!b.ok) throw b.error;
      const v = b.value ?? {};
      const name = typeof v['name'] === 'string' ? v['name'].trim() : '';
      if (name.length < 2 || name.length > 60) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"name" is 2 to 60 characters');
      if (typeof v['scheme'] !== 'string' || !(HOOK_SCHEMES as readonly string[]).includes(v['scheme']))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"scheme" is one of ${HOOK_SCHEMES.join(', ')}`);
      if (v['secret'] !== undefined && typeof v['secret'] !== 'string')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"secret" is a string');
      const workflowId = v['workflowId'];
      if (typeof workflowId !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"workflowId" names the workflow it starts');
      const { constructedWorkflowsStore } = await import('./constructed-workflow-routes.js');
      const wf = await constructedWorkflowsStore(w, dataConfig).current(workflowId); // G6: the version in use
      if (wf.trace.kind !== 'plan')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'an inbound webhook starts a workflow XO built from a goal');
      const r = await addHook(
        { workspace: w, dataConfig, env },
        {
          name,
          scheme: v['scheme'] as HookScheme,
          ...(typeof v['secret'] === 'string' ? { secret: v['secret'] } : {}),
          workflowId,
          by: who(req),
        },
      );
      await recordAudit(req, w, dataConfig, {
        event: 'inbound_hook.added',
        result: 'succeeded',
        target: { kind: 'inbound-hook', id: r.hook.hookId },
        detail: { scheme: r.hook.scheme, workflowId },
      });
      return json(201, {
        hook: r.hook,
        path: `${HOOK_PUBLIC_PREFIX}${r.hook.hookId}`,
        ...(r.secret !== undefined ? { secret: r.secret } : {}),
      });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/inbound-hooks',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { hooks: await listHooks({ workspace: w, dataConfig, env }) });
    }),
  );

  router.delete(
    '/workspaces/:workspaceId/inbound-hooks/:hookId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'remove an inbound webhook' });
      const id = req.params['hookId'] ?? '';
      if (!isHookId(id) || !(await removeHook({ workspace: w, dataConfig, env }, id))) throw new NotFoundError(`inbound webhook "${id}"`);
      await recordAudit(req, w, dataConfig, { event: 'inbound_hook.removed', result: 'succeeded', target: { kind: 'inbound-hook', id } });
      return json(200, { removed: true });
    }),
  );

  // the public address: a delivery proves itself by its system's signature over the exact bytes received
  router.post(
    '/hooks/:hookId',
    guarded(async (req) => {
      const id = req.params['hookId'] ?? '';
      const wsId = await workspaceOfHook(dataConfig.dataRootDir, id);
      const ws = wsId === undefined ? undefined : await workspaceStore.get(wsId);
      if (ws === undefined || !ws.ok) return json(404, { error: { code: ErrorCode.NOT_FOUND, message: 'no such webhook' } });
      const w = ws.value;
      const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_BODY) : await req.rawBody();
      if (raw.length > MAX_BODY) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the delivery is larger than 1 MB');
      const ctx = { workspace: w, dataConfig, env };
      const d = await receiveDelivery(ctx, id, req.headers, raw);
      const actor = { identityId: `inbound-hook:${id}`, kind: 'system' as const };
      const { openWorkspaceAuditLog } = await import('../audit/workspace-audit-log.js');
      const log = openWorkspaceAuditLog(w, dataConfig);
      if (!d.accepted) {
        if (d.reason === 'unknown_hook') return json(404, { error: { code: ErrorCode.NOT_FOUND, message: 'no such webhook' } });
        await log.append({
          event: 'inbound_hook.refused',
          actor,
          result: 'denied',
          target: { kind: 'inbound-hook', id },
          detail: { reason: d.reason },
        });
        await noteDelivery(ctx, id, `refused: ${d.reason}`);
        // a replay is answered as accepted-and-ignored (the system stops retrying); a bad signature with no detail
        if (d.reason === 'replay') return json(200, { accepted: false, duplicate: true });
        return json(401, {
          error: { code: ErrorCode.AUTH_TOKEN_INVALID, message: 'the delivery is not signed by the system this webhook expects' },
        });
      }
      // start the workflow, or queue it behind a run that still waits (RT10)
      const { constructedWorkflowsStore } = await import('./constructed-workflow-routes.js');
      const { planRunner, recentRuns, startPlanRun } = await import('../goals/runs.js');
      const { enqueueEvent } = await import('../goals/event-queue.js');
      const { enforceStartChecks } = await import('../workflow-controls/emergency-stops.js');
      const wf = await constructedWorkflowsStore(w, dataConfig).current(d.hook.target.workflowId); // G6: a replaced version’s events go to the version in use
      const pc = { workspace: w, dataConfig, env, by: `inbound-hook:${id}` };
      // G9: the delivery's fields are the run's inputs (`{event.<field>}`), kept with the run; JSON, or a form's fields
      const { eventFields } = await import('../goals/operations.js');
      const text = raw.toString('utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = /^[\w.%+-]+=/.test(text) ? Object.fromEntries(new URLSearchParams(text)) : undefined;
      }
      const started = {
        source: 'webhook' as const,
        name: d.hook.hookId,
        ...(d.eventId !== undefined ? { eventId: d.eventId.slice(0, 128) } : {}),
        fields: eventFields(parsed),
      };
      const last = (await recentRuns(pc as never, wf.workflowId))[0];
      const st = last === undefined ? undefined : await (await planRunner(pc as never, wf)).status(last.runId).catch(() => undefined);
      let outcome: Record<string, unknown>;
      if (st !== undefined && !['completed', 'failed', 'cancelled', 'escalated'].includes(st.state)) {
        const q = await enqueueEvent(pc, wf.workflowId, { trigger: 'webhook', by: pc.by, event: d.hook.name, started });
        outcome = q.queued ? { queued: q.position } : { refused: q.why };
      } else {
        try {
          await enforceStartChecks(dataConfig.dataRootDir, w.workspaceId, wf);
          const r = await startPlanRun(pc as never, wf, 'webhook', new Date().toISOString().slice(0, 10), undefined, undefined, started);
          outcome = { started: r.runId, state: r.state };
        } catch (e) {
          outcome = { refused: e instanceof Error ? e.message : String(e) };
        }
      }
      await log.append({
        event: 'inbound_hook.delivered',
        actor,
        result: 'succeeded',
        target: { kind: 'inbound-hook', id },
        detail: { workflowId: wf.workflowId, ...('started' in outcome ? { runId: outcome['started'] } : {}), queued: 'queued' in outcome },
      });
      await noteDelivery(ctx, id, 'started' in outcome ? 'started' : 'queued' in outcome ? 'queued' : 'refused');
      return json(202, { accepted: true, ...outcome });
    }),
  );
}
