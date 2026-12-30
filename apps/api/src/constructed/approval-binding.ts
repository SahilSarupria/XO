/**
 * ADR 0097 — what a person approves on a constructed run is exactly what XO does.
 *
 * A constructed run's approval is decided against the digest of what the person was shown: the approval request as the engine
 * journaled it (its summary, case, evidence and the actions that depend on it) and, for a plan built from a goal, everything the
 * run prepared to leave the workspace: each email's recipients, wording, files and sending account, each row for a destination,
 * each change for another system. Three checks use that one digest:
 *
 *   1. Viewing: every pending approval a run shows carries its digest (`waitingFor[].digest`).
 *   2. Deciding: the person's decision must name the digest they were shown. If what the approval covers now has another digest
 *      (a draft was rewritten, a recipient or file changed, the sending account was switched, a change was prepared again), the
 *      decision is refused and nothing moves; they look again. The digest is signed into the decision and journaled with it.
 *   3. Acting: before the step that sends or changes anything after the approval, the digest is computed again from what that step
 *      is about to use and compared with the signed one in the journal. Any difference refuses the step before its call: nothing
 *      is sent, and the run says why.
 *
 * Decisions journaled before this existed carry no digest; their runs act as they did then (there is nothing to compare with).
 *
 * X9: a judgment a person confirms has its own approval (`confirm_<use>`), over its own digest: each row's draft and every change
 * the person made to it. Its settling step is checked against that approval, not the run's last one.
 */
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { canonicalJson } from '@xo/workflow-ir';
import { RunStore, type ApprovalRequest, type JournalEntry } from '@xo/workflow-runtime';
import { readCapabilityRun } from '../capabilities/operations.js';
import { readBatch, readSending, type PlanContext } from '../goals/operations.js';
import { engineDir, type GuardedCall } from './engine.js';

const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** X9: the step of a judgment a person confirms, and the step that settles it, for one capability use. */
export const confirmStep = (use: string): string => `confirm_${use}`;
export const useOfConfirm = (step: string): string | undefined => (step.startsWith('confirm_') ? step.slice('confirm_'.length) : undefined);

/** X9: what a person confirms for one judgment: each row's draft and each change they made to it, as one digest. */
export async function draftsDigest(c: PlanContext, workflowId: string, runId: string, use: string): Promise<string> {
  const caps = await readCapabilityRun(c, workflowId, runId);
  const drafted = caps.drafted?.[use] ?? {};
  const changes = caps.changes?.[use] ?? {};
  return sha256(
    canonicalJson({
      v: 1,
      use,
      rows: Object.keys(drafted)
        .sort((a, b) => Number(a) - Number(b))
        .map((k) => {
          const d = drafted[k]!;
          const ch = changes[k];
          return {
            row: Number(k),
            verdict: d.verdict,
            answer: d.answer,
            basis: d.basis,
            change: ch === undefined ? null : { verdict: ch.verdict, note: ch.note ?? null },
          };
        }),
    } as never),
  );
}

/** Everything a plan's run prepared to leave the workspace, as one digest; undefined when it prepared nothing. */
export async function preparedDigest(
  c: PlanContext,
  workflowId: string,
  runId: string,
  destination?: { readonly id: string; readonly event: string },
): Promise<string | undefined> {
  const b = await readBatch(c, workflowId, runId);
  const caps = await readCapabilityRun(c, workflowId, runId);
  const drafts = b?.drafts ?? [];
  const calls = b?.calls ?? [];
  const prepared = caps.prepared ?? [];
  // G2g: documents for a person's drive: which drive, and each document (by its checksum) and the folder it goes in
  const filing = b?.filingOut;
  const files = filing?.files ?? [];
  if (drafts.length === 0 && calls.length === 0 && prepared.length === 0 && files.length === 0) return undefined;
  const sending = drafts.length > 0 ? await readSending(c, workflowId) : undefined;
  return sha256(
    canonicalJson({
      v: 1,
      emails: drafts.map((d) => ({
        draftId: d.draftId,
        to: [...d.to].map((x) => x.toLowerCase()).sort(),
        subject: d.subject,
        body: d.body,
        files: d.attachments.map((a) => ({ name: a.name, sha256: a.sha256 })),
      })),
      // the account the emails would go from: switching it after a person looked changes what they approved
      sender: sending?.state === 'on' ? (sending.credentialId ?? null) : null,
      rows: calls.map((x) => ({ callId: x.callId, body: x.body })),
      destination: calls.length > 0 && destination !== undefined ? { id: destination.id, event: destination.event } : null,
      changes: prepared.map((p) => ({
        effectId: p.effectId,
        use: p.use,
        inputs: p.inputs,
        files: (p.files ?? []).map((f) => ({ name: f.name, sha256: f.sha256 })),
      })),
      // present only when the run files into a drive, so digests of runs that do not are unchanged
      ...(files.length > 0
        ? {
            filing: {
              drive: filing!.drive.id,
              files: files.map((f) => ({ filingId: f.filingId, name: f.name, sha256: f.sha256, folder: f.folder })),
            },
          }
        : {}),
    } as never),
  );
}

/** The digest of what a person deciding `request` is shown: the request itself and what the run prepared. */
export function shownDigest(request: ApprovalRequest, prepared: string | undefined): string {
  return sha256(
    canonicalJson({
      v: 1,
      approvalId: request.approvalId,
      runId: request.runId,
      step: request.step,
      summary: request.summary,
      case: request.case,
      evidence: request.evidence,
      proposedActions: request.proposedActions,
      requestedAt: request.requestedAt,
      prepared: prepared ?? null,
    } as never),
  );
}

/**
 * Before a step that acts after an approval: whether what it is about to use is still what the person approved. Returns the reason
 * to refuse, or undefined to go on. The run's last approval decision (signed, journaled) holds the digest the person saw.
 */
export function approvedStill(
  entries: readonly JournalEntry[],
  prepared: string | undefined,
): { readonly refuse?: string; readonly checked: boolean } {
  const decided = [...entries]
    .reverse()
    .find((e) => e.type === 'approval_decided' && (e.data['action'] === 'approve' || e.data['action'] === 'edit_and_approve'));
  if (decided === undefined) return { checked: false };
  const subject = (decided.data['payload'] as { subject?: unknown } | undefined)?.subject;
  // a decision from before digests were signed: nothing to compare with
  if (typeof subject !== 'string') return { checked: false };
  const approvalId = decided.data['approvalId'];
  const requested = entries.find(
    (e) => e.type === 'approval_requested' && (e.data['request'] as { approvalId?: unknown } | undefined)?.approvalId === approvalId,
  );
  if (requested === undefined)
    return { refuse: 'the approval this step acts on is not in the run’s record; nothing was sent', checked: true };
  const now = shownDigest(requested.data['request'] as unknown as ApprovalRequest, prepared);
  return now === subject
    ? { checked: true }
    : {
        refuse:
          'what this step would send or change differs from what was approved (a recipient, wording, file, sending account or prepared change); nothing was sent. Run it again to approve what is there now',
        checked: true,
      };
}

/**
 * The steps of a plan that act on its approval: the send, the filing (G2g: into a person's drive; filing in XO waits for no
 * approval, so there is no decision to compare it with), and each change for another system.
 */
export const actsOnApproval = (stepId: string): boolean => stepId === 'send' || stepId === 'file' || stepId.startsWith('do_');

/**
 * The guard a plan's runner asks before each write (ADR 0097): a step that acts on the approval goes on only while what it would
 * send or change still has the digest the person approved. Undoing (compensation) and every other step are not asked.
 */
export function planGuard(
  c: PlanContext,
  workflowId: string,
  destination?: { readonly id: string; readonly event: string },
  opts: { readonly filingOut?: boolean } = {},
): (call: GuardedCall) => Promise<string | undefined> {
  const store = new RunStore(
    join(engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`), 'runs'),
  );
  return async (call) => {
    // X9: settling a confirmed judgment acts on its own confirmation, over its own drafts
    if (call.stepId.startsWith('settle_')) {
      const use = call.stepId.slice('settle_'.length);
      return confirmedStill(await store.read(call.runId), use, await draftsDigest(c, workflowId, call.runId, use));
    }
    if (!actsOnApproval(call.stepId) || (call.stepId === 'file' && opts.filingOut !== true)) return undefined;
    return approvedStill(await store.read(call.runId), await preparedDigest(c, workflowId, call.runId, destination)).refuse;
  };
}

/**
 * X9: before a confirmed judgment is settled: whether its drafts and the person's changes are still what the person confirmed. A
 * judgment that was not confirmed (rejected, or with nothing drafted) settles as not confirmed and needs no check.
 */
export function confirmedStill(entries: readonly JournalEntry[], use: string, digest: string): string | undefined {
  const decided = [...entries].reverse().find((e) => e.type === 'approval_decided' && e.data['step'] === confirmStep(use));
  if (decided === undefined || (decided.data['action'] !== 'approve' && decided.data['action'] !== 'edit_and_approve')) return undefined;
  const subject = (decided.data['payload'] as { subject?: unknown } | undefined)?.subject;
  if (typeof subject !== 'string') return undefined;
  const approvalId = decided.data['approvalId'];
  const requested = entries.find(
    (e) => e.type === 'approval_requested' && (e.data['request'] as { approvalId?: unknown } | undefined)?.approvalId === approvalId,
  );
  if (requested === undefined) return 'the confirmation this step settles is not in the run’s record; nothing was used';
  return shownDigest(requested.data['request'] as unknown as ApprovalRequest, digest) === subject
    ? undefined
    : 'the drafted answers or a person’s changes differ from what was confirmed; nothing was used. Run it again to confirm what is there now';
}
