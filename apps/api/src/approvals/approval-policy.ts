/**
 * V2 — approvals for real teams, on workflows built from goals:
 *
 *   - a quorum: N different people must approve what they were shown (votes count only for the same digest: what is approved
 *     changed, the votes start again); any one of them may reject, which stops it;
 *   - who may decide: named people, or any reviewer; and, if the policy says so, never the person who started the run;
 *   - reassignment: an approval handed to one person (who is told, in their notifications and by mail), and only they, or an
 *     admin, may decide it then;
 *   - a due time: an approval still waiting after `dueHours` is escalated once to `escalateTo` (assigned to them, and told).
 *
 * Everything here is the workspace's own record; the audit log carries ids and counts only.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface ApprovalPolicy {
  /** How many different people must approve (1 to 5). */
  readonly quorum: number;
  /** Who may decide; absent: anyone with the reviewer role. */
  readonly approvers?: readonly string[];
  /** The person who started a run may not approve it. */
  readonly notStarter?: boolean;
  /** An approval waiting longer than this many hours is escalated (1 to 720). */
  readonly dueHours?: number;
  /** Who it is escalated to. */
  readonly escalateTo?: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
}

export interface Vote {
  readonly by: string;
  readonly digest: string;
  readonly at: string;
}

const ID = /^[A-Za-z0-9_.@:+-]{1,200}$/;
const dirOf = (w: WorkspaceRecord, dc: WorkspaceDataConfig, workflowId: string) =>
  join(dc.dataRootDir, w.workspaceId, 'constructed-approvals', workflowId.replace(/[^A-Za-z0-9_-]/g, '_'));
const key = (runId: string, approvalId: string) => `${runId}__${approvalId}`.replace(/[^A-Za-z0-9_-]/g, '_');

export const DEFAULT_POLICY: Omit<ApprovalPolicy, 'updatedBy' | 'updatedAt'> = { quorum: 1 };

export async function readPolicy(w: WorkspaceRecord, dc: WorkspaceDataConfig, workflowId: string): Promise<ApprovalPolicy | undefined> {
  try {
    return JSON.parse(await readFile(join(dirOf(w, dc, workflowId), 'policy.json'), 'utf8')) as ApprovalPolicy;
  } catch {
    return undefined;
  }
}

/** Checks an untrusted body; throws with what is wrong. */
export function parsePolicy(b: Record<string, unknown>, by: string): ApprovalPolicy {
  const bad = (m: string): never => {
    throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
  };
  const extra = Object.keys(b).filter((k) => !['quorum', 'approvers', 'notStarter', 'dueHours', 'escalateTo'].includes(k));
  if (extra.length > 0) bad(`unknown field(s): ${extra.join(', ')}`);
  const quorum = b['quorum'] ?? 1;
  if (typeof quorum !== 'number' || !Number.isInteger(quorum) || quorum < 1 || quorum > 5) bad('"quorum" is 1 to 5');
  const approvers = b['approvers'];
  if (approvers !== undefined) {
    if (
      !Array.isArray(approvers) ||
      approvers.length === 0 ||
      approvers.length > 50 ||
      !approvers.every((x) => typeof x === 'string' && ID.test(x))
    )
      bad('"approvers" is a list of 1 to 50 identity ids');
    if (new Set(approvers as string[]).size < (quorum as number)) bad('"approvers" must name at least as many people as the quorum');
  }
  const dueHours = b['dueHours'];
  if (dueHours !== undefined && (typeof dueHours !== 'number' || !Number.isInteger(dueHours) || dueHours < 1 || dueHours > 720))
    bad('"dueHours" is 1 to 720');
  const escalateTo = b['escalateTo'];
  if (escalateTo !== undefined && (typeof escalateTo !== 'string' || !ID.test(escalateTo))) bad('"escalateTo" is an identity id');
  if ((dueHours === undefined) !== (escalateTo === undefined)) bad('"dueHours" and "escalateTo" go together');
  if (b['notStarter'] !== undefined && typeof b['notStarter'] !== 'boolean') bad('"notStarter" is true or false');
  return {
    quorum: quorum as number,
    ...(approvers !== undefined ? { approvers: [...new Set(approvers as string[])] } : {}),
    ...(b['notStarter'] === true ? { notStarter: true } : {}),
    ...(dueHours !== undefined ? { dueHours: dueHours as number, escalateTo: escalateTo as string } : {}),
    updatedBy: by,
    updatedAt: new Date().toISOString(),
  };
}

export async function writePolicy(w: WorkspaceRecord, dc: WorkspaceDataConfig, workflowId: string, p: ApprovalPolicy): Promise<void> {
  await mkdir(dirOf(w, dc, workflowId), { recursive: true });
  await writeFile(join(dirOf(w, dc, workflowId), 'policy.json'), JSON.stringify(p, null, 2));
}

export async function votesOf(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  workflowId: string,
  runId: string,
  approvalId: string,
): Promise<Vote[]> {
  const text = await readFile(join(dirOf(w, dc, workflowId), `${key(runId, approvalId)}.votes.jsonl`), 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Vote);
}

export async function addVote(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  workflowId: string,
  runId: string,
  approvalId: string,
  v: Vote,
): Promise<void> {
  await mkdir(dirOf(w, dc, workflowId), { recursive: true });
  await appendFile(join(dirOf(w, dc, workflowId), `${key(runId, approvalId)}.votes.jsonl`), `${JSON.stringify(v)}\n`);
}

export interface Assignment {
  readonly to: string;
  readonly by: string;
  readonly at: string;
  /** K9: `directory` — the rule's words, read against the workspace's directory, named this person. */
  readonly why: 'reassigned' | 'escalated' | 'directory';
}

export async function assignmentOf(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  workflowId: string,
  runId: string,
  approvalId: string,
): Promise<Assignment | undefined> {
  try {
    return JSON.parse(await readFile(join(dirOf(w, dc, workflowId), `${key(runId, approvalId)}.assigned.json`), 'utf8')) as Assignment;
  } catch {
    return undefined;
  }
}

export async function assign(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  workflowId: string,
  runId: string,
  approvalId: string,
  a: Assignment,
): Promise<void> {
  await mkdir(dirOf(w, dc, workflowId), { recursive: true });
  await writeFile(join(dirOf(w, dc, workflowId), `${key(runId, approvalId)}.assigned.json`), JSON.stringify(a));
}

/**
 * Whether this person may decide this approval now, and if not, why. `role` is their workspace role; `starter` who started the run.
 */
export function mayDecide(
  p: Pick<ApprovalPolicy, 'approvers' | 'notStarter'> | undefined,
  who: { readonly id: string; readonly admin: boolean },
  starter: string | undefined,
  assigned: Assignment | undefined,
): { ok: true } | { ok: false; why: string; reason: string } {
  if (assigned !== undefined && assigned.to !== who.id && !who.admin)
    return {
      ok: false,
      reason: 'assigned_to_someone_else',
      why: 'this approval is assigned to someone else; they, or an admin, decide it',
    };
  if (p?.approvers !== undefined && !p.approvers.includes(who.id) && assigned?.to !== who.id)
    return { ok: false, reason: 'not_an_approver', why: 'you are not one of the people who approve this workflow' };
  if (p?.notStarter === true && starter !== undefined && starter === who.id)
    return { ok: false, reason: 'started_the_run', why: 'the person who started a run may not approve it here' };
  return { ok: true };
}

const lastEscalationSweep = new Map<string, number>();

/**
 * V2: approvals waiting past their workflow's due time are escalated once: assigned to `escalateTo`, who is told (an
 * `approval.escalated` entry, which their notifications and mail carry). At most every 10 minutes per data directory unless forced.
 */
export async function escalateOverdueApprovals(
  deps: {
    readonly dataConfig: WorkspaceDataConfig;
    readonly workspaces: () => Promise<readonly WorkspaceRecord[]>;
    readonly workflows: (w: WorkspaceRecord) => Promise<readonly { readonly workflowId: string }[]>;
    readonly pending: (
      w: WorkspaceRecord,
      workflowId: string,
    ) => Promise<readonly { readonly runId: string; readonly approvalId: string; readonly requestedAt: string }[]>;
    readonly record: (
      w: WorkspaceRecord,
      e: { runId: string; approvalId: string; workflowId: string; to: string; hours: number },
    ) => Promise<void>;
    /** V9: a reminder to the person who has it (or each approver) when three quarters of its time has gone. */
    readonly remind?: (
      w: WorkspaceRecord,
      e: { runId: string; approvalId: string; workflowId: string; to: string; dueAt: string },
    ) => Promise<void>;
  },
  now: Date,
  force = false,
): Promise<number> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (lastEscalationSweep.get(root) ?? 0) < 600_000) return 0;
  lastEscalationSweep.set(root, now.getTime());
  let escalated = 0;
  for (const w of await deps.workspaces()) {
    for (const wf of await deps.workflows(w).catch(() => [])) {
      const p = await readPolicy(w, deps.dataConfig, wf.workflowId);
      if (p?.dueHours === undefined || p.escalateTo === undefined) continue;
      for (const a of await deps.pending(w, wf.workflowId).catch(() => [])) {
        const hours = (now.getTime() - Date.parse(a.requestedAt)) / 3_600_000;
        if (hours >= p.dueHours * 0.75 && hours < p.dueHours && deps.remind !== undefined) {
          // V9: once, three quarters of the way to its due time
          const marker = join(dirOf(w, deps.dataConfig, wf.workflowId), `${key(a.runId, a.approvalId)}.reminded`);
          const had = await readFile(marker, 'utf8').then(
            () => true,
            () => false,
          );
          if (!had) {
            const holder = await assignmentOf(w, deps.dataConfig, wf.workflowId, a.runId, a.approvalId);
            const to = holder !== undefined ? [holder.to] : (p.approvers ?? []);
            const dueAt = new Date(Date.parse(a.requestedAt) + p.dueHours * 3_600_000).toISOString();
            for (const t of to) await deps.remind(w, { runId: a.runId, approvalId: a.approvalId, workflowId: wf.workflowId, to: t, dueAt });
            await mkdir(dirOf(w, deps.dataConfig, wf.workflowId), { recursive: true });
            await writeFile(marker, now.toISOString());
          }
          continue;
        }
        if (!(hours >= p.dueHours)) continue;
        const current = await assignmentOf(w, deps.dataConfig, wf.workflowId, a.runId, a.approvalId);
        if (current?.why === 'escalated') continue;
        await assign(w, deps.dataConfig, wf.workflowId, a.runId, a.approvalId, {
          to: p.escalateTo,
          by: 'escalation',
          at: now.toISOString(),
          why: 'escalated',
        });
        await deps.record(w, {
          runId: a.runId,
          approvalId: a.approvalId,
          workflowId: wf.workflowId,
          to: p.escalateTo,
          hours: Math.floor(hours),
        });
        escalated++;
      }
    }
  }
  return escalated;
}
