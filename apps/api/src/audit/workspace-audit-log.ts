import type { WorkspaceRecord } from '../workspace/workspace.js';
import { workspaceAuditStore, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { publishAudit } from '../events/outbound.js';
import { FsAuditLog } from './fs-audit-log.js';
import { concerns, mailPersonalNotice, noticeMailerFor } from '../notifications/personal-notices.js';
import type { AuditEntry } from './audit-entry.js';
import type { WorkspaceSettings } from '../settings/workspace-settings.js';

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
    // V12: an event that concerns one person (a step handed to them) also goes to them by mail, best effort
    if (concerns(entry) !== undefined)
      void mailPersonalNotice(
        {
          dataRootDir: config.dataRootDir,
          workspaceId: workspace.workspaceId,
          ...(workspace.name !== undefined ? { workspaceName: workspace.name } : {}),
        },
        entry,
      ).catch((cause: unknown) => {
        process.stderr.write(
          `[xo-api] notice not mailed for ${workspace.workspaceId}: ${cause instanceof Error ? cause.message : String(cause)}\n`,
        );
      });
    // U9: a decision waiting, a run that failed or a workflow that finished goes by mail to the people it is for, as the workspace's
    // notification settings say (best effort; an append never waits for it)
    void mailByWorkspaceSettings(workspace, config, entry).catch((cause: unknown) => {
      process.stderr.write(
        `[xo-api] notification not mailed for ${workspace.workspaceId}: ${cause instanceof Error ? cause.message : String(cause)}\n`,
      );
    });
    return entry;
  };
  return log;
}

async function mailByWorkspaceSettings(workspace: WorkspaceRecord, config: WorkspaceDataConfig, entry: AuditEntry): Promise<void> {
  if (noticeMailerFor(config.dataRootDir) === undefined) return;
  // only entries that can be a notification at all are worth reading the settings for
  const { classify, mailWorkspaceNotice } = await import('../notifications/workspace-notices.js');
  if (classify(entry, ALL_ON) === undefined) return;
  const { FsSettingsStore } = await import('../settings/fs-settings-store.js');
  const settings = await new FsSettingsStore(workspaceStateStore(workspace, config), workspace.workspaceId).get();
  await mailWorkspaceNotice(workspace, config, entry, settings);
}

const ALL_ON = { notifications: { onEscalation: true, onRunFailure: true, onWorkflowComplete: true } } as unknown as WorkspaceSettings;
