/** What was done to a plan by words in the chat or on somebody's own page, in the audit log: which plan and how, with no name and no title. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordRoad(
  c: Where,
  by: string | undefined,
  event: Extract<AuditEventType, `road.${string}`>,
  roadId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `road:${roadId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'road', id: roadId },
    detail,
  });
}
