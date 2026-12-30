/**
 * X9 — a person confirms the answers a model drafted with an installed XO's knowledge. Each row shows the draft (yes, no or not
 * sure), what it said and what it rests on; the person may change any answer and say why, then confirms them all, or does not.
 * Until they confirm, no later step uses an answer. Confirming is decided on exactly what is shown: a change made after the page
 * was read is refused by the platform, and the page reads again.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { DraftedRow, DraftedStep, Verdict } from '../platform/wire-corrections';
import { useGuardedAction } from './actions';
import { Button, Field, TextArea } from './kit';
import { ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const words: Readonly<Record<Verdict, string>> = { yes: 'Yes', no: 'No', unsure: 'Not sure' };

export function ConfirmDrafts(props: {
  workspaceId: string;
  workflowId: string;
  runId: string;
  /** The step that waits: `confirm_<use>`. */
  step: string;
  role?: WorkspaceRole | undefined;
  /** After a change: the run is read again, for the digest of what is shown now. */
  onChanged: () => Promise<void> | void;
  onDecide: (action: 'approve' | 'reject') => Promise<void> | void;
}) {
  const { client } = useSession();
  const use = props.step.replace(/^confirm_/, '');
  const load = useLoad(
    () => client.runDrafts(props.workspaceId, props.workflowId, props.runId),
    [client, props.workspaceId, props.workflowId, props.runId],
  );
  const all = loadedValue(load.state);
  const { run, busy } = useGuardedAction();
  const deciding = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (load.state.phase === 'error' && all === undefined) return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  if (all === undefined) return <Skeleton label="Reading the drafted answers" />;
  const d: DraftedStep | undefined = all.find((x) => x.use === use);
  if (d === undefined) return <p className="muted small">The drafted answers are no longer here: the run has moved on.</p>;
  const mayReview = can(props.role, 'review');
  const changed = d.rows.filter((r) => r.change !== undefined && r.change.verdict !== r.draft.verdict).length;
  const unsure = d.rows.filter((r) => (r.change?.verdict ?? r.draft.verdict) === 'unsure').length;
  const change = (r: DraftedRow, verdict: Verdict, note: string) =>
    run(async () => {
      setProblem(undefined);
      const res = await client.changeDraft(props.workspaceId, props.workflowId, props.runId, use, r.row, {
        verdict,
        ...(note.trim() !== '' ? { note: note.trim() } : {}),
      });
      if (!res.ok) return setProblem(res.problem);
      load.reload();
      await props.onChanged();
    });
  return (
    <section className="cd-panel plan-approve" aria-label="Confirm the drafted answers">
      <p>
        <strong>The model drafted these answers with {d.xo.replace(/@.*$/, '').replace(/_/g, ' ')}’s knowledge.</strong> Check each one;
        change any that is wrong. Nothing after this step uses an answer until you confirm them.
      </p>
      <ul className="cd-rows" aria-label="Drafted answers">
        {d.rows.map((r) => (
          <li key={r.row}>
            <DraftRow r={r} mayReview={mayReview} role={props.role} busy={busy} onChange={(v, note) => change(r, v, note)} />
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <p className="muted small" role="status">
        {d.rows.length} {d.rows.length === 1 ? 'answer' : 'answers'}
        {changed > 0 ? `, ${changed} changed by you` : ''}
        {unsure > 0 ? `; ${unsure} still not sure, which stay${unsure === 1 ? 's' : ''} unanswered` : ''}.
      </p>
      <div className="cmp-actions">
        <Button
          variant="primary"
          onClick={() => deciding.run(async () => props.onDecide('approve'))}
          // a change still being saved changes what is confirmed: wait for it
          loading={deciding.busy || busy}
          disabledReason={mayReview ? undefined : whyNot(props.role, 'review', 'confirming answers')}
        >
          Confirm these answers
        </Button>
        <Button
          variant="secondary"
          onClick={() => props.onDecide('reject')}
          disabledReason={mayReview ? undefined : whyNot(props.role, 'review', 'confirming answers')}
        >
          Don’t use them
        </Button>
      </div>
    </section>
  );
}

function DraftRow(props: {
  r: DraftedRow;
  mayReview: boolean;
  role: WorkspaceRole | undefined;
  busy: boolean;
  onChange: (v: Verdict, note: string) => Promise<void>;
}) {
  const r = props.r;
  const now = r.change?.verdict ?? r.draft.verdict;
  const [editing, setEditing] = useState(false);
  const [pick, setPick] = useState<Verdict>(now);
  const [note, setNote] = useState(r.change?.note ?? '');
  const isChanged = r.change !== undefined && r.change.verdict !== r.draft.verdict;
  return (
    <div className="cd-row" aria-label={`${r.label}: ${words[now]}`}>
      <p>
        <strong>{r.label}</strong>: <span className={`cd-verdict cd-${now}`}>{words[now]}</span>
        {isChanged ? <span className="muted small"> (you changed it; the model said {words[r.draft.verdict].toLowerCase()})</span> : null}
      </p>
      <p className="small">{r.draft.answer}</p>
      <p className="muted small">Rests on: {r.draft.basis}</p>
      {r.change?.note !== undefined ? <p className="small">Your reason: {r.change.note}</p> : null}
      {!editing ? (
        <Button
          variant="quiet"
          size="sm"
          onClick={() => {
            setPick(now);
            setNote(r.change?.note ?? '');
            setEditing(true);
          }}
          disabledReason={props.mayReview ? undefined : whyNot(props.role, 'review', 'changing answers')}
        >
          Change this answer
        </Button>
      ) : (
        <form
          className="cd-change"
          aria-label={`Change the answer for ${r.label}`}
          onSubmit={(e) => {
            e.preventDefault();
            void props.onChange(pick, note).then(() => setEditing(false));
          }}
        >
          <fieldset className="cd-choices">
            <legend className="small">The answer</legend>
            {(['yes', 'no', 'unsure'] as const).map((v) => (
              <label key={v} className="row">
                <input type="radio" name={`v-${r.row}`} value={v} checked={pick === v} onChange={() => setPick(v)} />
                {words[v]}
                {v === r.draft.verdict ? <span className="muted small"> (the draft)</span> : null}
              </label>
            ))}
          </fieldset>
          <Field label="Why" optional hint="Kept with the answer, for whoever reads the run later.">
            <TextArea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="cmp-actions">
            <Button type="submit" variant="secondary" size="sm" loading={props.busy}>
              Keep this answer
            </Button>
            <Button type="button" variant="quiet" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
