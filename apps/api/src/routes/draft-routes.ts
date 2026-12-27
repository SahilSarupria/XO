/**
 * ADR 0136, 0137 — pages written from the records, and how this business writes.
 *
 *   GET  /workspaces/:ws/drafts                      mine, the newest first (read)
 *   POST /workspaces/:ws/drafts                      write one from words (read)
 *   POST /workspaces/:ws/drafts/:id/again            about another row, for somebody else, or with every row (its person)
 *   GET  /workspaces/:ws/drafts/:id                  one, with what each part of it comes from (its person)
 *   GET  /workspaces/:ws/drafts/:id/facts/:factId    where a fact stands: its row, how it was worked out, its sentence (its person)
 *   POST /workspaces/:ws/drafts/:id/fill             fill what was left open (its person)
 *   POST /workspaces/:ws/drafts/:id/text             the text as the person made it (its person)
 *   GET  /workspaces/:ws/drafts/:id/word             a Word file (its person)
 *   POST /workspaces/:ws/drafts/:id/done             it was sent, copied or taken; what was changed is learned from (its person)
 *   POST /workspaces/:ws/drafts/:id/ways             send it, or make it for everybody like this one: a way, approved like any (author)
 *   POST /workspaces/:ws/drafts/:id/keep             keep it, so that its figures stay right (author)
 *   POST /workspaces/:ws/drafts/:id/end              throw it away (its person)
 *   GET  /workspaces/:ws/writing                     the rules this business writes by, and what to ask about (read)
 *   POST /workspaces/:ws/writing                     yes or no to what people keep changing (author)
 *
 * Nothing here sends anything. The audit log gets ids, kinds and counts, never a word of a page.
 */
import { openIn, wordFile } from '@xo/drafts';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import { reachableModels, type GovernedDeps } from '../chat/governed.js';
import type { ProviderFactory } from '../chat/model-provider.js';
import {
  DONE,
  doneDraft,
  DRAFT_LIMITS,
  endDraft,
  factAt,
  fillDraft,
  getDraft,
  listDrafts,
  showDraft,
  textDraft,
  waysOfDraft,
  writeAgain,
  writeDraft,
  type Done,
  type Draft,
  type Where,
} from '../drafts/service.js';
import { answerRule, houseRules, toAskNow } from '../drafts/writing.js';
import { keepFinished } from '../finished/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceStateStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const only = (b: Readonly<Record<string, unknown>>, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v : bad(`"${what}" is up to ${max} characters`);

/** The workspace's model, where one is chosen and may be reached; without one a page is written all the same. */
export async function modelFor(c: Where, providerFor: ProviderFactory, conversationId?: string): Promise<GovernedDeps | undefined> {
  try {
    const settings = await new FsSettingsStore(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId).get();
    return reachableModels(settings, providerFor).length === 0
      ? undefined
      : { ...c, providerFor, ...(conversationId !== undefined ? { conversationId } : {}) };
  } catch {
    return undefined;
  }
}

export function registerDraftRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
  providerFor: ProviderFactory,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  const base = '/workspaces/:workspaceId/drafts';
  const mine = async (req: ApiRequest, level: WorkspacePermission = 'read', action?: string) => {
    const c = await may(req, level, action);
    const by = callerIdentityId(req);
    return { c, by, d: await getDraft(c, req.params['draftId'] ?? '', by) };
  };
  const quiet = { 'cache-control': 'no-store' };
  const said = async (c: Where, d: Draft, by: string) => json(200, { draft: await showDraft(c, d, by) }, quiet);

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    return json(
      200,
      {
        drafts: (await listDrafts(c, callerIdentityId(req))).slice(0, 60).map((d) => ({
          draftId: d.draftId,
          title: d.title,
          what: d.what,
          called: d.called,
          at: d.at,
          open: openIn(d.text).length,
          begins: d.text
            .replace(/[#|☐]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120),
          ...(d.done !== undefined ? { done: d.done.how } : {}),
        })),
      },
      quiet,
    );
  });
  router.post(base, async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['text']);
    const by = callerIdentityId(req);
    const model = await modelFor(c, providerFor);
    const d = await writeDraft(c, by, {
      asked: words(b['text'], 'text', 2000),
      loose: true,
      ...(model !== undefined ? { model } : {}),
    });
    if (d === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'XO has nothing here to write that from', { context: { reason: 'nothing_here' } });
    return json(201, { draft: await showDraft(c, d, by) }, quiet);
  });
  router.get(`${base}/:draftId`, async (req) => {
    const { c, d, by } = await mine(req);
    return said(c, d, by);
  });
  router.post(`${base}/:draftId/again`, async (req) => {
    const { c, d, by } = await mine(req);
    const b = await readBody(req);
    only(b, ['row', 'who', 'all']);
    if (b['row'] !== undefined && !(Number.isInteger(b['row']) && (b['row'] as number) >= 0)) return bad('"row" is the number of a row');
    const model = await modelFor(c, providerFor);
    return said(
      c,
      await writeAgain(
        c,
        d,
        {
          ...(b['row'] !== undefined ? { row: b['row'] as number } : {}),
          ...(b['who'] !== undefined ? { who: words(b['who'], 'who', 200) } : {}),
          ...(b['all'] === true ? { all: true as const } : {}),
        },
        model,
      ),
      by,
    );
  });
  router.get(`${base}/:draftId/facts/:factId`, async (req) => {
    const { c, d } = await mine(req);
    return json(200, { fact: await factAt(c, d, req.params['factId'] ?? '') }, quiet);
  });
  router.post(`${base}/:draftId/fill`, async (req) => {
    const { c, d, by } = await mine(req);
    const b = await readBody(req);
    only(b, ['label', 'say']);
    return said(c, await fillDraft(c, d, words(b['label'], 'label', 160), words(b['say'], 'say', DRAFT_LIMITS.say)), by);
  });
  router.post(`${base}/:draftId/text`, async (req) => {
    const { c, d, by } = await mine(req);
    const b = await readBody(req);
    only(b, ['text', 'subject']);
    return said(
      c,
      await textDraft(
        c,
        d,
        words(b['text'], 'text', DRAFT_LIMITS.text),
        b['subject'] !== undefined ? words(b['subject'], 'subject', 200) : undefined,
      ),
      by,
    );
  });
  router.get(`${base}/:draftId/word`, async (req) => {
    const { d } = await mine(req);
    const name = `${
      d.title
        .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 80) || 'Page'
    }.docx`;
    return {
      status: 200,
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'content-disposition': `attachment; filename="${name.normalize('NFKD').replace(/[^\x20-\x7e]/g, '') || 'Page.docx'}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        ...quiet,
      },
      body: wordFile(d.text),
    };
  });
  router.post(`${base}/:draftId/done`, async (req) => {
    const { c, d, by } = await mine(req);
    const b = await readBody(req);
    only(b, ['how']);
    if (!(DONE as readonly unknown[]).includes(b['how'])) return bad(`"how" is one of ${DONE.join(', ')}`);
    const r = await doneDraft(c, d, b['how'] as Done);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'draft.done',
      result: 'succeeded',
      target: { kind: 'draft', id: d.draftId },
      detail: { how: b['how'] as string, what: d.what, facts: d.facts.length, changed: d.text !== d.wrote },
    });
    return json(200, { draft: await showDraft(c, r.draft, by), ask: r.ask.slice(0, 1) }, quiet);
  });
  router.post(`${base}/:draftId/ways`, async (req) => {
    const { c, d, by } = await mine(req, 'author', 'send a page or make it for others');
    const b = await readBody(req);
    only(b, ['every']);
    return json(200, await waysOfDraft(c, by, d, b['every'] === true), quiet);
  });
  router.post(`${base}/:draftId/keep`, async (req) => {
    const { c, d, by } = await mine(req, 'author', 'keep a finished document');
    const r = await keepFinished(
      c,
      {
        title: d.title.slice(0, 200),
        extension: '.docx',
        bytes: wordFile(d.text),
        madeWith: 'person',
        from: [...new Set(d.facts.flatMap((f) => ('source' in f.from ? [f.from.source] : [])))].slice(0, 20),
      },
      by,
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'finished_document.kept',
      result: 'succeeded',
      target: { kind: 'finished_document', id: r.doc.docId },
      detail: { madeWith: 'person', figures: r.doc.trace.rests.length },
    });
    return json(r.here ? 200 : 201, { docId: r.doc.docId, figures: r.doc.trace.rests.length }, quiet);
  });
  router.post(`${base}/:draftId/end`, async (req) => {
    const { c, d } = await mine(req);
    await endDraft(c, d);
    return json(200, { ended: true });
  });

  const rules = async (c: Where) => ({
    rules: (await houseRules(c)).map((r) => ({ key: r.key, say: r.say, factId: r.factId })),
    ask: await toAskNow(c),
  });
  router.get('/workspaces/:workspaceId/writing', async (req) => json(200, await rules(await may(req, 'read')), quiet));
  router.post('/workspaces/:workspaceId/writing', async (req) => {
    const c = await may(req, 'author', 'say how this business writes');
    const b = await readBody(req);
    only(b, ['key', 'yes']);
    if (typeof b['yes'] !== 'boolean') return bad('"yes" is true or false');
    const say = await answerRule(c, words(b['key'], 'key', 600), b['yes'], callerIdentityId(req));
    if (say === undefined) throw new NotFoundError('nothing like that was asked');
    await recordAudit(req, c.workspace, dataConfig, { event: 'writing.answered', result: 'succeeded', detail: { yes: b['yes'] } });
    return json(200, await rules(c), quiet);
  });
}
