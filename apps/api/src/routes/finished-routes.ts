/**
 * ADR 0127 — finished documents that say when they are not true any more.
 *
 *   GET  /workspaces/:ws/finished                      what is kept, and how many figures of each need looking at
 *   POST /workspaces/:ws/finished                      { title, madeWith, text? | file?: { name, base64 }, madeOn?, link?, from? }
 *   GET  /workspaces/:ws/finished/:id                  one: its text, each figure with where it came from and what that says now
 *   POST /workspaces/:ws/finished/:id                  { title?, ofItsDay? }
 *   GET  /workspaces/:ws/finished/:id/file             { version? }   the file itself, base64
 *   POST /workspaces/:ws/finished/:id/put-right        { version, changes: [{ piece, from, to, was, now }] }
 *   POST /workspaces/:ws/finished/:id/leave            { places: [{ piece, from, n }] }   it is right as it stands
 *   POST /workspaces/:ws/finished/:id/replace          { file | text }   a newer one, made elsewhere
 *   POST /workspaces/:ws/finished/:id/look             { from? }   look again for where its figures came from
 *   POST /workspaces/:ws/finished/:id/accept           one an assistant handed over (ADR 0123)
 *   POST /workspaces/:ws/finished/:id/end
 */
import { ErrorCode, XoError } from '@xo/errors';
import { FINISHED, groupingOf, writeLike, type Change, type Place } from '@xo/made-from';
import { recordAudit } from '../audit/record.js';
import { day, text } from '../duties/terms.js';
import {
  acceptFinished,
  endFinished,
  figuresAt,
  fileOf,
  FINISHED_LIMITS as MAX,
  getFinished,
  keepFinished,
  leaveAsIs,
  leftIn,
  listFinished,
  lookAgain,
  MADE_WITH,
  piecesOf,
  putRight,
  replaceFinished,
  sayAbout,
  standingsOf,
  wrongIn,
  type FinishedDoc,
  type MadeWith,
  type Standing,
  type Where,
} from '../finished/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { holdsSecret } from '../team-memory/lines.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { calledBy, readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const whole = (v: unknown, name: string): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : bad(`"${name}" is a whole number`);
const rows = (v: unknown, name: string): Record<string, unknown>[] =>
  Array.isArray(v) && v.length > 0 && v.length <= 2000 && v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x))
    ? (v as Record<string, unknown>[])
    : bad(`"${name}" is a list of up to 2000`);
/** An address a person can open, and nothing else. */
const address = (v: unknown): string => {
  const t = text(v, 'link', 2000);
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return bad('"link" is a web address');
  }
  return u.protocol === 'https:' ? u.toString() : bad('"link" begins with https://');
};
const names = (v: unknown): string[] =>
  Array.isArray(v) && v.length <= 50 ? v.map((x) => text(x, 'from', 240)) : bad('"from" lists up to 50 names of files');
/** The file, or a text as Markdown. */
function given(b: Record<string, unknown>): { extension: string; bytes: Uint8Array; name?: string } {
  const f = b['file'] as { name?: unknown; base64?: unknown } | undefined;
  if ((b['text'] === undefined) === (f === undefined)) return bad('give the document as "text" or as a "file"');
  if (f === undefined) {
    const t = b['text'];
    return typeof t === 'string' && t.trim() !== '' && t.length <= 2_000_000
      ? { extension: '.md', bytes: new TextEncoder().encode(t) }
      : bad('"text" is up to 2,000,000 characters');
  }
  const name = text(f.name, 'file.name', 240);
  if (typeof f.base64 !== 'string' || f.base64.length > (FINISHED.bytes * 4) / 3 + 8)
    return bad(`the file is at most ${FINISHED.bytes / 1024 / 1024} MB`);
  return { extension: /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? '', bytes: new Uint8Array(Buffer.from(f.base64, 'base64')), name };
}
const placeView = (p: Place) =>
  p.kind === 'text'
    ? { kind: 'text', says: p.sentence }
    : {
        kind: 'table',
        of: p.of,
        column: p.column,
        sheet: p.sheet ?? null,
        where: p.where.map((w) => ({ column: w.column, is: w.is, by: w.by })),
      };

export function registerFinishedRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const base = '/workspaces/:workspaceId/finished';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig };
  };
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'finished_document.kept' | 'finished_document.put_right' | 'finished_document.changed' | 'finished_document.removed',
    id: string,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'finished-document', id }, detail });
  const head = (req: ApiRequest, c: Where, d: FinishedDoc, all: readonly Standing[]) => {
    const called = calledBy({ ...c, env: {} }, callerIdentityId(req));
    return {
      docId: d.docId,
      title: d.title,
      extension: d.extension,
      madeWith: d.madeWith,
      app: d.app ?? null,
      madeOn: d.madeOn ?? null,
      link: d.link ?? null,
      from: d.from ?? [],
      by: called(d.by),
      at: d.at,
      waiting: d.waiting === true,
      version: d.versions.at(-1)!.n,
      changedAt: d.versions.at(-1)!.at,
      figures: d.trace.figures,
      known: d.trace.rests.length,
      wrong: wrongIn(d, all).length,
      gone: all.filter((s) => s.now.is === 'gone').length,
      ofItsDay: d.ofItsDay !== undefined ? { at: d.ofItsDay.at, by: called(d.ofItsDay.by) } : null,
      sources: d.trace.sources.map((s) => ({ name: s.name, asOf: s.asOf })),
    };
  };
  const view = async (req: ApiRequest, c: Where, d: FinishedDoc) => {
    const called = calledBy({ ...c, env: {} }, callerIdentityId(req));
    const all = await standingsOf(c, d);
    const read = piecesOf(d.extension, await fileOf(c, d), d.title);
    const usual = groupingOf(read.pieces.map((p) => p.text));
    const [wrong, left] = [new Set(wrongIn(d, all)), new Set(leftIn(d, all))];
    return {
      ...head(req, c, d, all),
      canChange: read.canChange,
      versions: [...d.versions].reverse().map((v) => ({ n: v.n, at: v.at, by: called(v.by), how: v.how, changed: v.changed ?? null })),
      pieces: read.pieces
        .slice(0, 3000)
        .map((p) => ({ id: p.id, text: p.text, where: p.where ?? null, cells: p.cells?.map((x) => [x.from, x.to]) ?? null })),
      more: Math.max(0, read.pieces.length - 3000),
      places: all.map((s) => {
        const f = figuresAt(read.pieces[s.of.piece]?.text ?? '').find((x) => x.from === s.of.from);
        const write = (n: number) => (f === undefined ? String(n) : writeLike(f, n, usual));
        return {
          piece: s.of.piece,
          from: s.of.from,
          to: s.of.to,
          raw: s.of.raw,
          state: wrong.has(s) ? 'wrong' : left.has(s) ? 'left' : s.now.is,
          n: s.now.is === 'wrong' ? s.now.n : null,
          now: s.now.is === 'wrong' ? write(s.now.n) : null,
          or: s.now.is === 'wrong' ? (s.now.or ?? []).map(write) : [],
          place: placeView(s.of.place),
          source: s.source,
          was: s.was,
        };
      }),
    };
  };
  const one = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const c = await may(req, level, action);
    return { c, d: await getFinished(c, req.params['docId'] ?? '') };
  };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    const docs = await listFinished(c);
    return json(200, {
      documents: await Promise.all(docs.map(async (d) => head(req, c, d, await standingsOf(c, d)))),
      room: MAX.documents - docs.length,
      kinds: FINISHED.extensions,
    });
  });
  router.post(base, async (req) => {
    const c = await may(req, 'author', 'keep a finished document');
    const b = await readBody(req);
    if (!(MADE_WITH as readonly unknown[]).includes(b['madeWith'])) return bad(`"madeWith" is ${MADE_WITH.join(', ')}`);
    const f = given(b);
    const title =
      b['title'] !== undefined ? text(b['title'], 'title', MAX.title) : (f.name?.replace(/\.[a-z0-9]+$/i, '') ?? bad('"title" is needed'));
    const { doc, here } = await keepFinished(
      c,
      {
        title,
        extension: f.extension,
        bytes: f.bytes,
        madeWith: b['madeWith'] as MadeWith,
        ...(b['madeOn'] !== undefined ? { madeOn: day(b['madeOn'], 'madeOn') } : {}),
        ...(b['link'] !== undefined ? { link: address(b['link']) } : {}),
        ...(b['from'] !== undefined ? { from: names(b['from']) } : {}),
      },
      callerIdentityId(req),
    );
    if (!here)
      await audited(req, c, 'finished_document.kept', doc.docId, {
        madeWith: doc.madeWith,
        bytes: doc.versions[0]!.bytes,
        figures: doc.trace.figures,
        known: doc.trace.rests.length,
      });
    return json(here ? 200 : 201, { ...head(req, c, doc, await standingsOf(c, doc)), here });
  });
  router.get(`${base}/:docId`, async (req) => {
    const { c, d } = await one(req, 'read');
    return json(200, await view(req, c, d));
  });
  router.post(`${base}/:docId`, async (req) => {
    const { c, d } = await one(req, 'author', 'say something about a finished document');
    const b = await readBody(req);
    const next = await sayAbout(
      c,
      d.docId,
      {
        ...(b['title'] !== undefined ? { title: text(b['title'], 'title', MAX.title) } : {}),
        ...(b['ofItsDay'] !== undefined ? { ofItsDay: b['ofItsDay'] === true } : {}),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'finished_document.changed', d.docId, { ofItsDay: next.ofItsDay !== undefined, named: b['title'] !== undefined });
    return json(200, await view(req, c, next));
  });
  router.get(`${base}/:docId/file`, async (req) => {
    const { c, d } = await one(req, 'read');
    const v = req.query.get('version');
    const bytes = await fileOf(c, d, v === null ? undefined : whole(Number(v), 'version'));
    return json(200, {
      name: `${d.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'Document'}${d.extension}`,
      base64: Buffer.from(bytes).toString('base64'),
    });
  });
  router.post(`${base}/:docId/put-right`, async (req) => {
    const { c, d } = await one(req, 'author', 'put a finished document right');
    const b = await readBody(req);
    const changes = rows(b['changes'], 'changes').map((x): Change => {
      const now = text(x['now'], 'now', 2000);
      if (holdsSecret(now)) return bad('this looks like a password or a key');
      return {
        piece: whole(x['piece'], 'piece'),
        from: whole(x['from'], 'from'),
        to: whole(x['to'], 'to'),
        was: typeof x['was'] === 'string' ? x['was'] : bad('"was" is what stands there'),
        now,
      };
    });
    const next = await putRight(c, d.docId, whole(b['version'], 'version'), changes, callerIdentityId(req));
    await audited(req, c, 'finished_document.put_right', d.docId, { version: next.versions.at(-1)!.n, places: changes.length });
    return json(200, await view(req, c, next));
  });
  router.post(`${base}/:docId/leave`, async (req) => {
    const { c, d } = await one(req, 'author', 'leave a figure as it is');
    const places = rows((await readBody(req))['places'], 'places').map((x) => ({
      piece: whole(x['piece'], 'piece'),
      from: whole(x['from'], 'from'),
      n: x['n'] === null ? null : typeof x['n'] === 'number' && Number.isFinite(x['n']) ? x['n'] : bad('"n" is a number'),
    }));
    const next = await leaveAsIs(c, d.docId, places);
    await audited(req, c, 'finished_document.changed', d.docId, { leftAsIs: places.length });
    return json(200, await view(req, c, next));
  });
  router.post(`${base}/:docId/replace`, async (req) => {
    const { c, d } = await one(req, 'author', 'put a newer version of a finished document in its place');
    const f = given(await readBody(req));
    const next = await replaceFinished(c, d.docId, f.extension, f.bytes, callerIdentityId(req));
    await audited(req, c, 'finished_document.changed', d.docId, { version: next.versions.at(-1)!.n, bytes: f.bytes.length });
    return json(200, await view(req, c, next));
  });
  router.post(`${base}/:docId/look`, async (req) => {
    const { c, d } = await one(req, 'author', 'look for where a document’s figures came from');
    const b = await readBody(req);
    const next = await lookAgain(c, d.docId, b['from'] !== undefined ? names(b['from']) : undefined);
    await audited(req, c, 'finished_document.changed', d.docId, { known: next.trace.rests.length, figures: next.trace.figures });
    return json(200, await view(req, c, next));
  });
  router.post(`${base}/:docId/accept`, async (req) => {
    const { c, d } = await one(req, 'author', 'keep a document an assistant handed over');
    const next = await acceptFinished(c, d.docId, callerIdentityId(req));
    await audited(req, c, 'finished_document.kept', d.docId, {
      madeWith: d.madeWith,
      figures: d.trace.figures,
      known: d.trace.rests.length,
    });
    return json(200, await view(req, c, next));
  });
  router.post(`${base}/:docId/end`, async (req) => {
    const { c, d } = await one(req, 'author', 'take a finished document out');
    await endFinished(c, d.docId, callerIdentityId(req));
    await audited(req, c, 'finished_document.removed', d.docId, { versions: d.versions.length });
    return json(200, { docId: d.docId, ended: true });
  });
}
