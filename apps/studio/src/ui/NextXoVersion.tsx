/**
 * X8 — an installed XO's next version, proposed from the corrections people made to its decisions: each change in words, the XO's
 * own tests and the corrections scored before and after, and a way to open it as a draft. A draft ships nothing: its author and a
 * reviewer sign it in the Library, it is published and installed, and each workflow moves to it only when someone chooses to.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { NextVersionView, Score } from '../platform/wire-corrections';
import { useGuardedAction } from './actions';
import { Button } from './kit';
import { ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const scoreWords = (s: Score) => (s.total === 0 ? 'none' : `${s.passed} of ${s.total}`);

export function NextXoVersion(props: { workspaceId: string; name: string; role?: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const load = useLoad(() => client.nextXoVersion(props.workspaceId, props.name), [client, props.workspaceId, props.name]);
  const v = loadedValue(load.state);
  if (load.state.phase === 'error' && v === undefined) return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  if (v === undefined) return <Skeleton label={`Reading the corrections to ${props.name}`} rows={1} />;
  const total = v.proposals.reduce((n, p) => n + p.corrections.total, 0);
  if (total === 0)
    return (
      <p className="muted small">
        No one has corrected its decisions in the last {v.days} days. A correction made on a run’s row is what its next version is proposed
        from.
      </p>
    );
  return (
    <div className="stack" aria-label={`The next version of ${props.name}`}>
      {v.proposals
        .filter((p) => p.corrections.total > 0)
        .map((p) => (
          <Proposal key={p.treeId} p={p} days={v.days} single={v.proposals.length === 1} {...props} />
        ))}
    </div>
  );
}

function Proposal(props: {
  workspaceId: string;
  name: string;
  role?: WorkspaceRole | undefined;
  p: NextVersionView;
  days: number;
  single: boolean;
}) {
  const { client } = useSession();
  const p = props.p;
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [draft, setDraft] = useState<{ name: string; version: string } | undefined>();
  const { run, busy } = useGuardedAction();
  const mayWrite = can(props.role, 'author');
  const open = () =>
    run(async () => {
      setProblem(undefined);
      const r = await client.draftNextXoVersion(props.workspaceId, props.name, props.days);
      if (!r.ok) return setProblem(r.problem);
      setDraft(r.value);
    });
  return (
    <section className="nv-card" aria-label={`Proposed ${p.package} ${p.toVersion}`}>
      <h5>
        {p.proposes ? `Proposed: ${p.toVersion}` : `Corrections to ${p.fromVersion}`}{' '}
        <span className="muted small">
          from {plural(p.corrections.total, 'correction')} in the last {props.days} days
          {p.corrections.alreadyRight > 0 ? ` (${p.corrections.alreadyRight} it already gets right)` : ''}
        </span>
      </h5>
      <ul aria-label="What changes">
        {p.changes.map((c) => (
          <li key={c.at}>
            <p>
              Where {c.when}, it answers “{c.answered}”;{' '}
              {Object.entries(c.saidInstead)
                .map(([o, n]) => `${plural(n, 'correction')} said “${o}”`)
                .join(', ')}
              .
            </p>
            {c.proposal !== undefined ? (
              <div className="nv-diff" aria-label="Proposed instead">
                <p className="small">Proposed instead:</p>
                <ul className="nv-words">
                  {c.proposal.map((l, i) => (
                    <li key={i} style={{ paddingInlineStart: `${l.depth * 1.25}rem` }}>
                      {l.text}
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="muted small">Not proposed: {c.unresolved}.</p>
            )}
          </li>
        ))}
      </ul>
      {p.proposes ? (
        <dl className="nv-scores">
          <dt>Its own tests</dt>
          <dd>
            {scoreWords(p.tests.before)} pass now; {scoreWords(p.tests.after)} with the change
          </dd>
          <dt>The corrections</dt>
          <dd>
            {scoreWords(p.correctionsRight.before)} right now; {scoreWords(p.correctionsRight.after)} with the change
          </dd>
        </dl>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {draft !== undefined ? (
        <p role="status" className="small">
          {draft.name.replace(/_/g, ' ')} {draft.version} is a draft in the Library, under Written here. Nothing changes until its author
          and a reviewer sign it, it is published and installed, and a workflow is moved to it.
        </p>
      ) : p.proposes && props.single ? (
        <Button
          variant="secondary"
          size="sm"
          onClick={open}
          loading={busy}
          disabledReason={mayWrite ? undefined : whyNot(props.role, 'author', 'writing XOs')}
        >
          Open {p.toVersion} as a draft
        </Button>
      ) : null}
    </section>
  );
}
