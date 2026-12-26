/**
 * ADR 0113 and 0114 — a firm and the businesses it looks after.
 *
 * The firm:
 *   GET  /workspaces/:ws/practice                              its method, its clients and what each let it see
 *   PUT  /workspaces/:ws/practice                              { name }   says that this workspace looks after other businesses
 *   POST /workspaces/:ws/practice/clients                      { name }   a code for one client, shown once
 *   POST /workspaces/:ws/practice/clients/:linkId/end
 *   POST /workspaces/:ws/practice/duties                       a due date every client is offered (the body of POST /duties)
 *   PUT  /workspaces/:ws/practice/duties/:itemId
 *   POST /workspaces/:ws/practice/items/:itemId/drop           not offered any more; whoever took it keeps it
 *   POST /workspaces/:ws/practice/sent/:lessonId               { act: "add" | "leave" }  a lesson a client sent
 *   GET  /workspaces/:ws/practice/here                         whether this workspace is a firm, and the firms it let in, by name
 * The client:
 *   GET  /workspaces/:ws/advisers                              who is let in, what they suggest, and lessons that could be sent
 *   POST /workspaces/:ws/advisers/look                         { code }   whose it is and what they would see; nothing changes
 *   POST /workspaces/:ws/advisers                              { code }   lets them in
 *   POST /workspaces/:ws/advisers/:linkId/end                  at once
 *   POST /workspaces/:ws/advisers/:linkId/offers/:itemId       { act: "take" | "leave" }
 *   POST /workspaces/:ws/advisers/:linkId/lessons              { ruleId }  sends a rule of ours, with nothing of ours in it
 */
import { ErrorCode, XoError } from '@xo/errors';
import { ruleInWords } from '@xo/judgments';
import { recordAudit } from '../audit/record.js';
import { parseDuty, text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  answerOffer,
  clientsSeen,
  couldSend,
  decideSent,
  dropItem,
  endAsClient,
  endAsFirm,
  FIRM_DOES_NOT_SEE,
  FIRM_SEES,
  invite,
  letThemIn,
  listAdvisers,
  lookAt,
  offerInWords,
  offersFor,
  putDuty,
  readPractice,
  sendLesson,
  startPractice,
  whatTheySee,
  type MethodItem,
  type Where,
} from '../practice/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Event =
  | 'practice.started'
  | 'practice.client_invited'
  | 'practice.client_ended'
  | 'practice.method_changed'
  | 'practice.lesson_decided'
  | 'adviser.let_in'
  | 'adviser.ended'
  | 'adviser.offer_answered'
  | 'adviser.lesson_sent';

export function registerPracticeRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, workspaces: workspaceStore };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const audited = (req: ApiRequest, c: Where, event: Event, id: string, detail: Record<string, string | number | boolean> = {}) =>
    recordAudit(req, c.workspace, dataConfig, {
      event,
      result: 'succeeded',
      target: { kind: event.startsWith('adviser') ? 'adviser' : 'practice', id },
      detail,
    });
  const oneOf = <T extends string>(v: unknown, all: readonly T[]): T => all.find((x) => x === v) ?? bad(`"act" is ${all.join(' or ')}`);
  const itemView = (i: MethodItem) =>
    i.kind === 'duty'
      ? { itemId: i.itemId, kind: i.kind, rev: i.rev, duty: i.duty }
      : { itemId: i.itemId, kind: i.kind, rev: i.rev, question: i.lesson.step.instruction, inWords: ruleInWords(i.lesson.rule) };

  // ---- the firm
  const firm = '/workspaces/:workspaceId/practice';
  const shown = async (c: Where, me: string) => {
    const p = await readPractice(c);
    if (p === undefined) return { practice: null };
    const { clients, byItem } = await clientsSeen(c, me);
    const nameOfLink = new Map(clients.map((x) => [x.linkId, x.name]));
    return {
      practice: {
        name: p.name,
        items: p.items.map((i) => ({ ...itemView(i), clients: byItem.get(i.itemId)! })),
        sent: p.sent.map((s) => ({
          lessonId: s.lessonId,
          from: nameOfLink.get(s.linkId) ?? 'a client that has left',
          at: s.at,
          question: s.lesson.step.instruction,
          inWords: ruleInWords(s.lesson.rule),
          covers: s.covers,
        })),
        clients,
      },
    };
  };
  // cheap, for a screen that only has to know what to show: no client is read
  router.get(`${firm}/here`, async (req) => {
    const c = await may(req, 'read');
    const live = (await listAdvisers(c)).filter((a) => a.endedAt === undefined);
    return json(200, { firm: (await readPractice(c))?.name ?? null, letIn: live.map((a) => ({ linkId: a.linkId, firm: a.firm })) });
  });
  router.get(firm, async (req) => json(200, await shown(await may(req, 'read'), callerIdentityId(req))));
  router.add('PUT', firm, async (req) => {
    const c = await may(req, 'manage', 'look after other businesses');
    const p = await startPractice(c, text((await body(req))['name'], 'name', 120), callerIdentityId(req));
    await audited(req, c, 'practice.started', c.workspace.workspaceId, { items: p.items.length });
    return json(200, await shown(c, callerIdentityId(req)));
  });
  router.post(`${firm}/clients`, async (req) => {
    const c = await may(req, 'manage', 'ask a client to let the firm in');
    const { link, code } = await invite(c, text((await body(req))['name'], 'name', 120), callerIdentityId(req));
    await audited(req, c, 'practice.client_invited', link.linkId);
    return json(201, { linkId: link.linkId, name: link.name, code, expiresAt: link.expiresAt, ...(await shown(c, callerIdentityId(req))) });
  });
  router.post(`${firm}/clients/:linkId/end`, async (req) => {
    const c = await may(req, 'manage', 'stop looking after a client');
    await endAsFirm(c, req.params['linkId'] ?? '', callerIdentityId(req));
    await audited(req, c, 'practice.client_ended', req.params['linkId'] ?? '');
    return json(200, await shown(c, callerIdentityId(req)));
  });
  router.post(`${firm}/duties`, async (req) => {
    const c = await may(req, 'review', 'change what every client is offered');
    const i = await putDuty(c, undefined, parseDuty(await body(req)), callerIdentityId(req));
    await audited(req, c, 'practice.method_changed', i.itemId, { act: 'added' });
    return json(201, await shown(c, callerIdentityId(req)));
  });
  router.add('PUT', `${firm}/duties/:itemId`, async (req) => {
    const c = await may(req, 'review', 'change what every client is offered');
    const i = await putDuty(c, req.params['itemId'] ?? '', parseDuty(await body(req)), callerIdentityId(req));
    await audited(req, c, 'practice.method_changed', i.itemId, { act: 'changed', rev: i.rev });
    return json(200, await shown(c, callerIdentityId(req)));
  });
  router.post(`${firm}/items/:itemId/drop`, async (req) => {
    const c = await may(req, 'review', 'change what every client is offered');
    await dropItem(c, req.params['itemId'] ?? '');
    await audited(req, c, 'practice.method_changed', req.params['itemId'] ?? '', { act: 'dropped' });
    return json(200, await shown(c, callerIdentityId(req)));
  });
  router.post(`${firm}/sent/:lessonId`, async (req) => {
    const c = await may(req, 'review', 'take a lesson into the method');
    const act = oneOf((await body(req))['act'], ['add', 'leave'] as const);
    await decideSent(c, req.params['lessonId'] ?? '', act === 'add', callerIdentityId(req));
    await audited(req, c, 'practice.lesson_decided', req.params['lessonId'] ?? '', { act });
    return json(200, await shown(c, callerIdentityId(req)));
  });

  // ---- the client
  const client = '/workspaces/:workspaceId/advisers';
  const mine = async (c: Where) => ({
    sees: FIRM_SEES,
    doesNotSee: FIRM_DOES_NOT_SEE,
    advisers: await Promise.all(
      (await listAdvisers(c)).map(async (a) => ({
        linkId: a.linkId,
        firm: a.firm,
        letInAt: a.letInAt,
        endedAt: a.endedAt ?? null,
        taken: Object.values(a.answers).filter((x) => x.said === 'taken').length,
        seesNow: await whatTheySee(c, a),
      })),
    ),
    offers: (await offersFor(c)).map((o) => ({
      linkId: o.linkId,
      firm: o.firm,
      changed: o.changed,
      ...itemView(o.item),
      ...(o.trial !== undefined ? { trial: { verdict: o.trial.verdict, inWords: offerInWords(o) } } : {}),
    })),
    couldSend: (await listAdvisers(c)).some((a) => a.endedAt === undefined) ? await couldSend(c) : [],
  });
  router.get(client, async (req) => json(200, await mine(await may(req, 'read'))));
  router.post(`${client}/look`, async (req) => {
    const c = await may(req, 'manage', 'let a firm in');
    return json(200, {
      ...(await lookAt(c, text((await body(req))['code'], 'code', 200))),
      sees: FIRM_SEES,
      doesNotSee: FIRM_DOES_NOT_SEE,
    });
  });
  router.post(client, async (req) => {
    const c = await may(req, 'manage', 'let a firm in');
    const a = await letThemIn(c, text((await body(req))['code'], 'code', 200), callerIdentityId(req));
    await audited(req, c, 'adviser.let_in', a.linkId);
    return json(201, await mine(c));
  });
  router.post(`${client}/:linkId/end`, async (req) => {
    const c = await may(req, 'manage', 'end a firm’s access');
    await endAsClient(c, req.params['linkId'] ?? '', callerIdentityId(req));
    await audited(req, c, 'adviser.ended', req.params['linkId'] ?? '');
    return json(200, await mine(c));
  });
  router.post(`${client}/:linkId/offers/:itemId`, async (req) => {
    const c = await may(req, 'review', 'answer what a firm suggests');
    const act = oneOf((await body(req))['act'], ['take', 'leave'] as const);
    await answerOffer(c, req.params['linkId'] ?? '', req.params['itemId'] ?? '', act, callerIdentityId(req));
    await audited(req, c, 'adviser.offer_answered', req.params['itemId'] ?? '', { act });
    return json(200, await mine(c));
  });
  router.post(`${client}/:linkId/lessons`, async (req) => {
    // it leaves this workspace: the same standing as deciding what goes out
    const c = await may(req, 'review', 'send a lesson to a firm');
    const s = await sendLesson(c, req.params['linkId'] ?? '', text((await body(req))['ruleId'], 'ruleId', 80));
    await audited(req, c, 'adviser.lesson_sent', s.lessonId, { covers: s.covers });
    return json(201, await mine(c));
  });
}
