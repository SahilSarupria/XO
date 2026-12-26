/**
 * ADR 0101 — asking another company to confirm lines, and answering when asked.
 *
 *   POST /workspaces/:ws/both-sides                          { ledgerId, party } or { to, currency, lines }   ask; the link is shown once
 *   GET  /workspaces/:ws/both-sides                          what was asked and received, how each company answers, and connections
 *   GET  /workspaces/:ws/both-sides/:id                      one request, line by line
 *   POST /workspaces/:ws/both-sides/:id/link                 a new link (the old one stops)
 *   POST /workspaces/:ws/both-sides/:id/send                 { credentialId, to, subject, body }  email the link, as shown to the person
 *   POST /workspaces/:ws/both-sides/:id/take                 { lines? }  take answers into this side's records
 *   POST /workspaces/:ws/both-sides/:id/withdraw
 *   GET  /workspaces/:ws/both-sides/:id/record               the signed record both sides can keep
 *   POST /workspaces/:ws/both-sides/received                 { link }  open a link in this workspace
 *   GET  /workspaces/:ws/both-sides/received/:id             what was asked, with the answer XO prepared from this side's lists
 *   POST /workspaces/:ws/both-sides/received/:id/reply       { by, answers, note?, keepConnection? }
 *   PUT  /workspaces/:ws/both-sides/connections/:connectionId  { state: on | off }
 *
 *   GET  /both-sides/:token   POST /both-sides/:token        the other company's page (public: the link is the key)
 */
import { digestOf, partyRecords, standingOf, type AskedLine } from '@xo/both-sides';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { recordAudit } from '../audit/record.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { requireRecentAuthentication } from '../auth/step-up.js';
import { answerOfForm, askPage, closedPage, thanksPage } from '../both-sides/page.js';
import {
  addReply,
  ask,
  BOTH_SIDES_LIMITS,
  changeAsked,
  connections,
  decideConnection,
  deliver,
  endSend,
  isOpen,
  linesFromLedger,
  linkToken,
  listAsked,
  listReceived,
  newLink,
  offerConnection,
  openByToken,
  prepareFrom,
  readAsked,
  readReceived,
  readToken,
  receive,
  signedRecord,
  startSend,
  takeAnswers,
  tokenIn,
  type Asked,
  type AskInput,
  type Where,
} from '../both-sides/service.js';
import { sendGoverned, type GovernedSendContext } from '../email/governed-send.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { ledgerStore } from './ledger-routes.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

export const BOTH_SIDES_PUBLIC_PREFIX = '/both-sides/';
const EMAIL = /^[^\s@<>]{1,64}@[^\s@<>]{1,253}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_FORM = 256 * 1024;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = () => new Date().toISOString().slice(0, 10);

function parseLines(v: unknown): Omit<AskedLine, 'id'>[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > BOTH_SIDES_LIMITS.lines)
    return bad(`"lines" is a list of 1 to ${BOTH_SIDES_LIMITS.lines} lines`);
  return v.map((x: unknown) => {
    const l = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
    const reference = typeof l['reference'] === 'string' ? l['reference'].trim() : '';
    if (reference === '' || reference.length > 120) return bad('each line has a "reference" of up to 120 characters');
    const amount = l['amount'];
    if (amount !== undefined && (typeof amount !== 'number' || !Number.isFinite(amount) || Math.abs(amount) >= 1e13))
      return bad(`${reference}: "amount" is a number`);
    const date = l['date'];
    if (date !== undefined && (typeof date !== 'string' || !DAY.test(date))) return bad(`${reference}: "date" is YYYY-MM-DD`);
    const note = l['note'];
    if (note !== undefined && (typeof note !== 'string' || note.length > 300)) return bad(`${reference}: "note" is up to 300 characters`);
    return {
      reference,
      ...(amount !== undefined ? { amount } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(note !== undefined && note.trim() !== '' ? { note: note.trim() } : {}),
    };
  });
}

export function registerBothSidesRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  audit?: AuditService,
  endpoints?: GovernedSendContext['endpoints'],
): void {
  const base = '/workspaces/:workspaceId/both-sides';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig, env };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const words = (v: unknown, name: string, max: number): string | undefined => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string' || v.trim() === '' || v.length > max) return bad(`"${name}" is text of up to ${max} characters`);
    return v.trim();
  };

  /** The address the other company opens. Without a public address set, Studio puts its own API address before `path`. */
  const linkOf = (c: Where, id: string, secret: string) => {
    const path = `${BOTH_SIDES_PUBLIC_PREFIX}${linkToken(c.workspace.workspaceId, id, secret)}`;
    const trim = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
    const api = trim(env['XO_PUBLIC_API_URL']) || (trim(env['XO_PUBLIC_BASE_URL']) !== '' ? `${trim(env['XO_PUBLIC_BASE_URL'])}/api` : '');
    return { path, url: api !== '' ? `${api}${path}` : null };
  };
  /** A request as this side sees it: never the link's digest or another workspace's id. */
  const view = (a: Asked) => {
    const s = standingOf(a.request, a.replies, a.taken);
    const fromXo = a.replies.some((r) => r.via === 'xo');
    return {
      requestId: a.request.requestId,
      request: a.request,
      digest: a.digest,
      status:
        a.status === 'withdrawn'
          ? 'withdrawn'
          : !isOpen(a)
            ? 'ended'
            : s.answered === 0
              ? 'waiting'
              : s.answered < s.of
                ? 'part_answered'
                : 'answered',
      askedAt: a.askedAt,
      askedBy: a.askedBy,
      expiresAt: a.expiresAt,
      contact: a.contact ?? null,
      ledgerId: a.source?.ledgerId ?? null,
      standing: s,
      toTake: s.lines.filter((l) => l.answer !== undefined && !l.taken).length,
      replies: a.replies.map((r) => ({ at: r.at, by: r.by, via: r.via, note: r.note ?? null, lines: r.answers.length })),
      sent: (a.sent ?? []).map(({ key: _k, ...x }) => x),
      // who they are in XO is theirs to show: it is shown once they answer from it
      theirXo: a.peer !== undefined && fromXo ? a.peer.name : null,
    };
  };
  const mailOf = (a: Asked, url: string | null) => ({
    subject: `Please check ${a.request.lines.length === 1 ? 'one line' : `${a.request.lines.length} lines`} with ${a.request.from}`,
    body: [
      'Hello,',
      '',
      `${a.request.about} (${a.request.lines.length === 1 ? 'one line' : `${a.request.lines.length} lines`}, as of ${a.request.asOf}).`,
      'Please open this link and say, line by line, whether your records agree:',
      '',
      url ?? '(the link)',
      '',
      `You need no account. The link works until ${a.expiresAt.slice(0, 10)}.`,
      '',
      'Thank you,',
      a.request.from,
    ].join('\n'),
  });

  router.post(base, async (req) => {
    const c = await may(req, 'author', 'ask another company to confirm lines');
    const b = await body(req);
    const asOf = b['asOf'] ?? today();
    if (typeof asOf !== 'string' || !DAY.test(asOf)) return bad('"asOf" is YYYY-MM-DD');
    const contact = words(b['contact'], 'contact', 320);
    if (contact !== undefined && !EMAIL.test(contact)) bad('"contact" is an email address');
    const days = b['expiresInDays'] ?? BOTH_SIDES_LIMITS.days;
    if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > BOTH_SIDES_LIMITS.maxDays)
      return bad(`"expiresInDays" is 1 to ${BOTH_SIDES_LIMITS.maxDays}`);
    let lines: Pick<AskInput, 'to' | 'currency' | 'lines' | 'source'>;
    if (b['ledgerId'] !== undefined) {
      const party = words(b['party'], 'party', 200) ?? bad('"party" names whose lines to ask about');
      if (typeof b['ledgerId'] !== 'string') return bad('"ledgerId" is an id');
      lines = await linesFromLedger(c, b['ledgerId'], party, asOf);
    } else {
      const to = words(b['to'], 'to', 200) ?? bad('"to" names the other company');
      const currency = b['currency'];
      if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return bad('"currency" is a three-letter code');
      lines = { to, currency, lines: parseLines(b['lines']) };
    }
    const about = words(b['about'], 'about', 200);
    const message = words(b['message'], 'message', 2000);
    const r = await ask(
      c,
      {
        ...lines,
        asOf,
        expiresInDays: days,
        ...(about !== undefined ? { about } : {}),
        ...(message !== undefined ? { message } : {}),
        ...(contact !== undefined ? { contact } : {}),
      },
      callerIdentityId(req),
    );
    const delivered = await deliver(c, workspaceStore, r.asked);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.asked',
      result: 'succeeded',
      target: { kind: 'both-sides', id: r.asked.request.requestId },
      detail: { lines: r.asked.request.lines.length, delivered: delivered !== undefined },
    });
    if (delivered !== undefined) await noteReceived(delivered, c.workspace.workspaceId);
    const link = linkOf(c, r.asked.request.requestId, r.secret);
    return json(201, {
      request: view(delivered ?? r.asked),
      link,
      message: mailOf(r.asked, link.url),
      delivered: delivered !== undefined,
      note: 'This link is shown once: whoever has it can answer. Make a new one if you lose it.',
    });
  });

  /** The receiving workspace's own log says a request came by a connection it keeps. */
  const noteReceived = async (a: Asked, from: string) => {
    const ws = a.peer !== undefined ? await workspaceStore.get(a.peer.workspaceId) : undefined;
    if (ws === undefined || !ws.ok) return;
    await openWorkspaceAuditLog(ws.value, dataConfig).append({
      event: 'both_sides.received',
      actor: { identityId: `both-sides:${from}`, kind: 'system' },
      result: 'succeeded',
      target: { kind: 'both-sides', id: a.request.requestId },
      detail: { lines: a.request.lines.length, how: 'connection' },
    });
  };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    const asked = await listAsked(c);
    const received = await listReceived(c, workspaceStore);
    return json(200, {
      asked: asked.map(view),
      received: received.map((r) => {
        const s = standingOf(r.asked.request, r.asked.replies);
        return {
          requestId: r.asked.request.requestId,
          from: r.asked.request.from,
          about: r.asked.request.about,
          currency: r.asked.request.currency,
          asOf: r.asked.request.asOf,
          total: r.asked.request.lines.reduce((n, l) => n + (l.amount ?? 0), 0),
          receivedAt: r.pointer.at,
          expiresAt: r.asked.expiresAt,
          open: isOpen(r.asked),
          answered: s.answered,
          of: s.of,
        };
      }),
      companies: partyRecords(asked.map((a) => ({ request: a.request, askedAt: a.askedAt, replies: a.replies }))),
      connections: (await connections(c)).map(({ peerWorkspace: _p, ...x }) => x),
    });
  });

  router.post(`${base}/received`, async (req) => {
    const c = await may(req, 'author', 'open another company’s request');
    const b = await body(req);
    const token = typeof b['link'] === 'string' ? tokenIn(b['link']) : '';
    if (readToken(token) === undefined) bad('"link" is the whole link the other company sent you');
    const opened = await openByToken(workspaceStore, dataConfig, env, token);
    if (opened === undefined || !isOpen(opened.asked))
      throw new NotFoundError(
        'that link opens nothing here: it has ended, was replaced, or belongs to an XO somewhere else (open it in a browser)',
      );
    const p = await receive(c, opened);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.received',
      result: 'succeeded',
      target: { kind: 'both-sides', id: p.requestId },
      detail: { lines: opened.asked.request.lines.length, how: 'link' },
    });
    return json(201, { requestId: p.requestId });
  });

  const receivedOf = async (c: Where, id: string) => {
    const r = await readReceived(c, workspaceStore, id);
    if (r === undefined) throw new NotFoundError('no such request here');
    return r;
  };
  router.get(`${base}/received/:requestId`, async (req) => {
    const c = await may(req, 'read');
    const r = await receivedOf(c, req.params['requestId'] ?? '');
    const link = (await connections(c)).find((x) => x.peerWorkspace === r.from.workspace.workspaceId);
    return json(200, {
      request: r.asked.request,
      digest: r.asked.digest,
      open: isOpen(r.asked),
      expiresAt: r.asked.expiresAt,
      standing: standingOf(r.asked.request, r.asked.replies),
      prepared: isOpen(r.asked) ? await prepareFrom(c, r.asked.request) : null,
      connection: link?.state ?? null,
    });
  });
  router.post(`${base}/received/:requestId/reply`, async (req) => {
    const c = await may(req, 'review', 'answer another company');
    await requireRecentAuthentication(req, c.workspace, dataConfig, 'answer another company');
    const r = await receivedOf(c, req.params['requestId'] ?? '');
    const b = await body(req);
    const next = await addReply(r.from, r.asked.request.requestId, b, 'xo');
    const connection = b['keepConnection'] === true ? await offerConnection(c, r.from, next) : undefined;
    const answers = next.replies.at(-1)!.answers.length;
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.replied',
      result: 'succeeded',
      target: { kind: 'both-sides', id: r.asked.request.requestId },
      detail: { lines: answers, keepConnection: connection !== undefined },
    });
    await noteAnswered(r.from, next, 'xo');
    return json(200, { standing: standingOf(next.request, next.replies), connection: connection?.state ?? null });
  });

  router.add('PUT', `${base}/connections/:connectionId`, async (req) => {
    const c = await may(req, 'manage', 'change a connection with another company');
    const b = await body(req);
    const state = b['state'];
    if (state !== 'on' && state !== 'off') return bad('"state" is on or off');
    const x = await decideConnection(c, workspaceStore, req.params['connectionId'] ?? '', state);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.link_changed',
      result: 'succeeded',
      target: { kind: 'both-sides-connection', id: x.connectionId },
      detail: { state },
    });
    const { peerWorkspace: _p, ...shown } = x;
    return json(200, { connection: shown });
  });

  const askedOf = async (c: Where, req: ApiRequest): Promise<Asked> => {
    const a = await readAsked(c, req.params['requestId'] ?? '');
    if (a === undefined) throw new NotFoundError('no such request');
    return a;
  };
  router.get(`${base}/:requestId`, async (req) => {
    const c = await may(req, 'read');
    return json(200, { request: view(await askedOf(c, req)) });
  });
  router.get(`${base}/:requestId/record`, async (req) => {
    const c = await may(req, 'read');
    return json(200, { record: await signedRecord(c, await askedOf(c, req)) });
  });
  router.post(`${base}/:requestId/link`, async (req) => {
    const c = await may(req, 'author', 'make a new link');
    const a = await askedOf(c, req);
    const r = await newLink(c, a.request.requestId);
    const link = linkOf(c, a.request.requestId, r.secret);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.link_changed',
      result: 'succeeded',
      target: { kind: 'both-sides', id: a.request.requestId },
      detail: { state: 'new_link' },
    });
    return json(200, { link, message: mailOf(r.asked, link.url) });
  });
  router.post(`${base}/:requestId/withdraw`, async (req) => {
    const c = await may(req, 'author', 'withdraw a request');
    const a = await askedOf(c, req);
    const next = await changeAsked(c, a.request.requestId, (x) => ({ ...x, status: 'withdrawn' }));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.withdrawn',
      result: 'succeeded',
      target: { kind: 'both-sides', id: a.request.requestId },
    });
    return json(200, { request: view(next) });
  });
  router.post(`${base}/:requestId/take`, async (req) => {
    const c = await may(req, 'review', 'take another company’s answers in');
    const a = await askedOf(c, req);
    const b = await body(req);
    const lines = b['lines'];
    if (lines !== undefined && (!Array.isArray(lines) || lines.some((l) => typeof l !== 'string'))) return bad('"lines" lists line ids');
    const r = await takeAnswers(c, a.request.requestId, lines as string[] | undefined, callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.taken',
      result: 'succeeded',
      target: { kind: 'both-sides', id: a.request.requestId },
      detail: { lines: r.taken, disputed: r.disputed, promised: r.promised },
    });
    return json(200, { request: view(r.asked), taken: r.taken, markedDisputed: r.disputed, promised: r.promised });
  });
  router.post(`${base}/:requestId/send`, async (req) => {
    const c = await may(req, 'review', 'email a request to another company');
    await requireRecentAuthentication(req, c.workspace, dataConfig, 'email a request to another company');
    const a = await askedOf(c, req);
    if (!isOpen(a)) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this request has ended');
    const b = await body(req);
    const to = words(b['to'], 'to', 320) ?? bad('"to" is an email address');
    if (!EMAIL.test(to)) bad('"to" is an email address');
    const subject = words(b['subject'], 'subject', 200) ?? bad('"subject" is needed');
    const text = words(b['body'], 'body', 5000) ?? bad('"body" is needed');
    if (/[\r\n]/.test(subject)) bad('"subject" is one line');
    if (typeof b['credentialId'] !== 'string') return bad('"credentialId" names the email connection to send from');
    // what goes out must carry the link in force, or the other company could not answer
    const token = text
      .split(/\s+/)
      .map(tokenIn)
      .find((t) => readToken(t)?.requestId === a.request.requestId);
    const opened = token === undefined ? undefined : await openByToken(workspaceStore, dataConfig, env, token);
    if (opened === undefined) bad('the text does not carry this request’s current link; make a new link and put it in');
    const contacts =
      a.source === undefined ? {} : ((await ledgerStore(c.workspace, dataConfig).get(a.source.ledgerId))?.followUp?.contacts ?? {});
    const theirs = Object.entries(contacts).find(([p]) => p.toUpperCase() === a.request.to.toUpperCase())?.[1] ?? [];
    // the same text to the same address is the same email: a second press does not send it twice
    const key = `bse_${digestOf({ id: a.request.requestId, to: to.toLowerCase(), subject, text }).slice(0, 40)}`;
    await startSend(c, a.request.requestId, key, callerIdentityId(req));
    const r = await sendGoverned(
      { ...c, ...(audit !== undefined ? { audit } : {}), ...(endpoints !== undefined ? { endpoints } : {}) },
      {
        credentialId: b['credentialId'],
        capabilityId: 'both_sides.request.send',
        purpose: 'both-sides:request.send',
        dispatchKey: key,
        to: [to],
        subject,
        body: text,
        alsoAllowed: theirs,
      },
    );
    const outcome = r.kind === 'confirmed_success' ? 'sent' : r.kind === 'confirmed_failure_no_effect' ? 'failed' : 'uncertain';
    const why = r.kind === 'confirmed_success' ? undefined : r.kind === 'confirmed_failure_no_effect' ? r.message : r.reason;
    const next = await endSend(c, a.request.requestId, key, outcome, why);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'both_sides.sent',
      result: outcome === 'sent' ? 'succeeded' : 'failed',
      target: { kind: 'both-sides', id: a.request.requestId },
      detail: { outcome },
    });
    return json(200, { outcome, why: why ?? null, request: view(next) });
  });

  // ---- the other company's page ------------------------------------------------------------------------------------------------

  const noteAnswered = async (c: Where, a: Asked, via: 'link' | 'xo') => {
    const s = standingOf(a.request, a.replies);
    await openWorkspaceAuditLog(c.workspace, dataConfig).append({
      event: 'both_sides.answered',
      actor: { identityId: `both-sides:${a.request.requestId}`, kind: 'system' },
      result: 'succeeded',
      target: { kind: 'both-sides', id: a.request.requestId },
      detail: { via, answered: s.answered, of: s.of },
    });
  };
  router.get(`${BOTH_SIDES_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openByToken(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined || !isOpen(o.asked)) return closedPage();
    if (req.query.get('record') === '1' && o.asked.replies.length > 0)
      return {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="record-${o.asked.request.requestId}.json"`,
          'cache-control': 'no-store',
        },
        body: Buffer.from(JSON.stringify(await signedRecord(o.c, o.asked), null, 2), 'utf8'),
      };
    return askPage(o.asked);
  });
  router.post(`${BOTH_SIDES_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const o = await openByToken(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    if (o === undefined || !isOpen(o.asked)) return closedPage();
    const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_FORM) : await req.rawBody();
    const form = new URLSearchParams(raw.toString('utf8'));
    try {
      const next = await addReply(o.c, o.asked.request.requestId, answerOfForm(o.asked.request, form), 'link');
      await noteAnswered(o.c, next, 'link');
      return thanksPage(next);
    } catch (e) {
      if (e instanceof XoError && e.code === ErrorCode.INVALID_ARGUMENT) return askPage(o.asked, { problem: capital(e.message), form });
      if (e instanceof XoError && e.code === ErrorCode.PRECONDITION_FAILED) return closedPage();
      throw e;
    }
  });
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
