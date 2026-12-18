/**
 * ADR 0082 in Studio: approvals and procedures XO builds on its engine. A goal becomes a design that says its steps, what it rests
 * on, what to check and what it did not build; a manager approves it (acknowledging the points to check); a run shows exactly what
 * waits for a person, who decides it here; an approval workflow's register lists every outcome.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { ConstructedRunView, ConstructedWorkflowView, DecisionView, WorkflowDesignView } from '../platform/wire-constructed';
import { Badge, Button, ProblemNotice, Spinner, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { Field, TextArea } from './kit';
import { PlanDesignCard, PlanWorkflow } from './PlanDesigns';
import { RunActions, RunFacts } from './RunControl';

export function StepsAndApprovals(props: {
  workspaceId: string;
  canManage: boolean;
  onCount?: (n: number) => void;
  /** Show the form that designs a new one (default) / the ones in use (default). */
  form?: boolean;
  list?: boolean;
  /** A design was approved and is now in use. */
  onInstalled?: () => void;
}) {
  const showForm = props.form !== false;
  const showList = props.list !== false;
  const { client } = useSession();
  const list = useLoad(() => client.constructedWorkflows(props.workspaceId), [props.workspaceId]);
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [designs, setDesigns] = useState<readonly WorkflowDesignView[] | undefined>(undefined);
  const design = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.designWorkflow(props.workspaceId, goal.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setDesigns(r.value);
  };
  const approve = async (d: WorkflowDesignView) => {
    setBusy(true);
    const r = await client.approveDesign(props.workspaceId, d.designId, d.digest, d.warnings.length > 0);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setDesigns(undefined);
    setGoal('');
    list.reload();
    props.onInstalled?.();
  };
  // G6: a version a changed one replaced is not in use
  const workflows = (loadedValue(list.state) ?? []).filter((w) => w.replacedBy === undefined);
  const { onCount } = props;
  useEffect(() => {
    if (list.state.phase === 'ready') onCount?.(workflows.length);
  }, [workflows.length, list.state.phase, onCount]);
  if (!showForm && workflows.length === 0) return null;
  return (
    <section className="stack" aria-labelledby="steps-h">
      <h3 id="steps-h" className={showForm ? 'visually-hidden' : undefined}>
        Approvals and procedures
      </h3>
      {showForm ? (
        <>
          <Field label="What should happen?" hint="The steps, who approves what, and what is sent, in your own words.">
            <TextArea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="Update what is owed, draft chasers for what is overdue, let me approve them, then send them"
            />
          </Field>
          <div className="row">
            <Button variant="primary" pending={busy} disabled={goal.trim().length < 3} onClick={() => design()}>
              Design it
            </Button>
          </div>
        </>
      ) : null}
      {busy && designs === undefined ? <Spinner label="Designing the workflow" /> : null}
      {designs?.map((d, i) =>
        d.kind === 'plan' ? (
          <PlanDesignCard
            key={d.designId}
            workspaceId={props.workspaceId}
            design={d}
            first={i === 0}
            canManage={props.canManage}
            onInstalled={() => {
              setDesigns(undefined);
              setGoal('');
              list.reload();
            }}
          />
        ) : (
          <div key={d.designId} className="card stack" aria-label="Design XO built">
            <div className="row">
              <strong>{d.name}</strong>
              <span className="muted small">Built by XO from your goal{d.kind === 'approval' ? ', knowledge and documents' : ''}</span>
            </div>
            <ol className="stack small" aria-label="Steps">
              {d.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
            {d.evidence.length > 0 ? (
              <ul className="muted small">
                {d.evidence.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            ) : null}
            {d.warnings.length > 0 ? (
              <div role="alert" className="stack">
                <strong>Check before using it</strong>
                <ul>
                  {d.warnings.map((w) => (
                    <li key={w}>{w.charAt(0).toUpperCase() + w.slice(1)}.</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {d.notBuilt.length > 0 ? <p className="muted small">Not built: {d.notBuilt.join('; ')}.</p> : null}
            {props.canManage ? (
              <Button variant="primary" pending={busy} onClick={() => approve(d)}>
                {d.warnings.length > 0 ? 'I checked the points above: use this one' : 'Use this one'}
              </Button>
            ) : (
              <p className="muted small">Someone who manages this workspace approves a design.</p>
            )}
          </div>
        ),
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {showList && workflows.length > 0 ? (
        <ul className="stack" aria-label="Approvals and procedures in use">
          {workflows.map((w) =>
            w.kind === 'plan' ? (
              <li key={w.workflowId} className="card stack">
                <div className="row">
                  <strong>{w.name}</strong>
                  <span className="muted small">approved {formatWhen(w.approvedAt)}</span>
                </div>
                <PlanWorkflow workspaceId={props.workspaceId} workflow={w} canManage={props.canManage} onReplaced={() => list.reload()} />
              </li>
            ) : (
              <Installed key={w.workflowId} workspaceId={props.workspaceId} workflow={w} canManage={props.canManage} />
            ),
          )}
        </ul>
      ) : null}
    </section>
  );
}

function Installed(props: { workspaceId: string; workflow: ConstructedWorkflowView; canManage: boolean }) {
  const { client } = useSession();
  const [run, setRun] = useState<ConstructedRunView | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const [register, setRegister] = useState<readonly DecisionView[] | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const w = props.workflow;
  const answer = (r: Awaited<ReturnType<typeof client.runConstructed>>) => {
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setProblem(undefined);
    setRun(r.value.run);
    setNote(r.value.why);
  };
  const start = async () => {
    setBusy(true);
    answer(await client.runConstructed(props.workspaceId, w.workflowId));
  };
  const decide = async (a: ConstructedRunView['waitingFor'][number], action: 'approve' | 'reject') => {
    setBusy(true);
    const r = await client.decideConstructed(props.workspaceId, w.workflowId, a.runId, a.approvalId, action, a.digest);
    if (!r.ok) return answer(r);
    // the decision was on one item's run: show the whole run again
    answer(run !== undefined ? await client.constructedRun(props.workspaceId, w.workflowId, run.runId) : r);
  };
  const showRegister = async () => {
    const r = await client.constructedDecisions(props.workspaceId, w.workflowId);
    if (!r.ok) return setProblem(r.problem);
    setRegister(r.value);
  };
  return (
    <li className="card stack">
      <div className="row">
        <strong>{w.name}</strong>
        <span className="muted small">approved {formatWhen(w.approvedAt)}</span>
      </div>
      <div className="row">
        <Button variant="secondary" pending={busy} onClick={() => start()}>
          Run it now
        </Button>
        {w.kind === 'approval' ? (
          <Button variant="quiet" onClick={() => showRegister()}>
            Show decisions
          </Button>
        ) : null}
      </div>
      {note !== undefined ? <p className="small">{note.charAt(0).toUpperCase() + note.slice(1)}.</p> : null}
      {run !== undefined ? (
        <div className="stack" aria-label="This run">
          <p className="small">
            {run.state === 'completed' ? (
              <Badge tone="success">Done</Badge>
            ) : run.state === 'waiting' ? (
              <Badge tone="warning">Waiting for you</Badge>
            ) : (
              <Badge tone="warning">{run.state}</Badge>
            )}
            {run.escalation !== undefined ? ` ${run.escalation}` : ''}
          </p>
          <RunFacts run={run} />
          {run.waitingFor.map((a) => (
            <div key={a.approvalId} className="row">
              <span className="small">{a.summary}</span>
              <Button variant="primary" pending={busy} onClick={() => decide(a, 'approve')}>
                Approve
              </Button>
              <Button variant="secondary" pending={busy} onClick={() => decide(a, 'reject')}>
                Reject
              </Button>
            </div>
          ))}
          <RunActions
            workspaceId={props.workspaceId}
            workflowId={w.workflowId}
            run={run}
            canManage={props.canManage}
            onRun={(next) => {
              setProblem(undefined);
              setNote(undefined);
              setRun(next);
            }}
          />
        </div>
      ) : null}
      {register !== undefined ? (
        <ul className="small" aria-label="Decisions">
          {register.length === 0 ? <li>Nothing decided yet.</li> : null}
          {register.map((d) => (
            <li key={d.id}>
              {d.id}: {d.outcome}
            </li>
          ))}
        </ul>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </li>
  );
}
