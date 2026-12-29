/** What was done with a pile of words, in the audit log: which one and how many, with no name and no word anybody wrote. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordVoices(
  c: Pick<Where, 'workspace' | 'dataConfig'>,
  by: string,
  event: Extract<AuditEventType, `voices.${string}`>,
  pileId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'voices', id: pileId },
    detail,
  });
}
