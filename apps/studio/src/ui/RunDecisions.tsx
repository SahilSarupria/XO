/**
 * X8 — what each installed XO decided on each row of a run, in words, and the person's correction. A reviewer who disagrees picks
 * the answer it should have given (one of the decision's own answers) and may say why; the override counts against the XO's
 * quality, and the correction is what its next version is proposed from (Installed XOs). Nothing in the XO changes here.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { CorrectionMade, DecidedRow, RowDecision } from '../platform/wire-corrections';
import { useGuardedAction } from './actions';
import { Button, Field, Select, TextArea } from './kit';
import { ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const PAGE = 50;

const xoWords = (xo: string) => {
  const at = xo.lastIndexOf('@');
  return at < 0 ? xo : `${xo.slice(0, at).replace(/_/g, ' ')} ${xo.slice(at + 1)}`;
};

export function RunDecisions(props: { workspaceId: string; workflowId: string; runId: string; role?: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const [from, setFrom] = useState(0);
  const load = useLoad(
    () => client.runDecisions(props.workspaceId, props.workflowId, props.runId, { from, limit: PAGE }),
    [client, props.workspaceId, props.workflowId, props.runId, from],
  );
  const v = loadedValue(load.state);
  if (load.state.phase === 'error' && v === undefined) return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  if (v === undefined) return <Skeleton label="Reading what the XOs decided" />;
  const rows = v.rows.filter((r) => r.decisions.length > 0);
  // a run with no XO decision has nothing to show here
  if (rows.length === 0 && from === 0) return null;
  return (
    <details className="cmp-more">
      <summary>What the XOs decided, row by row</summary>
      <p className="muted small">
        If a decision is wrong, say what it should have been. It counts against the XO’s quality, and corrections like it are what its next
        version is proposed from. The XO itself does not change until a new version is signed, installed and chosen for this workflow.
      </p>
      <ul className="rd-rows" aria-label="Decisions on each row">
        {rows.map((r) => (
          <li key={r.row}>
            <DecidedRowView
              row={r}
              answers={v.answers}
              role={props.role}
              onCorrect={(d, outcome, note) =>
                client.overrideDecision(props.workspaceId, props.workflowId, props.runId, r.row, {
                  outcome,
                  ...(note.trim() !== '' ? { note: note.trim() } : {}),
                  use: d.use,
                })
              }
            />
          </li>
        ))}
      </ul>
      <div className="cmp-actions">
        {from > 0 ? (
          <Button variant="quiet" onClick={() => setFrom(Math.max(0, from - PAGE))}>
            Earlier rows
          </Button>
        ) : null}
        {v.next !== undefined ? (
          <Button variant="quiet" onClick={() => setFrom(v.next!)}>
            Later rows ({from + PAGE + 1} onwards of {v.total})
          </Button>
        ) : null}
      </div>
    </details>
  );
}

type Correct = (
  d: RowDecision,
  outcome: string,
  note: string,
) => Promise<{ ok: true; value: { correction?: CorrectionMade } } | { ok: false; problem: ApiProblem }>;

function DecidedRowView(props: {
  row: DecidedRow;
  answers: Readonly<Record<string, readonly string[]>>;
  role: WorkspaceRole | undefined;
  onCorrect: Correct;
}) {
  return (
    <div className="rd-row" aria-label={`Row ${props.row.row + 1}: ${props.row.label}`}>
      <strong>{props.row.label}</strong>
      {props.row.decisions.map((d) => (
        <OneDecision key={d.use} d={d} answers={props.answers[d.use] ?? []} role={props.role} onCorrect={props.onCorrect} />
      ))}
    </div>
  );
}

function OneDecision(props: { d: RowDecision; answers: readonly string[]; role: WorkspaceRole | undefined; onCorrect: Correct }) {
  const d = props.d;
  const others = props.answers.filter((a) => a !== d.said);
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState(others[0] ?? '');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [made, setMade] = useState<CorrectionMade | undefined>();
  const { run, busy } = useGuardedAction();
  const mayReview = can(props.role, 'review');
  const correctable = d.decided && d.said !== undefined && others.length > 0;
  const save = () =>
    run(async () => {
      setProblem(undefined);
      const r = await props.onCorrect(d, outcome, note);
      if (!r.ok) return setProblem(r.problem);
      if (r.value.correction !== undefined) setMade(r.value.correction);
      setOpen(false);
    });
  return (
    <div className="rd-decision">
      <p>
        {d.step}:{' '}
        {d.decided && d.said !== undefined ? (
          <>
            <strong>{made?.shouldBe ?? d.said}</strong>
            {made !== undefined ? <span className="muted small"> (corrected; the XO said “{made.was}”)</span> : null}
          </>
        ) : (
          <span className="muted">not decided: {d.withheld ?? 'withheld'}</span>
        )}{' '}
        <span className="muted small">by {xoWords(d.xo)}</span>
      </p>
      {d.because.length > 0 ? <p className="muted small">Because {d.because.join('; ')}.</p> : null}
      {made !== undefined ? (
        <p className="small" role="status">
          Kept as a correction. Its next version is proposed from corrections like this one, under Installed XOs.
        </p>
      ) : correctable && !open ? (
        <Button
          variant="quiet"
          size="sm"
          onClick={() => setOpen(true)}
          disabledReason={mayReview ? undefined : whyNot(props.role, 'review', 'correcting decisions')}
        >
          Correct this decision
        </Button>
      ) : null}
      {open ? (
        <form
          className="rd-correct"
          aria-label={`Correct the decision on ${d.step}`}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field label="It should have been">
            <Select value={outcome} onChange={(e) => setOutcome(e.target.value)} options={others.map((o) => ({ value: o, label: o }))} />
          </Field>
          <Field label="Why" optional hint="Kept with the correction, so whoever reviews the next version sees it.">
            <TextArea rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
          <div className="cmp-actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={busy}
              disabledReason={outcome === '' ? 'Choose what it should have been' : undefined}
            >
              Save the correction
            </Button>
            <Button type="button" variant="quiet" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
