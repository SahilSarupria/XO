/**
 * ADR 0105 — trust XO earns: what the record of approved reminders shows, the permission it supports, giving it and ending it.
 *
 *   GET  /workspaces/:ws/earned-trust                       each ledger's record, what XO may ask for, and the permissions
 *   POST /workspaces/:ws/earned-trust                       { ledgerId, parties?, maxAmount?, maxADay?, oneIn?, until? }
 *   POST /workspaces/:ws/earned-trust/:permissionId/end     { why? }
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { DEFAULT_TRUST_POLICY } from '@xo/earned-trust';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import {
  checkPermissions,
  end,
  give,
  LEFT,
  listPermissions,
  readPermission,
  trustByLedger,
  type Permission,
  type Where,
} from '../earned-trust/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore } from './ledger-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

export function registerEarnedTrustRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
): void {
  const base = '/workspaces/:workspaceId/earned-trust';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, env, ...(audit !== undefined ? { audit } : {}) };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const today = () => new Date().toISOString().slice(0, 10);
  const view = async (c: Where, p: Permission) => {
    const used = (await ledgerStore(c.workspace, dataConfig).caseEvents(p.given.ledgerId)).filter(
      (e) => e.type === 'chaser.sent' && e.by === `trust:${p.given.permissionId}`,
    ).length;
    return {
      permissionId: p.given.permissionId,
      ledgerId: p.given.ledgerId,
      kind: p.given.kind,
      terms: p.given.terms,
      record: p.given.record,
      by: p.given.by,
      at: p.given.at,
      timeZone: p.given.timeZone,
      used,
      state: p.ended !== undefined ? 'ended' : today() > p.given.terms.until ? 'over' : 'on',
      ended: p.ended ?? null,
    };
  };
  const shown = async (req: ApiRequest, c: Where) => {
    for (const p of await checkPermissions(c))
      await recordAudit(req, c.workspace, dataConfig, {
        actor: { identityId: 'earned-trust', kind: 'system' },
        event: 'earned_trust.ended',
        result: 'succeeded',
        target: { kind: 'earned-trust', id: p.given.permissionId },
        detail: { byMistake: p.ended?.why !== LEFT, left: p.ended?.why === LEFT },
      });
    const ledgers = await trustByLedger(c);
    return {
      inARowNeeded: DEFAULT_TRUST_POLICY.inARow,
      maxDays: DEFAULT_TRUST_POLICY.maxDays,
      ledgers: ledgers.map(({ ledger, record, permission }) => ({
        ledgerId: ledger.ledgerId,
        name: ledger.name,
        currency: ledger.policy.currency,
        sendingOn: ledger.sending?.state === 'on',
        done: record.done,
        inARow: record.inARow,
        toGo: record.toGo,
        mistakes: record.mistakes,
        lastMistake: record.lastMistake ?? null,
        offer: record.offer ?? null,
        permissionId: permission?.given.permissionId ?? null,
      })),
      permissions: await Promise.all((await listPermissions(c)).map((p) => view(c, p))),
    };
  };

  router.get(base, async (req) => json(200, await shown(req, await may(req, 'read'))));

  router.post(base, async (req) => {
    const c = await may(req, 'review', 'let XO send reminders by itself');
    // like a standing approval (ADR 0051): a person who signed in, never a key or a service
    if (req.authentication === undefined || req.authentication.credential === 'api-key')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this permission is given by a person who signed in, not by a key or a service', {
        context: { reason: 'trust_requires_person' },
      });
    await requireRecentAuthentication(req, c.workspace, dataConfig, 'let XO send reminders by itself');
    const b = await body(req);
    const number = (k: string) =>
      b[k] === undefined ? {} : typeof b[k] === 'number' && Number.isFinite(b[k]) ? { [k]: b[k] } : bad(`"${k}" is a number`);
    if (typeof b['ledgerId'] !== 'string') return bad('"ledgerId" names the ledger');
    const parties = b['parties'];
    if (parties !== undefined && (!Array.isArray(parties) || parties.length > 1000 || parties.some((x) => typeof x !== 'string')))
      bad('"parties" lists companies');
    const until = b['until'];
    if (until !== undefined && (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))))
      bad('"until" is a day, YYYY-MM-DD');
    const p = await give(
      c,
      {
        ledgerId: b['ledgerId'],
        terms: {
          ...(parties !== undefined ? { parties: parties as string[] } : {}),
          ...number('maxAmount'),
          ...number('maxADay'),
          ...number('oneIn'),
          ...(until !== undefined ? { until: until as string } : {}),
        },
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'earned_trust.given',
      result: 'succeeded',
      target: { kind: 'earned-trust', id: p.given.permissionId },
      detail: {
        companies: p.given.terms.parties.length,
        maxADay: p.given.terms.maxADay,
        inARow: p.given.record.inARow,
        until: p.given.terms.until,
      },
    });
    return json(201, { permission: await view(c, p) });
  });

  router.post(`${base}/:permissionId/end`, async (req) => {
    // taking it back needs less than giving it: anyone who works on the ledgers may, at once
    const c = await may(req, 'author', 'stop XO sending reminders by itself');
    const id = req.params['permissionId'] ?? '';
    if ((await readPermission(c, id)) === undefined) throw new NotFoundError('no such permission');
    const b = await body(req);
    const why = typeof b['why'] === 'string' && b['why'].trim() !== '' ? b['why'].trim() : 'a person ended it';
    const p = await end(c, id, callerIdentityId(req), why);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'earned_trust.ended',
      result: 'succeeded',
      target: { kind: 'earned-trust', id },
      detail: { byMistake: false },
    });
    return json(200, { permission: await view(c, p) });
  });
}
