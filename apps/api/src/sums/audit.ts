/** What was done to a sum by words in the chat or on its page, in the audit log: which one and how, with no figure and no name. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordSum(
  c: Where,
  by: string | undefined,
  event: Extract<AuditEventType, `sum.${string}`>,
  sumId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `sum:${sumId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'sum', id: sumId },
    detail,
  });
}
