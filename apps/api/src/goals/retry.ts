/**
 * ADR 0097 — what a plan's retry runs again: exactly what failed in the earlier run, nothing that went and nothing in doubt.
 *
 *   emails   refused by the mail system with nothing sent, or not sent because sending was switched off
 *   rows     refused by the destination (nothing taken)
 *   changes  failed in the other system with no effect
 *   alert    the run's alert, when it was refused or not sent
 *
 * An email, row or change whose outcome is unknown is never in a retry: a person checks the other side first. A retry is a new run
 * of the same plan over the earlier run's rows those belong to; it prepares them again and waits for a person's approval as any
 * run does, so nothing is sent on the strength of the earlier approval.
 */
import { capabilityLedger, readCapabilityRun } from '../capabilities/operations.js';
import { readRetry, retriesOf, type RetryRecord } from '../constructed/run-control.js';
import { alertDraftId, messageEvents, readBatch, type PlanContext } from './operations.js';

export interface PlanRetry extends Omit<RetryRecord, 'runId' | 'at' | 'by'> {
  /** How many emails, rows, changes and alerts it runs again. */
  readonly count: number;
}

/** What a retry of `runId` would run again; `count` is 0 when nothing failed. */
export async function planRetryOf(c: PlanContext, workflowId: string, runId: string): Promise<PlanRetry> {
  const b = await readBatch(c, workflowId, runId);
  const caps = await readCapabilityRun(c, workflowId, runId);
  const events = await messageEvents(c, workflowId);
  const last = (id: string) => [...events].reverse().find((e) => e.draftId === id && e.type !== 'drafted');
  // the same email or row sent since (by a retry or a later run), or whose send is in doubt, is not retried again
  const refused = new Set(events.filter((e) => e.type === 'failed').map((e) => e.draftId));
  const gone = new Set(
    events
      .filter((e) => e.type === 'sent' || ((e.type === 'send_started' || e.type === 'uncertain') && !refused.has(e.draftId)))
      .map((e) => e.fingerprint),
  );
  const drafts = (b?.drafts ?? []).filter((d) => last(d.draftId)?.type === 'failed' && !gone.has(d.fingerprint));
  const calls = (b?.calls ?? []).filter((x) => last(x.callId)?.type === 'failed' && !gone.has(x.fingerprint));
  // the alert is retried while neither it nor a retry's copy of it went (or is in doubt)
  const ectx = { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env };
  const alertRetried = async () => {
    for (const r of await retriesOf(ectx, workflowId, runId)) {
      if ((await readRetry(ectx, workflowId, r))?.alert !== true) continue;
      const t = last(alertDraftId(workflowId, r))?.type;
      if (t === 'sent' || t === 'send_started' || t === 'uncertain') return true;
    }
    return false;
  };
  const alert = b?.batch.alert !== undefined && last(alertDraftId(workflowId, runId))?.type === 'failed' && !(await alertRetried());
  const ledger = await capabilityLedger(c, workflowId);
  const lastChange = (id: string) => [...ledger].reverse().find((e) => e.effectId === id);
  const failedChanges = new Set(ledger.filter((e) => e.type === 'failed').map((e) => e.effectId));
  const doneOrDoubt = new Set(
    ledger
      .filter((e) => e.type === 'done' || e.type === 'unknown' || (e.type === 'started' && !failedChanges.has(e.effectId)))
      .map((e) => e.fingerprint),
  );
  const changes = (caps.prepared ?? []).filter((p) => lastChange(p.effectId)?.type === 'failed' && !doneOrDoubt.has(p.fingerprint));
  const items = b?.batch.items ?? [];
  const rowOf = (p: (typeof changes)[number]) => p.row ?? items.findIndex((it) => it.label === p.label);
  const rows = [
    ...new Set([...drafts.flatMap((d) => d.records), ...calls.flatMap((x) => x.records), ...changes.map(rowOf).filter((i) => i >= 0)]),
  ].sort((a, b2) => a - b2);
  return {
    of: runId,
    rows,
    drafts: drafts.map((d) => d.draftId),
    calls: calls.map((x) => x.callId),
    changes: changes.map((p) => p.effectId),
    alert,
    count: drafts.length + calls.length + changes.length + (alert ? 1 : 0),
  };
}

/** How a plan run's sends and changes ended: what went, what was refused or not sent, and what is in doubt (ADR 0097). */
export interface PlanDelivery {
  readonly sent: number;
  readonly notSent: number;
  readonly inDoubt: number;
  readonly outcome: 'all_completed' | 'partially_completed' | 'none_completed';
}

/** A finished plan run's delivery, or undefined when it tried to send or change nothing. */
export async function planDelivery(c: PlanContext, workflowId: string, runId: string): Promise<PlanDelivery | undefined> {
  const b = await readBatch(c, workflowId, runId);
  const caps = await readCapabilityRun(c, workflowId, runId);
  const events = await messageEvents(c, workflowId);
  const ledger = (caps.prepared ?? []).length > 0 ? await capabilityLedger(c, workflowId) : [];
  let sent = 0;
  let notSent = 0;
  let inDoubt = 0;
  const count = (t: string | undefined) => {
    if (t === 'sent' || t === 'done') sent++;
    else if (t === 'failed') notSent++;
    else if (t === 'send_started' || t === 'uncertain' || t === 'started' || t === 'unknown') inDoubt++;
  };
  const lastEvent = (id: string) => [...events].reverse().find((e) => e.draftId === id && e.type !== 'drafted')?.type;
  for (const d of b?.drafts ?? []) count(lastEvent(d.draftId));
  for (const x of b?.calls ?? []) count(lastEvent(x.callId));
  for (const p of caps.prepared ?? []) count([...ledger].reverse().find((e) => e.effectId === p.effectId && e.type !== 'undone')?.type);
  const total = sent + notSent + inDoubt;
  if (total === 0) return undefined;
  return {
    sent,
    notSent,
    inDoubt,
    outcome: sent === total ? 'all_completed' : sent > 0 ? 'partially_completed' : 'none_completed',
  };
}
