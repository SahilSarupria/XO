import { recordAppDecisions, recordAppOutcomes, type AppOutcome } from '../learning/xo-quality.js';
/**
 * ADR 0093 — Application XOs, both directions.
 *
 * A workspace's managers attach applications (their abilities plug into the capability registry, none checked) and review what
 * changes when an application changes:
 *
 *   GET    /workspaces/:ws/applications                                  attached applications (read role; never a key)
 *   POST   /workspaces/:ws/applications                                  attach one by its address and key (manage role, recently
 *                                                                         signed in): XO fetches and checks its manifest; returns
 *                                                                         the application's key for XO's API, shown once
 *   GET    /workspaces/:ws/applications/:id                              one, with any upgrade waiting (read role)
 *   POST   /workspaces/:ws/applications/:id/sync                         fetch its manifest again; a change is kept as a proposed
 *                                                                         upgrade, nothing else changes (manage role)
 *   POST   /workspaces/:ws/applications/:id/upgrade                      apply the proposed upgrade, confirmed by its digest
 *                                                                         (manage role, recently signed in)
 *   POST   /workspaces/:ws/applications/:id/key                          a new key for the application (manage, recently signed in)
 *   PUT    /workspaces/:ws/applications/:id/subscriptions                start a workflow when the application sends an event
 *                                                                         (manage role)
 *   DELETE /workspaces/:ws/applications/:id/subscriptions/:event/:wf     stop that (manage role)
 *   DELETE /workspaces/:ws/applications/:id                              detach it and remove its operations (manage role)
 *   POST   /workspaces/:ws/applications/:id/contracts/:name/review       C9: accept or reject a contract the application defined
 *                                                                         itself, confirmed by its digest (manage role, recently
 *                                                                         signed in); nothing uses it until it is accepted
 *   PUT    /workspaces/:ws/applications/:id/sync                         C9: how often XO fetches its manifest, 15 minutes to a
 *                                                                         day (manage role)
 *
 * An application uses XO with its own key (`Authorization: Bearer xoapp.…`), never a person's:
 *
 *   GET    /apps/v1/me                what XO knows of the application, and the decisions it may ask for
 *   POST   /apps/v1/decide            one decision of an installed XO over the facts it sends, with the rules that applied and
 *                                     its safety outcome; nothing is kept but ids and counts
 *   POST   /apps/v1/events            an event it declared; workflows subscribed to it start a run, under every approval they have
 *   POST   /apps/v1/changed           "my manifest changed": XO fetches it and keeps any change as a proposed upgrade
 */
import { enqueueEvent } from '../goals/event-queue.js';
import { readFile, appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveResidency, type ResidencyPolicy } from '@xo/ai-core';
import type { EgressPolicy } from '@xo/connectors';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditActor } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import {
  APP_KEY,
  applicationForKey,
  attachApplication,
  detachApplication,
  getApplication,
  listApplications,
  reviewContract,
  rotateAppKey,
  setSyncInterval,
  SYNC_MINUTES,
  subscribe,
  syncApplication,
  unsubscribe,
  upgradeApplication,
  type Application,
} from '../capabilities/applications.js';
import { decideMany, installedPackages, type ComposedDecisions } from '../capabilities/packages.js';
import { listPolicies } from '../organisation/policies.js';
import { getIntegration } from '../capabilities/integrations.js';
import { workflowsUsing, workflowsUsingOperations } from '../capabilities/usage.js';
import { mapEntities } from '../capabilities/entity-map.js';
import { workspaceOrganisation } from '../organisation/organisation.js';
import { envProviderFactory, guardedFactory, type ProviderFactory } from '../chat/model-provider.js';
import { engineDir } from '../constructed/engine.js';
import { eventFields, type PlanContext, type RunFocus } from '../goals/operations.js';
import { planRunner, recentRuns, startPlanRun } from '../goals/runs.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { constructedWorkflowsStore } from './constructed-workflow-routes.js';

/** The decisions a request names: `decision` (one) or `decisions` (up to ten). */
export function wantedDecisions(b: Record<string, unknown>): string[] {
  if (typeof b['decision'] === 'string') return [b['decision']];
  const list = b['decisions'];
  if (!Array.isArray(list) || list.length === 0 || list.length > 10 || list.some((x) => typeof x !== 'string'))
    bad('"decision" names one decision, or "decisions" up to ten, as GET /apps/v1/me lists them');
  return [...new Set(list as string[])];
}

/** The facts a request sends: numbers, text or true/false, at most 100. */
export function factsOf(b: Record<string, unknown>): Record<string, string> {
  const facts = b['facts'];
  if (typeof facts !== 'object' || facts === null || Array.isArray(facts)) bad('"facts" is an object of the decision’s facts');
  const entries = Object.entries(facts as Record<string, unknown>);
  if (entries.length > 100) bad('at most 100 facts');
  const inputs: Record<string, string> = {};
  for (const [k, v] of entries) {
    if (v === null || v === undefined) continue;
    if (typeof v === 'object') bad(`fact “${k}” is a number, text or true/false`);
    inputs[k] = String(v).slice(0, 2000);
  }
  return inputs;
}

export const APP_PATHS = ['/apps/v1/me', '/apps/v1/decide', '/apps/v1/outcomes', '/apps/v1/events', '/apps/v1/changed'] as const;

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const unauthorized = () => new XoError(ErrorCode.AUTH_KEY_INVALID, 'this is not a key XO gave an application');

/** What an application sees of itself: never its key, never the address or key XO calls it with. */
const shown = (a: Application) => ({
  applicationId: a.applicationId,
  integrationId: a.integrationId,
  name: a.name,
  version: a.version,
  system: a.system,
  ...(a.description !== undefined ? { description: a.description } : {}),
  digest: a.digest,
  entities: a.manifest.entities,
  events: a.manifest.events,
  operations: a.manifest.operations.map((o) => ({
    id: o.id,
    capability: o.capability,
    label: o.label,
    operationId: a.operations.find((x) => x.id === o.id)?.operationId,
  })),
  subscriptions: a.subscriptions,
  // C9: the contracts it defined itself, and whether a manager accepted each
  contracts: (a.contracts ?? []).map((x) => ({
    name: x.name,
    capability: x.contract.id,
    title: x.contract.title,
    sideEffect: x.contract.sideEffect,
    digest: x.digest,
    review: x.review,
    ...(x.at !== undefined ? { reviewedAt: x.at } : {}),
  })),
  syncEveryMinutes: a.syncEveryMinutes ?? SYNC_MINUTES.default,
  ...(a.reachable !== undefined ? { reachable: a.reachable } : {}),
  attachedAt: a.attachedAt,
  syncedAt: a.syncedAt,
  ...(a.pending !== undefined
    ? { pending: { digest: a.pending.digest, version: a.pending.manifest.version, diff: a.pending.diff, foundAt: a.pending.foundAt } }
    : {}),
});

export function registerApplicationRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  options: {
    readonly egress?: Partial<EgressPolicy>;
    readonly endpoints?: PlanContext['endpoints'];
    readonly providerFactory?: ProviderFactory;
    readonly residency?: ResidencyPolicy;
  } = {},
): void {
  const residency = options.residency ?? resolveResidency(process.env);
  const providerFor = guardedFactory(options.providerFactory ?? envProviderFactory(process.env, residency), residency);
  const ctx = (w: WorkspaceRecord) => ({ workspace: w, dataConfig, env });
  /**
   * ADR 0094: an application with the workflows each change touches: those using an operation a waiting upgrade changes or
   * removes, and those using an operation that is not checked now (they stop before it until a manager checks it).
   */
  const entityMapFor = async (w: WorkspaceRecord, a: Application) => {
    if (a.manifest.entities.length === 0) return [];
    try {
      return mapEntities(a.manifest.entities, (await workspaceOrganisation(w, dataConfig)).model);
    } catch {
      return [];
    }
  };
  const shownIn = async (w: WorkspaceRecord, a: Application) => {
    const base = shown(a);
    const ops = await getIntegration(ctx(w), a.integrationId);
    const unchecked = new Set((ops?.operations ?? []).filter((o) => o.verified === undefined).map((o) => o.operationId));
    const opId = new Map(a.operations.map((o) => [o.id, o.operationId]));
    const touched = new Set(
      [...(a.pending?.diff.changed ?? []), ...(a.pending?.diff.removed ?? [])]
        .map((id) => opId.get(id))
        .filter((x): x is string => x !== undefined),
    );
    const brief = (xs: Awaited<ReturnType<typeof workflowsUsingOperations>>) => xs.map((x) => ({ workflowId: x.workflowId, name: x.name }));
    // operations workflows were approved with that the application no longer offers: those workflows must be designed again
    const present = new Set((ops?.operations ?? []).map((o) => o.operationId));
    const gone = await workflowsUsing(
      w,
      dataConfig,
      (u) => u.means.integrationId === a.integrationId && u.means.operationId !== undefined && !present.has(u.means.operationId),
    );
    // C9: for a manager reviewing them, each own contract in full (what it takes and gives, how XO checks and undoes it) and the
    // operations that do it
    const contracts = (a.contracts ?? []).map((x) => {
      const full = base.contracts.find((y) => y.name === x.name)!;
      const c = x.contract;
      return {
        ...full,
        ...(x.by !== undefined ? { reviewedBy: x.by } : {}),
        family: c.family,
        verbs: c.verbs,
        objects: c.objects,
        inputs: c.inputs.map((f) => ({
          name: f.name,
          type: f.type,
          ...(f.role !== undefined ? { role: f.role } : {}),
          required: f.required,
          description: f.description,
        })),
        outputs: c.outputs.map((f) => ({
          name: f.name,
          type: f.type,
          ...(f.role !== undefined ? { role: f.role } : {}),
          description: f.description,
        })),
        approval: c.approval,
        verification: c.verification,
        reversibility: c.reversibility,
        postconditions: c.postconditions,
        operations: a.manifest.operations.filter((o) => o.own === x.name).map((o) => o.label),
      };
    });
    return {
      ...base,
      contracts,
      operations: base.operations.map((o) => ({ ...o, checked: o.operationId !== undefined && !unchecked.has(o.operationId) })),
      waitingForCheck: brief(await workflowsUsingOperations(w, dataConfig, a.integrationId, unchecked)),
      needsRedesign: brief(gone),
      ...(base.pending !== undefined
        ? { pending: { ...base.pending, affects: brief(await workflowsUsingOperations(w, dataConfig, a.integrationId, touched)) } }
        : {}),
      entityMap: await entityMapFor(w, a),
    };
  };
  const body = async (req: ApiRequest) => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value as Record<string, unknown>;
  };

  // ------------------------------------------------------------------------------------------------ a workspace's managers

  router.get('/workspaces/:workspaceId/applications', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { applications: await Promise.all((await listApplications(ctx(w))).map((a) => shownIn(w, a))) });
  });

  router.post('/workspaces/:workspaceId/applications', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'attach an application' });
    await requireRecentAuthentication(req, w, dataConfig, 'attach an application');
    const b = await body(req);
    const url = typeof b['url'] === 'string' ? b['url'].trim() : bad('"url" is the application’s API address');
    const a = (b['auth'] ?? { kind: 'bearer' }) as { kind?: unknown; header?: unknown };
    const auth =
      a.kind === 'none'
        ? ({ kind: 'none' } as const)
        : a.kind === 'header' && typeof a.header === 'string'
          ? ({ kind: 'header', header: a.header } as const)
          : a.kind === 'bearer' || a.kind === undefined
            ? ({ kind: 'bearer' } as const)
            : bad('"auth" is { kind: bearer }, { kind: header, header }, or { kind: none }');
    const { application, appKey } = await attachApplication(ctx(w), {
      url,
      auth,
      ...(typeof b['key'] === 'string' ? { key: b['key'] } : {}),
      by: callerIdentityId(req),
      ...(options.egress !== undefined ? { egress: options.egress } : {}),
    });
    await recordAudit(req, w, dataConfig, {
      event: 'application.attached',
      result: 'succeeded',
      target: { kind: 'application', id: application.applicationId, label: `${application.name}@${application.version}` },
      detail: {
        integrationId: application.integrationId,
        operations: application.operations.length,
        events: application.manifest.events.length,
      },
    });
    return json(201, {
      application: await shownIn(w, application),
      appKey,
      note:
        application.contracts !== undefined && application.contracts.length > 0
          ? 'Give this key to the application for XO’s API; it is shown once. The application defines contracts of its own: a manager reviews each before anything uses it. Every operation starts not checked: a manager checks each one under Settings before any workflow uses it.'
          : 'Give this key to the application for XO’s API; it is shown once. Every operation starts not checked: a manager checks each one under Settings before any workflow uses it.',
    });
  });

  router.get('/workspaces/:workspaceId/applications/:applicationId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    return json(200, { application: await shownIn(w, await getApplication(ctx(w), req.params['applicationId'] ?? '')) });
  });

  router.post('/workspaces/:workspaceId/applications/:applicationId/sync', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'sync an application' });
    const r = await syncApplication(ctx(w), req.params['applicationId'] ?? '', options.egress);
    await recordAudit(req, w, dataConfig, {
      event: 'application.synced',
      result: 'succeeded',
      target: { kind: 'application', id: r.application.applicationId },
      detail: { changed: r.changed, ...(r.application.pending !== undefined ? { to: r.application.pending.manifest.version } : {}) },
    });
    return json(200, { application: await shownIn(w, r.application), changed: r.changed });
  });

  router.post('/workspaces/:workspaceId/applications/:applicationId/upgrade', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'upgrade an application' });
    await requireRecentAuthentication(req, w, dataConfig, 'upgrade an application');
    const b = await body(req);
    const digest = typeof b['digest'] === 'string' ? b['digest'] : bad('"digest" is the upgrade’s digest, as sync showed it');
    const before = await getApplication(ctx(w), req.params['applicationId'] ?? '');
    const a = await upgradeApplication(ctx(w), before.applicationId, digest);
    await recordAudit(req, w, dataConfig, {
      event: 'application.upgraded',
      result: 'succeeded',
      target: { kind: 'application', id: a.applicationId, label: `${a.name}@${a.version}` },
      detail: {
        from: before.version,
        to: a.version,
        added: before.pending?.diff.added.length ?? 0,
        removed: before.pending?.diff.removed.length ?? 0,
        changed: before.pending?.diff.changed.length ?? 0,
      },
    });
    return json(200, { application: await shownIn(w, a) });
  });

  router.post('/workspaces/:workspaceId/applications/:applicationId/contracts/:name/review', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'review a contract an application defined' });
    await requireRecentAuthentication(req, w, dataConfig, 'review a contract an application defined');
    const b = await body(req);
    const decision = b['decision'] === 'accept' || b['decision'] === 'reject' ? b['decision'] : bad('"decision" is accept or reject');
    const digest = typeof b['digest'] === 'string' ? b['digest'] : bad('"digest" is the contract’s digest, as the application shows it');
    const r = await reviewContract(ctx(w), req.params['applicationId'] ?? '', {
      name: req.params['name'] ?? '',
      decision,
      digest,
      by: callerIdentityId(req),
    });
    await recordAudit(req, w, dataConfig, {
      event: 'application.contract_reviewed',
      result: 'succeeded',
      target: { kind: 'application', id: r.application.applicationId, label: `${r.application.name}@${r.application.version}` },
      detail: { contract: r.contract.contract.id, decision: r.contract.review, operations: r.operations },
    });
    return json(200, { application: await shownIn(w, r.application) });
  });

  router.put('/workspaces/:workspaceId/applications/:applicationId/sync', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'change how often XO checks an application' });
    const b = await body(req);
    const minutes = typeof b['syncEveryMinutes'] === 'number' ? b['syncEveryMinutes'] : bad('"syncEveryMinutes" is a number of minutes');
    const a = await setSyncInterval(ctx(w), req.params['applicationId'] ?? '', minutes);
    await recordAudit(req, w, dataConfig, {
      event: 'application.sync_interval_set',
      result: 'succeeded',
      target: { kind: 'application', id: a.applicationId, label: `${a.name}@${a.version}` },
      detail: { syncEveryMinutes: minutes },
    });
    return json(200, { application: await shownIn(w, a) });
  });

  router.post('/workspaces/:workspaceId/applications/:applicationId/key', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'give an application a new key' });
    await requireRecentAuthentication(req, w, dataConfig, 'give an application a new key');
    const id = (await getApplication(ctx(w), req.params['applicationId'] ?? '')).applicationId;
    const appKey = await rotateAppKey(ctx(w), id);
    await recordAudit(req, w, dataConfig, { event: 'application.key_rotated', result: 'succeeded', target: { kind: 'application', id } });
    return json(200, { appKey });
  });

  router.put('/workspaces/:workspaceId/applications/:applicationId/subscriptions', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'start a workflow on an application’s event' });
    const b = await body(req);
    const event = typeof b['event'] === 'string' ? b['event'] : bad('"event" is an event the application declared');
    const workflowId = typeof b['workflowId'] === 'string' ? b['workflowId'] : bad('"workflowId" is an approved workflow');
    const wf = await constructedWorkflowsStore(w, dataConfig).current(workflowId); // G6: the version in use
    if (wf.trace.kind !== 'plan') bad('only a workflow XO built from a goal can start on an application’s event');
    const a = await subscribe(ctx(w), req.params['applicationId'] ?? '', event, wf.workflowId, callerIdentityId(req));
    await recordAudit(req, w, dataConfig, {
      event: 'application.subscribed',
      result: 'succeeded',
      target: { kind: 'application', id: a.applicationId },
      detail: { event, workflowId: wf.workflowId },
    });
    return json(200, { application: await shownIn(w, a) });
  });

  router.delete('/workspaces/:workspaceId/applications/:applicationId/subscriptions/:event/:workflowId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'stop starting a workflow on an application’s event' });
    const event = req.params['event'] ?? '';
    const workflowId = req.params['workflowId'] ?? '';
    const a = await unsubscribe(ctx(w), req.params['applicationId'] ?? '', event, workflowId);
    await recordAudit(req, w, dataConfig, {
      event: 'application.unsubscribed',
      result: 'succeeded',
      target: { kind: 'application', id: a.applicationId },
      detail: { event, workflowId },
    });
    return json(200, { application: await shownIn(w, a) });
  });

  router.delete('/workspaces/:workspaceId/applications/:applicationId', async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'manage', dataConfig, { action: 'detach an application' });
    const id = req.params['applicationId'] ?? '';
    if (!(await detachApplication(ctx(w), id))) throw new NotFoundError('no such application');
    await recordAudit(req, w, dataConfig, { event: 'application.detached', result: 'succeeded', target: { kind: 'application', id } });
    return json(200, { detached: id });
  });

  // ------------------------------------------------------------------------------------------------ the application itself

  /** At most this many requests a minute from one application. */
  const LIMIT = 600;
  const counts = new Map<string, { at: number; n: number }>();
  const authenticate = async (req: ApiRequest): Promise<{ w: WorkspaceRecord; a: Application; actor: AuditActor }> => {
    const h = req.headers['authorization'];
    const m = typeof h === 'string' ? /^Bearer (\S+)$/.exec(h) : null;
    const key = m?.[1];
    const parts = key !== undefined ? APP_KEY.exec(key) : null;
    if (key === undefined || parts === null) throw unauthorized();
    const ws = await workspaceStore.get(parts[1]!);
    if (!ws.ok) throw unauthorized();
    const a = await applicationForKey(ctx(ws.value), key);
    if (a === undefined) throw unauthorized();
    const now = Date.now();
    const c = counts.get(a.applicationId);
    if (c === undefined || now - c.at > 60_000) counts.set(a.applicationId, { at: now, n: 1 });
    else if (++c.n > LIMIT) throw new XoError(ErrorCode.CLIENT_RATE_LIMITED, `an application may ask XO at most ${LIMIT} times a minute`);
    return { w: ws.value, a, actor: { identityId: `application:${a.applicationId}`, kind: 'service', displayName: a.name } };
  };
  const audit = async (
    w: WorkspaceRecord,
    actor: AuditActor,
    event: Parameters<typeof recordAudit>[3]['event'],
    a: Application,
    detail: Record<string, string | number | boolean>,
  ) => {
    try {
      await openWorkspaceAuditLog(w, dataConfig).append({
        event,
        result: 'succeeded',
        actor,
        target: { kind: 'application', id: a.applicationId, label: `${a.name}@${a.version}` },
        detail,
      });
    } catch (cause) {
      process.stderr.write(`[xo-api] audit write failed (${event}): ${cause instanceof Error ? cause.message : String(cause)}\n`);
    }
  };
  const decisionsOf = async (w: WorkspaceRecord) =>
    (await installedPackages(ctx(w))).flatMap((p) =>
      p.capabilities.contracts.map((c) => ({
        decision: c.id,
        package: p.name,
        version: p.version,
        tree: p.capabilities.trees[c.id]!,
        title: c.title,
        facts: c.inputs.map((i) => ({ name: i.name, type: i.type, description: i.description })),
        answers: c.outputs.map((o) => o.name),
        safetyRules: p.capabilities.safetyRules,
      })),
    );

  router.get('/apps/v1/me', async (req) => {
    const { w, a } = await authenticate(req);
    return json(200, { application: shown(a), decisions: await decisionsOf(w) });
  });

  router.post('/apps/v1/decide', async (req) => {
    const { w, a, actor } = await authenticate(req);
    const b = await body(req);
    const wanted = wantedDecisions(b);
    const inputs = factsOf(b);
    let composed: ComposedDecisions;
    try {
      composed = await decideMany(ctx(w), wanted, inputs, await listPolicies(w, dataConfig));
    } catch (e) {
      throw new NotFoundError((e as Error).message);
    }
    await audit(w, actor, 'application.decided', a, {
      decisions: wanted.join(','),
      packages: composed.results.map((r) => `${r.package}@${r.version}`).join(','),
      decided: composed.results.filter((r) => r.decided).length,
      withheld: composed.results.filter((r) => r.withheld !== undefined).length,
      disagreements: composed.agreement.filter((x) => !x.agree).length,
      facts: Object.keys(inputs).length,
    });
    // V4: each decision is recorded for its XO's track record; the application reports how it turned out by its id
    const ids = await recordAppDecisions(w, dataConfig, a.applicationId, composed.results, new Date().toISOString());
    const results = composed.results.map((r, k) => ({ ...r, decisionId: ids[k]! }));
    // one decision asked for by name: its answer at the top level, as before; several: every answer and where they agree
    const one = typeof b['decision'] === 'string' ? results[0]! : undefined;
    return json(200, one !== undefined ? { ...one, agreement: composed.agreement } : { ...composed, results });
  });

  // V4: how the application's decisions turned out (a person on its screen, or its own system, agreed or changed them)
  router.post('/apps/v1/outcomes', async (req) => {
    const { w, a, actor } = await authenticate(req);
    const b = await body(req);
    const raw = Array.isArray(b['outcomes']) ? (b['outcomes'] as unknown[]) : b['decisionId'] !== undefined ? [b] : [];
    if (raw.length === 0 || raw.length > 500) bad('"outcomes" is a list of 1 to 500 { decisionId, outcome }');
    const outcomes: AppOutcome[] = raw.map((o, k) => {
      const x = (typeof o === 'object' && o !== null ? o : {}) as Record<string, unknown>;
      const decisionId =
        typeof x['decisionId'] === 'string' && /^[A-Za-z0-9_.:@-]{1,128}$/.test(x['decisionId']) ? x['decisionId'] : undefined;
      const outcome = x['outcome'] === 'confirmed' || x['outcome'] === 'corrected' ? x['outcome'] : undefined;
      if (decisionId === undefined || outcome === undefined)
        bad(`outcome ${k + 1}: "decisionId" is the id /apps/v1/decide gave, and "outcome" is confirmed or corrected`);
      return { decisionId: decisionId!, outcome: outcome! };
    });
    const r = await recordAppOutcomes(w, dataConfig, a.applicationId, outcomes, new Date().toISOString());
    await audit(w, actor, 'application.outcomes_reported', a, { recorded: r.recorded, unknown: r.unknown.length });
    return json(r.recorded > 0 || r.unknown.length === 0 ? 200 : 404, r);
  });

  router.post('/apps/v1/events', async (req) => {
    const { w, a, actor } = await authenticate(req);
    const b = await body(req);
    const event = typeof b['event'] === 'string' ? b['event'] : bad('"event" is one the application declared');
    if (!a.manifest.events.some((e) => e.name === event)) bad(`“${a.name}” did not declare “${event}” in its manifest`);
    const id =
      b['id'] === undefined
        ? undefined
        : typeof b['id'] === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(b['id'])
          ? b['id']
          : bad('"id" is the event’s own id (letters, digits, _ . : -)');
    // an event sent twice (the same id) starts nothing the second time
    const seenFile = join(engineDir(ctx(w), 'applications'), `events-${a.applicationId}.jsonl`);
    if (id !== undefined) {
      const seen = (await readFile(seenFile, 'utf8').catch(() => '')).split('\n').slice(-5000);
      if (seen.includes(`${event} ${id}`)) return json(200, { accepted: true, duplicate: true, started: [], skipped: [] });
    }
    // ADR 0094: the record the event is about, when the event names its entity and sends its key: the run works on its rows only
    const declared = a.manifest.events.find((e) => e.name === event)!;
    const data =
      b['data'] === undefined
        ? {}
        : typeof b['data'] === 'object' && b['data'] !== null && !Array.isArray(b['data'])
          ? (b['data'] as Record<string, unknown>)
          : bad('"data" is an object of the event’s fields');
    if (Object.keys(data).length > 100) bad('"data" has at most 100 fields');
    let focus: RunFocus | undefined;
    let focusNote = 'the event names no record XO can find in a list, so the workflow runs over all of it';
    if (declared.entity !== undefined) {
      const map = (await entityMapFor(w, a)).find((m) => m.entity === declared.entity);
      const raw = map?.key !== undefined ? data[map.key.field] : undefined;
      if (
        map?.key !== undefined &&
        (typeof raw === 'string' || typeof raw === 'number') &&
        String(raw).trim() !== '' &&
        String(raw).length <= 200
      ) {
        focus = {
          column: map.key.column,
          values: [String(raw).trim()],
          because: `${a.name} ${event}: ${map.key.column} ${String(raw).trim()}`,
        };
        focusNote = `the run works on the rows of “${map.list}” whose “${map.key.column}” is ${String(raw).trim()}`;
      }
    }
    // G9: the event's fields are the run's inputs (`{event.<field>}`) and are shown in its record
    const started = {
      source: 'application_event' as const,
      name: event,
      ...(id !== undefined ? { eventId: id } : {}),
      fields: eventFields(data),
    };
    const startedRuns: { workflowId: string; runId: string; state: string }[] = [];
    const skipped: { workflowId: string; why: string }[] = [];
    const queued: { workflowId: string; position: number; why: string }[] = [];
    const pc: PlanContext = {
      workspace: w,
      dataConfig,
      env,
      by: `application:${a.applicationId}`,
      ...(options.endpoints !== undefined ? { endpoints: options.endpoints } : {}),
      providerFor,
    };
    for (const s of a.subscriptions.filter((x) => x.event === event)) {
      let wf;
      try {
        wf = await constructedWorkflowsStore(w, dataConfig).current(s.workflowId); // G6: the version in use
      } catch {
        skipped.push({ workflowId: s.workflowId, why: 'the workflow no longer exists' });
        continue;
      }
      if (wf.trace.kind !== 'plan' || wf.trace.plan === undefined) {
        skipped.push({ workflowId: s.workflowId, why: 'not a workflow XO built from a goal' });
        continue;
      }
      // one run at a time: the last one still waiting for a person (or running) is finished first
      const last = (await recentRuns(pc, wf.workflowId))[0];
      if (last !== undefined) {
        const st = await (await planRunner(pc, wf)).status(last.runId).catch(() => undefined);
        if (st !== undefined && !['completed', 'failed', 'cancelled', 'escalated'].includes(st.state)) {
          // RT10: queued behind it (started in order once it finishes), or refused with the reason when the queue is full
          const q = await enqueueEvent(pc, wf.workflowId, {
            trigger: 'application_event',
            by: `application:${a.applicationId}`,
            event,
            ...(focus !== undefined ? { focus } : {}),
            started,
          });
          if (q.queued)
            queued.push({ workflowId: wf.workflowId, position: q.position, why: 'its last run is still waiting for a person or running' });
          else skipped.push({ workflowId: wf.workflowId, why: q.why });
          continue;
        }
      }
      const r = await startPlanRun(pc, wf, 'application_event', new Date().toISOString().slice(0, 10), focus, undefined, started);
      startedRuns.push({ workflowId: wf.workflowId, runId: r.runId, state: r.state });
    }
    if (id !== undefined) {
      await mkdir(join(seenFile, '..'), { recursive: true });
      await appendFile(seenFile, `${event} ${id}\n`);
    }
    await audit(w, actor, 'application.event_received', a, {
      event,
      started: startedRuns.length,
      queued: queued.length,
      skipped: skipped.length,
    });
    return json(202, { accepted: true, started: startedRuns, queued, skipped, focus: focusNote });
  });

  router.post('/apps/v1/changed', async (req) => {
    const { w, a, actor } = await authenticate(req);
    const r = await syncApplication(ctx(w), a.applicationId, options.egress);
    await audit(w, actor, 'application.synced', a, {
      changed: r.changed,
      ...(r.application.pending !== undefined ? { to: r.application.pending.manifest.version } : {}),
    });
    return json(202, {
      changed: r.changed,
      note: r.changed ? 'XO keeps the change as a proposed upgrade; a manager reviews and applies it' : 'nothing changed',
    });
  });
}
