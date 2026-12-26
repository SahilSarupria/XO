/**
 * ADR 0116 and 0117 — each company on one page, and where it is paid.
 *
 *   GET  /workspaces/:ws/companies                                    everyone this workspace deals with
 *   GET  /workspaces/:ws/companies/attention                          accounts that changed, and rows a rule left for a person
 *   GET  /workspaces/:ws/companies/:companyId                         everything settled with one, and what to know before talking to them
 *   POST /workspaces/:ws/companies/:companyId/accounts                { number, how, with?, bank? }   one a person knows another way
 *   POST /workspaces/:ws/companies/:companyId/accounts/:accountId     { say: "theirs", how, with?, keepOthers } | { say: "not_theirs", note? }
 *   GET  /workspaces/:ws/paid-at                                      where this business says it is paid, and who is told
 *   POST /workspaces/:ws/paid-at                                      { number, bank? }
 *   POST /workspaces/:ws/paid-at/:digest/drop
 */
import { finishedFor } from '../finished/for-others.js';
import { renewingSoon } from '../moving/service.js';
import { ErrorCode, XoError } from '@xo/errors';
import { HOW, type KeptAccount } from '@xo/paid-at';
import { recordAudit } from '../audit/record.js';
import { connections } from '../both-sides/service.js';
import { companyPage, listCompanies, settledBy } from '../companies/service.js';
import type { Here } from '../companies/known.js';
import { text } from '../duties/terms.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { noteOn } from '../know-how/service.js';
import {
  addKnown,
  dropOwn,
  namedAgain,
  ownAccounts,
  readPapers,
  settle,
  stateOwn,
  syncWord,
  tellConnected,
  unsurePapers,
  warnings,
} from '../paid-at/service.js';
import { waitingRows } from '../precedents/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { WorkspacePermission } from '../workspace/permissions.js';
import { pressing } from '../team-memory/doubt.js';
import { listSuggested } from '../team-memory/service.js';
import { sidesFor } from '../side-by-side/for-person.js';
import {
  callerIdentityId,
  hasPermission,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { waitingQuestions } from '../desk/service.js';
import { wordsFor } from '../own-word/for-person.js';
import { goneQuiet } from '../quiet/service.js';
import { calledBy, decisionView, readBody } from './precedent-routes.js';
import { quietView } from './quiet-routes.js';

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
type SaidHow = Exclude<(typeof HOW)[number], 'their_xo'>;

export function registerCompanyRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  env: Readonly<Record<string, string | undefined>>,
): void {
  const base = '/workspaces/:workspaceId/companies';
  const own = '/workspaces/:workspaceId/paid-at';
  const may = async (req: ApiRequest, level: WorkspacePermission, action?: string): Promise<Here> => {
    const workspace = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, workspace, level, dataConfig, action !== undefined ? { action } : undefined);
    return { workspace, dataConfig, env };
  };
  /** What came since the last time is read before anything is shown: a changed account is said as soon as somebody looks. */
  const fresh = async (c: Here) => {
    await readPapers(c);
    await syncWord(c, workspaceStore);
  };
  const howOf = (b: Record<string, unknown>): { how: SaidHow; with?: string } => {
    const how = HOW.find((x) => x === b['how'] && x !== 'their_xo') ?? bad('"how" is rang, met or paid_before');
    const who = b['with'] === undefined ? undefined : text(b['with'], 'with', 120);
    if (how !== 'paid_before' && who === undefined) bad('say who confirmed it');
    return { how: how as SaidHow, ...(who !== undefined ? { with: who } : {}) };
  };
  const page = async (req: ApiRequest, c: Here, companyId: string) => {
    const me = callerIdentityId(req);
    const called = calledBy(c, me);
    const [p, standing, note] = [await companyPage(c, companyId), await settledBy(c, companyId), await noteOn(c, companyId)];
    const l = await new FsSourceStore(workspaceSourcesStore(c.workspace, dataConfig)).list();
    const names = new Map(l.ok ? l.value.map((s) => [s.sourceId, s.originalFilename]) : []);
    const account = (a: KeptAccount) => ({
      accountId: a.accountId,
      shown: a.shown,
      bank: a.bank ?? null,
      state: a.state,
      firstSeen: a.firstSeen,
      again: namedAgain(a),
      papers: a.papers.map((x) => ({ at: x.at, name: names.get(x.sourceId) ?? 'a paper that is no longer here' })),
      settled:
        a.settled === undefined
          ? null
          : {
              how: a.settled.how ?? null,
              with: a.settled.with ?? null,
              at: a.settled.at,
              by: called(a.settled.by),
              note: a.settled.note ?? null,
            },
    });
    return {
      ...p,
      accounts: (p.accounts?.accounts ?? []).map(account),
      exceptions: p.exceptions.slice(0, 20).map((d) => decisionView(d, called)),
      who: { restsOn: standing?.restsOn ?? null, times: standing?.times ?? 0, onMe: standing?.who.some((x) => x.id === me) ?? false },
      note: note === undefined ? null : { text: note.text, at: note.at, by: called(note.by), before: note.was?.length ?? 0 },
    };
  };

  router.get(base, async (req) => {
    const c = await may(req, 'read');
    await fresh(c);
    return json(200, { companies: await listCompanies(c), unsure: await unsurePapers(c) });
  });
  router.get(`${base}/attention`, async (req) => {
    const c = await may(req, 'read');
    await fresh(c);
    return json(200, {
      accounts: (await warnings(c)).map((w) => ({
        companyId: w.companyId,
        company: w.company,
        shown: w.account.shown,
        was: w.was?.shown ?? null,
        what: w.what,
      })),
      rows: (await waitingRows(c, callerIdentityId(req))).length,
      // ADR 0118 to 0120: what another company asked, what we said we would do, and whose work stopped
      questions: (await waitingQuestions(c)).map((q) => ({ company: q.company, at: q.at })),
      words: await wordsFor(c, callerIdentityId(req)),
      quiet: (await goneQuiet(c)).map(quietView),
      // ADR 0121: what assistants suggested the team remember, for whoever may accept it
      ...((await hasPermission(req, c.workspace, 'author'))
        ? {
            toRemember: (await listSuggested(c)).length,
            inDoubt: await pressing(c),
            sides: await sidesFor(c),
            finished: await finishedFor(c),
            renewing: await renewingSoon(c),
          }
        : { toRemember: 0, inDoubt: 0, sides: { ready: [], toSay: [] }, finished: { wrong: [], waiting: 0 }, renewing: [] }),
    });
  });
  router.get(`${base}/:companyId`, async (req) => {
    const c = await may(req, 'read');
    await fresh(c);
    return json(200, await page(req, c, req.params['companyId'] ?? ''));
  });
  router.post(`${base}/:companyId/accounts`, async (req) => {
    const c = await may(req, 'review', 'say where a company is paid');
    const companyId = req.params['companyId'] ?? '';
    const { company } = await companyPage(c, companyId);
    const b = await readBody(req);
    await addKnown(
      c,
      company,
      { number: text(b['number'], 'number', 80), ...howOf(b), ...(b['bank'] !== undefined ? { bank: text(b['bank'], 'bank', 20) } : {}) },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'paid_at.settled',
      result: 'succeeded',
      target: { kind: 'company', id: companyId },
      detail: { say: 'theirs', how: String(b['how']), added: true },
    });
    return json(201, await page(req, c, companyId));
  });
  router.post(`${base}/:companyId/accounts/:accountId`, async (req) => {
    const c = await may(req, 'review', 'say whether an account is a company’s');
    const b = await readBody(req);
    const [companyId, accountId] = [req.params['companyId'] ?? '', req.params['accountId'] ?? ''];
    const say = b['say'] === 'theirs' || b['say'] === 'not_theirs' ? b['say'] : bad('"say" is theirs or not_theirs');
    await settle(
      c,
      companyId,
      accountId,
      say === 'theirs'
        ? { say, ...howOf(b), keepOthers: b['keepOthers'] === true }
        : { say: 'not_theirs', ...(b['note'] !== undefined ? { note: text(b['note'], 'note', 300) } : {}) },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'paid_at.settled',
      result: 'succeeded',
      target: { kind: 'company', id: companyId },
      detail: { say: say as string, ...(say === 'theirs' ? { how: String(b['how']) } : {}), accountId },
    });
    return json(200, await page(req, c, companyId));
  });

  // ---- this business's own accounts
  const mine = async (c: Here) => ({
    accounts: (await ownAccounts(c)).map((a) => ({ digest: a.digest, shown: a.shown, bank: a.bank ?? null, at: a.at })),
    told: (await connections(c)).filter((x) => x.state === 'on').map((x) => x.peerName),
  });
  router.get(own, async (req) => json(200, await mine(await may(req, 'read'))));
  router.post(own, async (req) => {
    const c = await may(req, 'manage', 'say where this business is paid');
    const b = await readBody(req);
    await stateOwn(
      c,
      text(b['number'], 'number', 80),
      b['bank'] === undefined ? undefined : text(b['bank'], 'bank', 20),
      callerIdentityId(req),
    );
    const told = await tellConnected(c, workspaceStore);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'paid_at.stated',
      result: 'succeeded',
      target: { kind: 'workspace', id: c.workspace.workspaceId },
      detail: { told },
    });
    return json(201, await mine(c));
  });
  router.post(`${own}/:digest/drop`, async (req) => {
    const c = await may(req, 'manage', 'say where this business is paid');
    await dropOwn(c, req.params['digest'] ?? '');
    const told = await tellConnected(c, workspaceStore);
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'paid_at.dropped',
      result: 'succeeded',
      target: { kind: 'workspace', id: c.workspace.workspaceId },
      detail: { told },
    });
    return json(200, await mine(c));
  });
}
