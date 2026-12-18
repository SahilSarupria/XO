/**
 * K9 — a waiting approval reaches the person its rule means. The rule's words ("the team lead", "their manager", "the head of
 * Finance", "the director") are read against the workspace's directory for the request's team or requester
 * (`people/directory.ts`), and the approval is assigned to that person (V2 assignment: they are told, and only they or an admin
 * decide it). Someone away now is passed over to their own manager.
 *
 * The person must be a member of the workspace whose role may approve; the directory is matched to members by the address their
 * sign-in verified, or by the organization's SCIM provisioning. When no one can be named, the approval waits for any reviewer as
 * before, and why is kept (`…routing.json`) for the task list to show. An approval already assigned (by a person, an escalation, or
 * an earlier pass) is never changed here.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ApprovalRequest } from '@xo/workflow-runtime';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { scimStoreFor } from '../organizations/scim-store.js';
import { directoryFor } from '../people/directory-connection.js';
import { routeApprover, type DirectoryPerson } from '../people/directory.js';
import { peopleStoreFor } from '../people/people-store.js';
import { roleAllows } from '../workspace/permissions.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleOf, type WorkspaceRecord } from '../workspace/workspace.js';
import { assign, assignmentOf } from './approval-policy.js';

export interface RoutingNote {
  readonly at: string;
  /** Who the rule meant, when the directory could tell. */
  readonly person?: { readonly name?: string; readonly email: string; readonly how: string; readonly passedOver: number };
  readonly unresolved?: string;
}

const noteFile = (dc: WorkspaceDataConfig, w: WorkspaceRecord, workflowId: string, runId: string, approvalId: string) =>
  join(
    dc.dataRootDir,
    w.workspaceId,
    'constructed-approvals',
    workflowId.replace(/[^A-Za-z0-9_-]/g, '_'),
    `${`${runId}__${approvalId}`.replace(/[^A-Za-z0-9_-]/g, '_')}.routing.json`,
  );

export async function routingNoteOf(
  dc: WorkspaceDataConfig,
  w: WorkspaceRecord,
  workflowId: string,
  runId: string,
  approvalId: string,
): Promise<RoutingNote | undefined> {
  try {
    return JSON.parse(await readFile(noteFile(dc, w, workflowId, runId, approvalId), 'utf8')) as RoutingNote;
  } catch {
    return undefined;
  }
}

/** The workspace members who may approve, by the address their sign-in verified or their SCIM provisioning. */
async function approversByAddress(dc: WorkspaceDataConfig, w: WorkspaceRecord): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const people = peopleStoreFor(dc.dataRootDir);
  const ids = [w.identityId, ...(w.members ?? []).map((m) => m.identityId)];
  const may = new Set(
    ids.filter((id) => {
      const r = roleOf(w, id);
      return r !== undefined && roleAllows(r, 'review');
    }),
  );
  for (const id of may) {
    const email = (await people.get(id)).email;
    if (email !== undefined) out.set(email.toLowerCase(), id);
  }
  if (w.orgId !== undefined) {
    const store = scimStoreFor(dc.dataRootDir, w.orgId);
    if (await store.enabled())
      for (const u of await store.listUsers())
        if (u.active && u.identityId !== undefined && may.has(u.identityId))
          for (const a of [u.userName, ...(u.emails ?? []).map((e) => e.value)])
            if (a.includes('@') && !out.has(a.toLowerCase())) out.set(a.toLowerCase(), u.identityId);
  }
  return out;
}

const label = (p: DirectoryPerson): string => p.name ?? p.email;

/**
 * Routes the waiting approvals of one constructed workflow by the directory. Returns how many were assigned. Never throws for a
 * single approval: a problem with one is kept as its note.
 */
export async function routeApprovalsByDirectory(
  dc: WorkspaceDataConfig,
  w: WorkspaceRecord,
  workflowId: string,
  pending: readonly ApprovalRequest[],
  now: Date = new Date(),
): Promise<number> {
  const waiting = pending.filter((a) => typeof a.case['approver'] === 'string' && a.case['approver'] !== 'no approval needed');
  if (waiting.length === 0) return 0;
  const dir = await directoryFor(dc, w, now);
  if (dir === undefined) return 0;
  let members: Map<string, string> | undefined;
  let assigned = 0;
  for (const a of waiting) {
    if ((await assignmentOf(w, dc, workflowId, a.runId, a.approvalId)) !== undefined) continue;
    const text = (k: string): string | undefined =>
      typeof a.case[k] === 'string' && (a.case[k] as string).trim() !== '' ? (a.case[k] as string) : undefined;
    const team = text('team');
    const requester = text('requester');
    const route = routeApprover(
      dir,
      a.case['approver'] as string,
      { ...(team !== undefined ? { team } : {}), ...(requester !== undefined ? { requester } : {}) },
      now,
    );
    let note: RoutingNote;
    if ('unresolved' in route) note = { at: now.toISOString(), unresolved: route.unresolved };
    else {
      members ??= await approversByAddress(dc, w);
      const to = members.get(route.person.email);
      const person = {
        ...(route.person.name !== undefined ? { name: route.person.name } : {}),
        email: route.person.email,
        how: route.how,
        passedOver: route.passedOver.length,
      };
      if (to === undefined)
        note = {
          at: now.toISOString(),
          person,
          unresolved: `${label(route.person)} is not a member of this workspace who may approve`,
        };
      else {
        await assign(w, dc, workflowId, a.runId, a.approvalId, { to, by: 'directory', at: now.toISOString(), why: 'directory' });
        await openWorkspaceAuditLog(w, dc).append({
          event: 'approval.delegated',
          actor: { identityId: 'directory', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'run', id: a.runId },
          detail: { to, approvalId: a.approvalId, workflowId, by: 'directory', how: route.how, passedOver: route.passedOver.length },
        });
        note = { at: now.toISOString(), person };
        assigned++;
      }
    }
    const path = noteFile(dc, w, workflowId, a.runId, a.approvalId);
    await mkdir(join(path, '..'), { recursive: true });
    await writeFile(path, JSON.stringify(note));
  }
  return assigned;
}
