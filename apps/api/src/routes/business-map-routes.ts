/**
 * G-5 — `GET /workspaces/:ws/business-map` and `POST …/business-map/candidates/:candidateId/compose`.
 *
 * The map is computed on each read from the workspace's compiled sources and its active source connections (nothing is stored, so
 * it can never be stale). Composing a candidate goes through the one compose path (`generateDefinition`), exactly as a person's
 * structured goal does; readiness and a preview a person approves still stand between it and any effect.
 */
import { actorFromPrincipal } from '@xo/audit';
import { proposalViews } from '@xo/connect';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditService } from '../audit/audit-service.js';
import { newCorrelationId } from '../audit/audit-service.js';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluateTree } from '@xo/capability-layer';
import { buildBusinessMap, type BusinessMap, type Candidate, type DataInput, type ProcessInput } from '../business-map/business-map.js';
import { readingTree, reviewedReadingFor } from './rule-reading-routes.js';
import { FsCompilationStore } from '../compilations/fs-compilation-store.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { loadPreExecutionContext } from '../pre-execution/context.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { discoveryItems } from '../source-connections/sync.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceCompilationsStore,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { generateDefinition, parseGoal } from './pre-execution-routes.js';
import { planMembers } from '../goals/members.js';
import { workspaceOrganisation } from '../organisation/organisation.js';
import type { OrganisationModel, PlanMember } from '@xo/understanding';

const TEXT_EXTENSIONS = new Set(['.md', '.txt']);

/** What the map does not look at in this instance, said every time. */
const NOT_SCANNED = [
  'mailboxes: XO reads no mail metadata (an email connection here only sends)',
  'calendars, chat and other systems: no reader for them is connected',
];

function guarded(handler: (req: ApiRequest) => Promise<ApiResponse>): (req: ApiRequest) => Promise<ApiResponse> {
  return async (req) => {
    try {
      return await handler(req);
    } catch (cause) {
      return errorToResponse(cause);
    }
  };
}

/**
 * The map, with its processes linked to the organisation model (K16): the lists and kinds of documents their words name, and
 * where a role a step states is among the organisation's people. `members`: the workspace's people, which tell the organisation's
 * own lists from outside parties.
 */
export async function businessMapOf(
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  members?: readonly PlanMember[],
  /** K17: the organisation model the caller already has (so the workspace's sources are not listed again for it). */
  known?: { readonly organisation?: OrganisationModel },
): Promise<BusinessMap> {
  const connections = (await new FsSourceConnectionStore(workspace, dataConfig).list()).filter((c) => c.retiredAt === undefined);
  const data: DataInput[] = [];
  const fromConnections = new Set<string>();
  for (const c of connections) {
    for (const i of c.items) fromConnections.add(i.sourceId);
    data.push({
      connectionId: c.connectionId,
      connectionName: c.displayName,
      items: await discoveryItems({ workspace, dataConfig }, c),
      proposals: proposalViews(c),
    });
  }
  const sources = await new FsSourceStore(workspaceSourcesStore(workspace, dataConfig)).list();
  if (!sources.ok) throw sources.error;
  const compilations = await new FsCompilationStore(workspaceCompilationsStore(workspace, dataConfig)).list();
  if (!compilations.ok) throw compilations.error;
  const latest = new Map<string, (typeof compilations.value)[number]>();
  for (const c of compilations.value) {
    if (c.status !== 'succeeded' || fromConnections.has(c.sourceId)) continue;
    const prev = latest.get(c.sourceId);
    if (prev === undefined || c.createdAt > prev.createdAt) latest.set(c.sourceId, c);
  }
  const processes: ProcessInput[] = [];
  const store = new FsSourceStore(workspaceSourcesStore(workspace, dataConfig));
  for (const s of sources.value) {
    if (fromConnections.has(s.sourceId)) continue;
    const c = latest.get(s.sourceId);
    const compiled = c !== undefined && c.sourceDigestSha256 === s.digestSha256; // a re-uploaded source waits for its next compile
    // G-5b: rules a person finished reviewing for this document
    const reviewed = await reviewedReadingFor(workspace, dataConfig, s.sourceId);
    const tree = reviewed === undefined ? undefined : await readingTree(workspace, dataConfig, reviewed.readingId);
    const rules =
      reviewed !== undefined && tree?.tree !== undefined && !tree.heldApprovals
        ? { readingId: reviewed.readingId, inputs: tree.tree.inputs.map((i) => ({ name: i.name, type: i.type })) }
        : undefined;
    if (!compiled && rules === undefined) continue;
    const ctx = compiled ? await loadPreExecutionContext(workspace, dataConfig, c.compilationId) : undefined;
    const bytes = TEXT_EXTENSIONS.has(s.extension) ? await store.getContent(s.sourceId) : undefined;
    processes.push({
      sourceId: s.sourceId,
      sourceName: s.originalFilename,
      ...(bytes?.ok === true ? { text: Buffer.from(bytes.value).toString('utf8').slice(0, 200_000) } : {}),
      compilationId: compiled ? c.compilationId : '',
      capabilities: (ctx?.inventory.capabilities ?? []) as unknown as ProcessInput['capabilities'],
      ...(rules !== undefined ? { rules } : {}),
    });
  }
  processes.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  const organisation =
    known?.organisation ??
    (await workspaceOrganisation(workspace, dataConfig, members !== undefined ? { members } : {}).then(
      (v) => v.model,
      () => undefined,
    ));
  return buildBusinessMap({
    processes,
    data,
    notScanned: organisation === undefined ? [...NOT_SCANNED, 'the organisation model: it could not be derived just now'] : NOT_SCANNED,
    ...(organisation !== undefined ? { organisation } : {}),
  });
}

const decisionRunsDir = (workspace: WorkspaceRecord, config: WorkspaceDataConfig): string =>
  join(config.dataRootDir, workspace.workspaceId, 'decision-runs');

export interface DecisionRun {
  readonly decisionRunId: string;
  readonly readingId: string;
  readonly table: { readonly connectionId: string; readonly proposalId: string; readonly label: string };
  readonly columns: readonly { readonly input: string; readonly column: string | null }[];
  readonly rows: number;
  readonly byDecision: Readonly<Record<string, number>>;
  /** One per record: what the rules decide, by which rules, or why it was escalated. Nothing is done with them: shadow. */
  readonly decisions: readonly {
    readonly row: number;
    readonly decision: string;
    readonly target: string | null;
    readonly reason: string | null;
    readonly rules: readonly string[];
    readonly missing?: readonly string[];
  }[];
  readonly at: string;
}

const TRUE = new Set(['true', 'yes', 'y', '1']);
const FALSE = new Set(['false', 'no', 'n', '0']);

/** G-5b: decide each record of the candidate's table by its reviewed rules, in shadow. */
async function decisionRun(
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  candidate: Candidate,
  overrides: Readonly<Record<string, unknown>>,
): Promise<DecisionRun> {
  const d = candidate.decisions!;
  const tree = (await readingTree(workspace, dataConfig, d.readingId)).tree!;
  const types = new Map(tree.inputs.map((i) => [i.name, i.type]));
  for (const [k, v] of Object.entries(overrides))
    if (!types.has(k) || (v !== null && typeof v !== 'string'))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'columns maps a fact the rules read to a column header (or null)');
  const connection = (await new FsSourceConnectionStore(workspace, dataConfig).list()).find(
    (c) => c.connectionId === d.table!.connectionId,
  )!;
  const proposal = proposalViews(connection).find((p) => p.proposalId === d.table!.proposalId)!;
  const t = proposal.target as { itemKey?: string; recordSetId?: string; table?: { itemKey: string; recordSetId: string } };
  const itemKey = t.itemKey ?? t.table?.itemKey;
  const recordSetId = t.recordSetId ?? t.table?.recordSetId;
  const item = (await discoveryItems({ workspace, dataConfig }, connection)).find((i) => i.key === itemKey);
  const table = item?.tables?.find((x) => recordSetId === undefined || x.recordSetId === recordSetId) ?? item?.tables?.[0];
  if (table === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the table this candidate decides over can no longer be read');
  if (table.columns.some((c) => c.values.length < table.rows))
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `the table has more rows than a decision run reads (${table.columns[0]?.values.length ?? 0})`,
    );
  const columns = d.columns.map((c) =>
    Object.hasOwn(overrides, c.input) ? { input: c.input, column: (overrides[c.input] as string | null) ?? null } : c,
  );
  const index = new Map(table.columns.map((c, i) => [c.header.toLowerCase(), i] as const));
  for (const c of columns)
    if (c.column !== null && !index.has(c.column.toLowerCase()))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `no column "${c.column.slice(0, 60)}" in ${d.table!.label}`);
  const decisions: DecisionRun['decisions'][number][] = [];
  const byDecision: Record<string, number> = {};
  for (let row = 0; row < table.rows; row++) {
    const facts: Record<string, unknown> = {};
    for (const c of columns) {
      if (c.column === null) continue;
      const raw = (table.columns[index.get(c.column.toLowerCase())!]!.values[row] ?? '').trim();
      if (raw === '') continue;
      const type = types.get(c.input);
      facts[c.input] = type === 'boolean' ? (TRUE.has(raw.toLowerCase()) ? true : FALSE.has(raw.toLowerCase()) ? false : raw) : raw;
    }
    const r = evaluateTree(tree, facts);
    const decision = r.ok ? String(r.output['decision'] ?? 'decided') : 'escalate';
    byDecision[decision] = (byDecision[decision] ?? 0) + 1;
    decisions.push({
      row: row + 2,
      decision,
      target: r.ok ? ((r.output['escalation_target'] as string | null | undefined) ?? null) : null,
      reason: r.ok
        ? ((r.output['reason_code'] as string | null | undefined) ?? null)
        : r.error === 'missing_facts'
          ? 'the record does not give every fact these rules need'
          : r.error === 'invalid_facts'
            ? 'a value is not the kind of value the rules read'
            : `the rules could not decide (${r.error})`,
      rules: r.ok ? r.rules : [],
      ...(!r.ok && r.error === 'missing_facts' ? { missing: r.missing.map((m) => m.name) } : {}),
    });
  }
  const run: DecisionRun = {
    decisionRunId: `drn_${randomBytes(12).toString('hex')}`,
    readingId: d.readingId,
    table: d.table!,
    columns,
    rows: table.rows,
    byDecision,
    decisions,
    at: new Date().toISOString(),
  };
  await mkdir(decisionRunsDir(workspace, dataConfig), { recursive: true });
  await writeFile(join(decisionRunsDir(workspace, dataConfig), `${run.decisionRunId}.json`), JSON.stringify(run), { mode: 0o600 });
  return run;
}

export function registerBusinessMapRoutes(
  router: Router,
  workspaceStore: WorkspaceStore,
  dataConfig: WorkspaceDataConfig,
  audit: AuditService,
): void {
  router.get(
    '/workspaces/:workspaceId/business-map',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig);
      return json(200, await businessMapOf(workspace, dataConfig, await planMembers(workspace, callerIdentityId(req))));
    }),
  );

  router.get(
    '/workspaces/:workspaceId/decision-runs/:decisionRunId',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'read', dataConfig);
      const id = req.params['decisionRunId'] ?? '';
      if (!/^drn_[0-9a-f]{24}$/.test(id)) throw new NotFoundError('decision run');
      try {
        return json(200, JSON.parse(await readFile(join(decisionRunsDir(workspace, dataConfig), `${id}.json`), 'utf8')));
      } catch {
        throw new NotFoundError('decision run');
      }
    }),
  );

  router.post(
    '/workspaces/:workspaceId/business-map/candidates/:candidateId/compose',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'compose a workflow from the business map' });
      const map = await businessMapOf(workspace, dataConfig, await planMembers(workspace, callerIdentityId(req)));
      const candidate = map.candidates.find((c) => c.candidateId === req.params['candidateId']);
      if (candidate === undefined) throw new NotFoundError('business-map candidate');
      if (!candidate.composable)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `not composable yet: ${candidate.blockers.join('; ')}`, {
          context: { candidateId: candidate.candidateId, blockers: candidate.blockers.length },
        });
      const process = map.processes.find((p) => p.processId === candidate.processId)!;
      const actor = requirePrincipal(req);
      if (candidate.kind === 'decisions') {
        const body = await req.json<{ columns?: Record<string, unknown> }>();
        const overrides = body.ok && body.value !== undefined && body.value !== null ? (body.value.columns ?? {}) : {};
        const run = await decisionRun(workspace, dataConfig, candidate, overrides);
        await audit.tryRecord({
          action: 'business-map.decide',
          actor: actorFromPrincipal(actor),
          correlationId: newCorrelationId(),
          target: { kind: 'workspace', id: workspace.workspaceId, workspaceId: workspace.workspaceId },
          type: 'decision-run.completed',
          outcome: 'completed',
          metadata: {
            candidateId: candidate.candidateId,
            decisionRunId: run.decisionRunId,
            rows: run.rows,
            escalated: run.byDecision['escalate'] ?? 0,
          },
        });
        return json(201, { candidate, decisionRun: run });
      }
      const generated = await generateDefinition(
        workspace,
        dataConfig,
        actor,
        process.compilationId,
        parseGoal(candidate.goal, actor.id),
        undefined,
      );
      await audit.tryRecord({
        action: 'business-map.compose',
        actor: actorFromPrincipal(actor),
        correlationId: newCorrelationId(),
        target: { kind: 'workspace', id: workspace.workspaceId, workspaceId: workspace.workspaceId },
        type: 'business-map.composed',
        outcome: generated.definition === null ? 'failed' : 'completed',
        metadata: {
          candidateId: candidate.candidateId,
          compilationId: process.compilationId,
          ...(generated.definition !== null ? { definitionId: generated.definition.definitionId } : {}),
          steps: process.steps.length,
        },
      });
      return json(generated.definition === null ? 200 : 201, { candidate, ...generated });
    }),
  );
}
