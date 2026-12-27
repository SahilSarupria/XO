import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { DueForPerson } from '../duties/for-person.js';
import type { AuditEntry } from '../audit/audit-entry.js';
import { peopleStoreFor } from '../people/people-store.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { roleAllows } from '../workspace/permissions.js';
import { isValidWorkspaceId, roleOf, type WorkspaceRecord, type WorkspaceStore } from '../workspace/workspace.js';
import type { ConstructedEngineDeps } from '../routes/constructed-workflow-routes.js';
import {
  briefDue,
  briefMail,
  composeBrief,
  DEFAULT_BRIEF,
  startingDay,
  validTimeZone,
  type BriefInput,
  type BriefPreference,
  type DailyBrief,
} from './daily-brief.js';
import { noticeMailerFor } from './personal-notices.js';

/**
 * A9 — where the daily brief's choices are kept, what it is written from, and the sweep that sends it. One file per person in the
 * workspace's state (`daily-brief/<identity>.json`); the sweep runs with the scheduler's tick and holds its lease, so two API
 * processes never send the same brief.
 */

const PREFIX = 'daily-brief/';
const keyOf = (identityId: string) => `${PREFIX}${encodeURIComponent(identityId)}.json`;

export async function readBriefPreference(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  identityId: string,
): Promise<BriefPreference> {
  const raw = await workspaceStateStore(w, dataConfig).get(keyOf(identityId));
  if (!raw.ok) return DEFAULT_BRIEF;
  try {
    const v = JSON.parse(new TextDecoder().decode(raw.value)) as Partial<BriefPreference>;
    return {
      on: v.on === true,
      hour: typeof v.hour === 'number' && Number.isInteger(v.hour) && v.hour >= 0 && v.hour <= 23 ? v.hour : DEFAULT_BRIEF.hour,
      timeZone: typeof v.timeZone === 'string' && validTimeZone(v.timeZone) ? v.timeZone : DEFAULT_BRIEF.timeZone,
      ...(typeof v.lastDay === 'string' ? { lastDay: v.lastDay } : {}),
      ...(typeof v.lastSentAt === 'string' ? { lastSentAt: v.lastSentAt } : {}),
    };
  } catch {
    return DEFAULT_BRIEF;
  }
}

async function writeBriefPreference(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, identityId: string, p: BriefPreference) {
  const r = await workspaceStateStore(w, dataConfig).put(keyOf(identityId), JSON.stringify(p));
  if (!r.ok) throw new Error(`the daily brief choice could not be kept: ${r.error.message}`);
}

/** A person's new choice. Turned on, or moved, after today's hour has passed: the first brief comes tomorrow. */
export async function setBriefPreference(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  identityId: string,
  choice: Pick<BriefPreference, 'on' | 'hour' | 'timeZone'>,
  now: Date = new Date(),
): Promise<BriefPreference> {
  const was = await readBriefPreference(w, dataConfig, identityId);
  const moved = !was.on || was.hour !== choice.hour || was.timeZone !== choice.timeZone;
  const next: BriefPreference = { ...was, ...choice };
  const start = choice.on && moved ? startingDay(next, now) : undefined;
  const kept: BriefPreference = start !== undefined ? { ...next, lastDay: start } : next;
  await writeBriefPreference(w, dataConfig, identityId, kept);
  return kept;
}

const isMember = (w: WorkspaceRecord, id: string) => w.identityId === id || (w.members ?? []).some((m) => m.identityId === id);

/** The audit entries since `since`, newest first, at most 5,000 (a day of a busy workspace). */
async function auditSince(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, since: string): Promise<AuditEntry[]> {
  const log = openWorkspaceAuditLog(w, dataConfig);
  const out: AuditEntry[] = [];
  let before: number | undefined;
  for (let page = 0; page < 10; page++) {
    const r = await log.list({ since, limit: 500, ...(before !== undefined ? { beforeSeq: before } : {}) });
    out.push(...r.entries);
    if (r.nextBeforeSeq === undefined || r.entries.length === 0) break;
    before = r.nextBeforeSeq;
  }
  return out;
}

/** The plan's limits near or at their end for the organisation the workspace belongs to (U7's rule: 80%). */
async function limitWords(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<string[]> {
  if (w.orgId === undefined) return [];
  const { organizationStoreFor } = await import('../organizations/organization.js');
  const { loadPlans, METERS, monthlyUsage, planIdOf } = await import('../plans/plans.js');
  const { organizationGauges } = await import('../plans/enforce.js');
  const org = await organizationStoreFor(dataConfig.dataRootDir).get(w.orgId);
  if (org === undefined) return [];
  const plans = await loadPlans(dataConfig);
  const plan = plans.plans[planIdOf(org, plans)];
  if (plan === undefined) return [];
  const m = await monthlyUsage(dataConfig.dataRootDir, org.orgId);
  const used: Record<string, number> = {
    runsPerMonth: m.runsPerMonth,
    modelCallsPerMonth: m.modelCallsPerMonth,
    ...(await organizationGauges(dataConfig, org)),
  };
  const WORDS: Readonly<Record<string, string>> = {
    runsPerMonth: 'Workflow runs this month',
    modelCallsPerMonth: 'Model calls this month',
    storageBytes: 'Storage',
    connectedSources: 'Connected sources',
    members: 'Members',
  };
  const out: string[] = [];
  for (const k of METERS) {
    const allowed = (plan.limits as Readonly<Record<string, number | null | undefined>>)[k];
    const u = used[k];
    if (allowed === null || allowed === undefined || allowed <= 0 || u === undefined) continue;
    const share = u / allowed;
    if (share >= 1) out.push(`${WORDS[k] ?? k}: the ${plan.name} plan’s limit is reached.`);
    else if (share >= 0.8) out.push(`${WORDS[k] ?? k}: ${Math.floor(share * 100)}% of the ${plan.name} plan’s limit is used.`);
  }
  return out;
}

/** ADR 0112, 0113: what is late and what is due, here and, for a firm, at the clients that let it in. */
async function dueWords(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  person: string,
  now: Date,
): Promise<NonNullable<BriefInput['due']>> {
  const { dueFor } = await import('../duties/for-person.js');
  const { clientsDue } = await import('../practice/service.js');
  const d = await dueFor({ workspace: w, dataConfig: deps.dataConfig }, person, now);
  const words = (x: DueForPerson) =>
    `${x.title} (${x.due}${x.with === null ? '' : x.with.here ? `, with ${x.with.name ?? 'a colleague'}` : ', kept by nobody here now'})`;
  const clients =
    deps.workspaceStore === undefined
      ? undefined
      : await clientsDue({ workspace: w, dataConfig: deps.dataConfig, workspaces: deps.workspaceStore }, now);
  return { late: d.late.map(words), soon: d.soon.map(words), ...(clients !== undefined ? { clients } : {}) };
}

/** ADR 0115, 0116: accounts nobody has confirmed, and rows a rule left for a person. */
async function beforePaying(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  person: string,
  now: Date,
): Promise<Pick<BriefInput, 'accounts' | 'ruleRows'>> {
  const { warnings } = await import('../paid-at/service.js');
  const { waitingRows } = await import('../precedents/service.js');
  const c = { workspace: w, dataConfig: deps.dataConfig, env: deps.env };
  return {
    accounts: (await warnings(c)).map((x) => ({ company: x.company, shown: x.account.shown, was: x.was?.shown ?? null })),
    ruleRows: (await waitingRows(c, person, now)).length,
  };
}

/** ADR 0118 to 0121: what other companies asked, what we said we would do, whose work stopped, and what assistants suggested to remember. */
async function outside(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  person: string,
  now: Date,
): Promise<
  Pick<
    BriefInput,
    | 'asked'
    | 'ownWord'
    | 'quiet'
    | 'toRemember'
    | 'sides'
    | 'inDoubt'
    | 'finished'
    | 'renewing'
    | 'news'
    | 'lists'
    | 'jobs'
    | 'papers'
    | 'gathered'
  >
> {
  const { waitingQuestions } = await import('../desk/service.js');
  const { wordsFor } = await import('../own-word/for-person.js');
  const { goneQuiet } = await import('../quiet/service.js');
  const { listSuggested } = await import('../team-memory/service.js');
  const { everyInWords } = await import('@xo/rhythm');
  const { sidesFor } = await import('../side-by-side/for-person.js');
  const { pressing } = await import('../team-memory/doubt.js');
  const { movingFor } = await import('../moving/service.js');
  const { finishedFor } = await import('../finished/for-others.js');
  const { newsFor } = await import('../watches/service.js');
  const { asksFor } = await import('../list-jobs/service.js');
  const { tellFor } = await import('../whole-jobs/look.js');
  const papers = await import('../papers/service.js');
  const { gatheredFor } = await import('../gather/service.js');
  const c = { workspace: w, dataConfig: deps.dataConfig, env: deps.env };
  const words = await wordsFor(c, person, now);
  const say = (x: (typeof words.late)[number]) => `${x.what} (${x.company}, ${x.by})`;
  return {
    news: (await newsFor(c, person)).map((x) => ({
      watchId: x.watchId,
      name: x.name,
      line: x.told.line,
      blind: x.told.blind === true,
      ...(x.told.draftId !== undefined ? { draftId: x.told.draftId } : {}),
    })),
    lists: await asksFor(c, person),
    jobs: await tellFor(c, person),
    papers: await papers.newsFor(c, person),
    gathered: await gatheredFor(c, person, now),
    asked: (await waitingQuestions(c)).map((q) => q.company),
    ownWord: { late: words.late.map(say), soon: words.soon.map(say) },
    ...(roleAllows(roleOf(w, person) ?? 'viewer', 'author')
      ? {
          toRemember: (await listSuggested(c)).length,
          sides: await sidesFor(c),
          inDoubt: await pressing(c, now),
          finished: await finishedFor(c),
          renewing: (await movingFor(deps, c, person, now)).map((p) => ({ name: p.plan.name, decideBy: p.decideBy, still: p.still })),
        }
      : {}),
    quiet: (await goneQuiet(c, now)).map((x) => `${x.company}, usually ${everyInWords(x.rhythm.usual!)}, nothing since ${x.rhythm.last}`),
  };
}

/** Everything one person's brief is written from, read as that person. */
export async function briefInputFor(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  identityId: string,
  since: Date,
  now: Date,
): Promise<BriefInput> {
  const { tasksFor, setAsideFor, constructedWorkflowsStore, planContextOf } = await import('../routes/constructed-workflow-routes.js');
  const { recentRuns } = await import('../goals/runs.js');
  const { runMessages } = await import('../goals/operations.js');
  const { readStops } = await import('../workflow-controls/emergency-stops.js');
  const { readInstanceStop } = await import('@xo/instance');
  const { FsControlsStore } = await import('../workflow-controls/fs-controls-store.js');
  const ctx = planContextOf(deps, w, identityId);
  const sinceIso = since.toISOString();

  const tasks = (await tasksFor(deps, w, identityId, now).catch(() => [])).map((t) => ({
    workflow: String(t['workflow'] ?? 'A workflow'),
    summary: String(t['summary'] ?? ''),
    ...(typeof t['dueAt'] === 'string' ? { dueAt: t['dueAt'] } : {}),
    ...(t['overdue'] === true ? { overdue: true } : {}),
    ...(t['mine'] === true ? { mine: true } : {}),
    ...(typeof t['workflowId'] === 'string' ? { workflowId: t['workflowId'] } : {}),
    ...(typeof t['runId'] === 'string' ? { runId: t['runId'] } : {}),
    ...(typeof t['approvalId'] === 'string' ? { approvalId: t['approvalId'] } : {}),
  }));

  const plans: BriefInput['plans'][number][] = [];
  for (const wf of (
    await constructedWorkflowsStore(w, deps.dataConfig)
      .list()
      .catch(() => [])
  ).slice(0, 200)) {
    const runs = (await recentRuns(ctx, wf.workflowId, 100).catch(() => [])).filter((r) => r.at >= sinceIso);
    if (runs.length === 0) continue;
    let sent = 0;
    let records = 0;
    for (const r of runs.slice(0, 20)) {
      const m = await runMessages(ctx, wf.workflowId, r.runId).catch(() => undefined);
      if (m === undefined) continue;
      records += m.records;
      sent += m.drafts.filter((d) => d.status === 'sent').length;
    }
    plans.push({ name: wf.name, runs: runs.length, sent, records });
  }

  const days = Math.max(1, Math.ceil((now.getTime() - since.getTime()) / 86_400_000));
  const aside = await setAsideFor(deps, w, identityId, Math.min(days, 90), now).catch(() => ({ total: 0, groups: [] }));
  const instance = await readInstanceStop(deps.dataConfig.dataRootDir).catch(() => undefined);
  const controls = await new FsControlsStore(workspaceStateStore(w, deps.dataConfig), w.workspaceId).getControls().catch(() => undefined);
  const named = await readStops(deps.dataConfig.dataRootDir, w.workspaceId).catch(() => []);

  return {
    now,
    since,
    tasks,
    plans,
    audit: (await auditSince(w, deps.dataConfig, sinceIso).catch(() => [])).map((e) => ({
      event: e.event,
      ...(e.target?.id !== undefined ? { target: e.target.id } : {}),
      result: e.result,
      ...(e.detail !== undefined ? { detail: e.detail } : {}),
    })),
    setAside: { total: aside.total, groups: aside.groups.map((g) => ({ reason: g.reason, count: g.count })) },
    stops: { instance: instance !== undefined && instance !== null, workspacePaused: controls?.paused === true, named: named.length },
    ...(await beforePaying(deps, w, identityId, now).catch(() => ({}))),
    ...(await outside(deps, w, identityId, now).catch(() => ({}))),
    due: await dueWords(deps, w, identityId, now).catch(() => ({ late: [], soon: [] })),
    limits: await limitWords(w, deps.dataConfig).catch(() => []),
  };
}

/** The period a brief covers: since the last one sent, at most a week back; a first brief covers the last day. */
export function briefSince(p: BriefPreference, now: Date): Date {
  const week = now.getTime() - 7 * 86_400_000;
  const last = p.lastSentAt !== undefined ? Date.parse(p.lastSentAt) : Number.NaN;
  return new Date(Number.isNaN(last) ? now.getTime() - 86_400_000 : Math.max(last, week));
}

export async function briefFor(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  identityId: string,
  now: Date = new Date(),
): Promise<{ brief: DailyBrief; preference: BriefPreference }> {
  const preference = await readBriefPreference(w, deps.dataConfig, identityId);
  return {
    brief: composeBrief(await briefInputFor(deps, w, identityId, briefSince(preference, now), now), preference.timeZone),
    preference,
  };
}

export type SendOutcome =
  | { readonly sent: true; readonly to: string }
  | { readonly sent: false; readonly reason: 'no_mail' | 'no_address' | 'not_member' | 'nothing_to_say' };

/** Sends one person's brief now. `force` sends even an empty one (the "send me one now" button, so a person sees what it is like). */
export async function sendBrief(
  deps: ConstructedEngineDeps,
  w: WorkspaceRecord,
  identityId: string,
  now: Date,
  opts: { readonly force?: boolean } = {},
): Promise<SendOutcome> {
  const mailer = noticeMailerFor(deps.dataConfig.dataRootDir);
  if (mailer === undefined) return { sent: false, reason: 'no_mail' };
  if (!isMember(w, identityId)) return { sent: false, reason: 'not_member' };
  const person = await peopleStoreFor(deps.dataConfig.dataRootDir)
    .get(identityId)
    .catch(() => undefined);
  if (person?.email === undefined) return { sent: false, reason: 'no_address' };
  const { brief, preference } = await briefFor(deps, w, identityId, now);
  if (brief.empty && opts.force !== true) return { sent: false, reason: 'nothing_to_say' };
  const link = mailer.publicBaseUrl !== undefined ? `${mailer.publicBaseUrl.replace(/\/+$/, '')}/workspaces/${w.workspaceId}` : undefined;
  const mail = briefMail(brief, w.name ?? 'your workspace', link);
  await mailer.mail.send({ to: person.email, subject: mail.subject, text: mail.text });
  await writeBriefPreference(w, deps.dataConfig, identityId, { ...preference, lastSentAt: now.toISOString() });
  return { sent: true, to: person.email };
}

/**
 * The sweep: every person whose brief is due gets it. The day is marked before the mail goes, so a crash mid-send never sends
 * twice; a send that fails clears the mark again, so the next sweep that day tries once more. An empty day is marked and passed.
 */
export async function sendDailyBriefsDue(
  deps: ConstructedEngineDeps & { readonly workspaceStore: WorkspaceStore; readonly log?: (line: string) => void },
  now: Date,
): Promise<number> {
  if (noticeMailerFor(deps.dataConfig.dataRootDir) === undefined) return 0;
  let sent = 0;
  for (const id of (await readdir(deps.dataConfig.dataRootDir).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const w = ws.value;
    const keys = await workspaceStateStore(w, deps.dataConfig).list(PREFIX);
    if (!keys.ok) continue;
    for (const key of keys.value) {
      const identityId = decodeURIComponent(key.slice(PREFIX.length).replace(/\.json$/, ''));
      const p = await readBriefPreference(w, deps.dataConfig, identityId);
      const { due, day } = briefDue(p, now);
      if (!due) continue;
      await writeBriefPreference(w, deps.dataConfig, identityId, { ...p, lastDay: day });
      try {
        const r = await sendBrief(deps, w, identityId, now);
        if (r.sent) {
          sent++;
          await openWorkspaceAuditLog(w, deps.dataConfig).append({
            event: 'daily_brief.sent',
            actor: { identityId: 'daily-brief', kind: 'system' },
            result: 'succeeded',
            target: { kind: 'identity', id: identityId },
            detail: { day },
          });
        } else if (r.reason === 'not_member') {
          // someone who left the workspace gets no more briefs from it
          await workspaceStateStore(w, deps.dataConfig).delete(key);
        }
      } catch (cause) {
        await writeBriefPreference(w, deps.dataConfig, identityId, p).catch(() => undefined);
        deps.log?.(`daily brief for ${identityId} in ${w.workspaceId} not sent: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }
  return sent;
}
