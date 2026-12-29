/** What was done with a routine, in the audit log: which one and how, with no name, no answer and no words of anybody. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordRoutine(
  c: Where,
  by: string | undefined,
  event: Extract<AuditEventType, `routine.${string}`>,
  routineId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `routine:${routineId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'routine', id: routineId },
    detail,
  });
}
