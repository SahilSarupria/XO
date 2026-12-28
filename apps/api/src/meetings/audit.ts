/** What was done with the notes of a meeting, in the audit log: which meeting and how, with no name and no line of it. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordMeeting(
  c: Where,
  by: string | undefined,
  event: Extract<AuditEventType, `meeting.${string}`>,
  meetingId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `meeting:${meetingId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'meeting', id: meetingId },
    detail,
  });
}
