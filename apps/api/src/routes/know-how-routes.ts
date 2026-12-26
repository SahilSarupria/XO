/**
 * ADR 0110 — what only one person here knows, the note they leave, and handing it over.
 *
 *   GET  /workspaces/:ws/know-how                             every subject people settle by hand, and whether it rests on one person
 *   GET  /workspaces/:ws/know-how/note?company=               the note on one company, for whoever is dealing with it now
 *   POST /workspaces/:ws/know-how/notes                       { subjectId } or { company }, { text }
 *   GET  /workspaces/:ws/know-how/handovers                   who manages the workspace sees them all, everyone else their own
 *   POST /workspaces/:ws/know-how/handovers                   { person?, lastDay? }  yourself, or anybody if you manage the workspace
 *   POST /workspaces/:ws/know-how/handovers/:id/items/:itemId { act: "take" | "end" | "not_needed" }
 *   POST /workspaces/:ws/know-how/handovers/:id/close
 *
 * Names: a person sees their own, and who manages the workspace sees them all. For everyone else a subject says only that it rests
 * on one person, and a note only that a colleague wrote it.
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { leftToDo, type HandoverItem } from '@xo/know-how';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import {
  book,
  closeHandover,
  companySubject,
  here,
  KNOW_HOW,
  listHandovers,
  nameOf,
  noteOn,
  readHandover,
  refresh,
  settleItem,
  startHandover,
  writeNote,
  type Handover,
  type Where,
} from '../know-how/service.js';
import { roleAllows, type WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};

export function registerKnowHowRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/know-how';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    const me = callerIdentityId(req);
    const c: Where = { workspace: w, dataConfig, env };
    return { c, me, manages: roleAllows(roleOf(w, me) ?? 'viewer', 'manage') };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  /** How a person is named to the caller: themselves, their name when the caller manages the workspace, or nothing. */
  const called = (c: Where, me: string, manages: boolean) => (id: string) => ({
    me: id === me,
    here: here(c.workspace).has(id),
    ...(manages ? { id, name: nameOf(c.workspace, id) ?? (id === c.workspace.identityId ? 'The owner' : null) } : {}),
  });
  type Called = ReturnType<typeof called>;
  const noteView = (n: { text: string; by: string; at: string; was?: readonly unknown[] } | undefined, who: Called) =>
    n === undefined ? null : { text: n.text, at: n.at, by: who(n.by), before: n.was?.length ?? 0 };

  router.get(base, async (req) => {
    const { c, me, manages } = await may(req, 'read');
    const who = called(c, me, manages);
    const all = await book(c);
    return json(200, {
      manages,
      minTimes: KNOW_HOW.minTimes,
      subjects: await Promise.all(
        all.map(async (s) => ({
          ...s.subject,
          times: s.times,
          last: s.last,
          restsOn: s.restsOn,
          /** It rests on the caller. */
          onMe: s.restsOn === 'one_person' && s.who.some((w) => w.here && w.id === me),
          who: s.who.filter((w) => manages || w.id === me).map((w) => ({ ...who(w.id), last: w.last })),
          note: noteView(await noteOn(c, s.subject.id), who),
          noteIsOld: s.noteIsOld,
          atRisk: s.atRisk,
        })),
      ),
      members: manages
        ? [...here(c.workspace)].map((id) => ({
            id,
            name: nameOf(c.workspace, id) ?? (id === c.workspace.identityId ? 'The owner' : id),
            me: id === me,
          }))
        : [],
    });
  });

  router.get(`${base}/note`, async (req) => {
    const { c, me, manages } = await may(req, 'read');
    const s = companySubject(text(req.query.get('company'), 'company', 200));
    const now = (await book(c)).find((x) => x.subject.id === s.id);
    return json(200, {
      subjectId: s.id,
      company: s.label,
      restsOn: now?.restsOn ?? null,
      onMe: now !== undefined && now.restsOn === 'one_person' && now.who.some((w) => w.here && w.id === me),
      note: noteView(await noteOn(c, s.id), called(c, me, manages)),
    });
  });

  router.post(`${base}/notes`, async (req) => {
    const { c, me, manages } = await may(req, 'author', 'leave a note for the next person');
    const b = await body(req);
    const said = text(b['text'], 'text', KNOW_HOW.maxNote);
    const subject =
      b['company'] !== undefined
        ? companySubject(text(b['company'], 'company', 200))
        : (await book(c)).find((x) => x.subject.id === b['subjectId'])?.subject;
    if (subject === undefined) throw new NotFoundError('nothing here goes by that');
    const n = await writeNote(c, { subjectId: subject.id, label: subject.label, text: said }, me);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'know_how.noted',
      result: 'succeeded',
      target: { kind: 'know-how', id: subject.id },
      detail: { characters: said.length },
    });
    return json(201, { subjectId: subject.id, note: noteView(n, called(c, me, manages)) });
  });

  // ---- handing over
  const view = (c: Where, me: string, manages: boolean, h: Handover) => {
    const who = called(c, me, manages || h.person === me);
    return {
      handoverId: h.handoverId,
      person: { ...who(h.person), name: h.name ?? nameOf(c.workspace, h.person) ?? null },
      lastDay: h.lastDay ?? null,
      startedAt: h.startedAt,
      closedAt: h.closedAt ?? null,
      left: leftToDo(h.items),
      items: h.items.map((x: HandoverItem) => ({
        id: x.id,
        kind: x.kind,
        label: x.label,
        why: x.why,
        done: x.done === undefined ? null : { at: x.done.at, how: x.done.how, by: x.done.by === 'xo' ? null : who(x.done.by) },
      })),
    };
  };
  /** Anybody on it may help with a handover once it is open; only its person and who manages the workspace see it listed. */
  const handoverOf = async (c: Where, req: ApiRequest): Promise<Handover> => {
    const h = await readHandover(c, req.params['handoverId'] ?? '');
    if (h === undefined) throw new NotFoundError('no such handover');
    return h;
  };
  router.get(`${base}/handovers`, async (req) => {
    const { c, me, manages } = await may(req, 'read');
    const mine = (await listHandovers(c)).filter((h) => manages || h.person === me);
    return json(200, { handovers: await Promise.all(mine.map(async (h) => view(c, me, manages, await refresh(c, h.handoverId)))) });
  });
  router.get(`${base}/handovers/:handoverId`, async (req) => {
    const { c, me, manages } = await may(req, 'author', 'see a handover');
    await handoverOf(c, req);
    return json(200, { handover: view(c, me, manages, await refresh(c, req.params['handoverId']!)) });
  });
  router.post(`${base}/handovers`, async (req) => {
    const b = await body(req);
    const { c, me, manages } = await may(req, 'author', 'start a handover');
    const person = b['person'] === undefined ? me : text(b['person'], 'person', 300);
    if (person !== me && !manages)
      throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only who manages the workspace starts a handover for somebody else');
    const last = b['lastDay'];
    if (last !== undefined && (typeof last !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(last) || Number.isNaN(Date.parse(last))))
      return bad('"lastDay" is a day, YYYY-MM-DD');
    const h = await startHandover(c, { person, ...(last !== undefined ? { lastDay: last } : {}) }, me);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'know_how.handover_started',
      result: 'succeeded',
      target: { kind: 'handover', id: h.handoverId },
      detail: { items: h.items.length },
    });
    return json(201, { handover: view(c, me, manages, h) });
  });
  router.post(`${base}/handovers/:handoverId/items/:itemId`, async (req) => {
    const { c, me, manages } = await may(req, 'author', 'settle part of a handover');
    const act = (await body(req))['act'];
    if (act !== 'take' && act !== 'end' && act !== 'not_needed') return bad('"act" is take, end or not_needed');
    await handoverOf(c, req);
    const h = await settleItem(c, req.params['handoverId']!, req.params['itemId'] ?? '', act, me);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'know_how.handed_over',
      result: 'succeeded',
      target: { kind: 'handover', id: h.handoverId },
      detail: { act, left: leftToDo(h.items) },
    });
    return json(200, { handover: view(c, me, manages, h) });
  });
  router.post(`${base}/handovers/:handoverId/close`, async (req) => {
    const { c, me } = await may(req, 'manage', 'close a handover');
    await handoverOf(c, req);
    const h = await closeHandover(c, req.params['handoverId']!, me);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'know_how.handover_closed',
      result: 'succeeded',
      target: { kind: 'handover', id: h.handoverId },
      detail: { left: leftToDo(h.items) },
    });
    return json(200, { handover: view(c, me, true, h) });
  });
}
