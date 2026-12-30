/**
 * C14 — where Google and Microsoft tell XO that something changed in a connection (source-connections/notifications.ts):
 *
 *   POST /notify/google/:workspaceId/:channelId              Google Drive's change notification (the channel's token in headers)
 *   POST /notify/graph/:workspaceId/:channelId               Microsoft Graph: a validation (answered with its token, as text), or
 *                                                            notifications each carrying the subscription's clientState
 *   POST /notify/graph/:workspaceId/:channelId/lifecycle     Graph's lifecycle notices (renew, removed, missed)
 *
 * No credential: a notification proves itself by the channel's secret, which only the provider holds. It is answered at once; the
 * sync it asks for runs after, as the connection's ordinary sync. Nothing of a notification is kept but its time and a count.
 */
import { ErrorCode } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import { isValidWorkspaceId } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { readerFor } from '../source-connections/readers.js';
import { receiveGoogle, receiveGraph, syncSoon, type Received } from '../source-connections/notifications.js';
import { syncConnection } from '../source-connections/sync.js';

export { NOTIFY_PUBLIC_PREFIX } from '../source-connections/notifications.js';

const MAX_BODY = 256 * 1024;
const notFound = () => json(404, { error: { code: ErrorCode.NOT_FOUND, message: 'no such channel' } });

export function registerNotifyRoutes(
  router: Router,
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): void {
  const { workspaceStore, dataConfig, env } = deps;
  const workspaceOf = async (req: ApiRequest): Promise<WorkspaceRecord | undefined> => {
    const id = req.params['workspaceId'] ?? '';
    if (!isValidWorkspaceId(id)) return undefined;
    const ws = await workspaceStore.get(id);
    return ws.ok ? ws.value : undefined;
  };
  /** The sync a notification asks for: once for a burst, after the answer; what arrives goes to the installed XOs as any sync's. */
  const syncLater = (w: WorkspaceRecord, connectionId: string) =>
    syncSoon(`${w.workspaceId}:${connectionId}`, async () => {
      const now = new Date();
      const synced = await syncConnection(
        {
          workspace: w,
          dataConfig,
          readerFor: (x) => readerFor({ workspace: w, dataConfig, env }, x),
          actor: { identityId: 'source-notification', kind: 'system' },
        },
        connectionId,
        now,
      );
      if ((synced.lastSync?.added ?? 0) + (synced.lastSync?.changed ?? 0) > 0) {
        const { runExtensionsAfterSync } = await import('../workflow-controls/scheduler.js');
        await runExtensionsAfterSync(w, { dataConfig, env }, now).catch(() => undefined);
      }
    });
  const answer = (w: WorkspaceRecord, r: Received, accepted: number): ApiResponse => {
    if (!r.ok) return r.status === 404 ? notFound() : json(401, { error: { code: ErrorCode.AUTH_TOKEN_INVALID, message: r.why } });
    if (r.answer !== undefined)
      return {
        status: 200,
        body: Buffer.from(r.answer, 'utf8'),
        headers: { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' },
      };
    if (r.connectionId !== undefined) syncLater(w, r.connectionId);
    return json(accepted, {});
  };
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const bodyOf = async (req: ApiRequest): Promise<unknown> => {
    const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_BODY) : await req.rawBody();
    if (raw.length === 0 || raw.length > MAX_BODY) return undefined;
    try {
      return JSON.parse(raw.toString('utf8')) as unknown;
    } catch {
      return undefined;
    }
  };

  router.post(
    '/notify/google/:workspaceId/:channelId',
    guarded(async (req) => {
      const w = await workspaceOf(req);
      if (w === undefined) return notFound();
      return answer(w, await receiveGoogle({ workspace: w, dataConfig }, req.params['channelId'] ?? '', req.headers), 200);
    }),
  );
  const graph = (lifecycle: boolean) =>
    guarded(async (req) => {
      const w = await workspaceOf(req);
      if (w === undefined) return notFound();
      const ctx = { workspace: w, dataConfig, env };
      const body = req.query.get('validationToken') !== null ? undefined : await bodyOf(req);
      return answer(w, await receiveGraph(ctx, req.params['channelId'] ?? '', req.query, body, lifecycle), 202);
    });
  router.post('/notify/graph/:workspaceId/:channelId', graph(false));
  router.post('/notify/graph/:workspaceId/:channelId/lifecycle', graph(true));
}
