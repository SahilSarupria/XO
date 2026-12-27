/** What was done to a plan by words in the chat, in the audit log like every other change: which plan and how, and no name. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';
import type { Placing } from './store.js';

export async function recordPlacing(
  c: Where,
  by: string,
  event: Extract<AuditEventType, `placing.${string}`>,
  p: Placing,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'placing', id: p.placingId },
    detail: { kind: p.spec.kind, ...detail },
  });
}
