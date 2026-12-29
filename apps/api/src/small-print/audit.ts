/** What was done with a paper, in the audit log: which one and how, with no name and no word of what stands in it. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordPrint(
  c: Pick<Where, 'workspace' | 'dataConfig'>,
  by: string,
  event: Extract<AuditEventType, `print.${string}`>,
  printId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'print', id: printId },
    detail,
  });
}
