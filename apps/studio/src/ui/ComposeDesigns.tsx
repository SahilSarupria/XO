/**
 * Setting up new work from a goal: the person says what they want, XO offers the designs it found or built, each in plain words, and
 * the person picks one. Designs that differ in one choice are one card with that choice. What XO cannot do yet is said with what
 * would make it possible. Used on the Workflows screen and inside the Ask box.
 *
 * A goal that is not a comparison or a ledger is planned from the steps XO runs itself (ADR 0089): the plan's card says what it
 * does and shows the emails it would write; once used, it runs right here.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { CandidateView, CompositionView, ConstructionView } from '../platform/wire-ledgers';
import type { ConstructedWorkflowView, WorkflowDesignView } from '../platform/wire-constructed';
import { PlanDesignCard, PlanWorkflow } from './PlanDesigns';
import { groupDesigns, isDirectionQuestion, leftOut, money, type DesignGroup } from '../domain/designs';
import { Button, ProblemNotice, Spinner } from './primitives';
import { useSession } from './session';
import { useAutoGrow } from './autogrow';
import '../styles/compose.css';

export function Compose(props: {
  workspaceId: string;
  canManage: boolean;
  initialGoal?: string;
  /** Look for designs at once (the goal came from the Ask box), instead of waiting for the button. */
  autoFind?: boolean;
  onInstalled: (extensionId: string) => void;
}) {
  const { client } = useSession();
  const [goal, setGoal] = useState(props.initialGoal ?? '');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [composition, setComposition] = useState<CompositionView | undefined>(undefined);
  const [plans, setPlans] = useState<readonly WorkflowDesignView[] | undefined>(undefined);
  const [planned, setPlanned] = useState<ConstructedWorkflowView | undefined>(undefined);
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, goal, 160);
  // from the Ask box the goal was just said: it is not asked again unless the person wants to change it
  const [editing, setEditing] = useState(props.autoFind !== true);

  const find = async (g = goal) => {
    setBusy('find');
    setProblem(undefined);
    setComposition(undefined);
    setPlans(undefined);
    setPlanned(undefined);
    const r = await client.compose(props.workspaceId, g.trim());
    if (!r.ok && r.problem.status === 412 && /cannot build this kind of workflow/.test(r.problem.message)) {
      // not a comparison or a ledger: plan it from the steps XO runs itself
      setBusy('plan');
      const p = await client.designWorkflow(props.workspaceId, g.trim());
      setBusy(undefined);
      if (p.ok && p.value.length > 0) return setPlans(p.value);
      return setProblem(p.ok ? r.problem : p.problem);
    }
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setComposition(r.value);
  };
  const planInstalled = async (workflowId: string) => {
    setPlans(undefined);
    const l = await client.constructedWorkflows(props.workspaceId);
    if (!l.ok) return setProblem(l.problem);
    setPlanned(l.value.find((x) => x.workflowId === workflowId));
  };
  const approve = async (c: CandidateView) => {
    if (composition === undefined) return;
    setBusy(c.digest);
    setProblem(undefined);
    const warnings = (c.construction?.warnings.length ?? 0) > 0;
    const r = await client.approveComposition(props.workspaceId, composition.compositionId, c.digest, c.shadow === undefined, warnings);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setComposition(undefined);
    setGoal('');
    props.onInstalled(r.value);
  };
  const groups = composition !== undefined ? groupDesigns(composition.candidates) : [];
  const started = useRef(false);
  useEffect(() => {
    if (props.autoFind !== true || started.current || goal.trim().length < 3) return;
    started.current = true;
    void find();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the goal the Ask box gave
  }, []);

  return (
    <div className="cmp">
      {!editing ? (
        <p className="cmp-looking">
          {busy === 'find'
            ? 'Looking at your documents and the installed designs…'
            : busy === 'plan'
              ? 'Planning it from the steps XO runs, with your documents…'
              : 'XO looked at your documents and the installed designs.'}{' '}
          <button type="button" className="cmp-link" onClick={() => setEditing(true)}>
            Change what it should do
          </button>
        </p>
      ) : null}
      {editing ? (
        <form
          className="cmp-ask"
          onSubmit={(e) => {
            e.preventDefault();
            if (goal.trim().length >= 3) void find();
          }}
        >
          <label htmlFor="cmp-goal" className="cmp-label">
            What should the workflow do?
          </label>
          <div className="cmp-row">
            <textarea
              id="cmp-goal"
              ref={box}
              className="cmp-goal autogrow"
              rows={1}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }
              }}
              placeholder="For example: reconcile what insurers pay us against our policy register, and chase what is overdue"
            />
            <Button type="submit" variant="primary" pending={busy === 'find'} disabled={goal.trim().length < 3}>
              {composition === undefined ? 'Find a way' : 'Look again'}
            </Button>
          </div>
        </form>
      ) : null}

      {busy === 'find' && editing ? <Spinner label="Looking at your documents and the installed designs" /> : null}
      {busy === 'plan' ? <Spinner label="Planning it from the steps XO runs" /> : null}
      {plans !== undefined ? (
        <div className="cmp-results" aria-label="Workflows XO planned">
          <p className="cmp-lede">
            {plans.length === 1 ? 'XO planned one way to do this' : `XO planned ${plans.length} ways to do this`} from the steps it runs
            itself, checked against your documents. Read what it would do; nothing is sent without your approval.
          </p>
          {plans.map((d, i) => (
            <PlanDesignCard
              key={d.designId}
              workspaceId={props.workspaceId}
              design={d}
              first={i === 0}
              canManage={props.canManage}
              onInstalled={(id) => void planInstalled(id)}
            />
          ))}
        </div>
      ) : null}
      {planned !== undefined ? (
        <article className="cmp-card" aria-label="Workflow in use">
          <header className="cmp-card-head">
            <h4>{planned.name}</h4>
            <span className="cmp-origin">In use. Find it later under Workflows.</span>
          </header>
          <PlanWorkflow workspaceId={props.workspaceId} workflow={planned} canManage={props.canManage} />
        </article>
      ) : null}
      {problem !== undefined && problem.status === 412 && /cannot build this kind of workflow/.test(problem.message) ? (
        // what XO cannot build yet is an answer, said plainly, not an error
        <div className="cmp-cannot-build" role="status">
          {problem.message
            .split(/(?<=\.)\s+(?=[A-Z])/)
            .filter((x) => x.trim() !== '')
            .map((x) => (
              <p key={x}>{x}</p>
            ))}
        </div>
      ) : problem !== undefined ? (
        <ProblemNotice problem={problem} />
      ) : null}

      {composition !== undefined ? (
        <div className="cmp-results" aria-label="Designs XO found">
          <p className="cmp-lede">
            {groups.length === 1 ? 'XO found one way to do this.' : `XO found ${groups.length} ways to do this.`} Pick the one that fits; it
            starts on your documents straight away and nothing is sent without your approval.
          </p>
          {composition.existing !== undefined && composition.existing.length > 0 ? (
            <div className="cmp-existing" role="note">
              <p>
                You already have{' '}
                {composition.existing.map((x, i) => (
                  <span key={x.extensionId}>
                    {i > 0 ? ', ' : ''}
                    <strong>{x.name}</strong>
                  </span>
                ))}{' '}
                doing this. Another one would be a second workflow over the same documents.
              </p>
              <Button variant="secondary" onClick={() => props.onInstalled(composition.existing![0]!.extensionId)}>
                Open {composition.existing[0]!.name}
              </Button>
            </div>
          ) : null}
          {groups.map((g, i) => (
            <DesignCard
              key={g.key}
              group={g}
              first={i === 0}
              canManage={props.canManage}
              busy={busy}
              onUse={(c) => void approve(c)}
              onRetryWith={(extra) => {
                const next = `${goal.trim().replace(/[.\s]+$/, '')} ${extra}`;
                setGoal(next);
                void find(next);
              }}
            />
          ))}
          {composition.modelUnavailable !== undefined ? <p className="cmp-foot">{sentence(composition.modelUnavailable)}</p> : null}
          {!props.canManage ? <p className="cmp-foot">Someone who manages this workspace chooses the design.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

const sentence = (t: string) => {
  const s = t.trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};

function DesignCard(props: {
  group: DesignGroup;
  first: boolean;
  canManage: boolean;
  busy: string | undefined;
  onUse: (c: CandidateView) => void;
  onRetryWith: (extra: string) => void;
}) {
  const { group } = props;
  const [pick, setPick] = useState(0);
  const [checked, setChecked] = useState(false);
  const c = group.options[pick] ?? group.options[0]!;
  const k = c.construction;
  const warnings = (k?.warnings ?? []).filter((w) => !(group.choice === 'direction' && isDirectionQuestion(w)));
  const usable = c.problems.length === 0 && (c.shadow === undefined || c.shadow.eligible);
  const needsCheck = warnings.length > 0 && !checked;
  const id = `design-${group.key.replace(/[^a-z0-9]+/gi, '-')}`;
  const title = k !== undefined ? titleOf(k) : c.name;
  return (
    <article className="cmp-card" data-first={props.first} aria-labelledby={id}>
      <header className="cmp-card-head">
        <h4 id={id}>{title}</h4>
        <span className="cmp-origin">{originOf(c)}</span>
      </header>
      {k === undefined && c.goal !== undefined ? <p className="cmp-what">{sentence(c.goal)}</p> : null}
      {k !== undefined ? <Steps k={k} /> : null}

      {group.choice === 'tolerance' ? (
        <fieldset className="cmp-choice">
          <legend>When do two amounts count as the same?</legend>
          {group.options.map((o, i) => (
            <label key={o.digest}>
              <input type="radio" name={`${id}-tol`} checked={pick === i} onChange={() => setPick(i)} />
              {o.tolerance !== undefined ? `When they differ by ${money(o.tolerance, o.currency)} or less` : 'As the design says'}
              {i === 0 ? (
                <span className="cmp-hint"> (as installed)</span>
              ) : (
                <span className="cmp-hint"> (more forgiving of rounding)</span>
              )}
            </label>
          ))}
        </fieldset>
      ) : null}
      {group.choice === 'direction' ? (
        <fieldset className="cmp-choice">
          <legend>When the two disagree, which one is right?</legend>
          {group.options.map((o, i) => (
            <label key={o.digest}>
              <input type="radio" name={`${id}-dir`} checked={pick === i} onChange={() => setPick(i)} />
              {o.construction?.reference ?? o.name}
            </label>
          ))}
          <p className="cmp-hint">
            XO could not tell from the data: both hold about the same records. The other one is checked against it.
          </p>
        </fieldset>
      ) : null}

      {k !== undefined && (k.evidence.length > 0 || k.overruled.length > 0) ? (
        <details className="cmp-more">
          <summary>Why XO thinks this fits</summary>
          <ul>
            {k.evidence.map((e) => (
              <li key={e}>{sentence(e)}</li>
            ))}
            {k.overruled.map((e) => (
              <li key={e}>Not followed: {e}.</li>
            ))}
          </ul>
        </details>
      ) : null}
      {k !== undefined && k.unused.length > 0 ? (
        <details className="cmp-more">
          <summary>{k.unused.length === 1 ? '1 file is' : `${k.unused.length} files are`} not used</summary>
          <p>{leftOut(k.unused).text}.</p>
        </details>
      ) : null}
      {k !== undefined && k.notConstructed.length > 0 ? (
        <div className="cmp-cannot">
          <p>
            <strong>Not included:</strong> {k.notConstructed.map((n) => sentence(n.split(':')[0] ?? n)).join(' ')}
          </p>
          {k.notConstructed.some((n) => /chas/i.test(n)) ? (
            <Button variant="quiet" onClick={() => props.onRetryWith('and chase what is overdue')}>
              Look again with chasing
            </Button>
          ) : null}
        </div>
      ) : null}

      {warnings.length > 0 ? (
        <div className="cmp-check" role="note">
          <p>
            <strong>Check first</strong>
          </p>
          <ul>
            {warnings.map((w) => (
              <li key={w}>{sentence(w)}</li>
            ))}
          </ul>
          <label className="cmp-ack">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I have checked these
          </label>
        </div>
      ) : null}

      {c.shadow !== undefined ? (
        <p className="cmp-score">
          On a month you checked by hand: {c.shadow.correct} matched correctly, {c.shadow.falseMatches} wrongly, {c.shadow.missed} missed.
        </p>
      ) : null}
      {c.problems.length > 0 ? <p className="cmp-bad">This design does not hold together: {c.problems.slice(0, 2).join('; ')}.</p> : null}
      {c.shadow !== undefined && !c.shadow.eligible ? <p className="cmp-bad">It matched something wrongly, so it cannot be used.</p> : null}

      {usable && props.canManage ? (
        <div className="cmp-actions">
          <Button
            variant={props.first ? 'primary' : 'secondary'}
            pending={props.busy === c.digest}
            disabled={needsCheck}
            onClick={() => props.onUse(c)}
          >
            Use this workflow
          </Button>
          {c.shadow === undefined ? <span className="cmp-hint">Not yet tried on a month you checked by hand.</span> : null}
        </div>
      ) : null}
    </article>
  );
}

function titleOf(k: ConstructionView): string {
  return k.ledger !== undefined ? `Track what is owed in ${k.reference} and what came in` : `Check ${k.reported} against ${k.reference}`;
}

function originOf(c: CandidateView): string {
  if (c.from === 'constructed') return 'Built by XO from your documents';
  if (c.from === 'model') return 'Adapted to your documents by a model';
  return 'Installed design';
}

/** What the design does, step by step, in the words of the documents' own columns. */
function Steps(props: { k: ConstructionView }) {
  const k = props.k;
  if (k.ledger !== undefined)
    return (
      <ul className="cmp-steps">
        <li>
          Reads what is owed from <strong>{k.reference}</strong> ({k.amount.reference}
          {k.party !== undefined ? `, by ${k.party}` : ''}) and what was paid from <strong>{k.reported}</strong> ({k.amount.reported}).
        </li>
        <li>
          Matches each payment to what it pays by <em>{k.key.reported}</em> → <em>{k.key.reference}</em>.
        </li>
        <li>Items fall due on {k.ledger.due}.</li>
        <li>
          {k.ledger.contacts.length > 0
            ? `Drafts reminders to ${k.ledger.contacts.length} of ${k.ledger.parties} parties (${k.ledger.contacts
                .map((x) => `${x.party}: ${x.addresses.join(', ')}`)
                .join('; ')}); you approve each before it goes.`
            : 'No email addresses were found, so overdue items wait for a person to follow up.'}
        </li>
      </ul>
    );
  return (
    <ul className="cmp-steps">
      <li>
        Finds the same record in both by <em>{k.key.reported}</em>
        {k.key.reported !== k.key.reference ? (
          <>
            {' '}
            and <em>{k.key.reference}</em>
          </>
        ) : null}
        .
      </li>
      <li>
        Compares <em>{k.amount.reported}</em> with <em>{k.amount.reference}</em>
        {k.amountVerified ? '' : ' (they rarely agree in your documents yet, so check this is the right pair)'}.
      </li>
      {k.party !== undefined ? (
        <li>
          Groups the results by <em>{k.party}</em>.
        </li>
      ) : null}
      <li>Lists every record that is missing, short or higher, for you to decide on.</li>
    </ul>
  );
}
