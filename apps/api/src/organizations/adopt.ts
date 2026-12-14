/**
 * O13 — workspaces created before organizations (ADR 0061, 0063) have no `orgId`: nothing meters them and no organization governs
 * them. An operator moves them into one: by default each into its owner's personal organization (made on first need, as for a new
 * workspace), or all into one named organization. The workspace's owner and members become members of that organization (an
 * operator's move is not refused by the plan's member limit; the next change is), and from then on the workspace is metered with
 * the organization (its storage, runs, model calls, sources and members). Each move is recorded in the organization's audit log.
 * `dryRun` says what would move and what it would add to each organization's gauges, and changes nothing.
 */
import { join } from 'node:path';
import { organizationStoreFor, orgRoleOf } from './organization.js';
import { orgAudit } from '../routes/organization-routes.js';
import { bytesUnderCached } from '../plans/plans.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';

export interface Adoption {
  readonly workspaceId: string;
  readonly orgId: string;
  /** Whether the organization is the owner's personal one (made now if it did not exist; not made in a dry run). */
  readonly personal: boolean;
  readonly storageBytes: number;
  readonly membersAdded: readonly string[];
  readonly moved: boolean;
}

const peopleOf = (w: WorkspaceRecord): string[] => [w.identityId, ...(w.members ?? []).map((m) => m.identityId)];

export async function adoptLegacyWorkspaces(
  deps: { readonly dataConfig: WorkspaceDataConfig; readonly workspaceStore: WorkspaceStore },
  opts: { readonly into?: string; readonly dryRun?: boolean; readonly by?: string } = {},
): Promise<Adoption[]> {
  const { workspaceStore, dataConfig } = deps;
  if (workspaceStore.listUnorganized === undefined || workspaceStore.adoptIntoOrganization === undefined)
    throw new Error('this workspace store cannot list or move workspaces without an organization');
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const by = opts.by ?? 'operator';
  const named = opts.into !== undefined ? await orgs.get(opts.into) : undefined;
  if (opts.into !== undefined && named === undefined) throw new Error(`no organization "${opts.into}"`);
  if (named?.deletion !== undefined) throw new Error(`organization "${named.orgId}" is being deleted`);
  const listed = await workspaceStore.listUnorganized();
  if (!listed.ok) throw listed.error;
  const out: Adoption[] = [];
  for (const w of listed.value) {
    const storageBytes = await bytesUnderCached(join(dataConfig.dataRootDir, w.workspaceId));
    let org = named;
    if (org === undefined) {
      const existing = (await orgs.list()).find((o) => o.personal === true && o.createdBy === w.identityId && o.deletion === undefined);
      org = existing ?? (opts.dryRun === true ? undefined : await orgs.personalOf(w.identityId));
    }
    const membersAdded = peopleOf(w).filter((id) => org === undefined || orgRoleOf(org, id) === undefined);
    if (opts.dryRun === true || org === undefined) {
      out.push({
        workspaceId: w.workspaceId,
        orgId: org?.orgId ?? '(personal, made when moved)',
        personal: named === undefined,
        storageBytes,
        membersAdded,
        moved: false,
      });
      continue;
    }
    const target = org;
    // the people first, so no one loses access when the workspace starts needing the organization too
    if (membersAdded.length > 0)
      await orgs.update(target.orgId, (o) => ({
        ...o,
        members: [
          ...o.members,
          ...membersAdded
            .filter((id) => orgRoleOf(o, id) === undefined)
            .map((identityId) => ({ identityId, role: 'member' as const, addedBy: by, addedAt: new Date().toISOString() })),
        ],
      }));
    const moved = await workspaceStore.adoptIntoOrganization(w.workspaceId, target.orgId);
    if (!moved.ok) throw moved.error;
    await orgAudit(dataConfig, target.orgId, by, 'service', undefined, {
      event: 'organization.workspace_adopted',
      result: 'succeeded',
      target: { kind: 'workspace', id: w.workspaceId },
      detail: { storageBytes, membersAdded: membersAdded.length },
    });
    out.push({ workspaceId: w.workspaceId, orgId: target.orgId, personal: named === undefined, storageBytes, membersAdded, moved: true });
  }
  return out;
}
