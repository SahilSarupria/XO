/**
 * ADR 0089 — what XO does itself for a plan it built from a goal, run by run:
 *
 *   gather_records  read the records again, apply the plan's conditions, find each record's files (a batch, kept per run)
 *   draft_messages  one email per address from the batch; an email already sent before (same recipients, wording and files) is
 *                   not drafted again
 *   send_messages   exactly this run's drafts, only after the approval step said approved, only while sending is switched on for
 *                   the workflow, each only to its own record's addresses; a send in doubt is never repeated by XO
 *   write_report    the run's table, as CSV, kept with the run
 *
 * Everything a run produced is kept under the workflow's engine folder. Audit carries ids and counts, never a value.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AdapterCredential } from '@xo/adapters';
import { ConnectorError, CredentialError, type Json } from '@xo/connectors';
import { executePlan, reportRows, type BoundPlan, type PlanBatch, type PlanMessage } from '@xo/understanding';
import type { AuditService } from '../audit/audit-service.js';
import { engineDir, type XoImplementation } from '../constructed/engine.js';
import { loadCredentialsConfig, workspaceBroker } from '../credentials/credentials.js';
import { workspaceAttachmentStore } from '../email/attachments.js';
import { confirmedContactEmails } from '../email/confirmed-contacts.js';
import { createMailAdapter } from '../email/mail-adapter.js';
import { readRecipientRules } from '../email/recipient-rules.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { planWorkspace } from './workspace-view.js';

export interface PlanDraft extends PlanMessage {
  readonly draftId: string;
  /** Same recipients, wording and files: the same email. */
  readonly fingerprint: string;
}

export interface RunBatch {
  readonly runId: string;
  readonly at: string;
  readonly asOf: string;
  readonly batch: PlanBatch;
  readonly drafts?: readonly PlanDraft[];
  /** Emails not drafted because the same email was sent (or may have been sent) before. */
  readonly alreadySent?: readonly { readonly label: string; readonly at: string; readonly inDoubt: boolean }[];
}

export type MessageEvent =
  | { readonly type: 'drafted'; readonly at: string; readonly runId: string; readonly draftId: string; readonly fingerprint: string }
  | {
      readonly type: 'send_started';
      readonly at: string;
      readonly runId: string;
      readonly draftId: string;
      readonly fingerprint: string;
      readonly by: string;
    }
  | { readonly type: 'sent'; readonly at: string; readonly draftId: string; readonly fingerprint: string; readonly messageId: string }
  | {
      readonly type: 'failed' | 'uncertain';
      readonly at: string;
      readonly draftId: string;
      readonly fingerprint: string;
      readonly why: string;
    };

export interface SendingSetting {
  readonly state: 'on' | 'off';
  readonly credentialId?: string;
  readonly changedBy: string;
  readonly changedAt: string;
}

export interface PlanContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
  readonly by: string;
  readonly endpoints?: Parameters<typeof createMailAdapter>[0]['endpoints'];
}

const dirOf = (c: PlanContext, workflowId: string) =>
  engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);
const RUN_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const batchFile = (c: PlanContext, workflowId: string, runId: string) => {
  if (!RUN_ID.test(runId)) throw new Error('not a run id');
  return join(dirOf(c, workflowId), 'batches', `${runId.replace(/[:]/g, '_')}.json`);
};

export async function readBatch(c: PlanContext, workflowId: string, runId: string): Promise<RunBatch | undefined> {
  try {
    return JSON.parse(await readFile(batchFile(c, workflowId, runId), 'utf8')) as RunBatch;
  } catch {
    return undefined;
  }
}
async function writeBatch(c: PlanContext, workflowId: string, b: RunBatch): Promise<void> {
  const f = batchFile(c, workflowId, b.runId);
  await mkdir(join(f, '..'), { recursive: true });
  await writeFile(f, JSON.stringify(b));
}

export async function messageEvents(c: PlanContext, workflowId: string): Promise<MessageEvent[]> {
  return (await readFile(join(dirOf(c, workflowId), 'messages.jsonl'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as MessageEvent);
}
async function appendEvent(c: PlanContext, workflowId: string, e: MessageEvent): Promise<void> {
  await mkdir(dirOf(c, workflowId), { recursive: true });
  await appendFile(join(dirOf(c, workflowId), 'messages.jsonl'), `${JSON.stringify(e)}\n`);
}

export async function readSending(c: PlanContext, workflowId: string): Promise<SendingSetting | undefined> {
  try {
    return JSON.parse(await readFile(join(dirOf(c, workflowId), 'sending.json'), 'utf8')) as SendingSetting;
  } catch {
    return undefined;
  }
}
export async function writeSending(c: PlanContext, workflowId: string, s: SendingSetting): Promise<void> {
  await mkdir(dirOf(c, workflowId), { recursive: true });
  await writeFile(join(dirOf(c, workflowId), 'sending.json'), JSON.stringify(s));
}

export const reportFile = (c: PlanContext, workflowId: string, runId: string) => {
  if (!RUN_ID.test(runId)) throw new Error('not a run id');
  return join(dirOf(c, workflowId), 'reports', `${runId.replace(/[:]/g, '_')}.csv`);
};

const fingerprintOf = (m: PlanMessage): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        to: [...m.to].map((x) => x.toLowerCase()).sort(),
        subject: m.subject,
        body: m.body,
        files: m.attachments.map((a) => a.sha256).sort(),
      }),
    )
    .digest('hex');

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const csvCell = (v: string) => {
  // a cell a spreadsheet would run as a formula is written as text
  const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** What a person approving the send reads: every email that would go, and what would not, and why. */
function approvalSummary(drafts: readonly PlanDraft[], b: RunBatch): string {
  const lines = drafts
    .slice(0, 25)
    .map((d) => `${d.label} → ${d.to.join(', ')}${d.attachments.length > 0 ? ` (${d.attachments.map((a) => a.name).join(', ')})` : ''}`);
  const more = drafts.length > 25 ? ` …and ${drafts.length - 25} more, all listed on the run.` : '';
  const not =
    b.batch.notDrafted.length > 0
      ? ` Not drafted: ${b.batch.notDrafted
          .slice(0, 10)
          .map((x) => `${x.label} (${x.why})`)
          .join('; ')}${b.batch.notDrafted.length > 10 ? ` and ${b.batch.notDrafted.length - 10} more` : ''}.`
      : '';
  const before =
    (b.alreadySent ?? []).length > 0 ? ` Already sent before, so not drafted again: ${plural(b.alreadySent!.length, 'email')}.` : '';
  return drafts.length === 0
    ? `No email to send.${not}${before}`
    : `${plural(drafts.length, 'email')}: ${lines.join('; ')}.${more}${not}${before}`;
}

/** The operations of one approved plan. */
export function planOperations(c: PlanContext, workflowId: string, plan: BoundPlan): XoImplementation {
  const load = async (runId: string): Promise<RunBatch> => {
    const b = await readBatch(c, workflowId, runId);
    if (b === undefined) throw new Error('this run has no records gathered yet');
    return b;
  };
  return {
    gather_records: async (args, ctx) => {
      const existing = await readBatch(c, workflowId, ctx.runId);
      if (existing !== undefined) return { records: existing.batch.items.length, summary: gatherSummary(existing.batch) };
      const asOf =
        typeof args['asOf'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args['asOf']) ? args['asOf'] : new Date().toISOString().slice(0, 10);
      const batch = await executePlan(plan, await planWorkspace(c.workspace, c.dataConfig), asOf);
      if ('problem' in batch) throw new Error(batch.problem);
      await writeBatch(c, workflowId, { runId: ctx.runId, at: new Date().toISOString(), asOf, batch });
      return { records: batch.items.length, summary: gatherSummary(batch) };
    },
    draft_messages: async (_args, ctx) => {
      const b = await load(ctx.runId);
      if (b.drafts === undefined) {
        const events = await messageEvents(c, workflowId);
        // held back: an email sent before, or one whose send is in doubt (started, or uncertain, and never known to have failed);
        // a send that failed with no effect may be drafted and approved again
        const failed = new Set(events.filter((e) => e.type === 'failed').map((e) => e.draftId));
        const sent = new Map<string, { at: string; inDoubt: boolean }>();
        for (const e of events) if (e.type === 'sent') sent.set(e.fingerprint, { at: e.at, inDoubt: false });
        for (const e of events)
          if ((e.type === 'send_started' || e.type === 'uncertain') && !sent.has(e.fingerprint) && !failed.has(e.draftId))
            sent.set(e.fingerprint, { at: e.at, inDoubt: true });
        const drafts: PlanDraft[] = [];
        const alreadySent: { label: string; at: string; inDoubt: boolean }[] = [];
        for (const m of b.batch.messages) {
          const fingerprint = fingerprintOf(m);
          const before = sent.get(fingerprint);
          if (before !== undefined) alreadySent.push({ label: m.label, ...before });
          else drafts.push({ ...m, draftId: `pd_${randomBytes(10).toString('hex')}`, fingerprint });
        }
        const next: RunBatch = { ...b, drafts, alreadySent };
        await writeBatch(c, workflowId, next);
        const at = new Date().toISOString();
        for (const d of drafts)
          await appendEvent(c, workflowId, { type: 'drafted', at, runId: ctx.runId, draftId: d.draftId, fingerprint: d.fingerprint });
        return {
          count: drafts.length,
          summary: `${approvalSummary(drafts, next)}${await sendingNote(c, workflowId, drafts.length, plan)}`,
        };
      }
      return {
        count: b.drafts.length,
        summary: `${approvalSummary(b.drafts, b)}${await sendingNote(c, workflowId, b.drafts.length, plan)}`,
      };
    },
    send_messages: async (args, ctx) => {
      // the engine runs this only after the approval step said approved; checked again here, and only this run's drafts
      if (args['decision'] !== 'approved') return { sent: 0, summary: 'Nothing was sent: the emails were not approved.' };
      const b = await load(ctx.runId);
      const drafts = (b.drafts ?? []).slice(0, 500);
      const outcomes: { label: string; outcome: string; why?: string }[] = [];
      for (const d of drafts) outcomes.push({ label: d.label, ...(await sendOne(c, workflowId, ctx.runId, d)) });
      const sent = outcomes.filter((o) => o.outcome === 'sent').length;
      const other = outcomes.filter((o) => o.outcome !== 'sent');
      return {
        sent,
        summary: `${plural(sent, 'email')} sent.${
          other.length > 0
            ? ` Not sent: ${other
                .slice(0, 10)
                .map((o) => `${o.label} (${o.why ?? o.outcome})`)
                .join('; ')}.`
            : ''
        }`,
      };
    },
    write_report: async (_args, ctx) => {
      const b = await load(ctx.runId);
      const rows = reportRows(plan, b.batch);
      const f = reportFile(c, workflowId, ctx.runId);
      await mkdir(join(f, '..'), { recursive: true });
      await writeFile(f, `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`);
      return { rows: rows.length - 1 };
    },
  };
}

/** Said to the person approving when approving would send nothing yet. */
async function sendingNote(c: PlanContext, workflowId: string, drafts: number, plan: BoundPlan): Promise<string> {
  if (drafts === 0 || plan.message?.send !== true) return '';
  const s = await readSending(c, workflowId);
  return s?.state === 'on' ? '' : ' Sending is switched off for this workflow: approving sends nothing until a manager switches it on.';
}

function gatherSummary(b: PlanBatch): string {
  const files =
    b.files !== undefined ? ` Files: ${b.files.withOne} with one, ${b.files.withSeveral} with several, ${b.files.withNone} with none.` : '';
  return `${plural(b.items.length, 'record')} of ${b.read} meet the plan’s conditions.${files}`;
}

type Outcome =
  | { readonly outcome: 'sent'; readonly messageId: string }
  | { readonly outcome: 'skipped' | 'stopped' | 'failed' | 'uncertain'; readonly why: string };

async function sendOne(c: PlanContext, workflowId: string, runId: string, d: PlanDraft): Promise<Outcome> {
  // re-read the switch before every email: switching it off stops the batch at the next one
  const sending = await readSending(c, workflowId);
  if (sending?.state !== 'on' || sending.credentialId === undefined)
    return { outcome: 'stopped', why: 'sending is switched off for this workflow' };
  const events = await messageEvents(c, workflowId);
  if (events.some((e) => e.type === 'sent' && e.fingerprint === d.fingerprint))
    return { outcome: 'skipped', why: 'this email was already sent' };
  const started = events.filter((e) => e.type === 'send_started' && e.draftId === d.draftId);
  if (started.length > 0 && !events.some((e) => e.type === 'failed' && e.draftId === d.draftId))
    return { outcome: 'skipped', why: 'a send of this email is in doubt: a person checks the Sent folder first' };
  await appendEvent(c, workflowId, {
    type: 'send_started',
    at: new Date().toISOString(),
    runId,
    draftId: d.draftId,
    fingerprint: d.fingerprint,
    by: c.by,
  });
  const adapter = createMailAdapter({
    env: c.env,
    attachments: workspaceAttachmentStore(c.workspace, c.dataConfig),
    // the recipients a person approved for this email, and the workspace's confirmed contacts and rules
    recipientPolicy: async () => {
      const rules = await readRecipientRules(c.workspace, c.dataConfig);
      const confirmed = await confirmedContactEmails(c.workspace, c.dataConfig, new FsSourceConnectionStore(c.workspace, c.dataConfig));
      return {
        confirmed: new Set([...confirmed, ...d.to.map((x) => x.toLowerCase())]),
        rules: { addresses: rules.addresses, domains: rules.domains },
      };
    },
    ...(c.endpoints !== undefined ? { endpoints: c.endpoints } : {}),
  });
  const credentialId = sending.credentialId;
  const credential: AdapterCredential = {
    use: async (fn, need) => {
      const config = await (c.dataConfig.credentials ?? (() => loadCredentialsConfig(c.dataConfig.dataRootDir, c.env)))();
      if (config === undefined)
        throw new ConnectorError('DENIED', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)', 'none');
      try {
        return await workspaceBroker(c.workspace, c.dataConfig.dataRootDir, config, c.audit).use(
          credentialId,
          { ...(need?.scopes !== undefined ? { scopes: need.scopes } : {}), purpose: 'goal_plan.message.send' },
          fn,
        );
      } catch (e) {
        if (e instanceof CredentialError) throw new ConnectorError('DENIED', `the connection cannot be used: ${e.message}`, 'none');
        throw e;
      }
    },
  };
  const result = await adapter.invoke({
    capabilityId: 'goal_plan.message.send',
    dispatchKey: d.draftId,
    input: {
      to: [...d.to],
      subject: d.subject,
      body: d.body,
      attachments: d.attachments.map((a) => ({ filename: a.name, contentType: a.mediaType, sha256: a.sha256 })) as unknown as Json,
    },
    credential,
  });
  const at = new Date().toISOString();
  if (result.kind === 'confirmed_success') {
    const messageId = String((result.output as { messageId?: unknown } | undefined)?.messageId ?? '');
    await appendEvent(c, workflowId, { type: 'sent', at, draftId: d.draftId, fingerprint: d.fingerprint, messageId });
    return { outcome: 'sent', messageId };
  }
  if (result.kind === 'confirmed_failure_no_effect') {
    await appendEvent(c, workflowId, {
      type: 'failed',
      at,
      draftId: d.draftId,
      fingerprint: d.fingerprint,
      why: result.message.slice(0, 300),
    });
    return { outcome: 'failed', why: result.message };
  }
  await appendEvent(c, workflowId, {
    type: 'uncertain',
    at,
    draftId: d.draftId,
    fingerprint: d.fingerprint,
    why: result.reason.slice(0, 300),
  });
  return { outcome: 'uncertain', why: result.reason };
}

/** Each draft of a run with what happened to it. */
export async function runMessages(c: PlanContext, workflowId: string, runId: string) {
  const b = await readBatch(c, workflowId, runId);
  if (b === undefined) return undefined;
  const events = await messageEvents(c, workflowId);
  const status = (d: PlanDraft) => {
    const mine = events.filter((e) => e.draftId === d.draftId);
    const last = [...mine].reverse().find((e) => e.type !== 'drafted');
    if (last === undefined) return { status: 'drafted' as const };
    if (last.type === 'sent') return { status: 'sent' as const, at: last.at };
    if (last.type === 'send_started') return { status: 'in_doubt' as const, at: last.at };
    return { status: last.type, at: last.at, why: last.why };
  };
  return {
    asOf: b.asOf,
    records: b.batch.items.length,
    read: b.batch.read,
    files: b.batch.files,
    drafts: (b.drafts ?? []).map((d) => ({
      draftId: d.draftId,
      label: d.label,
      to: d.to,
      subject: d.subject,
      body: d.body,
      attachments: d.attachments.map((a) => ({ name: a.name, size: a.size })),
      ...status(d),
    })),
    notDrafted: b.batch.notDrafted,
    alreadySent: b.alreadySent ?? [],
  };
}
