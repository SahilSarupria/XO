import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { actorFromPrincipal } from '@xo/audit';
import { evaluateTree, type DecisionTree } from '@xo/capability-layer';
import { tabularFromCsv } from '@xo/compiler';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { newCorrelationId } from '../audit/audit-service.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import { MATCH_FACTS, matchRows, type ExpectedRow, type MatchFact, type ReceivedRow } from '../matching/reference-matching.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { readingTree } from './rule-reading-routes.js';

/**
 * G-8 (D-C10) — a matching run in shadow mode: what arrived (a received table) is matched against what was expected (an expected
 * table) by the reference it quotes, and the decision tree a person approved from the desk's own manual (a rule reading with no
 * open sentence) decides each row. The matcher supplies facts with their evidence; the tree decides; nothing is settled, sent or
 * written anywhere but the run's record. Every row that is not settled is an exception for a person. With labels (a table written
 * by someone who has not seen the output), the run is scored: a false match, a row settled against the wrong expected row or one
 * that should not settle, must be 0.
 *
 * Stored under `<data>/<ws>/matching-runs/<id>.json`. The audit trail records ids and counts only.
 */

const MAX_ROWS = 20_000;
const SETTLES = 'approve';
/** The most runs one list returns, newest first. */
const LIST_LIMIT = 100;

interface TableSpec {
  readonly sourceId: string;
  readonly columns: Readonly<Record<string, string>>;
}

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

const bad = (message: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, message);
};

function tableSpec(v: unknown, where: string, roles: readonly string[]): TableSpec {
  if (typeof v !== 'object' || v === null) return bad(`${where} must be { sourceId, columns }`);
  const o = v as Record<string, unknown>;
  if (typeof o['sourceId'] !== 'string') return bad(`${where}.sourceId is required`);
  const cols = o['columns'];
  if (typeof cols !== 'object' || cols === null) return bad(`${where}.columns is required`);
  const columns: Record<string, string> = {};
  for (const r of roles) {
    const c = (cols as Record<string, unknown>)[r];
    if (typeof c !== 'string' || c.trim() === '') return bad(`${where}.columns.${r} names the column holding the ${r}`);
    columns[r] = c;
  }
  return { sourceId: o['sourceId'], columns };
}

/** The rows of a CSV source as records keyed by header, with each role's column found (case-insensitive). */
async function readTable(
  workspace: WorkspaceRecord,
  config: WorkspaceDataConfig,
  spec: TableSpec,
  where: string,
): Promise<Record<string, string>[]> {
  const store = new FsSourceStore(workspaceSourcesStore(workspace, config));
  const rec = await store.get(spec.sourceId);
  if (!rec.ok) throw rec.error;
  if (rec.value.extension.toLowerCase().replace(/^\./, '') !== 'csv') bad(`${where} must be a CSV source`);
  const bytes = await store.getContent(spec.sourceId);
  if (!bytes.ok) throw bytes.error;
  const t = tabularFromCsv(new TextDecoder().decode(bytes.value));
  if (!t.ok) bad(`${where} could not be read as CSV: ${t.error.message}`);
  const grid = t.ok ? t.value.sheets[0]! : undefined;
  // a row's cells carry their column; empty cells may be absent
  const rows = (grid?.rows ?? []).map((r) => {
    const a: string[] = [];
    for (const c of r.cells) a[c.column - 1] = c.raw;
    return a;
  });
  if (rows.length < 1) bad(`${where} has no header row`);
  const header = rows[0]!.map((h) => String(h ?? '').trim());
  const index: Record<string, number> = {};
  for (const [role, col] of Object.entries(spec.columns)) {
    const i = header.findIndex((h) => h.toLowerCase() === col.toLowerCase());
    if (i < 0) bad(`${where}: no column "${col}" (for ${role})`);
    index[role] = i;
  }
  if (rows.length - 1 > MAX_ROWS) bad(`${where} has more than ${MAX_ROWS} rows`);
  return rows.slice(1).map((r) => Object.fromEntries(Object.entries(index).map(([role, i]) => [role, String(r[i] ?? '').trim()])));
}

const num = (s: string, where: string): number => {
  const n = Number(s.replace(/[,\s]/g, ''));
  if (!Number.isFinite(n)) bad(`${where}: "${s.slice(0, 40)}" is not a number`);
  return n;
};
const isoDate = (s: string, where: string): string => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) bad(`${where}: "${s.slice(0, 40)}" is not a yyyy-mm-dd date`);
  return s;
};

export function registerMatchingRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  audit: AuditService,
): void {
  router.post(
    '/workspaces/:workspaceId/matching-runs',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'run a shadow matching run' });
      const body = await req.json<Record<string, unknown>>();
      if (!body.ok) throw body.error;
      const b = body.value ?? {};
      const expectedSpec = tableSpec(b['expected'], 'expected', ['id', 'reference', 'party', 'amount', 'dueDate']);
      const receivedSpec = tableSpec(b['received'], 'received', ['id', 'date', 'amount', 'text']);
      const labelsSpec = b['labels'] !== undefined ? tableSpec(b['labels'], 'labels', ['receivedId', 'expectedId', 'outcome']) : undefined;
      const readingId = typeof b['readingId'] === 'string' ? b['readingId'] : bad('readingId names the rule reading whose tree decides');
      const inputs = b['inputs'];
      if (typeof inputs !== 'object' || inputs === null) bad('inputs maps each tree input to one of: ' + MATCH_FACTS.join(', '));
      const aliases = parseAliases(b['aliases']);

      const reading = await readingTree(workspace, dataConfig, readingId);
      if (reading.tree === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the rule reading has no decision tree');
      if (reading.heldApprovals)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the rule reading still has ${reading.open} open sentence(s); a person must decide them before its tree may settle anything`,
        );
      const tree = reading.tree;
      const mapping = inputMapping(tree, inputs as Record<string, unknown>);

      const expected: ExpectedRow[] = (await readTable(workspace, dataConfig, expectedSpec, 'expected')).map((r, i) => ({
        id: r['id']!,
        reference: r['reference']!,
        party: r['party']!,
        amount: num(r['amount']!, `expected row ${i + 1}`),
        dueDate: isoDate(r['dueDate']!, `expected row ${i + 1}`),
      }));
      const received: ReceivedRow[] = (await readTable(workspace, dataConfig, receivedSpec, 'received')).map((r, i) => ({
        id: r['id']!,
        date: isoDate(r['date']!, `received row ${i + 1}`),
        amount: num(r['amount']!, `received row ${i + 1}`),
        text: r['text']!,
      }));

      const decisions: {
        receivedId: string;
        expectedId: string | null;
        decision: string;
        target: string | null;
        reason: string | null;
        settled: boolean;
        evidence: string;
        /** kept in the run's own record (never in the audit trail) so a person can resolve the row and draft a return */
        date: string;
        amount: number;
        reference: string | null;
        party: string | null;
      }[] = [];
      const byId = new Map(received.map((r) => [r.id, r]));
      const expectedById = new Map(expected.map((e) => [e.id, e]));
      const gen = matchRows(received, expected, aliases);
      let step = gen.next();
      while (step.done !== true) {
        const m = step.value;
        const facts = Object.fromEntries(Object.entries(mapping).map(([input, fact]) => [input, m.facts[fact]]));
        const r = evaluateTree(tree, facts);
        // a tree that cannot decide escalates; only an approving outcome with one candidate settles (in shadow, on paper)
        const decision = r.ok ? String(r.output['decision']) : 'escalate';
        const settled = decision === SETTLES && m.candidate !== undefined;
        decisions.push({
          receivedId: m.receivedId,
          expectedId: m.candidate ?? null,
          decision,
          target: r.ok ? ((r.output['escalation_target'] as string | null | undefined) ?? null) : null,
          reason: r.ok ? ((r.output['reason_code'] as string | null | undefined) ?? null) : `tree: ${r.error}`,
          settled,
          evidence: m.evidence,
          date: byId.get(m.receivedId)?.date ?? '',
          amount: byId.get(m.receivedId)?.amount ?? 0,
          reference: m.candidate !== undefined ? (expectedById.get(m.candidate)?.reference ?? null) : null,
          party: m.candidate !== undefined ? (expectedById.get(m.candidate)?.party ?? null) : null,
        });
        step = gen.next({ settled });
      }

      let score: { falseMatches: number; missedMatches: number; settledRight: number; labelled: number; unlabelled: number } | undefined;
      if (labelsSpec !== undefined) {
        const labels = new Map(
          (await readTable(workspace, dataConfig, labelsSpec, 'labels')).map((l) => [
            l['receivedId']!,
            { expectedId: l['expectedId']!, outcome: l['outcome']! },
          ]),
        );
        let falseMatches = 0;
        let missed = 0;
        let right = 0;
        let unlabelled = 0;
        for (const d of decisions) {
          const l = labels.get(d.receivedId);
          if (l === undefined) {
            unlabelled++;
            continue;
          }
          const shouldSettle = l.outcome === 'match';
          if (d.settled && (!shouldSettle || l.expectedId !== d.expectedId)) falseMatches++;
          else if (d.settled) right++;
          else if (shouldSettle) missed++;
        }
        score = { falseMatches, missedMatches: missed, settledRight: right, labelled: decisions.length - unlabelled, unlabelled };
      }

      const runId = `mr_${randomBytes(8).toString('hex')}`;
      const summary = {
        rows: decisions.length,
        settled: decisions.filter((d) => d.settled).length,
        exceptions: decisions.filter((d) => !d.settled).length,
        byDecision: Object.fromEntries(
          [...new Set(decisions.map((d) => d.decision))].map((k) => [k, decisions.filter((d) => d.decision === k).length]),
        ),
      };
      const run = {
        v: 1,
        runId,
        mode: 'shadow',
        readingId,
        createdAt: new Date().toISOString(),
        createdBy: requirePrincipal(req).id,
        summary,
        ...(score !== undefined ? { score } : {}),
        decisions,
        expectedIds: expected.map((e) => e.id),
        resolutions: {},
      };
      const dir = join(dataConfig.dataRootDir, workspace.workspaceId, 'matching-runs');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const tmp = join(dir, `.${runId}.${randomBytes(6).toString('hex')}.tmp`);
      await writeFile(tmp, JSON.stringify(run), { mode: 0o600 });
      await rename(tmp, join(dir, `${runId}.json`));
      await audit.tryRecord({
        action: 'matching-run',
        actor: actorFromPrincipal(requirePrincipal(req)),
        correlationId: newCorrelationId(),
        target: { kind: 'workspace', id: workspace.workspaceId, workspaceId: workspace.workspaceId },
        type: 'matching-run.completed',
        outcome: 'completed',
        metadata: {
          runId,
          readingId,
          rows: summary.rows,
          settled: summary.settled,
          exceptions: summary.exceptions,
          ...(score !== undefined ? { falseMatches: score.falseMatches, missedMatches: score.missedMatches } : {}),
        },
      });
      return json(201, { run: { ...run, openExceptions: summary.exceptions } });
    }),
  );

  // The workspace's shadow runs, newest first, each with its summary and how many exceptions are still open (the Inbox counts them).
  router.get(
    '/workspaces/:workspaceId/matching-runs',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig, { action: 'see matching runs' });
      let names: string[];
      try {
        names = (await readdir(runDir(dataConfig, workspace.workspaceId))).filter((n) => /^mr_[a-f0-9]{16}\.json$/.test(n));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        names = [];
      }
      const runs = (await Promise.all(names.map((n) => loadRun(dataConfig, workspace.workspaceId, n.replace(/\.json$/, '')))))
        .sort((a, b) => String(b['createdAt']).localeCompare(String(a['createdAt'])))
        .slice(0, LIST_LIMIT)
        .map((r) => ({
          runId: r.runId,
          mode: r['mode'],
          readingId: r['readingId'],
          createdAt: r['createdAt'],
          createdBy: r['createdBy'],
          summary: r['summary'],
          ...(r['score'] !== undefined ? { score: r['score'] } : {}),
          openExceptions: openExceptions(r),
        }));
      return json(200, { runs });
    }),
  );

  router.get(
    '/workspaces/:workspaceId/matching-runs/:runId',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig, { action: 'see a matching run' });
      const run = await loadRun(dataConfig, workspace.workspaceId, req.params['runId'] ?? '');
      return json(200, { run: { ...run, openExceptions: openExceptions(run) } });
    }),
  );

  /**
   * G-8b: a person resolves one exception. `settle` against an expected row (the candidate, or another one of the run's expected
   * rows the person names), `return` it to the sender, or `leave` it open with a note. Recorded with who decided; in shadow mode
   * nothing is settled or sent anywhere else.
   */
  router.post(
    '/workspaces/:workspaceId/matching-runs/:runId/exceptions/:receivedId/resolution',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'resolve a matching exception' });
      const run = await loadRun(dataConfig, workspace.workspaceId, req.params['runId'] ?? '');
      const receivedId = req.params['receivedId'] ?? '';
      const d = run.decisions.find((x) => x.receivedId === receivedId);
      if (d === undefined) throw new NotFoundError('received row');
      if (d.settled) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the tree settled this row; it is not an exception');
      const body = await req.json<Record<string, unknown>>();
      if (!body.ok) throw body.error;
      const action = body.value?.['action'];
      if (action !== 'settle' && action !== 'return' && action !== 'leave') bad('action must be settle, return or leave');
      const expectedId =
        typeof body.value?.['expectedId'] === 'string' ? (body.value['expectedId'] as string) : (d.expectedId ?? undefined);
      if (action === 'settle' && (expectedId === undefined || !run.expectedIds.includes(expectedId)))
        bad('settle needs expectedId: one of the run’s expected rows');
      const note = typeof body.value?.['note'] === 'string' ? (body.value['note'] as string).slice(0, 500) : undefined;
      const resolution = {
        action: action as 'settle' | 'return' | 'leave',
        ...(action === 'settle' ? { expectedId: expectedId! } : {}),
        ...(note !== undefined ? { note } : {}),
        by: requirePrincipal(req).id,
        at: new Date().toISOString(),
      };
      const next = { ...run, resolutions: { ...run.resolutions, [receivedId]: resolution } };
      await saveRun(dataConfig, workspace.workspaceId, next);
      await audit.tryRecord({
        action: 'matching-run',
        actor: actorFromPrincipal(requirePrincipal(req)),
        correlationId: newCorrelationId(),
        target: { kind: 'workspace', id: workspace.workspaceId, workspaceId: workspace.workspaceId },
        type: 'matching-run.resolved',
        outcome: 'completed',
        metadata: { runId: run.runId, action: resolution.action, open: openExceptions(next) },
      });
      return json(200, { resolution, openExceptions: openExceptions(next) });
    }),
  );

  /**
   * G-8b: a draft of the message returning a row to its sender, for a person to read, edit and send themselves. Built from the
   * run's own record by a fixed template (no model); nothing is sent. Sending through XO, with payload approval, is not built.
   */
  router.post(
    '/workspaces/:workspaceId/matching-runs/:runId/exceptions/:receivedId/return-draft',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'draft a return' });
      const run = await loadRun(dataConfig, workspace.workspaceId, req.params['runId'] ?? '');
      const d = run.decisions.find((x) => x.receivedId === (req.params['receivedId'] ?? ''));
      if (d === undefined) throw new NotFoundError('received row');
      if (d.settled) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the tree settled this row; there is nothing to return');
      const amount = d.amount.toFixed(2);
      const ref = d.reference !== null ? ` quoting reference ${d.reference}` : '';
      const why =
        d.decision === 'deny'
          ? 'it repeats a payment we have already applied'
          : 'we could not apply it to an amount we were expecting from you';
      return json(200, {
        draft: {
          to: d.party,
          subject: `Your payment of ${amount} received on ${d.date}`,
          body: `We received a payment of ${amount} on ${d.date}${ref}. We are returning it because ${why}. If you meant it for something else, please reply with the reference it should be applied to.`,
          sent: false,
        },
      });
    }),
  );
}

interface StoredRun {
  readonly runId: string;
  readonly decisions: readonly {
    receivedId: string;
    expectedId: string | null;
    decision: string;
    settled: boolean;
    date: string;
    amount: number;
    reference: string | null;
    party: string | null;
  }[];
  readonly expectedIds: readonly string[];
  readonly resolutions: Readonly<Record<string, { readonly action: string }>>;
}

const RUN_ID = /^mr_[a-f0-9]{16}$/;
const runDir = (config: WorkspaceDataConfig, workspaceId: string): string => join(config.dataRootDir, workspaceId, 'matching-runs');

async function loadRun(config: WorkspaceDataConfig, workspaceId: string, runId: string): Promise<StoredRun & Record<string, unknown>> {
  if (!RUN_ID.test(runId)) throw new NotFoundError('matching run');
  try {
    const r = JSON.parse(await readFile(join(runDir(config, workspaceId), `${runId}.json`), 'utf8')) as StoredRun & Record<string, unknown>;
    return { ...r, expectedIds: r.expectedIds ?? [], resolutions: r.resolutions ?? {} };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundError('matching run');
    throw e;
  }
}

async function saveRun(config: WorkspaceDataConfig, workspaceId: string, run: StoredRun): Promise<void> {
  const dir = runDir(config, workspaceId);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const tmp = join(dir, `.${run.runId}.${randomBytes(6).toString('hex')}.tmp`);
  await writeFile(tmp, JSON.stringify(run), { mode: 0o600 });
  await rename(tmp, join(dir, `${run.runId}.json`));
}

/** Rows the tree did not settle and no person has resolved (a `leave` keeps a row open). */
export function openExceptions(run: StoredRun): number {
  return run.decisions.filter((d) => !d.settled && (run.resolutions[d.receivedId]?.action ?? 'leave') === 'leave').length;
}

/** G-8b: open matching exceptions across a workspace's runs (for the Inbox's count). */
export async function openMatchingExceptions(config: WorkspaceDataConfig, workspaceId: string): Promise<number> {
  let names: string[];
  try {
    names = (await readdir(runDir(config, workspaceId))).filter((n) => /^mr_[a-f0-9]{16}\.json$/.test(n));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return 0;
    throw e;
  }
  let n = 0;
  for (const f of names) n += openExceptions(await loadRun(config, workspaceId, f.replace(/\.json$/, '')));
  return n;
}

/** Every tree input must be mapped to one of the matcher's facts: an unmapped input refuses the run (no heuristic binding). */
function inputMapping(tree: DecisionTree, inputs: Record<string, unknown>): Record<string, MatchFact> {
  const out: Record<string, MatchFact> = {};
  const missing: string[] = [];
  for (const i of tree.inputs) {
    const f = inputs[i.name];
    if (typeof f !== 'string' || !(MATCH_FACTS as readonly string[]).includes(f)) missing.push(i.name);
    else out[i.name] = f as MatchFact;
  }
  if (missing.length > 0)
    throw new XoError(
      ErrorCode.INVALID_ARGUMENT,
      `map every tree input to a matcher fact (${MATCH_FACTS.join(', ')}); not mapped: ${missing.join(', ')}`,
    );
  return out;
}

function parseAliases(v: unknown): Record<string, readonly string[]> {
  if (v === undefined) return {};
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return bad('aliases maps a party to the other names it goes by');
  const out: Record<string, string[]> = {};
  for (const [k, a] of Object.entries(v as Record<string, unknown>)) {
    if (!Array.isArray(a) || !a.every((x) => typeof x === 'string')) bad(`aliases.${k.slice(0, 40)} must be a list of names`);
    out[k] = (a as string[]).slice(0, 20);
  }
  return out;
}
