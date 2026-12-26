/**
 * Phase 1.4 (ADR 0071) — following up a ledger's overdue items as cases, and bringing replies into them.
 *
 *   PUT  /workspaces/:ws/ledgers/:id/follow-up                 who to write to, the chaser's words, when to chase again (author)
 *   POST /workspaces/:ws/ledgers/:id/cases/open                open a case per party with overdue items (author)
 *   GET  /workspaces/:ws/ledgers/:id/cases?asOf=               every case, its status and what should happen next (read)
 *   POST /workspaces/:ws/ledgers/:id/cases/:caseId/chasers     draft a chaser from the templates (author)
 *   POST /workspaces/:ws/ledgers/:id/cases/:caseId/chasers/:draftId/sent   record that it was sent, with its Message-ID (author)
 *   POST /workspaces/:ws/ledgers/:id/replies                   link emails (sources) to their cases and read what they say (author)
 *   POST /workspaces/:ws/ledgers/:id/cases/:caseId/decisions   resolve, reopen, escalate, link a reply by hand, report a wrong email (author)
 *
 * Drafting never sends: a chaser goes out through the workspace's governed email step, with the approval it requires, and the step
 * records the send here. Audit carries ids and counts only: never an address, a subject, a body or a reply's words.
 */
import { parseEmail } from '@xo/compiler';
import { datesFrom } from '@xo/document-fields';
import {
  caseForReply,
  caseViews,
  classifyReply,
  draftChaser,
  ledgerState,
  openCases,
  REPLY_INTENTS,
  type CaseEvent,
  type FollowUpPolicy,
  type ReplyIntent,
} from '@xo/ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import type { AuditService } from '../audit/audit-service.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { sendChasers, type SendContext, type SendingSetting } from '../ledgers/sending.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore } from './ledger-routes.js';

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,253}$/;

function validFollowUp(v: unknown): FollowUpPolicy {
  if (typeof v !== 'object' || v === null) return bad('"followUp" is an object');
  const f = v as Record<string, unknown>;
  const contacts = f['contacts'];
  if (
    typeof contacts !== 'object' ||
    contacts === null ||
    Object.values(contacts).some(
      (list) => !Array.isArray(list) || list.length > 10 || list.some((a) => typeof a !== 'string' || !EMAIL.test(a)),
    )
  )
    bad('"contacts" maps each party to its email addresses');
  for (const k of ['subject', 'body'])
    if (typeof f[k] !== 'string' || (f[k] as string).trim() === '' || (f[k] as string).length > (k === 'subject' ? 200 : 5000))
      bad(`"${k}" is a template`);
  for (const k of ['chaseAfterDaysOverdue', 'rechaseAfterDays', 'escalateAfterChasers'])
    if (f[k] !== undefined && (!Number.isInteger(f[k]) || (f[k] as number) < 0 || (f[k] as number) > 365))
      bad(`"${k}" is a whole number of days`);
  if (f['phrases'] !== undefined) {
    const p = f['phrases'] as Record<string, unknown>;
    if (
      typeof p !== 'object' ||
      Object.entries(p).some(
        ([k, list]) =>
          !REPLY_INTENTS.includes(k as ReplyIntent) ||
          k === 'unclear' ||
          !Array.isArray(list) ||
          list.some((x) => typeof x !== 'string' || x.trim().length < 2),
      )
    )
      bad('"phrases" lists words by intent (paid, will_pay, dispute, needs_document, acknowledged)');
  }
  // a running test is XO's to set, never a caller's
  const { test: _t, ...own } = f;
  return own as unknown as FollowUpPolicy;
}

/** Links email sources to their cases by thread or case token, and reads what each says. Used by the route and by extension runs. */
export async function linkReplies(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  d: LedgerDefinition,
  followUp: FollowUpPolicy,
  ids: readonly string[],
): Promise<{ linked: number; unlinked: string[]; byIntent: Partial<Record<ReplyIntent, number>>; notEmail: string[] }> {
  const w = ctx.workspace;
  const dataConfig = ctx.dataConfig;
  const store = ledgerStore(w, dataConfig);
  const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
  const replies: {
    sourceId: string;
    messageId?: string;
    inReplyTo?: string;
    references?: string;
    subject?: string;
    text: string;
    receivedAt: string;
  }[] = [];
  const notEmail: string[] = [];
  for (const sourceId of ids) {
    const rec = await sources.get(sourceId);
    const bytes = await sources.getContent(sourceId);
    if (!rec.ok || !bytes.ok || rec.value.extension !== '.eml') {
      notEmail.push(sourceId);
      continue;
    }
    const m = parseEmail(bytes.value);
    const header = (n: string) => m.headers.find((h) => h.name.toLowerCase() === n)?.value;
    const date = m.date !== undefined && !Number.isNaN(Date.parse(m.date)) ? new Date(m.date).toISOString() : rec.value.createdAt;
    replies.push({
      sourceId,
      ...(m.messageId !== undefined ? { messageId: m.messageId } : {}),
      ...(header('in-reply-to') !== undefined ? { inReplyTo: header('in-reply-to')! } : {}),
      ...(header('references') !== undefined ? { references: header('references')! } : {}),
      ...(m.subject !== undefined ? { subject: m.subject } : {}),
      text: m.body,
      receivedAt: date,
    });
  }
  const at = new Date().toISOString();
  const result = await store.appendCases(d.ledgerId, (ledger, cases) => {
    const st = ledgerState(ledger, d.policy, at.slice(0, 10));
    const open = caseViews(cases, st, followUp, at.slice(0, 10));
    const already = new Set(cases.filter((e) => e.type === 'reply.linked').map((e) => (e as { sourceId: string }).sourceId));
    const events: CaseEvent[] = [];
    const unlinked: string[] = [];
    const byIntent: Partial<Record<ReplyIntent, number>> = {};
    for (const r of replies) {
      if (already.has(r.sourceId)) continue;
      const link = caseForReply(r, open);
      if (link === undefined) {
        unlinked.push(r.sourceId);
        continue;
      }
      const said = classifyReply(r.text, followUp, (s) => datesFrom(s, r.receivedAt.slice(0, 10))[0]);
      byIntent[said.intent] = (byIntent[said.intent] ?? 0) + 1;
      events.push({
        type: 'reply.linked',
        at,
        caseId: link.caseId,
        sourceId: r.sourceId,
        ...(r.messageId !== undefined ? { messageId: r.messageId } : {}),
        receivedAt: r.receivedAt,
        linkedBy: link.linkedBy,
        ...said,
      });
    }
    return { events, result: { linked: events.length, unlinked, byIntent } };
  });
  return { ...result, notEmail };
}

export function registerCaseRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>> = process.env,
  audit?: AuditService,
  endpoints?: SendContext['endpoints'],
): void {
  const BASE = '/workspaces/:workspaceId/ledgers/:ledgerId';
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) bad('the body must be an object');
    return b.value;
  };
  const asOfOf = (req: ApiRequest): string => {
    const a = req.query.get('asOf');
    if (a === null) return today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a) || Number.isNaN(Date.parse(a))) bad('"asOf" is a date (YYYY-MM-DD)');
    return a as string;
  };
  const load = async (req: ApiRequest, need: 'read' | 'author' | 'manage', action: string) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, need, dataConfig, { action });
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    return { w, d, store: ledgerStore(w, dataConfig) };
  };
  const followUpOf = (d: LedgerDefinition): FollowUpPolicy => {
    if (d.followUp === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the ledger has no follow-up set (PUT …/follow-up)');
    return d.followUp;
  };
  const views = async (w: WorkspaceRecord, d: LedgerDefinition, asOf: string) => {
    const store = ledgerStore(w, dataConfig);
    const st = ledgerState(await store.events(d.ledgerId), d.policy, asOf);
    return caseViews(await store.caseEvents(d.ledgerId), st, followUpOf(d), asOf).map(({ history: _h, ...c }) => c);
  };
  const target = (d: LedgerDefinition) => ({ kind: 'ledger', id: d.ledgerId });

  router.add('PUT', `${BASE}/follow-up`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'set how a ledger follows up');
    const asked = validFollowUp((await body(req))['followUp']);
    const test = d.followUp?.test;
    // ADR 0104: while two ways are compared, what they differ in stays as it was when it started; who is written to may change
    if (test !== undefined)
      for (const k of ['subject', 'body', 'chaseAfterDaysOverdue', 'rechaseAfterDays', 'escalateAfterChasers'] as const)
        if (asked[k] !== d.followUp![k])
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            'a fair test is comparing two ways of following up here: stop it first, or wait for it to end',
            {
              context: { reason: 'test_running' },
            },
          );
    const followUp: FollowUpPolicy = { ...asked, ...(test !== undefined ? { test } : {}) };
    await store.update({ ...d, followUp });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.changed',
      result: 'succeeded',
      target: target(d),
      detail: { followUpParties: Object.keys(followUp.contacts).length },
    });
    return json(200, { followUp });
  });

  router.post(`${BASE}/cases/open`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'open follow-up cases');
    const followUp = followUpOf(d);
    const asOf = asOfOf(req);
    const at = new Date().toISOString();
    const opened = await store.appendCases(d.ledgerId, (ledger, cases) => {
      const events = openCases(ledgerState(ledger, d.policy, asOf), cases, followUp, at);
      return { events, result: events.length };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.cases_opened',
      result: 'succeeded',
      target: target(d),
      detail: { changes: opened },
    });
    return json(200, { changes: opened, cases: await views(w, d, asOf) });
  });

  router.get(`${BASE}/cases`, async (req) => {
    const { w, d } = await load(req, 'read', 'see follow-up cases');
    const asOf = asOfOf(req);
    // with no follow-up set there are no cases yet: say so (followUp null) so a person can set it, rather than refusing
    if (d.followUp === undefined) return json(200, { asOf, cases: [], sending: d.sending ?? { state: 'off' }, followUp: null });
    return json(200, { asOf, cases: await views(w, d, asOf), sending: d.sending ?? { state: 'off' }, followUp: d.followUp });
  });

  router.post(`${BASE}/cases/:caseId/chasers`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'draft a chaser');
    const followUp = followUpOf(d);
    const caseId = req.params['caseId'] ?? '';
    const at = new Date().toISOString();
    const draft = await store.appendCases(d.ledgerId, (ledger, cases) => {
      const st = ledgerState(ledger, d.policy, at.slice(0, 10));
      const c = caseViews(cases, st, followUp, at.slice(0, 10)).find((x) => x.caseId === caseId);
      if (c === undefined) throw new NotFoundError('no such case');
      if (c.status === 'resolved') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the case is resolved');
      const r = draftChaser(c, st, followUp, d.policy.currency, at);
      if ('problem' in r) throw new XoError(ErrorCode.PRECONDITION_FAILED, r.problem);
      return { events: [r], result: r };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.chaser_drafted',
      result: 'succeeded',
      target: target(d),
      detail: { caseId, draftId: draft.draftId, recipients: draft.to.length },
    });
    return json(201, { draft });
  });

  router.post(`${BASE}/cases/:caseId/chasers/:draftId/sent`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'record a chaser as sent');
    const b = await body(req);
    const messageId = b['messageId'];
    if (typeof messageId !== 'string' || !/^<[^<>\s]{3,300}>$/.test(messageId))
      bad('"messageId" is the sent message’s Message-ID, with its angle brackets');
    const caseId = req.params['caseId'] ?? '';
    const draftId = req.params['draftId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    await store.appendCases(d.ledgerId, (_ledger, cases) => {
      if (!cases.some((e) => e.type === 'chaser.drafted' && e.caseId === caseId && e.draftId === draftId))
        throw new NotFoundError('no such draft');
      if (cases.some((e) => e.type === 'chaser.sent' && e.draftId === draftId)) return { events: [], result: undefined };
      return { events: [{ type: 'chaser.sent', at, caseId, draftId, messageId: messageId as string, by }], result: undefined };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.chaser_sent',
      result: 'succeeded',
      target: target(d),
      detail: { caseId, draftId },
    });
    return json(200, { cases: await views(w, d, today()) });
  });

  // Sending: off until a manager (recently signed in) switches it on and names the connection; anyone who works on the ledger can
  // switch it off, at once.
  router.put(`${BASE}/sending`, async (req) => {
    // permission first, so a person who may not change sending learns nothing from the body's validation
    const { w, d, store } = await load(req, 'author', 'switch chaser sending off');
    const b = await body(req);
    const state = b['state'];
    if (state !== 'on' && state !== 'off') bad('"state" is on or off');
    if (state === 'on') await requirePermission(req, w, 'manage', dataConfig, { action: 'switch chaser sending on' });
    const credentialId = b['credentialId'];
    if (state === 'on') {
      await requireRecentAuthentication(req, w, dataConfig, 'switch chaser sending on');
      if (typeof credentialId !== 'string' || !/^crd_[0-9a-f]{24}$/.test(credentialId))
        bad('"credentialId" names the email connection chasers are sent through');
      if (d.followUp === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'set the follow-up policy first');
    }
    const sending: SendingSetting = {
      state: state as 'on' | 'off',
      ...(state === 'on'
        ? { credentialId: credentialId as string }
        : d.sending?.credentialId !== undefined
          ? { credentialId: d.sending.credentialId }
          : {}),
      changedBy: callerIdentityId(req),
      changedAt: new Date().toISOString(),
    };
    await store.update({ ...d, sending });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.sending_changed',
      result: 'succeeded',
      target: target(d),
      detail: { state: state as string },
    });
    return json(200, { sending });
  });

  // A batch of drafts a person approved: each is checked against the ledger again and sent, or skipped with the reason.
  router.post(`${BASE}/chasers/send`, async (req) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'review', dataConfig, { action: 'approve and send chasers' });
    const { d, store } = await load(req, 'read', 'send chasers');
    const b = await body(req);
    const drafts = b['drafts'];
    if (
      !Array.isArray(drafts) ||
      drafts.length === 0 ||
      drafts.length > 100 ||
      !drafts.every((x) => typeof x === 'object' && x !== null && typeof x.caseId === 'string' && typeof x.draftId === 'string')
    )
      bad('"drafts" lists up to 100 { caseId, draftId } a person approved');
    if (d.sending?.state !== 'on')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'sending is switched off for this ledger: drafts stay drafts (shadow)');
    const outcomes = await sendChasers(
      {
        workspace: w,
        dataConfig,
        env,
        ...(audit !== undefined ? { audit } : {}),
        by: callerIdentityId(req),
        ...(endpoints !== undefined ? { endpoints } : {}),
      },
      store,
      d.ledgerId,
      drafts as { caseId: string; draftId: string }[],
    );
    const count = (o: string) => outcomes.filter((x) => x.outcome === o).length;
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.chasers_sent',
      result: count('sent') === outcomes.length ? 'succeeded' : 'failed',
      target: target(d),
      detail: {
        approved: outcomes.length,
        sent: count('sent'),
        skipped: count('skipped'),
        failed: count('failed'),
        uncertain: count('uncertain'),
        stopped: count('stopped'),
      },
    });
    return json(200, { outcomes, cases: await views(w, d, today()) });
  });

  // A chaser whose send is in doubt, after a person looked in the Sent folder and found it was not sent: it can be approved again.
  router.post(`${BASE}/cases/:caseId/chasers/:draftId/not-sent`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'record that a chaser was not sent');
    const caseId = req.params['caseId'] ?? '';
    const draftId = req.params['draftId'] ?? '';
    const at = new Date().toISOString();
    await store.appendCases(d.ledgerId, (_ledger, cases) => {
      if (!cases.some((e) => e.type === 'chaser.drafted' && e.caseId === caseId && e.draftId === draftId))
        throw new NotFoundError('no such draft');
      if (cases.some((e) => e.type === 'chaser.sent' && e.draftId === draftId))
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this chaser is recorded as sent');
      return {
        events: [{ type: 'chaser.send_failed', at, caseId, draftId, why: `a person checked: not sent (${callerIdentityId(req)})` }],
        result: undefined,
      };
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.chaser_not_sent',
      result: 'succeeded',
      target: target(d),
      detail: { caseId, draftId },
    });
    return json(200, { cases: await views(w, d, today()) });
  });

  router.post(`${BASE}/replies`, async (req) => {
    const { w, d } = await load(req, 'author', 'link replies to cases');
    const followUp = followUpOf(d);
    const b = await body(req);
    const ids = b['sourceIds'];
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500 || ids.some((x) => typeof x !== 'string'))
      bad('"sourceIds" lists email sources');
    const { notEmail, ...result } = await linkReplies({ workspace: w, dataConfig }, d, followUp, ids as string[]);
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.replies_linked',
      result: 'succeeded',
      target: target(d),
      detail: { linked: result.linked, unlinked: result.unlinked.length, notEmail: notEmail.length },
    });
    return json(200, { ...result, notEmail, cases: await views(w, d, today()) });
  });

  router.post(`${BASE}/cases/:caseId/decisions`, async (req) => {
    const { w, d, store } = await load(req, 'author', 'decide on a follow-up case');
    const b = await body(req);
    const caseId = req.params['caseId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    const why = typeof b['why'] === 'string' ? b['why'].slice(0, 500) : undefined;
    const kind = b['kind'];
    await store.appendCases(d.ledgerId, (_ledger, cases) => {
      if (!cases.some((e) => e.type === 'case.opened' && e.caseId === caseId)) throw new NotFoundError('no such case');
      switch (kind) {
        case 'resolve':
        case 'reopen':
          if (why === undefined || why.trim() === '') return bad('"why" says why');
          return {
            events: [{ type: kind === 'resolve' ? 'case.resolved' : 'case.reopened', at, caseId, by, why } as CaseEvent],
            result: undefined,
          };
        case 'escalate':
          return {
            events: [
              {
                type: 'case.escalated',
                at,
                caseId,
                to: typeof b['to'] === 'string' ? b['to'].slice(0, 120) : (d.followUp?.escalateTo ?? 'a person'),
                why: why ?? 'escalated by a person',
              },
            ],
            result: undefined,
          };
        case 'link_reply': {
          const intent = b['intent'];
          if (typeof b['sourceId'] !== 'string') return bad('"sourceId" names the reply');
          if (!REPLY_INTENTS.includes(intent as ReplyIntent)) return bad(`"intent" is one of ${REPLY_INTENTS.join(', ')}`);
          const promisedDate =
            typeof b['promisedDate'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b['promisedDate']) ? b['promisedDate'] : undefined;
          return {
            events: [
              {
                type: 'reply.linked',
                at,
                caseId,
                sourceId: b['sourceId'],
                receivedAt: at,
                linkedBy: 'person',
                intent: intent as ReplyIntent,
                ...(promisedDate !== undefined ? { promisedDate } : {}),
              },
            ],
            result: undefined,
          };
        }
        case 'report_wrong_email': {
          const draftId = b['draftId'];
          if (typeof draftId !== 'string' || !cases.some((e) => e.type === 'chaser.sent' && e.caseId === caseId && e.draftId === draftId))
            return bad('"draftId" names a chaser of this case that was sent');
          if (why === undefined || why.trim() === '') return bad('"why" says what was wrong (recipient, amount or party)');
          return { events: [{ type: 'chaser.reported_wrong', at, caseId, draftId, by, why }], result: undefined };
        }
        default:
          return bad('"kind" is resolve, reopen, escalate, link_reply or report_wrong_email');
      }
    });
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.case_decided',
      result: 'succeeded',
      target: target(d),
      detail: { caseId, decision: String(kind) },
    });
    return json(200, { cases: await views(w, d, today()) });
  });
}
