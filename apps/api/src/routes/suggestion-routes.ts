/**
 * Phase 2.3 (ADR 0073) — improvement suggestions for a ledger's work.
 *
 *   GET  /workspaces/:ws/ledgers/:id/suggestions?from=&asOf=        what the work suggests, with evidence and an estimated saving;
 *                                                                   adopted ones measured again since adoption (read role)
 *   POST /workspaces/:ws/ledgers/:id/suggestions/:sid/decision      adopt, dismiss or reopen one (author role)
 *
 * Suggestions come only from the generic patterns in `@xo/improvements`, fired by the facts of the work. Audit carries ids only.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_ASSUMPTIONS, findSuggestions, remeasure, type Assumptions, type Suggestion } from '@xo/improvements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordAudit } from '../audit/record.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { activityFacts } from '../ledgers/activity.js';
import type { LedgerDefinition } from '../ledgers/store.js';
import { callerIdentityId, requireOwnedWorkspace, requirePermission, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { ledgerStore } from './ledger-routes.js';

interface Decision {
  readonly status: 'adopted' | 'dismissed';
  readonly at: string;
  readonly by: string;
  /** The suggestion as it was when adopted: what was measured then. */
  readonly suggestion: Suggestion;
}

const today = (): string => new Date().toISOString().slice(0, 10);
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
/** A saving is measured again only over a period long enough to show it. */
const REMEASURE_AFTER_DAYS = 28;

function assumptionsOf(d: LedgerDefinition): Assumptions {
  return {
    ...DEFAULT_ASSUMPTIONS,
    ...(d.effort !== undefined ? { minutesPerMatch: d.effort.minutesPerMatch, minutesPerChaser: d.effort.minutesPerChaser } : {}),
    ...(d.effort?.minutesPerManualDocument !== undefined ? { minutesPerManualDocument: d.effort.minutesPerManualDocument } : {}),
  };
}

export async function suggestionsFor(
  ctx: { readonly workspace: WorkspaceRecord; readonly dataConfig: WorkspaceDataConfig },
  d: LedgerDefinition,
  from: string,
  asOf: string,
) {
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  const decisions = await readDecisions(ctx, d.ledgerId);
  const a = assumptionsOf(d);
  const found = findSuggestions(await activityFacts(ctx, store, d, from, asOf), a);
  type Listed = Suggestion & {
    status: 'proposed' | 'adopted' | 'dismissed';
    decidedAt?: string;
    before?: Suggestion['measure'];
    after?: { from: string; to: string; value?: number; pending?: string };
  };
  const out: Listed[] = [];
  for (const s of found) {
    const dec = decisions[s.id];
    out.push({ ...s, status: dec?.status ?? 'proposed', ...(dec !== undefined ? { decidedAt: dec.at } : {}) });
  }
  // adopted suggestions stay listed, measured again since adoption, even when the pattern no longer fires
  for (const [id, dec] of Object.entries(decisions)) {
    if (dec.status !== 'adopted') continue;
    const since = dec.at.slice(0, 10);
    const days = (Date.parse(asOf) - Date.parse(since)) / 86_400_000;
    const after =
      days >= REMEASURE_AFTER_DAYS
        ? { from: since, to: asOf, value: remeasure({ id }, await activityFacts(ctx, store, d, since, asOf), a) }
        : {
            from: since,
            to: asOf,
            pending: `measured again from ${new Date(Date.parse(since) + REMEASURE_AFTER_DAYS * 86_400_000).toISOString().slice(0, 10)}`,
          };
    const i = out.findIndex((x) => x.id === id);
    const entry: Listed = {
      ...(i >= 0 ? out[i]! : { ...dec.suggestion, status: 'adopted' as const, decidedAt: dec.at }),
      before: dec.suggestion.measure,
      after,
    };
    if (i >= 0) out[i] = entry;
    else out.push(entry);
  }
  return out;
}

async function readDecisions(
  ctx: { workspace: WorkspaceRecord; dataConfig: WorkspaceDataConfig },
  ledgerId: string,
): Promise<Record<string, Decision>> {
  try {
    return JSON.parse(
      await readFile(join(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId, 'ledgers', ledgerId, 'suggestions.json'), 'utf8'),
    ) as Record<string, Decision>;
  } catch {
    return {};
  }
}

export function registerSuggestionRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const BASE = '/workspaces/:workspaceId/ledgers/:ledgerId/suggestions';
  const load = async (req: ApiRequest, need: 'read' | 'author') => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, need, dataConfig, {
      action: need === 'read' ? 'see improvement suggestions' : 'decide on a suggestion',
    });
    const d = await ledgerStore(w, dataConfig).get(req.params['ledgerId'] ?? '');
    if (d === undefined) throw new NotFoundError('no such ledger');
    return { w, d };
  };
  const dateParam = (req: ApiRequest, name: string, fallback: string): string => {
    const v = req.query.get(name);
    if (v === null) return fallback;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) bad(`"${name}" is a date (YYYY-MM-DD)`);
    return v as string;
  };

  router.get(BASE, async (req) => {
    const { w, d } = await load(req, 'read');
    const asOf = dateParam(req, 'asOf', today());
    const from = dateParam(req, 'from', new Date(Date.parse(asOf) - 90 * 86_400_000).toISOString().slice(0, 10));
    return json(200, {
      from,
      asOf,
      assumptions: assumptionsOf(d),
      suggestions: await suggestionsFor({ workspace: w, dataConfig }, d, from, asOf),
    });
  });

  router.post(`${BASE}/:suggestionId/decision`, async (req) => {
    const { w, d } = await load(req, 'author');
    const b = await req.json<Record<string, unknown>>();
    if (!b.ok) throw b.error;
    const decision = (b.value as Record<string, unknown> | null)?.['decision'];
    if (decision !== 'adopt' && decision !== 'dismiss' && decision !== 'reopen') bad('"decision" is adopt, dismiss or reopen');
    const id = req.params['suggestionId'] ?? '';
    const asOf = today();
    const current = await suggestionsFor(
      { workspace: w, dataConfig },
      d,
      new Date(Date.parse(asOf) - 90 * 86_400_000).toISOString().slice(0, 10),
      asOf,
    );
    const s = current.find((x) => x.id === id);
    if (s === undefined) throw new NotFoundError('no such suggestion');
    const decisions = await readDecisions({ workspace: w, dataConfig }, d.ledgerId);
    if (decision === 'reopen') delete decisions[id];
    else {
      const { status: _s, ...plain } = s as Suggestion & { status: string };
      decisions[id] = {
        status: decision === 'adopt' ? 'adopted' : 'dismissed',
        at: new Date().toISOString(),
        by: callerIdentityId(req),
        suggestion: plain as Suggestion,
      };
    }
    await writeFile(join(dataConfig.dataRootDir, w.workspaceId, 'ledgers', d.ledgerId, 'suggestions.json'), JSON.stringify(decisions));
    await recordAudit(req, w, dataConfig, {
      event: 'ledger.suggestion_decided',
      result: 'succeeded',
      target: { kind: 'ledger', id: d.ledgerId },
      detail: { suggestionId: id, kind: s.kind, decision: decision as string },
    });
    return json(200, { suggestionId: id, decision });
  });
}
