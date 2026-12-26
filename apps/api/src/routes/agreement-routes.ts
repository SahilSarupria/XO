/**
 * ADR 0109 — the rates agreed with each company, held against every line of the ledgers.
 *
 *   GET  /workspaces/:ws/agreements                          the rates, what is short of them by company, and rates history suggests
 *   POST /workspaces/:ws/agreements/terms                    { terms: [{ party, rate, per?, from, until?, startsWith?, basis? }] }
 *   POST /workspaces/:ws/agreements/terms/:termId/withdraw   { why? }  one recorded by mistake: it stays on record as withdrawn
 *   GET  /workspaces/:ws/agreements/rates-in?sourceId=       every per cent a document states, with the words around it
 *   POST /workspaces/:ws/agreements/ask                      { ledgerId, party, how: "letter" | "told", note?, to? }
 */
import type { Basis, Term } from '@xo/agreements';
import { partyKey } from '@xo/agreements';
import { ErrorCode, XoError } from '@xo/errors';
import {
  allTerms,
  ask,
  heldByLedger,
  MAX_TERMS,
  ratesIn,
  recordTerms,
  suggestions,
  withdrawTerm,
  type KeptTerm,
  type LedgerHeld,
  type Where,
} from '../agreements/service.js';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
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
const text = (v: unknown, name: string, max: number): string => {
  if (typeof v !== 'string' || v.trim() === '' || v.trim().length > max) return bad(`"${name}" is text of up to ${max} characters`);
  return v.trim();
};
const day = (v: unknown, name: string): string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : bad(`"${name}" is a day, YYYY-MM-DD`);

function parseBasis(v: unknown, name: string): Basis {
  if (v === undefined) return { kind: 'said' };
  const b = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  switch (b['kind']) {
    case 'document':
      return { kind: 'document', sourceId: text(b['sourceId'], `${name}.sourceId`, 80), quote: text(b['quote'], `${name}.quote`, 600) };
    case 'history': {
      const [lines, of] = [b['lines'], b['of']];
      if (
        typeof lines !== 'number' ||
        typeof of !== 'number' ||
        !Number.isInteger(lines) ||
        !Number.isInteger(of) ||
        lines < 1 ||
        of < lines
      )
        return bad(`"${name}" says how many lines carried it, of how many`);
      return { kind: 'history', lines, of };
    }
    case 'said':
      return { kind: 'said', ...(b['note'] !== undefined ? { note: text(b['note'], `${name}.note`, 300) } : {}) };
    default:
      return bad(`"${name}" is { kind: "document", sourceId, quote }, { kind: "history", lines, of } or { kind: "said", note? }`);
  }
}
function parseTerm(v: unknown, i: number): Omit<Term, 'termId'> {
  const t = (typeof v === 'object' && v !== null ? v : bad(`"terms[${i}]" is a rate`)) as Record<string, unknown>;
  const n = (k: string) => `terms[${i}].${k}`;
  const per = t['per'] ?? 'percent';
  if (per !== 'percent' && per !== 'each') return bad(`"${n('per')}" is percent or each`);
  const rate = t['rate'];
  if (typeof rate !== 'number' || !(rate > 0) || rate > (per === 'percent' ? 100 : 1e9))
    return bad(`"${n('rate')}" is a number above 0${per === 'percent' ? ' and at most 100' : ''}`);
  const from = day(t['from'], n('from'));
  const until = t['until'] !== undefined ? day(t['until'], n('until')) : undefined;
  if (until !== undefined && until < from) bad(`"${n('until')}" is before the day it starts`);
  return {
    party: text(t['party'], n('party'), 200),
    rate,
    per,
    from,
    ...(until !== undefined ? { until } : {}),
    ...(t['startsWith'] !== undefined ? { startsWith: text(t['startsWith'], n('startsWith'), 60) } : {}),
    basis: parseBasis(t['basis'], n('basis')),
  };
}

/** The lines a company's page shows: the ones that matter, the largest first. */
const SHOWN_LINES = 25;

export function registerAgreementRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const base = '/workspaces/:workspaceId/agreements';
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
  const ledgerView = (h: LedgerHeld) => {
    const contacts = new Map(Object.entries(h.ledger.followUp?.contacts ?? {}).map(([p, to]) => [partyKey(p), to]));
    return {
      ledgerId: h.ledger.ledgerId,
      name: h.ledger.name,
      currency: h.ledger.policy.currency,
      sendingOn: h.ledger.sending?.state === 'on',
      lines: h.holding.held.length,
      checked: h.holding.held.filter((x) => x.finding !== 'cannot_tell').length,
      missing: h.holding.missing,
      tooMuch: h.holding.tooMuch,
      parties: h.holding.parties.map((p) => {
        const k = h.cases.get(partyKey(p.party));
        const draft = k?.drafts.find((d) => d.draftId === k.awaitingApproval[0]);
        return {
          ...p,
          canWrite: (contacts.get(partyKey(p.party)) ?? []).length > 0,
          asked:
            k === undefined
              ? null
              : {
                  caseId: k.caseId,
                  status: k.status,
                  next: k.next,
                  outstanding: k.outstanding,
                  letter: draft === undefined ? null : { draftId: draft.draftId, to: draft.to, subject: draft.subject, body: draft.body },
                },
          held: h.holding.held
            .filter((x) => partyKey(x.party) === partyKey(p.party) && (x.missing > 0 || x.tooMuch > 0))
            .sort((a, b) => b.missing + b.tooMuch - (a.missing + a.tooMuch) || a.reference.localeCompare(b.reference))
            .slice(0, SHOWN_LINES)
            .map(({ party: _p, termId: _t, ...x }) => x),
        };
      }),
    };
  };
  const termView = (names: ReadonlyMap<string, string>) => (t: KeptTerm) => ({
    ...t,
    ...(t.basis.kind === 'document' ? { document: names.get(t.basis.sourceId) ?? 'a document that is no longer here' } : {}),
  });
  const shown = async (c: Where) => {
    const [terms, held, sources] = await Promise.all([
      allTerms(c),
      heldByLedger(c),
      new FsSourceStore(workspaceSourcesStore(c.workspace, dataConfig)).list(),
    ]);
    const names = new Map(sources.ok ? sources.value.map((s) => [s.sourceId, s.originalFilename]) : []);
    return {
      terms: [...terms].sort((a, b) => a.party.localeCompare(b.party) || b.from.localeCompare(a.from)).map(termView(names)),
      ledgers: held.map(ledgerView),
      suggestions: await suggestions(c, held),
    };
  };

  router.get(base, async (req) => json(200, await shown(await may(req, 'read'))));

  router.post(`${base}/terms`, async (req) => {
    const c = await may(req, 'author', 'record what was agreed');
    const terms = (await body(req))['terms'];
    if (!Array.isArray(terms) || terms.length === 0 || terms.length > 500) return bad('"terms" is a list of 1 to 500 rates');
    const added = await recordTerms(c, terms.map(parseTerm), callerIdentityId(req));
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'agreement.recorded',
      result: 'succeeded',
      target: { kind: 'agreement', id: added[0]!.termId },
      detail: { rates: added.length, fromDocuments: added.filter((t) => t.basis.kind === 'document').length },
    });
    return json(201, { added: added.map((t) => t.termId), ...(await shown(c)) });
  });

  router.post(`${base}/terms/:termId/withdraw`, async (req) => {
    const c = await may(req, 'author', 'withdraw a rate');
    const b = await body(req);
    const t = await withdrawTerm(
      c,
      req.params['termId'] ?? '',
      callerIdentityId(req),
      b['why'] !== undefined ? text(b['why'], 'why', 300) : undefined,
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'agreement.withdrawn',
      result: 'succeeded',
      target: { kind: 'agreement', id: t.termId },
    });
    return json(200, await shown(c));
  });

  router.get(`${base}/rates-in`, async (req) => {
    const c = await may(req, 'read');
    return json(200, { rates: await ratesIn(c, text(req.query.get('sourceId'), 'sourceId', 80)) });
  });

  router.post(`${base}/ask`, async (req) => {
    const c = await may(req, 'author', 'ask a company about the rate agreed');
    const b = await body(req);
    const how = b['how'] ?? 'letter';
    if (how !== 'letter' && how !== 'told') return bad('"how" is letter or told');
    const to = b['to'] !== undefined ? text(b['to'], 'to', 200) : undefined;
    if (to !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) bad('"to" is an email address');
    const r = await ask(
      c,
      {
        ledgerId: text(b['ledgerId'], 'ledgerId', 80),
        party: text(b['party'], 'party', 200),
        how,
        ...(b['note'] !== undefined ? { note: text(b['note'], 'note', 300) } : {}),
        ...(to !== undefined ? { to } : {}),
      },
      callerIdentityId(req),
    );
    await recordAudit(req, c.workspace, dataConfig, {
      event: 'agreement.asked',
      result: 'succeeded',
      target: { kind: 'case', id: r.caseId },
      detail: { lines: r.lines, letter: how === 'letter' },
    });
    return json(201, { asked: r, ...(await shown(c)) });
  });
}
export { MAX_TERMS };
