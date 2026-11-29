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
import { buildBusinessMap, type BusinessMap, type DataInput, type ProcessInput } from '../business-map/business-map.js';
import { FsCompilationStore } from '../compilations/fs-compilation-store.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { loadPreExecutionContext } from '../pre-execution/context.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { discoveryItems } from '../source-connections/sync.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import {
  requireOwnedWorkspace,
  requirePermission,
  requirePrincipal,
  workspaceCompilationsStore,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { generateDefinition, parseGoal } from './pre-execution-routes.js';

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

export async function businessMapOf(workspace: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<BusinessMap> {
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
    const c = latest.get(s.sourceId);
    if (c === undefined || c.sourceDigestSha256 !== s.digestSha256) continue; // a re-uploaded source waits for its next compile
    const ctx = await loadPreExecutionContext(workspace, dataConfig, c.compilationId);
    const bytes = TEXT_EXTENSIONS.has(s.extension) ? await store.getContent(s.sourceId) : undefined;
    processes.push({
      sourceId: s.sourceId,
      sourceName: s.originalFilename,
      ...(bytes?.ok === true ? { text: Buffer.from(bytes.value).toString('utf8').slice(0, 200_000) } : {}),
      compilationId: c.compilationId,
      capabilities: ctx.inventory.capabilities as unknown as ProcessInput['capabilities'],
    });
  }
  processes.sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  return buildBusinessMap({ processes, data, notScanned: NOT_SCANNED });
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
      return json(200, await businessMapOf(workspace, dataConfig));
    }),
  );

  router.post(
    '/workspaces/:workspaceId/business-map/candidates/:candidateId/compose',
    guarded(async (req) => {
      const workspace = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, workspace, 'author', dataConfig, { action: 'compose a workflow from the business map' });
      const map = await businessMapOf(workspace, dataConfig);
      const candidate = map.candidates.find((c) => c.candidateId === req.params['candidateId']);
      if (candidate === undefined) throw new NotFoundError('business-map candidate');
      if (!candidate.composable)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, `not composable yet: ${candidate.blockers.join('; ')}`, {
          context: { candidateId: candidate.candidateId, blockers: candidate.blockers.length },
        });
      const process = map.processes.find((p) => p.processId === candidate.processId)!;
      const actor = requirePrincipal(req);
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
