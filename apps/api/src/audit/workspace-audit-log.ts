import type { WorkspaceRecord } from '../workspace/workspace.js';
import { workspaceAuditStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { publishAudit } from '../events/outbound.js';
import { FsAuditLog } from './fs-audit-log.js';

/**
 * UW-1 — the one way to open a workspace's audit log, so every writer and reader shares the instance's anchoring configuration.
 * D4: an appended entry of a published type also goes to the workspace's event outbox (only while it has a subscription); a
 * failure there never fails the append.
 */
export function openWorkspaceAuditLog(workspace: WorkspaceRecord, config: WorkspaceDataConfig, now?: () => Date): FsAuditLog {
  const log = new FsAuditLog(workspaceAuditStore(workspace, config), workspace.workspaceId, now, config.auditAnchor);
  const append = log.append.bind(log);
  log.append = async (input) => {
    const entry = await append(input);
    await publishAudit({ dataRootDir: config.dataRootDir, workspaceId: workspace.workspaceId }, entry).catch((cause: unknown) => {
      process.stderr.write(
        `[xo-api] event not published for ${workspace.workspaceId}: ${cause instanceof Error ? cause.message : String(cause)}\n`,
      );
    });
    return entry;
  };
  return log;
}
