import type { AuditEntry } from '../audit/audit-entry.js';
import { peopleStoreFor } from '../people/people-store.js';
import type { WorkspaceSettings } from '../settings/workspace-settings.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { noticeMailerFor } from './personal-notices.js';

/**
 * U9 — the workspace's notifications (something needs a person to decide, a run failed, a workflow finished), in the app and by
 * mail, as its notification settings say. One rule decides what an audit entry is, for both: the in-app list
 * (`GET /notifications`) and the mail sent when the entry is appended.
 *
 * Who is mailed: for a decision, the people who may take it (the workflow's named approvers when it has an approval rule, else
 * the workspace's admins and reviewers); for a failure or a finish, the workspace's admins. Never the person who did it (the
 * answer to their request told them), never anyone who is not a member, never an address the people store does not hold as
 * verified. The mail names the workspace and the workflow and links to XO; no
 * value, row, address or reason is in it, as in the audit entry itself.
 *
 * At most one mail of each kind to a person every ten minutes per workspace; what came in between is counted in the next one
 * ("and 4 more since"). The count is kept in this process; a restart can send one more, never fewer than one.
 */

export type NotificationKind = 'escalation' | 'run_failure' | 'workflow_complete' | 'assigned_to_you';

const RUN_EVENTS: ReadonlySet<string> = new Set(['execution.created', 'workflow.started', 'compilation.started', 'workflow.resumed']);
/** Runs of workflows built from goals say how they stand in `detail.state` when they start, are started by a trigger, or are decided. */
const PLAN_EVENTS: ReadonlySet<string> = new Set([
  'constructed_workflow.run_started',
  'constructed_workflow.triggered',
  'constructed_workflow.decided',
  'constructed_workflow.run_retried',
]);

export function classify(entry: AuditEntry, settings: WorkspaceSettings): NotificationKind | undefined {
  const planState = PLAN_EVENTS.has(entry.event) ? entry.detail?.['state'] : undefined;
  if ((entry.result === 'escalated' || planState === 'waiting') && settings.notifications.onEscalation) return 'escalation';
  if (((entry.result === 'failed' && RUN_EVENTS.has(entry.event)) || planState === 'failed') && settings.notifications.onRunFailure)
    return 'run_failure';
  if (
    (((entry.event === 'workflow.started' || entry.event === 'workflow.resumed') && entry.detail?.['status'] === 'succeeded') ||
      planState === 'completed') &&
    settings.notifications.onWorkflowComplete
  )
    return 'workflow_complete';
  return undefined;
}

type Member = { readonly identityId: string; readonly role: string };
const membersOf = (w: WorkspaceRecord): Member[] => [
  { identityId: w.identityId, role: 'admin' },
  ...(w.members ?? []).filter((m) => m.identityId !== w.identityId),
];

/** Who a notification of this kind goes to, by mail. */
export async function recipientsOf(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  entry: AuditEntry,
  kind: Exclude<NotificationKind, 'assigned_to_you'>,
): Promise<string[]> {
  const members = membersOf(w);
  const isMember = (id: string) => members.some((m) => m.identityId === id);
  const admins = members.filter((m) => m.role === 'admin').map((m) => m.identityId);
  let to: readonly string[] = admins;
  if (kind === 'escalation') {
    let approvers: readonly string[] | undefined;
    if (entry.target?.kind === 'constructed-workflow') {
      const { readPolicy } = await import('../approvals/approval-policy.js');
      approvers = (await readPolicy(w, dataConfig, entry.target.id).catch(() => undefined))?.approvers;
    }
    to =
      approvers !== undefined && approvers.length > 0
        ? approvers.filter(isMember)
        : members.filter((m) => m.role === 'admin' || m.role === 'reviewer').map((m) => m.identityId);
  }
  // the person who did it already knows (the answer to their request said so)
  return [...new Set(to)].filter((id) => id !== entry.actor.identityId);
}

const THROTTLE_MS = 10 * 60_000;
const lastSent = new Map<string, { at: number; held: number }>();

/** For tests: forget what was sent. */
export function resetNoticeThrottle(): void {
  lastSent.clear();
}

async function nameOf(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, entry: AuditEntry): Promise<string | undefined> {
  if (entry.target?.label !== undefined) return entry.target.label;
  if (entry.target?.kind !== 'constructed-workflow') return undefined;
  const { constructedWorkflowsStore } = await import('../routes/constructed-workflow-routes.js');
  return (
    await constructedWorkflowsStore(w, dataConfig)
      .get(entry.target.id)
      .catch(() => undefined)
  )?.name;
}

const one = (s: string) => s.replace(/[\r\n]+/g, ' ').slice(0, 120);

/** Mails a workspace notification to the people it is for, as the settings say. Best effort; returns how many mails went. */
export async function mailWorkspaceNotice(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  entry: AuditEntry,
  settings: WorkspaceSettings,
  now: number = Date.now(),
): Promise<number> {
  const m = noticeMailerFor(dataConfig.dataRootDir);
  if (m === undefined) return 0;
  const kind = classify(entry, settings);
  if (kind === undefined || kind === 'assigned_to_you') return 0;
  const to = await recipientsOf(w, dataConfig, entry, kind);
  if (to.length === 0) return 0;
  const where = one(w.name ?? 'your workspace');
  const what = (await nameOf(w, dataConfig, entry).catch(() => undefined)) ?? undefined;
  const base = m.publicBaseUrl?.replace(/\/+$/, '');
  const link = base === undefined ? undefined : `${base}/workspaces/${w.workspaceId}${kind === 'escalation' ? '/inbox' : ''}`;
  const people = peopleStoreFor(dataConfig.dataRootDir);
  let sent = 0;
  for (const id of to) {
    const key = `${dataConfig.dataRootDir}\u0000${w.workspaceId}\u0000${id}\u0000${kind}`;
    const was = lastSent.get(key);
    if (was !== undefined && now - was.at < THROTTLE_MS) {
      lastSent.set(key, { at: was.at, held: was.held + 1 });
      continue;
    }
    const email = (await people.get(id).catch(() => undefined))?.email;
    if (email === undefined) continue;
    const more = was !== undefined && was.held > 0 ? ` And ${was.held} more like it since the last mail.` : '';
    const named = what !== undefined ? `“${one(what)}”` : 'A workflow';
    const mail =
      kind === 'escalation'
        ? {
            subject: `A step needs a decision in ${where}`,
            text: `${named} is waiting for a person to decide a step in "${where}".${more}`,
            open: link !== undefined ? `Open your inbox to decide it: ${link}` : 'Open XO and look in your inbox to decide it.',
          }
        : kind === 'run_failure'
          ? {
              subject: `A run failed in ${where}`,
              text: `A run of ${what !== undefined ? named : 'a workflow'} failed in "${where}".${more}`,
              open: link !== undefined ? `Open XO to see what happened and try it again: ${link}` : 'Open XO to see what happened.',
            }
          : {
              subject: `A workflow finished in ${where}`,
              text: `${named} finished a run in "${where}".${more}`,
              open: link !== undefined ? `Open XO to see what it did: ${link}` : 'Open XO to see what it did.',
            };
    await m.mail.send({
      to: email,
      subject: mail.subject.slice(0, 160),
      text: [
        mail.text,
        '',
        mail.open,
        '',
        'You get this because of the notification settings of this workspace. An admin changes them in Settings, Notifications.',
      ].join('\n'),
    });
    lastSent.set(key, { at: now, held: 0 });
    sent++;
  }
  return sent;
}
