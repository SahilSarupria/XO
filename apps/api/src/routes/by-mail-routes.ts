/**
 * ADR 0129 — XO by email: people here write to an address of the business's own.
 *
 *   GET  /workspaces/:ws/by-mail                             whether it is on, the address, what is still needed, and the caller's messages
 *   POST /workspaces/:ws/by-mail                             { connectionId, address, credentialId, onlyForXo? }   which mailbox and address
 *   POST /workspaces/:ws/by-mail/switch                      { on, start? }
 *   POST /workspaces/:ws/by-mail/messages/:key/it-was-me     a message whose sender the mail provider had not checked
 *   POST /workspaces/:ws/by-mail/end
 */
import { ErrorCode, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { BY_MAIL_EVERY_MINUTES } from '../by-mail/door.js';
import {
  answerMail,
  itWasMe,
  listMessages,
  readSettings,
  setUp,
  standsInTheWay,
  switchTo,
  takeAway,
  BY_MAIL_LIMITS as MAX,
  type MailDeps,
  type Where,
} from '../by-mail/service.js';
import { setMailDoor } from '../by-mail/door.js';
import { loadCredentialsConfig, workspaceBroker } from '../credentials/credentials.js';
import { text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { peopleStoreFor } from '../people/people-store.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;

export function registerByMailRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  deps: Omit<MailDeps, 'studio'>,
): void {
  const { env } = deps.engine;
  const mail: MailDeps = { ...deps, studio: (env['XO_PUBLIC_BASE_URL'] ?? '').trim().replace(/\/+$/, '') };
  setMailDoor(dataConfig.dataRootDir, (c, connectionId, ids) => answerMail(mail, c, connectionId, ids));
  const base = '/workspaces/:workspaceId/by-mail';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig };
  };
  const audited = (req: ApiRequest, c: Where, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, {
      event: 'by_mail.switched',
      result: 'succeeded',
      target: { kind: 'workspace', id: c.workspace.workspaceId },
      detail,
    });
  const mailboxes = async (c: Where) =>
    (await new FsSourceConnectionStore(c.workspace, dataConfig).list()).filter((x) => x.kind === 'mailbox' && x.retiredAt === undefined);
  const accounts = async (c: Where) => {
    const config = await (dataConfig.credentials ?? (() => loadCredentialsConfig(dataConfig.dataRootDir, env)))();
    if (config === undefined) return [];
    return (await workspaceBroker(c.workspace, dataConfig.dataRootDir, config).list()).filter(
      (a) => a.state === 'active' && a.capabilities.includes('message.send'),
    );
  };
  const view = async (req: ApiRequest, c: Where) => {
    const me = callerIdentityId(req);
    const called = calledBy({ ...c, env }, me);
    const manages = await hasPermission(req, c.workspace, 'manage');
    const s = await readSettings(c);
    const all = await listMessages(c);
    const month = new Date().toISOString().slice(0, 7);
    const box = s === undefined ? undefined : (await mailboxes(c)).find((x) => x.connectionId === s.connectionId);
    return {
      cannotBe: standsInTheWay(deps.residency) ?? null,
      state: s === undefined ? 'none' : s.proof === undefined ? 'first_message' : s.on ? 'on' : 'off',
      address: s?.address ?? null,
      start: s?.start === true,
      code: s !== undefined && s.proof === undefined && manages ? s.code : null,
      refused: s?.refused ?? null,
      connectionId: manages ? (s?.connectionId ?? null) : null,
      credentialId: manages ? (s?.credentialId ?? null) : null,
      gone: s !== undefined && box === undefined,
      looked: box?.lastSync?.at ?? null,
      every: BY_MAIL_EVERY_MINUTES,
      /** Whom XO would answer the caller at; without one it does not know their messages. */
      myAddress: (await peopleStoreFor(dataConfig.dataRootDir).get(me)).email ?? null,
      by: s !== undefined ? called(s.by) : null,
      mine: all
        .filter((m) => m.person === me)
        .slice(0, MAX.shown)
        .map((m) => ({ key: m.key, at: m.at, kind: m.kind ?? null, state: m.state, why: m.why ?? null })),
      thisMonth: all.filter((m) => m.at.startsWith(month) && m.state === 'answered').length,
      people: new Set(all.filter((m) => m.at.startsWith(month)).map((m) => m.person)).size,
      ...(manages
        ? {
            mailboxes: (await mailboxes(c)).map((x) => ({
              connectionId: x.connectionId,
              address: x.mailbox?.address ?? x.displayName,
              protocol: x.mailbox?.protocol ?? '',
            })),
            accounts: (await accounts(c)).map((a) => ({
              credentialId: a.credentialId,
              label: a.accountLabel ?? a.username ?? a.provider,
              provider: a.provider,
            })),
          }
        : { mailboxes: [], accounts: [] }),
      manages,
    };
  };

  router.get(base, async (req) => json(200, await view(req, await may(req, 'read'))));
  router.post(base, async (req) => {
    const c = await may(req, 'manage', 'let people here write to XO');
    if (standsInTheWay(deps.residency) !== undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'on this instance what the records say stays on its own machines, so nothing is answered by email',
        {
          context: { reason: 'stays_here' },
        },
      );
    const b = await readBody(req);
    const address = text(b['address'], 'address', 320).toLowerCase();
    if (!EMAIL.test(address)) return bad('"address" is an email address');
    const box =
      (await mailboxes(c)).find((x) => x.connectionId === b['connectionId']) ??
      bad('"connectionId" is one of the mailboxes connected here');
    const account =
      (await accounts(c)).find((a) => a.credentialId === b['credentialId']) ??
      bad('"credentialId" is one of the accounts that may send here');
    // colleagues write to each other at a shared mailbox: only one kept for XO is answered at its own address
    if (address === box.mailbox?.address.toLowerCase() && b['onlyForXo'] !== true)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'this is the mailbox’s own address: XO would answer everything people here write to it. Use an address of its own, or say that the mailbox is only for XO',
        { context: { reason: 'own_address' } },
      );
    const me = callerIdentityId(req);
    if ((await peopleStoreFor(dataConfig.dataRootDir).get(me)).email === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'your account here has no email address of yours that was checked, so XO could not tell your messages from anybody else’s',
        {
          context: { reason: 'no_address' },
        },
      );
    await setUp(c, { connectionId: box.connectionId, address, credentialId: account.credentialId }, me);
    await audited(req, c, { setUp: true });
    return json(201, await view(req, c));
  });
  router.post(`${base}/switch`, async (req) => {
    const c = await may(req, 'manage', 'switch XO by email on or off');
    const b = await readBody(req);
    if (typeof b['on'] !== 'boolean') return bad('"on" is true or false');
    const s = await switchTo(c, { on: b['on'], start: b['start'] === true }, callerIdentityId(req));
    await audited(req, c, { on: s.on, start: s.start });
    return json(200, await view(req, c));
  });
  router.post(`${base}/messages/:key/it-was-me`, async (req) => {
    const c = await may(req, 'read');
    await itWasMe(mail, c, req.params['key'] ?? '', callerIdentityId(req));
    return json(200, await view(req, c));
  });
  router.post(`${base}/end`, async (req) => {
    const c = await may(req, 'manage', 'stop answering by email');
    await takeAway(c);
    await audited(req, c, { ended: true });
    return json(200, await view(req, c));
  });
}
