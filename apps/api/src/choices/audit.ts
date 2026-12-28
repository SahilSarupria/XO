/** What was done to a choice by words in the chat or on somebody's own page, in the audit log: which one and how, with no name and no reason. */
import type { AuditEventType } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { Where } from '../ways/service.js';

export async function recordChoice(
  c: Where,
  by: string | undefined,
  event: Extract<AuditEventType, `choice.${string}`>,
  choiceId: string,
  detail: Record<string, string | number | boolean>,
): Promise<void> {
  await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event,
    actor: by === undefined ? { identityId: `choice:${choiceId}`, kind: 'system' } : { identityId: by, kind: 'user' },
    result: 'succeeded',
    target: { kind: 'choice', id: choiceId },
    detail,
  });
}
