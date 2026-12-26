/**
 * ADR 0131 — ask and see.
 *
 *   POST /workspaces/:ws/pictures/draw          the picture of a view, from what the files say now (read)
 *   POST /workspaces/:ws/pictures/behind        the rows behind it, or behind one bar or point (read)
 *   GET  /workspaces/:ws/pictures/first-look    a few pictures of what is here, for somebody who has not asked yet (read)
 *   GET  /workspaces/:ws/our-words              the business's own words and what each means in which file (read)
 *   POST /workspaces/:ws/our-words              say what a word means (author)
 *   POST /workspaces/:ws/our-words/:id/end      take it back (author)
 *   GET  /workspaces/:ws/board                  the pictures I keep and those shared here, drawn afresh (read)
 *   POST /workspaces/:ws/board                  keep one (read; author to share it with everybody)
 *   POST /workspaces/:ws/board/:id              rename it, share it, move it (its keeper, or manage)
 *   POST /workspaces/:ws/board/:id/end          take it off (its keeper, or manage)
 *
 * The question itself is asked at /ask. Nothing here changes a file, and no name, word or figure is written to the audit log.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { nextViews } from '@xo/pictures';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  behind,
  changePin,
  draw,
  endWord,
  firstLook,
  getPin,
  keepPin,
  keepWord,
  listPins,
  listWords,
  PICTURE_LIMITS,
  readMeans,
  readView,
  showPin,
  tablesHere,
  todayOf,
  type KeptWord,
  type Pin,
  type PinShown,
  type Where,
} from '../pictures/service.js';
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

export function registerPictureRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  type Here = Where & { readonly env: typeof env };
  const may = async (req: ApiRequest, level: WorkspacePermission): Promise<Here> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig);
    return { workspace, dataConfig, env };
  };
  const audited = (req: ApiRequest, c: Here, event: 'our_word.kept' | 'our_word.removed' | 'board.changed', id: string, how?: string) =>
    recordAudit(req, c.workspace, dataConfig, {
      event,
      result: 'succeeded',
      target: { kind: event === 'board.changed' ? 'picture' : 'word', id },
      ...(how !== undefined ? { detail: { how } } : {}),
    });
  const wordView = (req: ApiRequest, c: Here, w: KeptWord) => ({
    wordId: w.wordId,
    word: w.word,
    means: w.means,
    by: calledBy(c, callerIdentityId(req))(w.by),
    at: w.at,
  });
  const pinView = (req: ApiRequest, c: Here, s: PinShown) => ({
    pinId: s.pin.pinId,
    title: s.title,
    named: s.pin.title !== undefined,
    view: s.pin.view,
    picture: s.picture ?? null,
    problem: s.problem ?? null,
    by: calledBy(c, callerIdentityId(req))(s.pin.by),
    mine: s.pin.by === callerIdentityId(req),
    shared: s.pin.shared,
    at: s.pin.at,
  });
  const shown = async (req: ApiRequest, c: Here) => {
    const now = new Date();
    const pins = await listPins(c, callerIdentityId(req));
    const tables = pins.length === 0 ? [] : await tablesHere(c, now);
    return { board: pins.map((p) => pinView(req, c, showPin(p, tables, todayOf(now)))), room: PICTURE_LIMITS.board - pins.length };
  };

  router.post('/workspaces/:workspaceId/pictures/draw', async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    const now = new Date();
    const { view, table } = readView(b['view'], await tablesHere(c, now));
    return json(200, { view, picture: draw(view, table, todayOf(now)), next: nextViews(view, table, todayOf(now)) });
  });

  router.post('/workspaces/:workspaceId/pictures/behind', async (req) => {
    const c = await may(req, 'read');
    const b = await readBody(req);
    if (b['key'] !== undefined && (typeof b['key'] !== 'string' || b['key'].length > 300)) bad('"key" is the key of a bar or point');
    const now = new Date();
    const { view, table } = readView(b['view'], await tablesHere(c, now));
    return json(200, { ...behind(view, table, todayOf(now), b['key'] as string | undefined), source: table.source, name: table.name });
  });

  router.get('/workspaces/:workspaceId/pictures/first-look', async (req) => {
    const c = await may(req, 'read');
    const now = new Date();
    const tables = await tablesHere(c, now);
    return json(200, {
      pictures: firstLook(tables, todayOf(now)),
      tables: tables
        .slice(0, 20)
        .map((t) => ({ name: t.name, source: t.source, rows: t.rows, columns: t.columns.map((x) => ({ name: x.name, kind: x.kind })) })),
    });
  });

  router.get('/workspaces/:workspaceId/our-words', async (req) => {
    const c = await may(req, 'read');
    return json(200, { words: (await listWords(c)).map((w) => wordView(req, c, w)) });
  });
  router.post('/workspaces/:workspaceId/our-words', async (req) => {
    const c = await may(req, 'author');
    const b = await readBody(req);
    if (typeof b['word'] !== 'string') bad('"word" is what people here say (empty for what “how much” means in a file)');
    const means = readMeans(b['means'], await tablesHere(c));
    const w = await keepWord(c, (b['word'] as string).trim(), means, callerIdentityId(req));
    await audited(req, c, 'our_word.kept', w.wordId, means.kind);
    return json(201, wordView(req, c, w));
  });
  router.post('/workspaces/:workspaceId/our-words/:wordId/end', async (req) => {
    const c = await may(req, 'author');
    const w = await endWord(c, String(req.params['wordId']));
    await audited(req, c, 'our_word.removed', w.wordId);
    return json(200, { wordId: w.wordId });
  });

  router.get('/workspaces/:workspaceId/board', async (req) => json(200, await shown(req, await may(req, 'read'))));
  router.post('/workspaces/:workspaceId/board', async (req) => {
    const b = await readBody(req);
    const share = b['shared'] === true;
    const c = await may(req, share ? 'author' : 'read');
    const { view } = readView(b['view'], await tablesHere(c));
    if (b['title'] !== undefined && typeof b['title'] !== 'string') bad('"title" is text');
    const pin = await keepPin(c, view, b['title'] as string | undefined, share, callerIdentityId(req));
    await audited(req, c, 'board.changed', pin.pinId, 'kept');
    return json(201, { pinId: pin.pinId, ...(await shown(req, c)) });
  });
  const change = (path: string, how: string, f: (b: Record<string, unknown>, p: Pin, all: readonly Pin[]) => Pin) =>
    router.post(`/workspaces/:workspaceId/board/:pinId${path}`, async (req) => {
      const c = await may(req, 'read');
      const b = path === '' ? await readBody(req) : {};
      const me = callerIdentityId(req);
      const cur = await getPin(c, String(req.params['pinId']), me);
      if (cur.by !== me) await requirePermission(req, c.workspace, 'manage', dataConfig);
      if (b['shared'] === true && !cur.shared && !(await hasPermission(req, c.workspace, 'author')))
        await requirePermission(req, c.workspace, 'author', dataConfig);
      const all = await listPins(c, me);
      await changePin(c, cur, (p) => f(b, p, all));
      await audited(req, c, 'board.changed', cur.pinId, how);
      return json(200, await shown(req, c));
    });
  change('', 'changed', (b, p, all) => {
    const extra = Object.keys(b).filter((k) => !['title', 'shared', 'before'].includes(k));
    if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
    const t = b['title'];
    if (t !== undefined && t !== null && (typeof t !== 'string' || t.length > PICTURE_LIMITS.title))
      bad(`"title" is up to ${PICTURE_LIMITS.title} characters`);
    let place = p.place;
    if (b['before'] !== undefined) {
      // put in front of another one, or at the end
      const at = b['before'] === null ? all.length : all.findIndex((x) => x.pinId === b['before']);
      if (at < 0) bad('no such picture to put it in front of');
      const [prev, next] = [all[at - 1]?.place ?? (all[at]?.place ?? 1) - 1, all[at]?.place ?? (all[at - 1]?.place ?? 0) + 1];
      place = (prev + next) / 2;
    }
    const { title, ...rest } = p;
    const named = t === undefined ? title : typeof t === 'string' && t.trim() !== '' ? t.trim() : undefined;
    return {
      ...rest,
      ...(named !== undefined ? { title: named } : {}),
      ...(typeof b['shared'] === 'boolean' ? { shared: b['shared'] } : {}),
      place,
    };
  });
  change('/end', 'removed', (_b, p) => ({ ...p, ended: new Date().toISOString() }));
}
