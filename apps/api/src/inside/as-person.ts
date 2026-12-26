/** ADR 0123, 0129 — what a person's assistant, or a message from them, may do at this moment, as that person and never more. */
import type { ResidencyPolicy } from '@xo/ai-core';
import type { Host } from '@xo/desk';
import type { KnowledgePort } from '@xo/intelligence';
import { establishAuthenticatedPrincipal, type PermissionManager } from '@xo/permissions';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { ConstructedEngineDeps } from '../routes/constructed-workflow-routes.js';
import { fallbackWorkspaceManager, isWorkspaceAllowed } from '../workspace/authorizer.js';
import { permissionsOf, type WorkspacePermission } from '../workspace/permissions.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { Inside } from './service.js';
import { hostFor } from './tools.js';

export interface PersonDeps {
  readonly engine: ConstructedEngineDeps;
  readonly residency: ResidencyPolicy;
  readonly permissionManager?: PermissionManager;
  readonly knowledge: (w: WorkspaceRecord) => KnowledgePort;
  /** False once an operator switched the person's account off (UW-1). */
  readonly accountIsOn?: (identityId: string) => Promise<boolean>;
}
export interface AsPerson {
  readonly host: Host;
  readonly may: readonly WorkspacePermission[];
  /** Who they are to the systems that ask for themselves. */
  readonly authenticated?: unknown;
}
/** Undefined: they may not even read here. `studio`: Studio's own address, for the pages a person is sent to. */
export async function asPerson(deps: PersonDeps, o: Inside, studio: string, now?: () => Date): Promise<AsPerson | undefined> {
  const may: WorkspacePermission[] = [];
  const principal = {
    kind: o.link.principal?.kind ?? 'human',
    id: o.link.person,
    ...(o.link.principal?.orgId !== undefined ? { orgId: o.link.principal.orgId } : {}),
  };
  for (const p of permissionsOf(o.role))
    if (
      await isWorkspaceAllowed(deps.permissionManager ?? fallbackWorkspaceManager(), {
        principal,
        role: o.role,
        workspaceId: o.c.workspace.workspaceId,
        permission: p,
      } as never)
    )
      may.push(p);
  if (!may.includes('read')) return undefined;
  const established = establishAuthenticatedPrincipal(principal);
  const authenticated = established.ok ? { authenticated: established.value } : {};
  const log = (
    i: Inside,
    e: {
      event: 'constructed_workflow.run_started' | 'team_memory.suggested' | 'side_by_side.compared' | 'finished_document.kept';
      target: { kind: string; id: string };
      detail: Record<string, string | number | boolean>;
    },
  ) =>
    openWorkspaceAuditLog(i.c.workspace, i.c.dataConfig).append({
      ...e,
      actor: { identityId: i.link.person, kind: 'user' },
      result: 'succeeded',
    });
  const host = hostFor(
    { ...o, may, ...authenticated },
    {
      engine: deps.engine,
      residency: deps.residency,
      studio,
      knowledge: (i) => deps.knowledge(i.c.workspace),
      started: async (i, workflowId, runId, state) => {
        await log(i, {
          event: 'constructed_workflow.run_started',
          target: { kind: 'constructed-workflow', id: workflowId },
          detail: { runId, state, assistant: i.link.linkId },
        });
      },
      suggested: async (i, characters) => {
        await log(i, { event: 'team_memory.suggested', target: { kind: 'assistant', id: i.link.linkId }, detail: { characters } });
      },
      handedOver: async (i, docId, figures, known) => {
        await log(i, {
          event: 'finished_document.kept',
          target: { kind: 'finished-document', id: docId },
          detail: { figures, known, waiting: true, assistant: i.link.linkId },
        });
      },
      compared: async (i, sideId, workflowId, t) => {
        await log(i, {
          event: 'side_by_side.compared',
          target: { kind: 'side-by-side', id: sideId },
          detail: {
            workflowId,
            rows: t.found.rows.both,
            cells: t.found.cells.compared,
            differences: t.differences.length,
            assistant: i.link.linkId,
          },
        });
      },
    },
    ...(now !== undefined ? [now] : []),
  );
  return { host, may, ...authenticated };
}
