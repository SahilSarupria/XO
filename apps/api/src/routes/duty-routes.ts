/**
 * ADR 0112 — work that comes back: due dates, who keeps them, and what shows they were kept.
 *
 *   GET  /workspaces/:ws/duties                        each with its last three years, what is due next, and how it was kept in a year
 *   GET  /workspaces/:ws/duties/mine                   what concerns the caller this week, and for a firm, how much is late at its clients
 *   POST /workspaces/:ws/duties                        { title, every, due?, on?, yearStarts?, from?, until?, document?, words?, note?, keptBy? }
 *   PUT  /workspaces/:ws/duties/:dutyId                the same, from now on
 *   POST /workspaces/:ws/duties/:dutyId/done           { period, on?, sourceId?, note? }
 *   POST /workspaces/:ws/duties/:dutyId/unmark         { period }                a mark that was a mistake
 *   POST /workspaces/:ws/duties/:dutyId/move           { period, to, why }       an authority moved the day
 *   POST /workspaces/:ws/duties/:dutyId/not-needed     { period, why }
 *   POST /workspaces/:ws/duties/:dutyId/keep           whoever asks keeps it from now on
 *   POST /workspaces/:ws/duties/:dutyId/end
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { DUTY_LIMITS } from '@xo/duties';
import { recordAudit } from '../audit/record.js';
import { dueFor, type DueForPerson } from '../duties/for-person.js';
import {
  addDuty,
  board,
  changeDuty,
  endDuty,
  keepDuty,
  markDone,
  moveDay,
  notNeeded,
  readDuty,
  standingOf,
  unmark,
  type DutyNow,
  type KeptDuty,
  type Where,
} from '../duties/service.js';
import { day, parseDuty, text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { here, nameOf } from '../know-how/service.js';
import { clientsDue } from '../practice/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
/** Three years of a monthly one. */
const SHOWN = 37;

export function registerDutyRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const base = '/workspaces/:workspaceId/duties';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Where> => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace: w, dataConfig };
  };
  const body = async (req: ApiRequest): Promise<Record<string, unknown>> => {
    if ((await req.rawBody()).length === 0) return {};
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value)) return bad('the body is an object');
    return b.value;
  };
  const view = (c: Where, me: string, names: ReadonlyMap<string, string>, x: DutyNow) => ({
    dutyId: x.duty.dutyId,
    terms: x.duty.terms,
    keptBy: {
      me: x.duty.keptBy === me,
      here: here(c.workspace).has(x.duty.keptBy),
      name: nameOf(c.workspace, x.duty.keptBy) ?? (x.duty.keptBy === c.workspace.identityId ? 'The owner' : null),
    },
    from: x.duty.from?.firm ?? null,
    endedAt: x.duty.endedAt ?? null,
    kept: x.kept,
    occurrences: x.occurrences.slice(-SHOWN).map(({ mark, ...o }) => ({
      ...o,
      moved: mark?.moved !== undefined ? { to: mark.moved.to, why: mark.moved.why } : null,
      notNeeded: mark?.notNeeded?.why ?? null,
      done:
        mark?.done === undefined
          ? null
          : {
              on: mark.done.on,
              recordedAt: mark.done.recordedAt,
              document:
                mark.done.shown.kind === 'document' ? (names.get(mark.done.shown.sourceId) ?? 'a document that is no longer here') : null,
              note: mark.done.shown.kind === 'word' ? (mark.done.shown.note ?? null) : null,
            },
    })),
  });
  const sourceNames = async (c: Where) => {
    const l = await new FsSourceStore(workspaceSourcesStore(c.workspace, dataConfig)).list();
    return new Map(l.ok ? l.value.map((s) => [s.sourceId, s.originalFilename]) : []);
  };
  const one = async (c: Where, req: ApiRequest, d: KeptDuty) => ({
    duty: view(c, callerIdentityId(req), await sourceNames(c), standingOf(d)),
  });

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    const [names, all] = [await sourceNames(c), await board(c)];
    return json(200, { duties: all.map((x) => view(c, callerIdentityId(req), names, x)) });
  });
  router.get(`${base}/mine`, async (req) => {
    const c = await may(req, 'read');
    const now = new Date();
    const d = await dueFor(c, callerIdentityId(req), now, DUTY_LIMITS.soonDays);
    const say = ({ keptBy: _, ...x }: DueForPerson) => x;
    const clients = await clientsDue({ ...c, workspaces: workspaceStore }, now);
    return json(200, { late: d.late.map(say), soon: d.soon.map(say), clients: clients ?? null });
  });
  router.post(base, async (req) => {
    const c = await may(req, 'author', 'add a due date');
    const b = await body(req);
    const keptBy = b['keptBy'] === undefined ? undefined : text(b['keptBy'], 'keptBy', 300);
    if (keptBy !== undefined && !here(c.workspace).has(keptBy)) throw new NotFoundError('nobody with this id is in the workspace');
    const d = await addDuty(c, parseDuty(b), callerIdentityId(req), keptBy !== undefined ? { keptBy } : {});
    await audited(req, c, 'duty.added', d);
    return json(201, await one(c, req, d));
  });
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'duty.added' | 'duty.changed' | 'duty.kept' | 'duty.ended',
    d: KeptDuty,
    detail = {},
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'duty', id: d.dutyId }, detail });

  router.add('PUT', `${base}/:dutyId`, async (req) => {
    const c = await may(req, 'author', 'change a due date');
    const id = req.params['dutyId'] ?? '';
    const had = await readDuty(c, id);
    if (had === undefined) throw new NotFoundError('no such due date');
    const b = await body(req);
    // it goes on from where it started, unless another day is given
    const d = await changeDuty(c, id, parseDuty({ from: had.terms.from, ...b }), callerIdentityId(req));
    await audited(req, c, 'duty.changed', d);
    return json(200, await one(c, req, d));
  });
  const period = (b: Record<string, unknown>) => text(b['period'], 'period', 20);
  const acts: Readonly<Record<string, (c: Where, id: string, b: Record<string, unknown>, by: string) => Promise<KeptDuty>>> = {
    done: (c, id, b, by) =>
      markDone(
        c,
        id,
        {
          period: period(b),
          ...(b['on'] !== undefined ? { on: day(b['on'], 'on') } : {}),
          ...(b['sourceId'] !== undefined ? { sourceId: text(b['sourceId'], 'sourceId', 80) } : {}),
          ...(b['note'] !== undefined ? { note: text(b['note'], 'note', 300) } : {}),
        },
        by,
      ),
    unmark: (c, id, b) => unmark(c, id, period(b)),
    move: (c, id, b, by) => moveDay(c, id, { period: period(b), to: day(b['to'], 'to'), why: text(b['why'], 'why', 300) }, by),
    'not-needed': (c, id, b, by) => notNeeded(c, id, { period: period(b), why: text(b['why'], 'why', 300) }, by),
    keep: (c, id, _b, by) => keepDuty(c, id, by),
    end: (c, id, _b, by) => endDuty(c, id, by),
  };
  for (const [act, run] of Object.entries(acts))
    router.post(`${base}/:dutyId/${act}`, async (req) => {
      const c = await may(req, 'author', 'keep a due date');
      const d = await run(c, req.params['dutyId'] ?? '', await body(req), callerIdentityId(req));
      await audited(req, c, act === 'end' ? 'duty.ended' : act === 'keep' ? 'duty.changed' : 'duty.kept', d, { act });
      return json(200, await one(c, req, d));
    });
}
