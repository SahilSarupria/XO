import { readdir } from 'node:fs/promises';
import { eraseWorkspace, issueDeletionCertificate, residueChecks } from '../lifecycle/erasure.js';
import { orgAudit } from '../routes/organization-routes.js';
import { isValidWorkspaceId } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceStore } from '../workspace/workspace.js';
import { sandboxExpired } from './sandbox.js';

const lastSweep = new Map<string, number>();

/**
 * D7: sandboxes past their expiry are erased the way a person's deletion erases a workspace (`eraseWorkspace`), with a deletion
 * certificate recorded in the organization's log. Only records the server marked as sandboxes; at most once an hour per data
 * directory (unless forced). Returns the workspaces erased.
 */
export async function expireSandboxes(
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly log?: (line: string) => void;
  },
  now: Date,
  force = false,
): Promise<string[]> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (lastSweep.get(root) ?? 0) < 3_600_000) return [];
  lastSweep.set(root, now.getTime());
  const erasedIds: string[] = [];
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const got = await deps.workspaceStore.get(id);
    if (!got.ok || !sandboxExpired(got.value, now)) continue;
    const w = got.value;
    try {
      const requestedAt = now.toISOString();
      const erased = await eraseWorkspace(deps.dataConfig, deps.workspaceStore, w);
      const checks = await residueChecks(deps.dataConfig, deps.workspaceStore, [w], undefined);
      const cert = await issueDeletionCertificate(deps.dataConfig, deps.env ?? process.env, {
        subject: { kind: 'workspace', id: w.workspaceId },
        requestedBy: 'sandbox-expiry',
        requestedAt,
        erasedAt: new Date().toISOString(),
        workspaces: [erased],
        checks,
      });
      if (w.orgId !== undefined)
        await orgAudit(deps.dataConfig, w.orgId, 'sandbox-expiry', 'service', undefined, {
          event: 'organization.workspace_deleted',
          result: cert.complete ? 'succeeded' : 'failed',
          target: { kind: 'workspace', id: w.workspaceId },
          detail: { certificate: cert.certificateId, files: erased.files, sandbox: true, expired: true },
        });
      erasedIds.push(w.workspaceId);
    } catch (cause) {
      deps.log?.(`sandbox ${w.workspaceId} not erased: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  return erasedIds;
}
