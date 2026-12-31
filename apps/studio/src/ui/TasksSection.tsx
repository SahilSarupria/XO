import { SetAsideDetail, SetAsideList } from './SetAside';
import { useEffect, useMemo, useState } from 'react';
import {
  currentStep,
  describeResumeProblem,
  isAmbiguousFailure,
  normalizeNote,
  pendingTasks,
  recoverableRuns,
  standaloneExecutions,
  tidyName,
  type RecordedNote,
} from '../domain/work';
import type { Capability, Execution, WorkflowRun } from '../platform/wire';
import { ActionNoticeView, Confirmation, useGuardedAction, type ActionNotice } from './actions';
import { can, whyNot } from '../domain/access';
import type { WorkspaceRole } from '../platform/wire';
import { Badge, Button, EmptyState, formatAgo, formatWhen, loadedValue, ProblemNotice, Spinner, useLoad } from './primitives';
import { PlanWorkflow } from './PlanDesigns';
import { useQuery, wsKey } from '../platform/query';
import { DoneList, InfoThread, NotificationsPanel } from './InboxExtras';
import { NoteField } from './NoteField';
import { RunSummary, runTitle } from './RunCard';
import { ExecutionOutcome } from './runs';
import { BatchCard, ReconcileCard, RuntimeStepCard } from './ControlCards';
import { FallbackNote, RevokeBatchApproval, StandingCard } from './StandingApprovals';
import type { InboxAttention, InboxBatch, InboxStep, StandingInbox } from '../platform/wire-control';
import { taskWords, type PlanWaitingView } from '../platform/wire-constructed';

type StandingInboxProposal = StandingInbox['proposals'][number];
import { useSession } from './session';
import '../styles/inbox.css';

/**
 * Everything waiting for a person. Workflow decisions go through the platform's resume contract:
 * the decision is sent with the step execution and revision of the *freshly fetched* run, so a
 * decision can never land on a step the person did not see.
 */
export function TasksSection(props: {
  workspaceId: string;
  runs: readonly WorkflowRun[];
  executions: readonly Execution[];
  caps: readonly Capability[];
  notes: ReadonlyMap<string, RecordedNote>;
  /** The runs or executions list failed to load: do not claim that nothing is waiting. */
  incomplete: boolean;
  onOpenActivity?: () => void;
  onChanged: () => void;
  /** ADR 0095: runs of workflows built from a goal that wait for a person; reviewed on the workflow's own card. */
  planWaiting?: readonly PlanWaitingView[];
  onOpenWork?: () => void;
  /** The caller's role, used only to decide what to offer; the platform enforces every action. */
  role?: WorkspaceRole;
  /** G-8b: payments a shadow matching run did not settle wait for a person under Sources, Rules. */
  onOpenBusiness?: () => void;
}) {
  const { client, mode } = useSession();
  const builder = mode === 'builder';
  // Names the platform gives as ids are shown only in Builder mode; everyone else reads "a colleague".
  const who = (id: string | undefined, fallback: string): string => (builder && id !== undefined ? id : fallback);
  // Phone: the list first, then one item's detail with a way back. Wide screens show both and ignore this.
  const [view, setView] = useState<'list' | 'detail'>('list');
  const [tab, setTab] = useState<'needs' | 'done' | 'aside'>('needs');
  // V7: what runs set aside, grouped by why
  const aside = useQuery(wsKey(props.workspaceId, 'set-aside'), () => client.setAside(props.workspaceId));
  const asideGroups = loadedValue(aside.state)?.groups ?? [];
  const asideTotal = loadedValue(aside.state)?.total ?? 0;
  const [pickedAside, setPickedAside] = useState<string | undefined>();
  const asideKey = pickedAside ?? (asideGroups[0] !== undefined ? `${asideGroups[0].kind}:${asideGroups[0].reason}` : undefined);
  const [pickedDone, setPickedDone] = useState<string | undefined>();
  // The platform's view of the same human tasks: open questions per item and the Done list. If it cannot be loaded (an older
  // platform, or a failure) the screen simply works without those extras rather than claiming anything about them.
  const inbox = useQuery(wsKey(props.workspaceId, 'inbox'), () => client.listInbox(props.workspaceId));
  const meta = loadedValue(inbox.state);
  // UW-12b: work on the workflow runtime that waits for a person (batches, steps, unknown outcomes). An older platform without
  // this read, or a failure, leaves these out; the rest of the inbox still works. S1-3: the same cache entry as the sidebar's
  // count, kept live by the workspace's one inbox watcher (useInboxWatch), and refreshed by any change (refreshAll).
  const control = useQuery(wsKey(props.workspaceId, 'control-inbox'), () => client.controlInbox(props.workspaceId));
  const runtime = loadedValue(control.state);
  // What the person just did on a runtime item; the item itself may leave the list on the reload, so the outcome is kept here.
  const [outcome, setOutcome] = useState<string | undefined>();
  const changed = (message?: string) => {
    if (message !== undefined) {
      setOutcome(message);
      setView('list');
    }
    control.reload();
    inbox.reload();
    props.onChanged();
  };
  const openQuestions = new Map((meta?.items ?? []).map((i) => [i.executionId, i.openInfoRequests]));
  const doneItems = (meta?.items ?? []).filter((i) => i.state === 'done');
  const tasks = pendingTasks(props.runs);
  const interrupted = recoverableRuns(props.runs);
  const single = useMemo(
    () =>
      standaloneExecutions(props.executions, props.runs).filter(
        (e) => e.status === 'waiting_for_human' && e.humanTask?.status === 'pending',
      ),
    [props.executions, props.runs],
  );
  const names = useMemo(() => new Map(props.caps.map((c) => [c.capabilityId, c.name])), [props.caps]);
  // A run that has just been decided to its end stops being "waiting" and would vanish from this list.
  // Keep what the platform returned so the person sees the outcome of what they just did.
  const [finished, setFinished] = useState<WorkflowRun[]>([]);
  const [banner, setBanner] = useState<string | undefined>();
  const [picked, setPicked] = useState<string | undefined>();

  // V9: who has each waiting approval and when it is due; the caller's own and the soonest first
  const waitingKey = (props.planWaiting ?? []).map((w) => `${w.runId}:${w.approvalId}`).join(',');
  const myTasks = useLoad(() => client.tasks(props.workspaceId), [client, props.workspaceId, waitingKey]);
  const taskOf = new Map((loadedValue(myTasks.state) ?? []).map((t) => [`${t.runId}:${t.approvalId}`, t] as const));
  const taskRank = (w: PlanWaitingView): number => {
    const t = taskOf.get(`${w.runId}:${w.approvalId}`);
    if (t === undefined) return 3;
    return t.overdue ? 0 : t.mine && t.assignedTo !== undefined ? 1 : 2;
  };
  const plans = [...(props.planWaiting ?? [])].sort((a, b) => {
    const r = taskRank(a) - taskRank(b);
    if (r !== 0) return r;
    const da = taskOf.get(`${a.runId}:${a.approvalId}`)?.dueAt ?? '9999';
    const db = taskOf.get(`${b.runId}:${b.approvalId}`)?.dueAt ?? '9999';
    return da.localeCompare(db);
  });
  const mineCount = [...taskOf.values()].filter((t) => t.mine && t.assignedTo !== undefined).length;
  const overdueCount = [...taskOf.values()].filter((t) => t.overdue).length;

  /** One list for everything waiting on a person. The detail pane always shows the platform's own record for the chosen item. */
  const items: InboxItem[] = [
    ...plans.map((w): InboxItem => {
      const t = taskOf.get(`${w.runId}:${w.approvalId}`);
      const words = t !== undefined ? taskWords(t) : '';
      return {
        key: `plan:${w.runId}:${w.approvalId}`,
        title: tidyName(w.name),
        sub: `Changes to approve \u00b7 ${formatAgo(w.at)}${words !== '' ? ` \u00b7 ${words}` : ''}`,
        badge: t?.overdue === true ? 'Overdue' : 'Approve the changes',
        plan: w,
      };
    }),
    ...(runtime?.standing.proposals ?? []).map((sp): InboxItem => ({
      key: `standing:${sp.standingApprovalId}`,
      title: 'Let a workflow run without asking each time',
      sub:
        sp.status === 'changes_requested'
          ? 'Sent back for changes \u00b7 the person who asked can withdraw the request'
          : sp.preparedByYou
            ? 'Asked by you \u00b7 waiting for someone else'
            : `${sp.items} ${sp.items === 1 ? 'item' : 'items'} in the sample \u00b7 waiting for your approval`,
      badge: sp.status === 'changes_requested' ? 'Sent back for changes' : 'Approve a standing approval',
      standing: sp,
    })),
    ...(runtime?.batches ?? []).map((b): InboxItem => ({
      key: `batch:${b.previewId}`,
      title: `${tidyName(b.workflowName)}: ${b.total} ${b.total === 1 ? 'item' : 'items'}`,
      sub:
        b.state === 'ready_to_start'
          ? `Approved by ${who(b.approval?.reviewerId, 'a reviewer')} \u00b7 ready to start`
          : b.preparedByYou
            ? 'Prepared by you \u00b7 waiting for a reviewer'
            : `Prepared by ${who(b.createdBy, 'a colleague')} \u00b7 waiting for your approval`,
      badge: b.state === 'ready_to_start' ? 'Ready to start' : 'Approve the batch',
      batch: b,
    })),
    ...(runtime?.steps ?? []).map((st): InboxItem => ({
      key: `rstep:${st.runId}:${st.approvalId}`,
      title: tidyName(st.workflowName),
      sub: `${st.summary}${st.item !== undefined ? ` \u00b7 item ${st.item + 1}` : ''}`,
      badge: st.proposedActions.length === 0 ? 'A task for you' : 'Needs a decision',
      runtimeStep: st,
    })),
    ...(runtime?.attention ?? []).map((a): InboxItem => ({
      key: `effect:${a.runId}:${a.step}`,
      title: tidyName(a.workflowName),
      sub: `Not sure what happened${a.item !== undefined ? ` \u00b7 item ${a.item + 1}` : ''}`,
      badge: 'Check what happened',
      attention: a,
    })),
    ...tasks.map((r): InboxItem => ({
      key: `run:${r.workflowExecutionId}`,
      title: runTitle(r),
      sub: `${r.workflowName} \u00b7 step ${(r.currentStepIndex ?? 0) + 1} of ${r.steps.length}`,
      badge: `Step ${(r.currentStepIndex ?? 0) + 1} of ${r.steps.length}`,
      run: r,
      ...(r.currentStepExecutionId !== undefined ? { executionId: r.currentStepExecutionId } : {}),
    })),
    ...interrupted.map((r): InboxItem => ({
      key: `stopped:${r.workflowExecutionId}`,
      title: runTitle(r),
      sub: `${r.workflowName} \u00b7 stopped`,
      badge: 'Stopped',
      stopped: r,
    })),
    ...single.map((e): InboxItem => {
      const title = tidyName(names.get(e.capabilityId) ?? 'A rule from an earlier analysis');
      return {
        key: `rule:${e.executionId}`,
        title,
        sub: `Started ${formatWhen(e.requestedAt)}`,
        badge: 'Needs a decision',
        execution: e,
        executionId: e.executionId,
      };
    }),
  ];
  const selected = items.find((i) => i.key === picked) ?? items[0];
  const justDecided = finished.filter((f) => !tasks.some((t) => t.workflowExecutionId === f.workflowExecutionId));

  return (
    <div className="ib" role="region" aria-label="Approvals" data-view={view}>
      <div className="ib-list">
        <h2 className="ib-title">Approvals</h2>
        <div className="ib-chips" role="group" aria-label="Show">
          <button type="button" className="ib-chip" aria-pressed={tab === 'needs'} onClick={() => setTab('needs')}>
            Needs review {items.length}
          </button>
          {meta !== undefined ? (
            <button type="button" className="ib-chip" aria-pressed={tab === 'done'} onClick={() => setTab('done')}>
              Done {meta.counts.done}
            </button>
          ) : null}
          {asideTotal > 0 ? (
            <button type="button" className="ib-chip" aria-pressed={tab === 'aside'} onClick={() => setTab('aside')}>
              Set aside {asideTotal}
            </button>
          ) : null}
        </div>
        {banner !== undefined ? (
          <p className="notice notice-warning" role="alert">
            {banner}
          </p>
        ) : null}
        {tab === 'needs' && (mineCount > 0 || overdueCount > 0) ? (
          <p className="small" role="status" aria-label="Your tasks">
            {mineCount > 0 ? `${mineCount} assigned to you` : ''}
            {mineCount > 0 && overdueCount > 0 ? ' · ' : ''}
            {overdueCount > 0 ? `${overdueCount} overdue` : ''}
          </p>
        ) : null}
        {props.onOpenBusiness !== undefined ? <MatchingWaiting workspaceId={props.workspaceId} onOpen={props.onOpenBusiness} /> : null}
        {outcome !== undefined ? (
          <p className="notice notice-success" role="status">
            {outcome}
          </p>
        ) : null}
        {runtime?.truncated === true ? (
          <p className="muted small" role="status">
            More is waiting on the workflow runtime than is shown here; deal with these first.
          </p>
        ) : null}
        {tab === 'done' ? <DoneList items={doneItems} picked={pickedDone ?? doneItems[0]?.executionId} onPick={setPickedDone} /> : null}
        {tab === 'aside' ? (
          <SetAsideList
            groups={asideGroups}
            picked={asideKey}
            onPick={(k) => {
              setPickedAside(k);
              setView('detail');
            }}
          />
        ) : null}
        {tab === 'needs' && items.length > 0 ? (
          <ul className="ib-rows" aria-label="Waiting for a person">
            {items.map((i) => (
              <li key={i.key}>
                <button
                  type="button"
                  className="ib-row"
                  aria-current={selected?.key === i.key ? 'true' : undefined}
                  onClick={() => {
                    setPicked(i.key);
                    setView('detail');
                  }}
                >
                  <span className="ib-row-title">{i.title}</span>
                  <span className="ib-row-sub">
                    {i.sub}
                    {i.executionId !== undefined && (openQuestions.get(i.executionId) ?? 0) > 0
                      ? ` · ${openQuestions.get(i.executionId)} open ${openQuestions.get(i.executionId) === 1 ? 'question' : 'questions'}`
                      : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {tab === 'needs' && justDecided.length > 0 ? (
          <>
            <h2 className="ib-sub">Just decided</h2>
            <ul className="ib-rows">
              {justDecided.map((r) => (
                <li key={r.workflowExecutionId} className="ib-decided">
                  <span className="ib-row-title">{runTitle(r)}</span>
                  <RunSummary run={r} notes={props.notes} />
                </li>
              ))}
            </ul>
          </>
        ) : null}
        <NotificationsPanel workspaceId={props.workspaceId} />
      </div>
      <div className="ib-detail">
        <button type="button" className="btn btn-quiet ib-back" onClick={() => setView('list')}>
          Back to Approvals
        </button>
        {tab === 'aside' ? (
          <SetAsideDetail
            group={asideGroups.find((g) => `${g.kind}:${g.reason}` === asideKey)}
            {...(props.onOpenWork !== undefined ? { onOpenWork: props.onOpenWork } : {})}
          />
        ) : tab === 'done' ? (
          <DoneDetail
            workspaceId={props.workspaceId}
            role={props.role}
            item={doneItems.find((d) => d.executionId === (pickedDone ?? doneItems[0]?.executionId))}
          />
        ) : selected === undefined ? (
          props.incomplete ? (
            <p className="notice notice-warning small" role="status">
              Decisions could not be loaded, so XO cannot tell whether anything is waiting. Use Retry above.
            </p>
          ) : (
            <EmptyState title="Nothing is waiting for you">
              When a process needs a decision, it will appear here.
              {props.onOpenActivity !== undefined ? (
                <>
                  {' '}
                  <button type="button" className="crumb-link" onClick={props.onOpenActivity}>
                    See past activity
                  </button>
                </>
              ) : null}
            </EmptyState>
          )
        ) : (
          <>
            <div className="ib-head">
              <h2>{selected.title}</h2>
              <Badge tone="warning">{selected.badge}</Badge>
            </div>
            {selected.run !== undefined ? (
              <DecisionCard
                key={selected.key}
                inbox
                workspaceId={props.workspaceId}
                run={selected.run}
                role={props.role}
                notes={props.notes}
                onChanged={props.onChanged}
                onFinished={(done) => setFinished((f) => [done, ...f.filter((x) => x.workflowExecutionId !== done.workflowExecutionId)])}
              />
            ) : null}
            {selected.batch !== undefined ? (
              <>
                <FallbackNote batch={selected.batch} />
                <BatchCard
                  key={selected.key}
                  workspaceId={props.workspaceId}
                  batch={selected.batch}
                  role={props.role}
                  onChanged={changed}
                />
                <RevokeBatchApproval workspaceId={props.workspaceId} batch={selected.batch} role={props.role} onChanged={changed} />
              </>
            ) : null}
            {selected.standing !== undefined ? (
              <StandingCard
                key={selected.key}
                workspaceId={props.workspaceId}
                standingApprovalId={selected.standing.standingApprovalId}
                role={props.role}
                preparedByYou={selected.standing.preparedByYou}
                onChanged={changed}
              />
            ) : null}
            {selected.plan !== undefined ? (
              <PlanApproval
                key={selected.key}
                workspaceId={props.workspaceId}
                plan={selected.plan}
                canManage={can(props.role, 'manage')}
                role={props.role}
                onDecided={() => changed()}
              />
            ) : null}
            {selected.runtimeStep !== undefined ? (
              <RuntimeStepCard
                key={selected.key}
                workspaceId={props.workspaceId}
                step={selected.runtimeStep}
                role={props.role}
                onChanged={changed}
              />
            ) : null}
            {selected.attention !== undefined ? (
              <ReconcileCard
                key={selected.key}
                workspaceId={props.workspaceId}
                attention={selected.attention}
                role={props.role}
                onChanged={changed}
              />
            ) : null}
            {selected.stopped !== undefined ? (
              <div className="ib-card">
                <p className="small">
                  This process was started by the old runner and stopped before it finished. That runner was removed, so it cannot be
                  continued; its steps are kept for reference.
                </p>
                <RunSummary run={selected.stopped} />
              </div>
            ) : null}
            {selected.execution !== undefined ? (
              <div className="ib-card">
                <ExecutionOutcome
                  workspaceId={props.workspaceId}
                  execution={selected.execution}
                  role={props.role}
                  onChanged={props.onChanged}
                />
              </div>
            ) : null}
            {selected.executionId !== undefined ? (
              <InfoThread
                key={selected.executionId}
                workspaceId={props.workspaceId}
                executionId={selected.executionId}
                role={props.role}
                onChanged={inbox.reload}
              />
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

interface InboxItem {
  readonly key: string;
  readonly title: string;
  readonly sub: string;
  readonly badge: string;
  readonly run?: WorkflowRun;
  readonly stopped?: WorkflowRun;
  readonly execution?: Execution;
  /** UW-12b: work on the workflow runtime. */
  readonly batch?: InboxBatch;
  readonly standing?: StandingInboxProposal;
  readonly runtimeStep?: InboxStep;
  readonly attention?: InboxAttention;
  /** ADR 0095: a run of a workflow built from a goal, waiting for a person to approve what it would change. */
  readonly plan?: PlanWaitingView;
  /** The platform's human-task id for this item, when it has one (what questions are attached to). */
  readonly executionId?: string;
}

export function DecisionCard(props: {
  workspaceId: string;
  run: WorkflowRun;
  notes?: ReadonlyMap<string, RecordedNote>;
  onChanged: () => void;
  onFinished?: (run: WorkflowRun) => void;
  /** Inbox layout: the title is shown by the pane header, and the buttons read Approve / Reject (same accessible names). */
  inbox?: boolean;
  role?: WorkspaceRole;
}) {
  const { client } = useSession();
  const [run, setRun] = useState(props.run);
  const [notice, setNotice] = useState<ActionNotice | undefined>();
  const [confirmed, setConfirmed] = useState<string | undefined>();
  // Kept through a conflict or an unclear failure so nothing the person typed is lost; cleared only once the platform accepted the decision.
  const [noteText, setNoteText] = useState('');
  const { run: guard, busy, settling } = useGuardedAction();

  useEffect(() => {
    if (props.run.revision > run.revision) setRun(props.run);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.run]);

  const step = currentStep(run);
  const waiting = run.status === 'waiting_for_human' && run.pendingHumanTask !== undefined && run.currentStepExecutionId !== undefined;

  async function refresh(): Promise<WorkflowRun | undefined> {
    const r = await client.getWorkflowRun(props.workspaceId, run.workflowExecutionId);
    if (r.ok) {
      setRun(r.value);
      return r.value;
    }
    setNotice({ problem: r.problem });
    return undefined;
  }

  const pending = busy || settling;
  // ADR 0052: a process started by the removed composed runner can no longer be decided or continued; it is kept for reference.
  const canDecide = false;
  const decideHint =
    'This process was started by the old runner, which was removed. It is kept for reference and can no longer be decided.';
  return (
    <div className={props.inbox === true ? 'ib-card' : 'card-main'}>
      {props.inbox === true ? null : <h3>{runTitle(run)}</h3>}
      {waiting && step !== undefined ? (
        <div className="decision">
          <p>
            <strong>
              Step {(run.currentStepIndex ?? 0) + 1} of {run.steps.length}: {tidyName(step.capabilityName)}
            </strong>
          </p>
          <p className="muted small">
            A person needs to decide whether this step is done correctly. Approving lets the process continue; rejecting stops it.
          </p>
          <NoteField value={noteText} onChange={setNoteText} disabled={busy} />
          <div className="row">
            <Button
              variant="primary"
              pending={pending}
              disabled={!canDecide}
              title={decideHint}
              aria-label="Approve this step"
              onClick={() => undefined}
            >
              {props.inbox === true ? 'Approve' : 'Approve this step'}
            </Button>
            <Button
              variant="danger"
              pending={pending}
              disabled={!canDecide}
              title={decideHint}
              aria-label="Reject and stop"
              onClick={() => undefined}
            >
              {props.inbox === true ? 'Reject' : 'Reject and stop'}
            </Button>
          </div>
        </div>
      ) : null}
      <Confirmation message={confirmed} />
      <ActionNoticeView notice={notice} />
      <RunSummary run={run} {...(props.notes !== undefined ? { notes: props.notes } : {})} />
    </div>
  );
}

function DoneDetail(props: {
  workspaceId: string;
  role: WorkspaceRole | undefined;
  item: import('../platform/wire-studio').InboxItem | undefined;
}) {
  const i = props.item;
  if (i === undefined)
    return <EmptyState title="Nothing has been decided yet">Decisions you and your team make will be listed here.</EmptyState>;
  return (
    <>
      <div className="ib-head">
        <h2>{i.title}</h2>
        <Badge tone={i.decision === 'approve' ? 'success' : i.decision === 'reject' ? 'danger' : 'neutral'}>
          {i.decision === 'approve' ? 'Approved' : i.decision === 'reject' ? 'Rejected' : 'Decided'}
        </Badge>
      </div>
      <div className="ib-card">
        <p className="small">
          {i.resolverIdentityId !== undefined ? `Decided by ${i.resolverIdentityId}` : 'Decided'}
          {i.resolvedAt !== undefined ? ` · ${formatWhen(i.resolvedAt)}` : ''}
        </p>
        {i.sourceFilename !== undefined ? <p className="muted small">From {i.sourceFilename}</p> : null}
        {i.confidence !== undefined ? <p className="muted small">XO&apos;s confidence in this rule when it asked: {i.confidence}</p> : null}
      </div>
      <InfoThread key={i.executionId} workspaceId={props.workspaceId} executionId={i.executionId} role={props.role} resolved />
    </>
  );
}

/** Work for a person that is not a task: payments a shadow matching run did not settle and no one has resolved yet. */
function MatchingWaiting(props: { workspaceId: string; onOpen: () => void }) {
  const { client } = useSession();
  const runs = useLoad(() => client.matchingRuns(props.workspaceId), [props.workspaceId]);
  const open = (loadedValue(runs.state) ?? []).reduce((n, r) => n + r.openExceptions, 0);
  if (open === 0) return null;
  return (
    <p className="notice" role="status">
      {open === 1 ? '1 payment' : `${open} payments`} from trying your rules in shadow {open === 1 ? 'waits' : 'wait'} for a person.{' '}
      <button type="button" className="k-link" onClick={props.onOpen}>
        Open them
      </button>
    </p>
  );
}

/** A run of a workflow built from a goal, waiting for a person: the same run view as on the workflow's card, to decide here. */
function PlanApproval(props: {
  workspaceId: string;
  plan: PlanWaitingView;
  canManage: boolean;
  role?: WorkspaceRole | undefined;
  onDecided: () => void;
}) {
  const { client } = useSession();
  const list = useQuery(wsKey(props.workspaceId, 'constructed-workflows'), () => client.constructedWorkflows(props.workspaceId));
  const w = (loadedValue(list.state) ?? []).find((x) => x.workflowId === props.plan.workflowId);
  if (list.state.phase === 'error') return <ProblemNotice problem={list.state.problem} onRetry={list.reload} />;
  if (w === undefined) return <Spinner label="Opening the run" />;
  return (
    <PlanWorkflow
      workspaceId={props.workspaceId}
      workflow={w}
      canManage={props.canManage}
      openRunId={props.plan.runId}
      role={props.role}
      decideOnly
      onDecided={props.onDecided}
    />
  );
}
