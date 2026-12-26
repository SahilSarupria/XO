import { ErrorCode, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import type { AuditService } from '../audit/audit-service.js';
import { parseJsonBody } from '../http/body.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { briefDue, localDayHour, validTimeZone } from '../notifications/daily-brief.js';
import { briefFor, sendBrief, setBriefPreference } from '../notifications/daily-brief-service.js';
import { noticeMailerFor } from '../notifications/personal-notices.js';
import { peopleStoreFor } from '../people/people-store.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

/**
 * A9 — the caller's daily brief in a workspace: their choice (on or off, the hour, their time zone), today's brief as it would be
 * sent, and "send me one now". Any member may have one; it covers what that member may see. The choice is the caller's own:
 * nobody sets another person's brief.
 */
export function registerDailyBriefRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const deps = { dataConfig, env, workspaceStore, ...(audit !== undefined ? { audit } : {}) };

  async function view(req: ApiRequest) {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig);
    const me = callerIdentityId(req);
    const now = new Date();
    const { brief, preference } = await briefFor(deps, w, me, now);
    const person = await peopleStoreFor(dataConfig.dataRootDir)
      .get(me)
      .catch(() => undefined);
    const { day } = localDayHour(now, preference.timeZone);
    return {
      preference: {
        on: preference.on,
        hour: preference.hour,
        timeZone: preference.timeZone,
        // whether today's has gone (or was passed over), so the screen can say when the next one comes
        todayDone: preference.lastDay === day,
        dueNow: briefDue(preference, now).due,
        ...(preference.lastSentAt !== undefined ? { lastSentAt: preference.lastSentAt } : {}),
      },
      mail: noticeMailerFor(dataConfig.dataRootDir) !== undefined ? 'on' : 'off',
      address: person?.email !== undefined,
      brief,
    };
  }

  router.get(
    '/workspaces/:workspaceId/daily-brief',
    guarded(async (req) => json(200, await view(req), { 'cache-control': 'no-store' })),
  );

  router.put(
    '/workspaces/:workspaceId/daily-brief',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const body = parseJsonBody<Record<string, unknown>>(await req.rawBody());
      if (!body.ok) throw body.error;
      const o = body.value ?? {};
      const on = o['on'];
      const hour = o['hour'];
      const timeZone = o['timeZone'];
      if (typeof on !== 'boolean') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"on" must be true or false');
      if (typeof hour !== 'number' || !Number.isInteger(hour) || hour < 0 || hour > 23)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"hour" must be a whole hour from 0 to 23');
      if (typeof timeZone !== 'string' || !validTimeZone(timeZone))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"timeZone" must be a time zone such as Asia/Kolkata');
      const me = callerIdentityId(req);
      await setBriefPreference(w, dataConfig, me, { on, hour, timeZone });
      await recordAudit(req, w, dataConfig, {
        event: 'daily_brief.preference_set',
        result: 'succeeded',
        target: { kind: 'identity', id: me },
        detail: { on, hour, timeZone },
      });
      return json(200, await view(req), { 'cache-control': 'no-store' });
    }),
  );

  router.post(
    '/workspaces/:workspaceId/daily-brief/send',
    guarded(async (req) => {
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const me = callerIdentityId(req);
      const r = await sendBrief(deps, w, me, new Date(), { force: true });
      if (!r.sent) {
        const WHY: Readonly<Record<string, string>> = {
          no_mail: 'This XO does not send mail. Whoever runs it sets that up.',
          no_address: 'There is no email address for you yet. Sign in with your email once, then try again.',
          not_member: 'You are not a member of this workspace.',
          nothing_to_say: 'There is nothing to say yet.',
        };
        throw new XoError(ErrorCode.PRECONDITION_FAILED, WHY[r.reason] ?? 'The brief could not be sent.', {
          context: { reason: r.reason },
        });
      }
      await recordAudit(req, w, dataConfig, {
        event: 'daily_brief.sent',
        result: 'succeeded',
        target: { kind: 'identity', id: me },
        detail: { asked: true },
      });
      return json(200, { sent: true });
    }),
  );
}
