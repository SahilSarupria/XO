/**
 * ADR 0103 and 0104 — promises to pay, and fair tests of how a ledger follows up.
 *
 *   GET  /workspaces/:ws/ledgers/:id/promises?asOf=        every promise, what became of it, and what each company's word is worth
 *   POST /workspaces/:ws/ledgers/:id/promises              { party, payBy, references?, who?, note? }  what a person here was told
 *   GET  /workspaces/:ws/fair-tests                        every test: running, and what the finished ones showed
 *   GET  /workspaces/:ws/fair-tests/outlook?ledgerId=&windowDays=   what a test here could find, and how long it would take
 *   POST /workspaces/:ws/fair-tests                        { ledgerId, pairs, windowDays, a, b }
 *   GET  /workspaces/:ws/fair-tests/:testId
 *   POST /workspaces/:ws/fair-tests/:testId/stop           { why? }  ends it with no result
 *   POST /workspaces/:ws/fair-tests/:testId/adopt          puts the way that won to use
 */
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { FAIR_TEST_LIMITS } from '@xo/fair-tests';
import type { Way } from '@xo/ledger';
import { recordAudit } from '../audit/record.js';
import { adopt, listTests, outlook, readTest, startTest, stopTest, viewOf, type FairTest, type Where } from '../fair-tests/service.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { bookOf, recordTold } from '../ledgers/promises.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore } from './ledger-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};
const whole = (v: unknown, name: string, from: number, to: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= from && v <= to ? v : bad(`"${name}" is a whole number from ${from} to ${to}`);
const day = (v: unknown, name: string): string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad(`"${name}" is a day, YYYY-MM-DD`);

function parseWay(v: unknown, which: string): Way {
  const w = (typeof v === 'object' && v !== null ? v : bad(`"${which}" says what that way does`)) as Record<string, unknown>;
  if (w['nothing'] === true) return { name: text(w['name'], `${which}.name`, 80), nothing: true };
  return {
    name: text(w['name'], `${which}.name`, 80),
    ...(w['firstAfterDays'] !== undefined ? { firstAfterDays: whole(w['firstAfterDays'], `${which}.firstAfterDays`, 0, 60) } : {}),
    ...(w['rechaseAfterDays'] !== undefined ? { rechaseAfterDays: whole(w['rechaseAfterDays'], `${which}.rechaseAfterDays`, 1, 60) } : {}),
    ...(w['subject'] !== undefined ? { subject: text(w['subject'], `${which}.subject`, 200) } : {}),
    ...(w['body'] !== undefined ? { body: text(w['body'], `${which}.body`, 5000) } : {}),
  };
}

export function registerFairTestRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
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
  const audited = (
    req: ApiRequest,
    c: Where,
    event: 'fair_test.started' | 'fair_test.stopped' | 'fair_test.adopted',
    t: FairTest,
    detail: Record<string, string | number | boolean>,
  ) => recordAudit(req, c.workspace, dataConfig, { event, result: 'succeeded', target: { kind: 'fair-test', id: t.testId }, detail });

  // ---- promises
  const promises = '/workspaces/:workspaceId/ledgers/:ledgerId/promises';
  const ledgerOf = async (c: Where, req: ApiRequest) => {
    const ledgers = ledgerStore(c.workspace, dataConfig);
    const d = await ledgers.get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    return { ledgers, d };
  };
  const today = () => new Date().toISOString().slice(0, 10);
  router.get(promises, async (req) => {
    const c = await may(req, 'read');
    const { ledgers, d } = await ledgerOf(c, req);
    const asOf = req.query.get('asOf') === null ? today() : day(req.query.get('asOf'), 'asOf');
    return json(200, { asOf, currency: d.policy.currency, ...(await bookOf(ledgers, d, asOf)) });
  });
  router.post(promises, async (req) => {
    const c = await may(req, 'author', 'record a promise to pay');
    const { ledgers, d } = await ledgerOf(c, req);
    const b = await body(req);
    const payBy = day(b['payBy'], 'payBy');
    if (payBy < today()) bad('"payBy" is today or a day still to come');
    const refs = b['references'];
    if (refs !== undefined && (!Array.isArray(refs) || refs.length === 0 || refs.length > 500 || refs.some((x) => typeof x !== 'string')))
      bad('"references" lists the lines it is about');
    const lines = await recordTold(
      ledgers,
      d,
      {
        party: text(b['party'], 'party', 200),
        payBy,
        ...(refs !== undefined ? { references: refs as string[] } : {}),
        ...(b['who'] !== undefined ? { who: text(b['who'], 'who', 120) } : {}),
        ...(b['note'] !== undefined ? { note: text(b['note'], 'note', 500) } : {}),
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'ledger.promise_recorded',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId },
      detail: { lines },
    });
    return json(201, { lines, currency: d.policy.currency, ...(await bookOf(ledgers, d, today())) });
  });

  // ---- fair tests
  const base = '/workspaces/:workspaceId/fair-tests';
  router.get(base, async (req) => {
    const c = await may(req, 'read');
    return json(200, { tests: await Promise.all((await listTests(c)).map((t) => viewOf(c, t))) });
  });
  router.get(`${base}/outlook`, async (req) => {
    const c = await may(req, 'read');
    const days = req.query.get('windowDays');
    return json(
      200,
      await outlook(c, text(req.query.get('ledgerId'), 'ledgerId', 80), days === null ? 14 : whole(Number(days), 'windowDays', 5, 60)),
    );
  });
  router.post(base, async (req) => {
    const c = await may(req, 'review', 'start a fair test');
    const b = await body(req);
    const t = await startTest(
      c,
      {
        ledgerId: text(b['ledgerId'], 'ledgerId', 80),
        pairs: whole(b['pairs'], 'pairs', FAIR_TEST_LIMITS.minPairs, FAIR_TEST_LIMITS.maxPairs),
        windowDays: whole(b['windowDays'], 'windowDays', 5, 60),
        a: parseWay(b['a'], 'a'),
        b: parseWay(b['b'], 'b'),
      },
      callerIdentityId(req),
    );
    await audited(req, c, 'fair_test.started', t, { pairs: t.test.pairs, windowDays: t.test.windowDays, enrolled: t.test.enrolled.length });
    return json(201, await viewOf(c, t));
  });
  router.get(`${base}/:testId`, async (req) => {
    const c = await may(req, 'read');
    const t = await readTest(c, req.params['testId'] ?? '');
    if (t === undefined) throw new NotFoundError('no such test');
    return json(200, await viewOf(c, t));
  });
  router.post(`${base}/:testId/stop`, async (req) => {
    const c = await may(req, 'review', 'stop a fair test');
    const b = await body(req);
    const t = await stopTest(c, req.params['testId'] ?? '', b['why'] !== undefined ? text(b['why'], 'why', 300) : 'a person stopped it');
    await audited(req, c, 'fair_test.stopped', t, { early: true });
    return json(200, await viewOf(c, t));
  });
  router.post(`${base}/:testId/adopt`, async (req) => {
    const c = await may(req, 'review', 'use the way a fair test showed to be better');
    const t = await adopt(c, req.params['testId'] ?? '', callerIdentityId(req));
    await audited(req, c, 'fair_test.adopted', t, { way: t.adopted!.arm });
    return json(200, await viewOf(c, t));
  });
}
