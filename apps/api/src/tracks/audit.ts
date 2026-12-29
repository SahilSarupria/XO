/** What was done with a tracker, in the audit log: which one and how, with no name, no value and no words of anybody. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordTrack(
  c: Pick<Where, 'workspace' | 'dataConfig'>,
  by: string | undefined,
  event: Extract<AuditEventType, `track.${string}`>,
  trackId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `track:${trackId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'track', id: trackId },
    detail,
  });
}
