/**
 * C6 — bounces read from the sending mailbox. When a mailbox connection syncs, each new email that is a delivery report (RFC
 * 3464, or the common X-Failed-Recipients form) and names a message XO sent marks that message: a goal plan's email becomes
 * `bounced` (shown on the run's messages), and a ledger case's chaser is recorded as bounced, which turns the case to a person
 * ("check the address on record").
 *
 * Matching is by the original Message-ID only (XO's are deterministic and unique), never by address or subject. A report is
 * recorded once. The audit keeps counts; the diagnostic text and addresses are not stored.
 */
import { parseDeliveryReport } from '@xo/connectors';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { workspaceSourcesStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';

const norm = (id: string): string => id.trim().replace(/^<|>$/g, '').toLowerCase();

export interface BounceResult {
  readonly reports: number;
  readonly matched: number;
}

export async function recordBounces(
  ctx: {
    readonly workspace: WorkspaceRecord;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
  sourceIds: readonly string[],
): Promise<BounceResult> {
  const sources = new FsSourceStore(workspaceSourcesStore(ctx.workspace, ctx.dataConfig));
  const reports: { sourceId: string; messageId: string; status?: string; recipients: number }[] = [];
  for (const id of sourceIds) {
    const bytes = await sources.getContent(id);
    if (!bytes.ok) continue;
    const r = parseDeliveryReport(bytes.value);
    if (r === undefined || r.kind !== 'bounce' || r.originalMessageId === undefined) continue;
    const failed = r.recipients.filter((x) => x.action === 'failed');
    const status = failed.find((x) => x.status !== undefined)?.status;
    reports.push({ sourceId: id, messageId: r.originalMessageId, ...(status !== undefined ? { status } : {}), recipients: failed.length });
  }
  if (reports.length === 0) return { reports: 0, matched: 0 };
  let matched = 0;
  const wanted = new Map(reports.map((r) => [norm(r.messageId), r]));

  // goal plans' emails
  const { constructedWorkflowsStore } = await import('../routes/constructed-workflow-routes.js');
  const { messageEvents, recordMessageBounce } = await import('../goals/operations.js');
  const plans = await constructedWorkflowsStore(ctx.workspace, ctx.dataConfig)
    .list()
    .catch(() => []);
  for (const wf of plans) {
    if (wf.trace.kind !== 'plan') continue;
    const events = await messageEvents({ ...ctx, by: '' } as never, wf.workflowId);
    for (const e of events) {
      if (e.type !== 'sent') continue;
      const r = wanted.get(norm(e.messageId));
      if (r === undefined) continue;
      if (
        await recordMessageBounce(ctx, wf.workflowId, e.messageId, {
          ...(r.status !== undefined ? { status: r.status } : {}),
          recipients: r.recipients,
        })
      )
        matched++;
    }
  }

  // ledger chasers
  const { ledgerStore } = await import('../routes/ledger-routes.js');
  const store = ledgerStore(ctx.workspace, ctx.dataConfig);
  for (const d of await store.list().catch(() => [])) {
    const at = new Date().toISOString();
    matched += await store.appendCases(d.ledgerId, (_ledger, cases) => {
      const events = [];
      for (const e of cases) {
        if (e.type !== 'chaser.sent') continue;
        const r = wanted.get(norm(e.messageId));
        if (r === undefined) continue;
        if (cases.some((x) => x.type === 'chaser.bounced' && x.messageId === e.messageId)) continue;
        events.push({
          type: 'chaser.bounced' as const,
          at,
          caseId: e.caseId,
          draftId: e.draftId,
          messageId: e.messageId,
          sourceId: r.sourceId,
          ...(r.status !== undefined ? { status: r.status } : {}),
        });
      }
      return { events, result: events.length };
    });
  }
  return { reports: reports.length, matched };
}
