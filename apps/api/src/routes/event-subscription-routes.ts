/**
 * D4 — subscriptions to XO's own events (`events/outbound.ts`).
 *
 *   GET    /workspaces/:ws/event-types                                  read: the event types and what each carries
 *   GET    /workspaces/:ws/event-subscriptions                          read: the subscriptions, never their secrets
 *   POST   /workspaces/:ws/event-subscriptions                          manage, recent sign-in: { url, events, description? } → secret once
 *   PATCH  /workspaces/:ws/event-subscriptions/:id                      manage: { url?, events?, description?, enabled? }
 *   DELETE /workspaces/:ws/event-subscriptions/:id                      manage
 *   POST   /workspaces/:ws/event-subscriptions/:id/rotate-secret        manage, recent sign-in: a new secret once (the old signs 24 h more)
 *   POST   /workspaces/:ws/event-subscriptions/:id/test                 manage: sends a `ping` now and answers what happened
 *   GET    /workspaces/:ws/event-subscriptions/:id/deliveries           read: the latest deliveries, newest first
 *   POST   /workspaces/:ws/event-subscriptions/:id/redeliver            manage: { eventId } sends it again now
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import {
  EVENT_TYPES,
  addSubscription,
  changeSubscription,
  checkEventTypes,
  checkUrl,
  isEventId,
  isSubscriptionId,
  listDeliveries,
  listSubscriptions,
  redeliver,
  removeSubscription,
  rotateSecret,
  sendTest,
  setDeliverer,
  deliverDue,
} from '../events/outbound.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const guarded =
  (h: (req: ApiRequest) => Promise<ApiResponse>) =>
  async (req: ApiRequest): Promise<ApiResponse> => {
    try {
      return await h(req);
    } catch (e) {
      return errorToResponse(e);
    }
  };

function description(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.trim().length > 200)
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"description" is at most 200 characters');
  return v.trim();
}

export function registerEventSubscriptionRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): void {
  const { workspaceStore, dataConfig, env } = deps;
  const who = (req: ApiRequest) => req.identity?.identityId ?? req.principal?.id ?? 'unknown';
  const subId = (req: ApiRequest): string => {
    const id = req.params['subscriptionId'] ?? '';
    if (!isSubscriptionId(id)) throw new NotFoundError(`event subscription "${id}"`);
    return id;
  };
  // an event is delivered moments after it is produced by this process; the scheduler's tick delivers the rest and the retries
  setDeliverer(dataConfig.dataRootDir, async (where) => {
    await deliverDue({ workspace: { workspaceId: where.workspaceId }, dataConfig, env });
  });

  router.get(
    '/workspaces/:workspaceId/event-types',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, {
        types: Object.entries(EVENT_TYPES).map(([type, meaning]) => ({ type, meaning })),
        signing: 'Standard Webhooks: webhook-id, webhook-timestamp, webhook-signature (v1, HMAC-SHA256)',
      });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/event-subscriptions',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      return json(200, { subscriptions: await listSubscriptions({ workspace: w, dataConfig, env }) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/event-subscriptions',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'add an event subscription' });
      await requireRecentAuthentication(req, w, dataConfig, 'add an event subscription');
      const b = await req.json<Record<string, unknown>>();
      if (!b.ok) throw b.error;
      const v = b.value ?? {};
      const url = checkUrl(v['url'], env);
      const events = checkEventTypes(v['events']);
      const d = description(v['description']);
      const r = await addSubscription(
        { workspace: w, dataConfig, env },
        { url, events, ...(d !== undefined ? { description: d } : {}), by: who(req) },
      );
      await recordAudit(req, w, dataConfig, {
        event: 'event_subscription.added',
        result: 'succeeded',
        target: { kind: 'event-subscription', id: r.subscription.subscriptionId },
        detail: { eventTypes: events.length },
      });
      return json(201, { subscription: r.subscription, secret: r.secret });
    }),
  );

  router.patch(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'change an event subscription' });
      const id = subId(req);
      const b = await req.json<Record<string, unknown>>();
      if (!b.ok) throw b.error;
      const v = b.value ?? {};
      if (v['enabled'] !== undefined && typeof v['enabled'] !== 'boolean')
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"enabled" is true or false');
      // a new address is a new place the events go: it asks for a recent sign-in, as adding one does
      if (v['url'] !== undefined) await requireRecentAuthentication(req, w, dataConfig, 'change where events are sent');
      const d = description(v['description']);
      const s = await changeSubscription({ workspace: w, dataConfig, env }, id, {
        ...(v['url'] !== undefined ? { url: checkUrl(v['url'], env) } : {}),
        ...(v['events'] !== undefined ? { events: checkEventTypes(v['events']) } : {}),
        ...(d !== undefined ? { description: d } : {}),
        ...(typeof v['enabled'] === 'boolean' ? { enabled: v['enabled'] } : {}),
      });
      if (s === undefined) throw new NotFoundError(`event subscription "${id}"`);
      await recordAudit(req, w, dataConfig, {
        event: 'event_subscription.changed',
        result: 'succeeded',
        target: { kind: 'event-subscription', id },
        detail: { enabled: s.enabled, eventTypes: s.events.length, urlChanged: v['url'] !== undefined },
      });
      return json(200, { subscription: s });
    }),
  );

  router.delete(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'remove an event subscription' });
      const id = subId(req);
      if (!(await removeSubscription({ workspace: w, dataConfig, env }, id))) throw new NotFoundError(`event subscription "${id}"`);
      await recordAudit(req, w, dataConfig, {
        event: 'event_subscription.removed',
        result: 'succeeded',
        target: { kind: 'event-subscription', id },
      });
      return json(200, { removed: true });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId/rotate-secret',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'rotate an event subscription secret' });
      await requireRecentAuthentication(req, w, dataConfig, 'rotate an event subscription secret');
      const id = subId(req);
      const secret = await rotateSecret({ workspace: w, dataConfig, env }, id);
      if (secret === undefined) throw new NotFoundError(`event subscription "${id}"`);
      await recordAudit(req, w, dataConfig, {
        event: 'event_subscription.secret_rotated',
        result: 'succeeded',
        target: { kind: 'event-subscription', id },
      });
      return json(200, { secret, previousValidForHours: 24 });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId/test',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'test an event subscription' });
      const id = subId(req);
      const d = await sendTest({ workspace: w, dataConfig, env }, id);
      if (d === undefined) throw new NotFoundError(`event subscription "${id}"`);
      return json(200, { delivery: d });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId/deliveries',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const id = subId(req);
      if (!(await listSubscriptions({ workspace: w, dataConfig, env })).some((s) => s.subscriptionId === id))
        throw new NotFoundError(`event subscription "${id}"`);
      const raw = Number(req.query.get('limit') ?? 100);
      const limit = Number.isInteger(raw) && raw >= 1 && raw <= 500 ? raw : 100;
      return json(200, { deliveries: await listDeliveries({ workspace: w, dataConfig, env }, id, limit) });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/event-subscriptions/:subscriptionId/redeliver',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'manage', dataConfig, { action: 'redeliver an event' });
      const id = subId(req);
      const b = await req.json<Record<string, unknown>>();
      if (!b.ok) throw b.error;
      const eventId = b.value?.['eventId'];
      if (typeof eventId !== 'string' || !isEventId(eventId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"eventId" is an event id (evt_…)');
      const r = await redeliver({ workspace: w, dataConfig, env }, id, eventId);
      if (r === 'no_subscription') throw new NotFoundError(`event subscription "${id}"`);
      if (r === 'no_event') throw new NotFoundError(`event "${eventId}" (events are kept 7 days)`);
      return json(200, { delivery: r });
    }),
  );
}
