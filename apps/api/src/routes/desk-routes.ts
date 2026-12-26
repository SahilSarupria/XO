/**
 * ADR 0118, 0119 — questions from outside, and what this business said it would do.
 *
 *   GET  /workspaces/:ws/desk                             the links and how often each was asked; what waits for a person; what was answered
 *   POST /workspaces/:ws/desk/links                       { company, kinds }        → the address, shown this once
 *   POST /workspaces/:ws/desk/links/:linkId               { kinds }                 what it may ask from now on
 *   POST /workspaces/:ws/desk/links/:linkId/address       {}                        a new address; the old one stops
 *   POST /workspaces/:ws/desk/links/:linkId/end           {}
 *   POST /workspaces/:ws/desk/questions/:questionId/answer  { text, word?: { what, by }, everybody?: { question } }
 *   POST /workspaces/:ws/desk/questions/:questionId/close   {}
 *   POST /workspaces/:ws/desk/answers                     { question, answer, answerId? }   answered once, for everybody who asks
 *   POST /workspaces/:ws/desk/answers/:answerId/drop      {}
 *   GET  /workspaces/:ws/own-word                         what was said, its state, and how this business keeps its word
 *   POST /workspaces/:ws/own-word                         { company, what, by, keptBy? }
 *   POST /workspaces/:ws/own-word/:wordId                 { say: "done", note? } | "not_done" | { "move", to, why } | { "drop", why } | "keep"
 *
 *   GET  /ask/:token   POST /ask/:token                   the other company's page (public: the address is the key)
 *   POST /ask/:token/assistant                            the same for the assistant it uses (Model Context Protocol)
 */
import { handle, KINDS, type Kind } from '@xo/desk';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { closedPage } from '../both-sides/page.js';
import type { Here } from '../companies/known.js';
import { companySubject, here } from '../know-how/service.js';
import { deskPage, tooManyPage } from '../desk/page.js';
import {
  answer,
  answerQuestion,
  askedThrough,
  closeQuestion,
  dropAnswer,
  giveAnswer,
  openAnswers,
  DESK_LIMITS,
  deskToken,
  endLink,
  hostFor,
  isLive,
  KIND_TITLES,
  leaveQuestion,
  listLinks,
  listQuestions,
  makeLink,
  newSecretFor,
  openDesk,
  readQuestion,
  setKinds,
  tooOften,
  type DeskLink,
  type DeskQuestion,
} from '../desk/service.js';
import { day, text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { dropWord, keepWord, moveWord, readWord, sayWord, wordDone, wordNotDone, wordsNow, type KeptWord } from '../own-word/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

export const DESK_PUBLIC_PREFIX = '/ask/';
const MAX_FORM = 16_384;
const MAX_MESSAGE = 65_536;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const kindsOf = (v: unknown): Kind[] =>
  Array.isArray(v) && v.length <= KINDS.length && v.every((x) => (KINDS as readonly unknown[]).includes(x))
    ? (v as Kind[])
    : bad(`"kinds" lists what may be asked: ${KINDS.join(', ')}`);

export function registerDeskRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/desk';
  const own = '/workspaces/:workspaceId/own-word';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Here> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const trim = (s: string | undefined) => (s ?? '').trim().replace(/\/+$/, '');
  const api = trim(env['XO_PUBLIC_API_URL']) || (trim(env['XO_PUBLIC_BASE_URL']) !== '' ? `${trim(env['XO_PUBLIC_BASE_URL'])}/api` : '');
  /** Without a public address set, Studio puts its own API address before `path`. */
  const addressOf = (c: Here, linkId: string, secret: string) => {
    const path = `${DESK_PUBLIC_PREFIX}${deskToken(c.workspace.workspaceId, linkId, secret)}`;
    return { path, url: api !== '' ? `${api}${path}` : null };
  };
  const linkView = (l: DeskLink) => ({
    linkId: l.linkId,
    company: l.company,
    companyId: companySubject(l.company).id,
    kinds: l.kinds,
    madeAt: l.madeAt,
    endsAt: l.endsAt,
    state: l.ended !== undefined ? 'ended' : isLive(l) ? 'on' : 'over',
    asked: l.asked,
    recent: l.recent.slice(0, 10),
  });
  const questionView = (q: DeskQuestion, called: ReturnType<typeof calledBy>) => ({
    questionId: q.questionId,
    company: q.company,
    companyId: companySubject(q.company).id,
    who: q.who ?? null,
    text: q.text,
    at: q.at,
    via: q.via,
    answer:
      q.answer === undefined ? null : { text: q.answer.text, at: q.answer.at, by: called(q.answer.by), wordId: q.answer.wordId ?? null },
  });
  const shown = async (req: ApiRequest, c: Here) => {
    const called = calledBy(c, callerIdentityId(req));
    const [links, questions] = [await listLinks(c), (await listQuestions(c)).filter((q) => q.closed === undefined)];
    return {
      canBeAsked: KINDS.map((k) => ({ kind: k, title: KIND_TITLES[k] })),
      answers: (await openAnswers(c)).map((a) => ({
        answerId: a.answerId,
        question: a.question,
        answer: a.answer,
        at: a.at,
        by: called(a.by),
      })),
      links: links.map(linkView),
      waiting: questions.filter((q) => q.answer === undefined).map((q) => questionView(q, called)),
      answered: questions
        .filter((q) => q.answer !== undefined)
        .slice(0, 50)
        .map((q) => questionView(q, called)),
    };
  };
  const audited = (
    req: ApiRequest,
    c: Here,
    event:
      | 'desk.link_made'
      | 'desk.link_changed'
      | 'desk.link_ended'
      | 'desk.answered'
      | 'desk.closed'
      | 'own_word.said'
      | 'own_word.done'
      | 'own_word.changed',
    target: { readonly kind: string; readonly id: string },
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target, detail });

  router.get(base, async (req) => json(200, await shown(req, await may(req, 'read'))));
  router.post(`${base}/links`, async (req) => {
    const c = await may(req, 'manage', 'let another company ask');
    const b = await readBody(req);
    const { link, secret } = await makeLink(c, text(b['company'], 'company', 200), kindsOf(b['kinds']), callerIdentityId(req));
    await audited(req, c, 'desk.link_made', { kind: 'desk-link', id: link.linkId }, { kinds: link.kinds.length });
    return json(201, { ...(await shown(req, c)), address: addressOf(c, link.linkId, secret), linkId: link.linkId });
  });
  router.post(`${base}/links/:linkId`, async (req) => {
    const c = await may(req, 'manage', 'change what another company may ask');
    const l = await setKinds(c, req.params['linkId'] ?? '', kindsOf((await readBody(req))['kinds']));
    await audited(req, c, 'desk.link_changed', { kind: 'desk-link', id: l.linkId }, { kinds: l.kinds.length, address: false });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/links/:linkId/address`, async (req) => {
    const c = await may(req, 'manage', 'make a new address for another company');
    const { link, secret } = await newSecretFor(c, req.params['linkId'] ?? '');
    await audited(req, c, 'desk.link_changed', { kind: 'desk-link', id: link.linkId }, { kinds: link.kinds.length, address: true });
    return json(200, { ...(await shown(req, c)), address: addressOf(c, link.linkId, secret), linkId: link.linkId });
  });
  router.post(`${base}/links/:linkId/end`, async (req) => {
    const c = await may(req, 'manage', 'end another company’s link');
    const l = await endLink(c, req.params['linkId'] ?? '', callerIdentityId(req));
    await audited(req, c, 'desk.link_ended', { kind: 'desk-link', id: l.linkId }, {});
    return json(200, await shown(req, c));
  });
  router.post(`${base}/questions/:questionId/answer`, async (req) => {
    const c = await may(req, 'review', 'answer a question from outside');
    const me = callerIdentityId(req);
    const b = await readBody(req);
    const said = text(b['text'], 'text', 2000);
    const id = req.params['questionId'] ?? '';
    const q = await readQuestion(c, id);
    const all = b['everybody'];
    const everybody =
      all === undefined
        ? undefined
        : typeof all === 'object' && all !== null && !Array.isArray(all)
          ? text((all as Record<string, unknown>)['question'], 'question', 300)
          : bad('"everybody" is { question }: the question as anybody would ask it');
    let word: KeptWord | undefined;
    const w = b['word'];
    if (w !== undefined) {
      if (typeof w !== 'object' || w === null || Array.isArray(w)) return bad('"word" is { what, by }');
      const r = w as Record<string, unknown>;
      if (q !== undefined && q.answer === undefined && q.closed === undefined)
        word = await sayWord(c, { company: q.company, what: text(r['what'], 'what', 300), by: day(r['by'], 'by'), questionId: id }, me);
    }
    await answerQuestion(c, id, said, me, word?.wordId);
    if (everybody !== undefined) await giveAnswer(c, { question: everybody, answer: said }, me);
    await audited(req, c, 'desk.answered', { kind: 'desk-question', id }, { word: word !== undefined, everybody: everybody !== undefined });
    if (word !== undefined) await audited(req, c, 'own_word.said', { kind: 'own-word', id: word.wordId }, { from: 'question' });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/questions/:questionId/close`, async (req) => {
    const c = await may(req, 'review', 'put a question from outside aside');
    const id = req.params['questionId'] ?? '';
    await closeQuestion(c, id, callerIdentityId(req));
    await audited(req, c, 'desk.closed', { kind: 'desk-question', id }, {});
    return json(200, await shown(req, c));
  });

  router.post(`${base}/answers`, async (req) => {
    const c = await may(req, 'review', 'answer a question for everybody who asks');
    const b = await readBody(req);
    const a = await giveAnswer(
      c,
      {
        ...(b['answerId'] !== undefined ? { answerId: text(b['answerId'], 'answerId', 40) } : {}),
        question: text(b['question'], 'question', 300),
        answer: text(b['answer'], 'answer', 2000),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'desk.answered', { kind: 'desk-answer', id: a.answerId }, { word: false, everybody: true });
    return json(200, await shown(req, c));
  });
  router.post(`${base}/answers/:answerId/drop`, async (req) => {
    const c = await may(req, 'review', 'take back an answer for everybody');
    const id = req.params['answerId'] ?? '';
    await dropAnswer(c, id);
    await audited(req, c, 'desk.closed', { kind: 'desk-answer', id }, {});
    return json(200, await shown(req, c));
  });

  // ---- what this business said it would do (ADR 0119) ---------------------------------------------------------------------------

  const words = async (req: ApiRequest, c: Here) => {
    const called = calledBy(c, callerIdentityId(req));
    const { words: all, record } = await wordsNow(c);
    const open = all.filter((x) => ['late', 'soon', 'ahead'].includes(x.state));
    const settled = all
      .filter((x) => !open.includes(x))
      .sort((a, b) => (b.word.doneAt ?? b.word.dropped!.at).localeCompare(a.word.doneAt ?? a.word.dropped!.at));
    return {
      record,
      words: [...open, ...settled.slice(0, 50)].map((x) => ({
        wordId: x.word.wordId,
        company: x.word.company,
        what: x.word.what,
        by: x.word.by,
        first: x.word.first ?? null,
        state: x.state,
        days: x.days,
        saidAt: x.word.saidAt,
        saidBy: called(x.word.saidBy),
        keptBy: called(x.word.keptBy),
        fromQuestion: x.word.questionId !== undefined,
        doneAt: x.word.doneAt ?? null,
        note: x.word.note ?? null,
        dropped: x.word.dropped?.why ?? null,
        moved: (x.word.moved ?? []).map((m) => ({ at: m.at, was: m.was, to: m.to, why: m.why })),
      })),
    };
  };
  router.get(own, async (req) => json(200, await words(req, await may(req, 'read'))));
  router.post(own, async (req) => {
    const c = await may(req, 'author', 'write down what was said to another company');
    const b = await readBody(req);
    if (b['keptBy'] !== undefined && !here(c.workspace).has(text(b['keptBy'], 'keptBy', 200)))
      throw new NotFoundError('nobody with this id is in the workspace');
    const w = await sayWord(
      c,
      {
        company: text(b['company'], 'company', 200),
        what: text(b['what'], 'what', 300),
        by: day(b['by'], 'by'),
        ...(b['keptBy'] !== undefined ? { keptBy: text(b['keptBy'], 'keptBy', 200) } : {}),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'own_word.said', { kind: 'own-word', id: w.wordId }, { from: 'person' });
    return json(201, await words(req, c));
  });
  router.post(`${own}/:wordId`, async (req) => {
    const c = await may(req, 'author', 'settle what was said to another company');
    const id = req.params['wordId'] ?? '';
    const me = callerIdentityId(req);
    const b = await readBody(req);
    if ((await readWord(c, id)) === undefined) throw new NotFoundError('nothing like this was said here');
    const note = b['note'] !== undefined ? text(b['note'], 'note', 500) : undefined;
    switch (b['say']) {
      case 'done':
        await wordDone(c, id, me, note);
        break;
      case 'not_done':
        await wordNotDone(c, id);
        break;
      case 'move':
        await moveWord(c, id, day(b['to'], 'to'), text(b['why'], 'why', 300), me);
        break;
      case 'drop':
        await dropWord(c, id, text(b['why'], 'why', 300));
        break;
      case 'keep':
        await keepWord(c, id, me);
        break;
      default:
        return bad('"say" is done, not_done, move, drop or keep');
    }
    await audited(req, c, b['say'] === 'done' ? 'own_word.done' : 'own_word.changed', { kind: 'own-word', id }, { say: b['say'] });
    return json(200, await words(req, c));
  });

  // ---- outside ------------------------------------------------------------------------------------------------------------------

  type Opened = NonNullable<Awaited<ReturnType<typeof openDesk>>>;
  const noteLeft = (o: Opened, q: DeskQuestion) =>
    openWorkspaceAuditLog(o.c.workspace, dataConfig).append({
      event: 'desk.question_left',
      actor: { identityId: `desk:${o.link.linkId}`, kind: 'system' },
      result: 'succeeded',
      target: { kind: 'desk-question', id: q.questionId },
      detail: { via: q.via },
    });
  const pageOf = async (o: Opened, token: string, said?: Parameters<typeof deskPage>[1]) =>
    deskPage(
      {
        link: o.link,
        from: o.from,
        questions: await askedThrough(o.c, o.link.linkId),
        assistant: api !== '' ? `${api}${DESK_PUBLIC_PREFIX}${token}/assistant` : null,
      },
      said,
    );
  router.get(`${DESK_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openDesk(workspaceStore, dataConfig, env, token);
    return o === undefined ? closedPage() : pageOf(o, token);
  });
  router.post(`${DESK_PUBLIC_PREFIX}:token`, async (req): Promise<ApiResponse> => {
    const token = req.params['token'] ?? '';
    const o = await openDesk(workspaceStore, dataConfig, env, token);
    if (o === undefined) return closedPage();
    if (tooOften(o.link.linkId)) return tooManyPage();
    const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_FORM) : await req.rawBody();
    const form = new URLSearchParams(raw.toString('utf8'));
    const field = (n: string) => (form.get(n) ?? '').trim();
    try {
      if (form.get('q') === 'person') {
        const who = field('who');
        const q = await leaveQuestion(
          o,
          { text: text(field('question'), 'question', DESK_LIMITS.text), ...(who !== '' ? { who: text(who, 'who', 120) } : {}) },
          'page',
        );
        await noteLeft(o, q);
        return await pageOf(o, token, { left: true });
      }
      const kind = KINDS.find((k) => k === form.get('q')) ?? bad('choose one of the questions');
      const a = await answer(
        o,
        {
          kind,
          ...(kind === 'received' ? { reference: text(field('reference'), 'reference', 120) } : {}),
          ...(kind === 'account' ? { account: text(field('account'), 'account', 80) } : {}),
        },
        'page',
      );
      return await pageOf(o, token, { answer: a });
    } catch (e) {
      if (e instanceof XoError && (e.code === ErrorCode.INVALID_ARGUMENT || e.code === ErrorCode.PRECONDITION_FAILED))
        return pageOf(o, token, { problem: e.message.charAt(0).toUpperCase() + e.message.slice(1) });
      throw e;
    }
  });
  router.get(`${DESK_PUBLIC_PREFIX}:token/assistant`, async (): Promise<ApiResponse> => ({
    ...json(405, { error: 'an assistant asks here with POST; nothing is pushed to it' }),
    headers: { 'content-type': 'application/json; charset=utf-8', allow: 'POST', 'cache-control': 'no-store' },
  }));
  router.post(`${DESK_PUBLIC_PREFIX}:token/assistant`, async (req): Promise<ApiResponse> => {
    const o = await openDesk(workspaceStore, dataConfig, env, req.params['token'] ?? '');
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };
    if (o === undefined) return { ...json(404, { error: 'this address does not open: it may have ended, or been replaced' }), headers };
    const raw = req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_MESSAGE) : await req.rawBody();
    let message: unknown;
    try {
      message = JSON.parse(raw.toString('utf8'));
    } catch {
      return { ...json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'not JSON' } }), headers };
    }
    const host = hostFor(o);
    const before = new Set((await askedThrough(o.c, o.link.linkId)).map((q) => q.questionId));
    const reply = await handle(message, {
      ...host,
      call: async (tool, args) => {
        if (tooOften(o.link.linkId)) return { text: 'Too many questions at once. Wait a minute, then ask again.', data: {}, failed: true };
        const said = await host.call(tool, args);
        const left = said.data['questionId'];
        if (tool === 'ask_a_person' && typeof left === 'string' && !before.has(left)) {
          const q = await readQuestion(o.c, left);
          if (q !== undefined) await noteLeft(o, q);
        }
        return said;
      },
    });
    return reply === undefined
      ? { status: 202, headers: { 'cache-control': 'no-store' }, body: Buffer.alloc(0) }
      : { ...json(200, reply), headers };
  });
}
