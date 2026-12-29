/**
 * ADR 0176 to 0178 — letters and contracts others wrote.
 *
 *   POST /workspaces/:ws/prints                 one out of a text or a document, held against an older one if asked (author)
 *   GET  /workspaces/:ws/prints                 those that are kept, the next day first (read)
 *   GET  /workspaces/:ws/prints/:id             one, with what counts in it (read)
 *   POST /workspaces/:ws/prints/:id/ask         a question, answered with its own words (read)
 *   POST /workspaces/:ws/prints/:id/keep        it is kept, or not after all (author)
 *   POST /workspaces/:ws/prints/:id/turn        who this business is in it, when it started, when it came (author)
 *   POST /workspaces/:ws/prints/:id/done        one thing is seen to, or is not (author)
 *   POST /workspaces/:ws/prints/:id/name        what it is called here (author)
 *   POST /workspaces/:ws/prints/:id/end         it does not count any more, or does again (author)
 *   POST /workspaces/:ws/prints/:id/letter      a letter to whoever sent it, to read and send (author)
 *   GET  /workspaces/:ws/prints/:id/days        its days as a file for any calendar (read)
 *   DELETE /workspaces/:ws/prints/:id           (author)
 */
import { ErrorCode, XoError } from '@xo/errors';
import { printAnswer } from '../ask/small-print.js';
import type { AuditEventType } from '../audit/audit-entry.js';
import { recordAudit } from '../audit/record.js';
import { showDraft } from '../drafts/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { calendarOf } from '../small-print/calendar.js';
import { asked, donePoint, endPrint, keepPrint, letterFor, listPrints, namePrint, olderOf, refuse, startPrint, turnPrint, type LetterKind } from '../small-print/service.js'; // prettier-ignore
import { dropPrint, getPrint, PRINTS, type KeptPrint } from '../small-print/store.js';
import { textOf } from '../small-print/text.js';
import { printShown } from '../small-print/view.js';
import type { Where } from '../ways/service.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { readBody } from './precedent-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type Body = Readonly<Record<string, unknown>>;
const only = (b: Body, fields: readonly string[]) => {
  const extra = Object.keys(b).filter((k) => !fields.includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
};
const words = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v.trim() : bad(`"${what}" is up to ${max} characters`);
const zone = (v: unknown): string => {
  if (v === undefined) return 'UTC';
  try {
    new Intl.DateTimeFormat('en', { timeZone: v as string });
    return v as string;
  } catch {
    return bad('"timezone" is a time zone, like Europe/London');
  }
};
const day = (v: unknown, what: string): string =>
  typeof v === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad(`"${what}" is a day, like 2027-03-01`);
const flag = (v: unknown, what: string): boolean =>
  v === undefined ? true : typeof v === 'boolean' ? v : bad(`"${what}" is true or false`);
const list = (v: unknown, what: string): string[] =>
  Array.isArray(v) && v.length <= 20 ? v.map((x) => words(x, what, 400)) : bad(`"${what}" is a list of up to 20`);
const quiet = { 'cache-control': 'no-store' };

export function registerPrintRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    const c: Where = { workspace, dataConfig, env };
    return { c, by: callerIdentityId(req) };
  };
  const base = '/workspaces/:workspaceId/prints';
  const idOf = (req: ApiRequest) => req.params['printId'] ?? '';
  const audit = (req: ApiRequest, c: Where, event: AuditEventType, id: string, detail: Record<string, string | number | boolean>) =>
    recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'print', id }, detail });
  const shown = async (c: Where, r: KeptPrint, status = 200) => {
    const old = await olderOf(c, r);
    return json(status, { print: await printShown(c, r, old !== undefined ? { old } : {}) }, quiet);
  };

  router.post(base, async (req) => {
    const { c, by } = await may(req, 'author', 'read a letter or a contract');
    const b = await readBody(req);
    only(b, ['text', 'documentId', 'against', 'timezone']);
    if ((b['text'] === undefined) === (b['documentId'] === undefined)) return bad('give "text" or "documentId"');
    const doc = b['documentId'] === undefined ? undefined : await textOf(c, words(b['documentId'], 'documentId', 80));
    if (b['documentId'] !== undefined && doc === undefined) return refuse('XO found no text in that document.', 'no_text');
    const against = b['against'] === undefined ? undefined : (await getPrint(c, words(b['against'], 'against', 40))).printId;
    const given = doc ?? { text: words(b['text'], 'text', PRINTS.text) };
    const r = await startPrint(c, by, { ...given, timezone: zone(b['timezone']), ...(against !== undefined ? { against } : {}) });
    await audit(req, c, 'print.read', r.printId, {
      how: doc !== undefined ? 'file' : 'given',
      points: r.print.points.length,
      unread: r.print.left.length,
      compared: against !== undefined,
    });
    return shown(c, r, 201);
  });
  router.get(base, async (req) => {
    const { c } = await may(req, 'read');
    return json(200, { prints: await listPrints(c) }, quiet);
  });
  router.get(`${base}/:printId`, async (req) => {
    const { c } = await may(req, 'read');
    return shown(c, await getPrint(c, idOf(req)));
  });
  router.post(`${base}/:printId/ask`, async (req) => {
    const { c } = await may(req, 'read');
    const b = await readBody(req);
    only(b, ['text']);
    const r = await getPrint(c, idOf(req));
    const a = asked(r, words(b['text'], 'text', 300));
    await audit(req, c, 'print.asked', r.printId, { found: a.none !== true, points: a.points.length });
    const x = await printAnswer(c, {
      print: r,
      said: a.say,
      quiet: true,
      ...(a.points.length > 0 ? { lit: a.points } : {}),
      ...(a.places.length > 0 ? { places: a.places } : {}),
      ...(a.topic !== undefined ? { topic: a.topic } : {}),
      ...(a.none === true ? { none: true as const } : {}),
    });
    return json(200, { answer: x }, quiet);
  });
  const act = (
    path: string,
    action: string,
    fields: readonly string[],
    event: AuditEventType,
    f: (c: Where, by: string, id: string, b: Body) => Promise<KeptPrint>,
    detail: (b: Body) => Record<string, string | number | boolean> = () => ({}),
  ) =>
    router.post(`${base}/:printId/${path}`, async (req) => {
      const { c, by } = await may(req, 'author', action);
      const b = await readBody(req);
      only(b, fields);
      const r = await f(c, by, idOf(req), b);
      await audit(req, c, event, r.printId, { how: path, ...detail(b) });
      return shown(c, r);
    });
  act('keep', 'keep a letter or a contract', ['on'], 'print.kept', (c, by, id, b) => keepPrint(c, id, by, flag(b['on'], 'on')), (b) => ({ on: b['on'] !== false })); // prettier-ignore
  act('turn', 'put right how a letter or a contract was read', ['other', 'start', 'signed', 'paper'], 'print.changed', (c, by, id, b) => {
    if (Object.keys(b).length === 0) return bad('say what is to be put right');
    if (b['other'] !== undefined && b['other'] !== true) return bad('"other" is true: this business is the other of the two');
    return turnPrint(c, id, by, {
      ...(b['other'] === true ? { other: true as const } : {}),
      ...(b['start'] !== undefined ? { start: day(b['start'], 'start') } : {}),
      ...(b['signed'] !== undefined ? { signed: day(b['signed'], 'signed') } : {}),
      ...(b['paper'] !== undefined ? { paper: day(b['paper'], 'paper') } : {}),
    });
  });
  act('done', 'tick off what a letter or a contract asks for', ['point', 'on'], 'print.done', (c, by, id, b) => {
    const point = words(b['point'], 'point', 12);
    if (!/^(?:[pm]\d{1,4}|tell)$/.test(point)) return bad('"point" is the id of something in it');
    return donePoint(c, id, point, by, flag(b['on'], 'on'));
  });
  act('name', 'name a letter or a contract', ['name'], 'print.changed', (c, _by, id, b) => namePrint(c, id, words(b['name'], 'name', 80)));
  act('end', 'say that a letter or a contract does not count any more', ['on'], 'print.ended', (c, by, id, b) => endPrint(c, id, by, flag(b['on'], 'on')), (b) => ({ on: b['on'] !== false })); // prettier-ignore
  router.post(`${base}/:printId/letter`, async (req) => {
    const { c, by } = await may(req, 'author', 'write to whoever sent a letter or a contract');
    const b = await readBody(req);
    only(b, ['kind', 'asks', 'changes']);
    if (!['ask', 'notice', 'yes'].includes(b['kind'] as string)) return bad('"kind" is ask, notice or yes');
    const r = await getPrint(c, idOf(req));
    const d = await letterFor(c, by, r, {
      kind: b['kind'] as LetterKind,
      ...(b['asks'] !== undefined ? { asks: list(b['asks'], 'asks') } : {}),
      ...(b['changes'] !== undefined ? { changes: list(b['changes'], 'changes') } : {}),
    });
    await audit(req, c, 'print.letter', r.printId, { how: b['kind'] as string });
    return json(201, { draft: await showDraft(c, d, by) }, quiet);
  });
  router.get(`${base}/:printId/days`, async (req) => {
    const { c } = await may(req, 'read');
    const f = calendarOf(await getPrint(c, idOf(req)));
    if (f === undefined) return refuse('No day in it is still to come.', 'no_days');
    return {
      status: 200,
      headers: { ...quiet, 'content-type': 'text/calendar; charset=utf-8', 'content-disposition': `attachment; filename="${f.name}"` },
      body: Buffer.from(f.text, 'utf8'),
    };
  });
  router.delete(`${base}/:printId`, async (req) => {
    const { c } = await may(req, 'author', 'take a letter or a contract away');
    await dropPrint(c, idOf(req));
    await audit(req, c, 'print.removed', idOf(req), {});
    return json(200, { removed: true }, quiet);
  });
}
