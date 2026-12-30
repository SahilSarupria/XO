import { capture, isSandbox, sandboxMessageId } from '../sandbox/sandbox.js';
/**
 * ADR 0089, ADR 0090 — what XO does itself for a plan it built from a goal, run by run:
 *
 *   gather_records  run the plan's steps over the documents (lists, files, conditions, groups, the model's judgments): a batch,
 *                   kept per run
 *   draft_messages  prepare what would leave the workspace: one email per address, and each row for a destination; what was
 *                   sent before (same recipients or destination, same content) is not prepared again
 *   send_messages   exactly this run's prepared emails and rows, only after the approval step said approved; emails only while
 *                   sending is switched on for the workflow; a send in doubt is never repeated by XO
 *   send_alert      the run's digest or alert, to the workspace's own people (while sending is on)
 *   file_documents  each row's documents filed into the folder the plan names
 *   write_report    the run's table, as CSV, kept with the run
 *
 * Everything a run produced is kept under the workflow's engine folder. Audit carries ids and counts, never a value.
 */
import { sendLedgerDir } from '../email/send-ledger.js';
import { suppressedContacts } from '../protection/data-requests.js';
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { runMaxRows } from '../capabilities/operations.js';
import { join } from 'node:path';
import type { AdapterCredential } from '@xo/adapters';
import { ConnectorError, CredentialError, type Json } from '@xo/connectors';
import {
  asPipeline,
  executePlan,
  reportRows,
  followUpWords,
  waitUntil,
  waitWords,
  type AnyBoundPlan,
  type BoundPlan,
  type PlanBatch,
  type PlanCall,
  type PlanMessage,
  type PlanWorkspace,
} from '@xo/understanding';
import type { ProviderFactory } from '../chat/model-provider.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { callDestination } from './destinations.js';
import { fileApproved, filingSummary, prepareFiling, type FiledOutcome, type PreparedFiling } from './drive-filing.js';
import { modelJudge } from './judge.js';
import { planMembers } from './members.js';
import type { AuditService } from '../audit/audit-service.js';
import { engineDir, type XoImplementation } from '../constructed/engine.js';
import { readRetry, type RetryRecord } from '../constructed/run-control.js';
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
  /** RT11: a reminder answers the email first sent (its Message-ID), so it lands in the same thread. */
  readonly inReplyTo?: string;
}

export interface CallDraft extends PlanCall {
  readonly callId: string;
  readonly fingerprint: string;
}

export interface RunBatch {
  readonly runId: string;
  readonly at: string;
  readonly asOf: string;
  readonly batch: PlanBatch;
  readonly drafts?: readonly PlanDraft[];
  readonly calls?: readonly CallDraft[];
  readonly alreadyCalled?: number;
  readonly alert?: { readonly outcome: string };
  readonly filed?: number;
  /** G2g: the documents this run would file into a person's drive, prepared with the drafts: what a person approves. */
  readonly filingOut?: PreparedFiling;
  /** G2g: what happened to each of them, by filing id, kept as it happened. */
  readonly filedOut?: Readonly<Record<string, FiledOutcome>>;
  readonly filedSummary?: string;
  /** RT11: the reminders drafted after the wait for replies, and who had replied by then. */
  readonly reminders?: readonly PlanDraft[];
  readonly replied?: readonly string[];
  /** Emails not drafted because the same email was sent (or may have been sent) before. */
  readonly alreadySent?: readonly { readonly label: string; readonly at: string; readonly inDoubt: boolean; readonly bounced?: boolean }[];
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
  /** C6: the mail server reported it could not deliver the message (a bounce read from the sending mailbox). */
  | {
      readonly type: 'bounced';
      readonly at: string;
      readonly draftId: string;
      readonly fingerprint: string;
      readonly messageId: string;
      readonly status?: string;
      readonly recipients: number;
      readonly why: string;
    }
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
  /** The model a plan's judgment steps use (ADR 0090); absent: those columns stay empty. */
  readonly providerFor?: ProviderFactory;
}

const dirOf = (c: PlanContext, workflowId: string) =>
  engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);
const RUN_ID = /^[A-Za-z0-9_.:-]{1,120}$/;

/**
 * ADR 0094: the rows one run is about, when something outside said which (an application's event naming its record): the rows
 * whose `column` holds one of `values`. Written before the run starts, read once by its first step.
 */
export interface RunFocus {
  readonly column: string;
  readonly values: readonly string[];
  readonly because: string;
}
const focusFile = (c: PlanContext, workflowId: string, runId: string) => {
  if (!RUN_ID.test(runId)) throw new Error('invalid run id');
  return join(dirOf(c, workflowId), 'focus', `${runId}.json`);
};
export async function writeFocus(c: PlanContext, workflowId: string, runId: string, focus: RunFocus): Promise<void> {
  await mkdir(join(dirOf(c, workflowId), 'focus'), { recursive: true });
  await writeFile(focusFile(c, workflowId, runId), JSON.stringify(focus));
}
async function readFocus(c: PlanContext, workflowId: string, runId: string): Promise<RunFocus | undefined> {
  try {
    return JSON.parse(await readFile(focusFile(c, workflowId, runId), 'utf8')) as RunFocus;
  } catch {
    return undefined;
  }
}
/**
 * G9: the event that started a run (an application's event, an inbound webhook): its fields, flattened (`data.object.amount`),
 * scalars only, at most 100, each value at most 1,000 characters. Written before the run starts; its first step reads them, so a
 * message can say `{event.amount}`; the run's record shows them.
 */
export interface RunEvent {
  readonly source: 'application_event' | 'webhook';
  /** The event's name as its sender gave it (an application's declared event, or the hook's id). */
  readonly name: string;
  readonly eventId?: string;
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
}
const EVENT_KEY = /^[A-Za-z0-9_-]{1,64}$/;
/** An event's body as flat fields: nested objects joined with dots (up to 4 deep); arrays and over-long values left out. */
export function eventFields(body: unknown, max = 100): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  const walk = (v: unknown, path: string, depth: number): void => {
    if (Object.keys(out).length >= max) return;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) {
      if (path !== '') out[path] = v as never;
    } else if (typeof v === 'string') {
      if (path !== '' && v.length <= 1000) out[path] = v;
    } else if (typeof v === 'object' && !Array.isArray(v) && depth < 4) {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (!EVENT_KEY.test(k)) continue;
        walk(x, path === '' ? k : `${path}.${k}`, depth + 1);
      }
    }
  };
  walk(body, '', 0);
  return out;
}
const eventFile = (c: PlanContext, workflowId: string, runId: string) => {
  if (!RUN_ID.test(runId)) throw new Error('invalid run id');
  return join(dirOf(c, workflowId), 'event', `${runId}.json`);
};
export async function writeRunEvent(c: PlanContext, workflowId: string, runId: string, e: RunEvent): Promise<void> {
  await mkdir(join(dirOf(c, workflowId), 'event'), { recursive: true });
  await writeFile(eventFile(c, workflowId, runId), JSON.stringify(e), { mode: 0o600 });
}
export async function readRunEvent(c: PlanContext, workflowId: string, runId: string): Promise<RunEvent | undefined> {
  try {
    return JSON.parse(await readFile(eventFile(c, workflowId, runId), 'utf8')) as RunEvent;
  } catch {
    return undefined;
  }
}
const keyNorm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The workspace as one run sees it when it is focused: each list holding the column keeps only the rows with those values. */
export function focusWorkspace(ws: PlanWorkspace, focus: RunFocus): PlanWorkspace {
  const want = new Set(focus.values.map((v) => v.trim()));
  return {
    ...ws,
    datasets: ws.datasets.map((d) => {
      const key = Object.keys(d.values).find((k) => keyNorm(k) === keyNorm(focus.column));
      if (key === undefined) return d;
      const keep = d.values[key]!.map((v, i) => (want.has(v.value.trim()) ? i : -1)).filter((i) => i >= 0);
      return {
        ...d,
        values: Object.fromEntries(Object.entries(d.values).map(([k, vs]) => [k, keep.map((i) => vs[i]!).filter((x) => x !== undefined)])),
      };
    }),
  };
}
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
/** V6: the runs a plan workflow gathered rows for, newest first, gathered at or after `since` (at most `max`). */
export async function listRunBatches(c: PlanContext, workflowId: string, since: string, max = 500): Promise<RunBatch[]> {
  const dir = join(dirOf(c, workflowId), 'batches');
  const names = (await readdir(dir).catch(() => [] as string[])).filter((n) => n.endsWith('.json'));
  const out: RunBatch[] = [];
  for (const n of names) {
    const b = await readFile(join(dir, n), 'utf8')
      .then((t) => JSON.parse(t) as RunBatch)
      .catch(() => undefined);
    if (b !== undefined && b.at >= since) out.push(b);
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, max);
}
const batchLocks = new Map<string, Promise<unknown>>();

/**
 * G2d: steps of one run may run at the same time (a draft, an alert and filing after the same reads), and each keeps what it did
 * in the run's one batch record. One write at a time per run; a step's change is applied to the record as it is now, never to a
 * copy it read when it started; each is written to a new file put in place of the old, so a reader never sees half of one.
 */
function inTurn(f: string, write: () => Promise<void>): Promise<void> {
  const turn = (batchLocks.get(f) ?? Promise.resolve()).catch(() => undefined).then(write);
  batchLocks.set(f, turn);
  return turn.finally(() => {
    if (batchLocks.get(f) === turn) batchLocks.delete(f);
  });
}

async function writeWhole(f: string, b: RunBatch): Promise<void> {
  await mkdir(join(f, '..'), { recursive: true });
  const tmp = `${f}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(b));
  await rename(tmp, f);
}

export async function writeBatch(c: PlanContext, workflowId: string, b: RunBatch): Promise<void> {
  const f = batchFile(c, workflowId, b.runId);
  await inTurn(f, () => writeWhole(f, b));
}

/** G2d: one step's own fields of a run's batch record, set on the record as it is now. */
async function updateBatch(c: PlanContext, workflowId: string, runId: string, change: (latest: RunBatch) => RunBatch): Promise<void> {
  const f = batchFile(c, workflowId, runId);
  await inTurn(f, async () => {
    const latest = await readBatch(c, workflowId, runId);
    if (latest === undefined) throw new Error('this run has no records gathered yet');
    await writeWhole(f, change(latest));
  });
}

export async function messageEvents(c: PlanContext, workflowId: string): Promise<MessageEvent[]> {
  return (await readFile(join(dirOf(c, workflowId), 'messages.jsonl'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as MessageEvent);
}
/** C6: a bounce read from the sending mailbox, recorded against the message it names (never twice for one report). */
export async function recordMessageBounce(
  c: Pick<PlanContext, 'workspace' | 'dataConfig' | 'env'>,
  workflowId: string,
  messageId: string,
  report: { readonly status?: string; readonly recipients: number },
): Promise<boolean> {
  const events = await messageEvents(c as PlanContext, workflowId);
  const sent = events.find((e): e is Extract<MessageEvent, { type: 'sent' }> => e.type === 'sent' && e.messageId === messageId);
  if (sent === undefined) return false;
  if (events.some((e) => e.type === 'bounced' && e.messageId === messageId)) return true;
  await appendEvent(c as PlanContext, workflowId, {
    type: 'bounced',
    at: new Date().toISOString(),
    draftId: sent.draftId,
    fingerprint: sent.fingerprint,
    messageId,
    ...(report.status !== undefined ? { status: report.status } : {}),
    recipients: report.recipients,
    why: `the mail server could not deliver it${report.status !== undefined ? ` (status ${report.status})` : ''}`,
  });
  return true;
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

export const fingerprintOf = (m: PlanMessage): string =>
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
function approvalSummary(drafts: readonly PlanDraft[], b: RunBatch, plan?: BoundPlan): string {
  const calls = b.calls ?? [];
  const callLine =
    plan?.destination !== undefined && calls.length > 0
      ? ` ${plural(calls.length, 'row')} to ${plan.destination.name}: ${calls
          .slice(0, 15)
          .map((x) => x.label)
          .join('; ')}${calls.length > 15 ? ` …and ${calls.length - 15} more` : ''}.`
      : plan?.destination !== undefined
        ? ` Nothing to send to ${plan.destination.name}${(b.alreadyCalled ?? 0) > 0 ? ` (${plural(b.alreadyCalled!, 'row')} sent before)` : ''}.`
        : '';
  return `${emailSummary(drafts, b, plan)}${callLine}`;
}

function emailSummary(drafts: readonly PlanDraft[], b: RunBatch, plan?: BoundPlan): string {
  if (plan !== undefined && plan.message === undefined) return '';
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

/** The id of a run's alert email (one per run, so a repeat of the step finds it). */
export const alertDraftId = (workflowId: string, runId: string): string =>
  `pa_${createHash('sha256').update(`${workflowId}:${runId}`).digest('hex').slice(0, 20)}`;

/**
 * ADR 0097: a retry's records: the earlier run's rows that something failed for, with exactly the emails and rows that were
 * refused or not sent (as they were worded and approved then), and its alert when that was not emailed. Nothing else: no filing,
 * no row whose email went.
 */
export function retryBatch(before: RunBatch, r: RetryRecord): PlanBatch {
  const keep = [...new Set(r.rows ?? [])]
    .filter((i) => Number.isInteger(i) && i >= 0 && i < before.batch.items.length)
    .sort((a, b) => a - b);
  const at = new Map(keep.map((old, i) => [old, i] as const));
  const remap = (records: readonly number[]) => records.filter((x) => at.has(x)).map((x) => at.get(x)!);
  const drafts = new Set(r.drafts ?? []);
  const calls = new Set(r.calls ?? []);
  const message = (d: PlanDraft): PlanMessage => ({
    records: remap(d.records),
    label: d.label,
    to: d.to,
    subject: d.subject,
    body: d.body,
    attachments: d.attachments,
  });
  const { alert, ...rest } = before.batch;
  return {
    ...rest,
    read: keep.length,
    items: keep.map((i) => before.batch.items[i]!),
    counts: [{ step: 'retry', rows: keep.length }],
    messages: (before.drafts ?? []).filter((d) => drafts.has(d.draftId)).map(message),
    calls: (before.calls ?? [])
      .filter((x) => calls.has(x.callId))
      .map((x) => ({ records: remap(x.records), label: x.label, body: x.body })),
    notDrafted: [],
    filings: [],
    documentsSeen: [],
    ...(r.alert === true && alert !== undefined ? { alert } : {}),
  };
}

/** The operations of one approved plan. */
export function planOperations(c: PlanContext, workflowId: string, stored: AnyBoundPlan): XoImplementation {
  const plan = asPipeline(stored);
  const load = async (runId: string): Promise<RunBatch> => {
    const b = await readBatch(c, workflowId, runId);
    if (b === undefined) throw new Error('this run has no records gathered yet');
    return b;
  };
  return {
    gather_records: async (args, ctx) => {
      const existing = await readBatch(c, workflowId, ctx.runId);
      if (existing !== undefined) return { records: existing.batch.items.length, summary: gatherSummary(existing.batch) };
      // ADR 0097: a retry takes the earlier run's failed rows as they were, not the documents again
      const retry = await readRetry({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, workflowId, ctx.runId);
      if (retry !== undefined) {
        const before = await readBatch(c, workflowId, retry.of);
        if (before === undefined) throw new Error('the run this retries has no records left to retry');
        const batch = retryBatch(before, retry);
        await writeBatch(c, workflowId, { runId: ctx.runId, at: new Date().toISOString(), asOf: before.asOf, batch });
        return {
          records: batch.items.length,
          summary: `Again, only what did not go in the earlier run: ${plural(batch.messages.length, 'email')}${batch.calls.length > 0 ? `, ${plural(batch.calls.length, 'row')}` : ''}${batch.alert !== undefined ? ', the alert' : ''}, over ${plural(batch.items.length, 'row')}.`,
        };
      }
      const asOf =
        typeof args['asOf'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args['asOf']) ? args['asOf'] : new Date().toISOString().slice(0, 10);
      const onlyNew = plan.stages.some((s) => s.op === 'documents' && s.onlyNew);
      const seen = onlyNew ? await readSeen(c, workflowId) : undefined;
      const members = await planMembers(c.workspace, c.by);
      const focus = await readFocus(c, workflowId, ctx.runId);
      const started = await readRunEvent(c, workflowId, ctx.runId);
      const view = await planWorkspace(c.workspace, c.dataConfig);
      const batch = await executePlan(plan, focus !== undefined ? focusWorkspace(view, focus) : view, {
        today: asOf,
        rowLimit: runMaxRows(c.env),
        ...(started !== undefined
          ? { event: Object.fromEntries(Object.entries(started.fields).map(([k, v]) => [k, v === null ? '' : String(v)])) }
          : {}),
        ...(c.providerFor !== undefined && plan.stages.some((s) => s.op === 'judge')
          ? {
              judge: modelJudge({
                workspace: c.workspace,
                dataConfig: c.dataConfig,
                env: c.env,
                providerFor: c.providerFor,
                runId: ctx.runId,
              }),
            }
          : {}),
        ...(seen !== undefined ? { seen } : {}),
        members,
      });
      if ('problem' in batch) throw new Error(batch.problem);
      await writeBatch(c, workflowId, { runId: ctx.runId, at: new Date().toISOString(), asOf, batch });
      // documents taken in by this run are not taken in again
      if (onlyNew && batch.documentsSeen.length > 0) await writeSeen(c, workflowId, new Set([...(seen ?? []), ...batch.documentsSeen]));
      return { records: batch.items.length, summary: gatherSummary(batch) };
    },
    draft_messages: async (_args, ctx) => {
      // G2g: the documents for the person's drive are prepared with the drafts, so one approval covers both
      const out = plan.filing?.drive;
      let filing: PreparedFiling | undefined;
      if (out !== undefined) {
        const now = await load(ctx.runId);
        filing = now.filingOut ?? (await prepareFiling(c, workflowId, out, now.batch.filings));
        if (now.filingOut === undefined) {
          const prepared = filing;
          await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, filingOut: l.filingOut ?? prepared }));
        }
      }
      const filingOutputs: Record<string, number | string> =
        filing !== undefined ? { files: filing.files.length, filing: filingSummary(filing) } : {};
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
        // G13: an email held because the same one went before is not reached if that one bounced (it is not sent again either)
        const bouncedPrints = new Set(events.filter((e) => e.type === 'bounced').map((e) => e.fingerprint));
        const alreadySent: { label: string; at: string; inDoubt: boolean; bounced?: boolean }[] = [];
        for (const m of b.batch.messages) {
          const fingerprint = fingerprintOf(m);
          const before = sent.get(fingerprint);
          if (before !== undefined)
            alreadySent.push({ label: m.label, ...before, ...(bouncedPrints.has(fingerprint) ? { bounced: true } : {}) });
          else drafts.push({ ...m, draftId: `pd_${randomBytes(10).toString('hex')}`, fingerprint });
        }
        // rows for a destination: one sent before (same destination, same content), or whose send is in doubt, is not prepared
        // again; one the destination refused (nothing taken) may be prepared and approved again
        const called = new Set(
          events
            .filter((e) => e.type === 'sent' || ((e.type === 'send_started' || e.type === 'uncertain') && !failed.has(e.draftId)))
            .map((e) => e.fingerprint),
        );
        const calls: CallDraft[] = [];
        let alreadyCalled = 0;
        for (const x of plan.destination !== undefined ? b.batch.calls : []) {
          const fingerprint = createHash('sha256')
            .update(JSON.stringify({ d: plan.destination!.id, e: plan.destination!.event, b: x.body }))
            .digest('hex');
          if (called.has(fingerprint)) alreadyCalled++;
          else calls.push({ ...x, callId: `pc_${randomBytes(10).toString('hex')}`, fingerprint });
        }
        const next: RunBatch = { ...b, drafts, alreadySent, calls, alreadyCalled };
        await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, drafts, alreadySent, calls, alreadyCalled }));
        const at = new Date().toISOString();
        for (const d of drafts)
          await appendEvent(c, workflowId, { type: 'drafted', at, runId: ctx.runId, draftId: d.draftId, fingerprint: d.fingerprint });
        return {
          count: drafts.length + calls.length,
          summary: `${approvalSummary(drafts, next, plan)}${await sendingNote(c, workflowId, drafts.length, plan)}`,
          ...filingOutputs,
        };
      }
      return {
        count: b.drafts.length + (b.calls ?? []).length,
        summary: `${approvalSummary(b.drafts, b, plan)}${await sendingNote(c, workflowId, b.drafts.length, plan)}`,
        ...filingOutputs,
      };
    },
    // G2e: the moment the wait before sending ends, worked out once (its output is journaled, so a restart keeps it)
    plan_wait: async () => {
      if (plan.wait === undefined) return { until: new Date().toISOString(), summary: 'No wait' };
      const until = waitUntil(plan.wait, new Date(), await workspaceHolidays(c));
      return {
        until: until.toISOString(),
        summary: `Sending ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC, after ${waitWords(plan.wait)}`,
      };
    },
    // RT11: the wait for replies ends this long after the emails went (holidays and weekends skipped for working days)
    follow_up_when: async (args) => {
      if (plan.followUp === undefined || args['decision'] !== 'approved')
        return { until: new Date().toISOString(), summary: 'No follow-up' };
      const until = waitUntil(plan.followUp, new Date(), await workspaceHolidays(c));
      return {
        until: until.toISOString(),
        summary: `Waiting for replies until ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC (${followUpWords(plan.followUp)})`,
      };
    },
    // RT11: for each email this run sent that did not bounce and has no reply in a connected mailbox, a reminder in its thread
    draft_reminders: async (args, ctx) => {
      if (plan.followUp === undefined || args['decision'] !== 'approved') return { count: 0, summary: 'No reminders: nothing was sent.' };
      const b = await load(ctx.runId);
      if (b.reminders !== undefined) return { count: b.reminders.length, summary: reminderSummary(b.reminders, b.replied ?? []) };
      const events = await messageEvents(c, workflowId);
      const bounced = new Set(events.filter((e) => e.type === 'bounced').map((e) => e.draftId));
      const sent = new Map(
        events.filter((e): e is Extract<MessageEvent, { type: 'sent' }> => e.type === 'sent').map((e) => [e.draftId, e] as const),
      );
      const went = (b.drafts ?? []).filter((d) => sent.has(d.draftId) && !bounced.has(d.draftId));
      const first = went.reduce((m, d) => (sent.get(d.draftId)!.at < m ? sent.get(d.draftId)!.at : m), new Date().toISOString());
      const answered = await repliedTo(c, new Set(went.map((d) => sent.get(d.draftId)!.messageId)), first);
      const f = plan.followUp;
      const reminders: PlanDraft[] = [];
      const replied: string[] = [];
      for (const d of went) {
        const messageId = sent.get(d.draftId)!.messageId;
        if (answered.has(messageId)) {
          replied.push(d.label);
          continue;
        }
        const subject = /^re:/i.test(d.subject) ? d.subject : `Re: ${d.subject}`.slice(0, 200);
        const body = `${f.body.split('\n---\n')[0]}\n\n---\n${d.body}`;
        reminders.push({
          records: d.records,
          label: d.label,
          to: d.to,
          subject,
          body,
          attachments: [],
          draftId: `pd_${randomBytes(10).toString('hex')}`,
          fingerprint: createHash('sha256').update(`reminder\u0000${d.fingerprint}`).digest('hex'),
          ...(/^<[^<>\s]+>$/.test(messageId) ? { inReplyTo: messageId } : {}),
        });
      }
      await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, reminders, replied }));
      return { count: reminders.length, summary: reminderSummary(reminders, replied) };
    },
    send_reminders: async (args, ctx) => {
      if (args['decision'] !== 'approved') return { sent: 0, summary: 'No reminder was sent: they were not approved.' };
      const b = await load(ctx.runId);
      const outcomes: { label: string; outcome: string; why?: string }[] = [];
      for (const r of (b.reminders ?? []).slice(0, 500)) outcomes.push({ label: r.label, ...(await sendOne(c, workflowId, ctx.runId, r)) });
      const sentN = outcomes.filter((o) => o.outcome === 'sent').length;
      const other = outcomes.filter((o) => o.outcome !== 'sent');
      return {
        sent: sentN,
        summary: `${plural(sentN, 'reminder')} sent.${
          other.length > 0
            ? ` Not sent: ${other
                .slice(0, 10)
                .map((o) => `${o.label} (${o.why ?? o.outcome})`)
                .join('; ')}.`
            : ''
        }`,
      };
    },
    send_messages: async (args, ctx) => {
      // the engine runs this only after the approval step said approved; checked again here, and only this run's drafts
      if (args['decision'] !== 'approved') return { sent: 0, summary: 'Nothing was sent: it was not approved.' };
      const b = await load(ctx.runId);
      const drafts = (b.drafts ?? []).slice(0, 500);
      const outcomes: { label: string; outcome: string; why?: string }[] = [];
      for (const d of drafts) outcomes.push({ label: d.label, ...(await sendOne(c, workflowId, ctx.runId, d)) });
      const callOutcomes: { label: string; outcome: string; why?: string }[] = [];
      for (const x of (b.calls ?? []).slice(0, 1000))
        callOutcomes.push({ label: x.label, ...(await callOne(c, workflowId, ctx.runId, plan, x)) });
      const sent = outcomes.filter((o) => o.outcome === 'sent').length;
      const delivered = callOutcomes.filter((o) => o.outcome === 'sent').length;
      const other = [...outcomes, ...callOutcomes].filter((o) => o.outcome !== 'sent');
      return {
        sent: sent + delivered,
        summary: `${plan.message?.send === true ? `${plural(sent, 'email')} sent.` : ''}${plan.destination !== undefined ? ` ${plural(delivered, 'row')} sent to ${plan.destination.name}.` : ''}${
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
    send_alert: async (_args, ctx) => {
      const b = await load(ctx.runId);
      if (b.alert !== undefined) return { outcome: b.alert.outcome };
      const a = b.batch.alert;
      let outcome: string;
      if (plan.alert === undefined || a === undefined) outcome = 'nothing found: no alert';
      else if (a.to.length === 0) outcome = 'no one to tell: the people it names are no longer in the workspace';
      else {
        const r = await sendOne(c, workflowId, ctx.runId, {
          draftId: alertDraftId(workflowId, ctx.runId),
          fingerprint: createHash('sha256').update(`alert:${workflowId}:${ctx.runId}`).digest('hex'),
          records: [],
          label: 'alert',
          to: a.to,
          subject: a.subject,
          body: a.body,
          attachments: [],
        });
        outcome = r.outcome === 'sent' ? `emailed to ${plural(a.to.length, 'person', 'people')}` : `not emailed: ${r.why}`;
      }
      await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, alert: { outcome } }));
      return { outcome };
    },
    file_documents: async (args, ctx) => {
      const b = await load(ctx.runId);
      // G2g: into the person's own drive, only what was approved, each read back
      if (plan.filing?.drive !== undefined) {
        if (b.filed !== undefined) return { filed: b.filed, summary: b.filedSummary ?? '' };
        if (args['decision'] !== 'approved' || b.filingOut === undefined)
          return { filed: 0, summary: 'Nothing was filed: it was not approved.' };
        const r = await fileApproved(c, workflowId, ctx.runId, b.filingOut, b.filedOut ?? {}, async (id, o) =>
          updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, filedOut: { ...(l.filedOut ?? {}), [id]: o } })),
        );
        await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, filed: r.filed, filedSummary: r.summary }));
        return r;
      }
      if (b.filed !== undefined) return { filed: b.filed };
      const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
      let filed = 0;
      const at = new Date().toISOString();
      for (const f of b.batch.filings.slice(0, 5000)) {
        const r = await store.file(f.sourceId, { folder: f.folder, at, by: `workflow:${workflowId}` });
        if (r.ok) filed++;
      }
      await updateBatch(c, workflowId, ctx.runId, (l) => ({ ...l, filed }));
      return { filed };
    },
  };
}

/** Documents a plan already took in (for plans that take only new documents). */
async function readSeen(c: PlanContext, workflowId: string): Promise<Set<string>> {
  try {
    return new Set(JSON.parse(await readFile(join(dirOf(c, workflowId), 'seen.json'), 'utf8')) as string[]);
  } catch {
    return new Set();
  }
}
async function writeSeen(c: PlanContext, workflowId: string, seen: ReadonlySet<string>): Promise<void> {
  await mkdir(dirOf(c, workflowId), { recursive: true });
  await writeFile(join(dirOf(c, workflowId), 'seen.json'), JSON.stringify([...seen].slice(-50_000)));
}

/** One row to the plan's destination: recorded before and after, never repeated when its outcome is in doubt. */
async function callOne(c: PlanContext, workflowId: string, runId: string, plan: BoundPlan, x: CallDraft): Promise<Outcome> {
  const d = plan.destination!;
  const events = await messageEvents(c, workflowId);
  // sent before, or a send of it is in doubt (started, never known to have been refused): never sent again by XO
  const refused = new Set(events.filter((e) => e.type === 'failed').map((e) => e.draftId));
  if (
    events.some(
      (e) =>
        e.fingerprint === x.fingerprint &&
        e.draftId !== x.callId &&
        (e.type === 'sent' || ((e.type === 'send_started' || e.type === 'uncertain') && !refused.has(e.draftId))),
    )
  )
    return { outcome: 'skipped', why: 'this row was already sent, or its send is in doubt' };
  if (events.some((e) => e.draftId === x.callId && e.type !== 'drafted')) return { outcome: 'skipped', why: 'already tried in this run' };
  await appendEvent(c, workflowId, {
    type: 'send_started',
    at: new Date().toISOString(),
    runId,
    draftId: x.callId,
    fingerprint: x.fingerprint,
    by: c.by,
  });
  try {
    const text = `${d.event}: ${Object.entries(x.body)
      .map(([k, v]) => `${k}: ${v}`)
      .join(' · ')}`;
    const r = await callDestination(
      c,
      d.id,
      { event: d.event, body: x.body, idempotencyKey: x.fingerprint.slice(0, 40), text },
      c.endpoints?.egress,
    );
    const at = new Date().toISOString();
    if (r.ok) {
      await appendEvent(c, workflowId, {
        type: 'sent',
        at,
        draftId: x.callId,
        fingerprint: x.fingerprint,
        messageId: `status ${r.status}`,
      });
      return { outcome: 'sent', messageId: `status ${r.status}` };
    }
    // refused by the other side (a 4xx): it was not accepted
    await appendEvent(c, workflowId, {
      type: 'failed',
      at,
      draftId: x.callId,
      fingerprint: x.fingerprint,
      why: `refused (status ${r.status})`,
    });
    return { outcome: 'failed', why: `refused (status ${r.status})` };
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    await appendEvent(c, workflowId, {
      type: 'uncertain',
      at: new Date().toISOString(),
      draftId: x.callId,
      fingerprint: x.fingerprint,
      why,
    });
    return { outcome: 'uncertain', why };
  }
}

/** Said to the person approving when approving would send nothing yet. */
async function sendingNote(c: PlanContext, workflowId: string, drafts: number, plan: BoundPlan): Promise<string> {
  // emails need the switch; rows for a destination need only the approval
  if (drafts === 0 || plan.message?.send !== true) return '';
  const s = await readSending(c, workflowId);
  return s?.state === 'on' ? '' : ' Sending is switched off for this workflow: approving sends nothing until a manager switches it on.';
}

function gatherSummary(b: PlanBatch): string {
  const files =
    b.files !== undefined ? ` Files: ${b.files.withOne} with one, ${b.files.withSeveral} with several, ${b.files.withNone} with none.` : '';
  const judged =
    b.judged !== undefined
      ? b.judged.noModel
        ? ' No model was there to fill the columns it fills.'
        : b.judged.unanswered > 0
          ? ` The model left ${plural(b.judged.unanswered, 'row')} unanswered.`
          : ''
      : '';
  return `${plural(b.items.length, 'row')} of ${b.read} kept.${files}${judged}`;
}

type Outcome =
  | { readonly outcome: 'sent'; readonly messageId: string }
  | { readonly outcome: 'skipped' | 'stopped' | 'failed' | 'uncertain'; readonly why: string };

export async function sendOne(c: PlanContext, workflowId: string, runId: string, d: PlanDraft): Promise<Outcome> {
  // D7: in a sandbox the email is captured, exactly as it would go, and marked sent; nothing is delivered and no credential is needed
  if (isSandbox(c.workspace)) {
    const events = await messageEvents(c, workflowId);
    if (events.some((e) => e.type === 'sent' && e.fingerprint === d.fingerprint))
      return { outcome: 'skipped', why: 'this email was already sent' };
    const messageId = sandboxMessageId();
    const at = new Date().toISOString();
    await capture(c.workspace, c.dataConfig, {
      kind: 'mail',
      at,
      messageId,
      workflowId,
      runId,
      to: d.to,
      subject: d.subject,
      body: d.body,
      attachments: d.attachments.map((x) => x.name),
      ...(d.inReplyTo !== undefined ? { inReplyTo: d.inReplyTo } : {}),
    });
    await appendEvent(c, workflowId, { type: 'sent', at, draftId: d.draftId, fingerprint: d.fingerprint, messageId });
    return { outcome: 'sent', messageId };
  }
  // re-read the switch before every email: switching it off stops the batch at the next one
  const sending = await readSending(c, workflowId);
  if (sending?.state !== 'on' || sending.credentialId === undefined) {
    // nothing left the workspace: recorded as not sent, so the run says so and a retry can take it once sending is on
    const why = 'sending is switched off for this workflow';
    await appendEvent(c, workflowId, { type: 'failed', at: new Date().toISOString(), draftId: d.draftId, fingerprint: d.fingerprint, why });
    return { outcome: 'stopped', why };
  }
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
    ledgerDir: sendLedgerDir(c.dataConfig.dataRootDir, c.workspace.workspaceId),
    suppressed: () => suppressedContacts(c.workspace, c.dataConfig),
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
      ...(d.inReplyTo !== undefined ? { inReplyTo: d.inReplyTo } : {}),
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
    table: {
      headers: b.batch.headers.slice(0, 12),
      rows: b.batch.items.slice(0, 50).map((it) => b.batch.headers.slice(0, 12).map((h) => (it.values[h] ?? '').slice(0, 200))),
      total: b.batch.items.length,
    },
    calls: (b.calls ?? []).map((x) => {
      const last = [...events].reverse().find((e) => e.draftId === x.callId && e.type !== 'drafted');
      return {
        label: x.label,
        status: last === undefined ? 'prepared' : last.type === 'send_started' ? 'in_doubt' : last.type,
        ...(last !== undefined && 'why' in last ? { why: last.why } : {}),
      };
    }),
    ...(b.alert !== undefined ? { alert: b.alert.outcome } : {}),
    ...(b.filed !== undefined ? { filed: b.filed } : {}),
    // G2g: each document for the person's drive, and what happened to it
    ...(b.filingOut !== undefined
      ? {
          filing: {
            drive: b.filingOut.drive.name,
            provider: b.filingOut.drive.provider,
            alreadyFiled: b.filingOut.alreadyFiled,
            notPrepared: b.filingOut.notPrepared,
            ...(b.filedSummary !== undefined ? { summary: b.filedSummary } : {}),
            files: b.filingOut.files.slice(0, 500).map((f) => {
              const o = b.filedOut?.[f.filingId];
              return {
                name: f.name,
                folder: f.folder,
                size: f.size,
                status: o === undefined ? ('prepared' as const) : o.state === 'sending' ? ('in_doubt' as const) : o.state,
                ...(o?.state === 'filed' ? { filedAs: o.name, checked: o.checked, ...(o.link !== undefined ? { link: o.link } : {}) } : {}),
                ...(o !== undefined && 'why' in o ? { why: o.why } : {}),
              };
            }),
          },
        }
      : {}),
  };
}

const reminderSummary = (reminders: readonly PlanDraft[], replied: readonly string[]): string =>
  `${plural(reminders.length, 'reminder')} to those who have not replied${
    reminders.length > 0
      ? `: ${reminders
          .slice(0, 10)
          .map((r) => `${r.label} → ${r.to.join(', ')}`)
          .join('; ')}${reminders.length > 10 ? ', …' : ''}`
      : ''
  }.${replied.length > 0 ? ` Replied: ${replied.slice(0, 10).join(', ')}${replied.length > 10 ? ', …' : ''}.` : ''}`;

/** RT11: the workspace's own holidays (settings), for waits counted in working days. */
export async function workspaceHolidays(c: Pick<PlanContext, 'workspace' | 'dataConfig'>): Promise<ReadonlySet<string>> {
  const { FsSettingsStore } = await import('../settings/fs-settings-store.js');
  const { workspaceStateStore } = await import('../workspace/workspace-context.js');
  const settings = await new FsSettingsStore(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId)
    .get()
    .catch(() => undefined);
  return new Set(settings?.holidays ?? []);
}

/**
 * RT11: which of `messageIds` have a reply among the workspace's messages (each message a connected mailbox brought in is an
 * `.eml` source): a message whose In-Reply-To or References names one of them, received after `since`. The newest 5,000 are read.
 */
export async function repliedTo(
  c: Pick<PlanContext, 'workspace' | 'dataConfig'>,
  messageIds: ReadonlySet<string>,
  since: string,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (messageIds.size === 0) return out;
  const { parseEmail } = await import('@xo/compiler');
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const listed = await store.list();
  if (!listed.ok) return out;
  const emails = listed.value
    .filter((r) => r.extension === '.eml' && r.retired === undefined && r.createdAt >= since.slice(0, 10))
    .slice(-5000);
  for (const r of emails) {
    const bytes = await store.getContent(r.sourceId);
    if (!bytes.ok) continue;
    const m = parseEmail(bytes.value);
    const header = (n: string) => m.headers.find((h) => h.name.toLowerCase() === n)?.value ?? '';
    const ids = `${header('in-reply-to')} ${header('references')}`.match(/<[^<>\s]+>/g) ?? [];
    for (const id of ids) if (messageIds.has(id)) out.add(id);
    if (out.size === messageIds.size) break;
  }
  return out;
}
