import { useEffect, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { SuiteArm, SuiteRunDetail, SuiteRunSummary } from '../platform/wire-suite';
import { Disclosure, Progress } from './kit';
import { Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { formatDateTime } from '../domain/locale';

/** How often a run going in the background is looked at again. */
const POLL_MS = 1500;

const pct = (v: number | null): string => (v === null ? '—' : `${Number.isInteger(v) ? v : v.toFixed(1)}%`);

const when = (iso: string): string => formatDateTime(iso);

/** What a rerun says about the run before it, in a sentence. */
function reproducedLine(s: SuiteRunSummary): string | null {
  const r = s.reproduced;
  if (r === null) return null;
  if (r.of === 0) return null;
  if (r.sameAnswers === r.of) return `A rerun gave the same ${r.of} answers as the run before it.`;
  return `A rerun gave the same answer ${r.sameAnswers} times of ${r.of}${r.sameScores ? ', and the same scores' : ', and different scores'}: this model does not always answer the same way.`;
}

/**
 * X3 — the XO's own tests, run on this workspace's model with the XO and without it, shown before anyone installs it. The two
 * scores are what the XO adds on the model the workspace actually uses; every task can be opened to see which way got it right.
 */
export function SuiteOnYourModel(props: {
  workspaceId: string;
  packageId: string;
  packageName: string;
  latest: SuiteRunSummary | null;
  running: SuiteRunSummary | null;
  canRun: boolean;
  cannotRunWhy: string | undefined;
  /** The run finished (or stopped): load the package again so the scores shown are the new ones. */
  onFinished: () => void;
}) {
  const { client } = useSession();
  const [runId, setRunId] = useState<string | undefined>(props.running?.runId);
  const [going, setGoing] = useState<SuiteRunSummary | null>(props.running);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [ended, setEnded] = useState<SuiteRunSummary | null>(null);

  useEffect(() => {
    if (runId === undefined) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      const r = await client.getSuiteRun(props.workspaceId, props.packageId, runId);
      if (cancelled) return;
      if (!r.ok) {
        setProblem(r.problem);
        setRunId(undefined);
        return;
      }
      const s = r.value.summary;
      if (s.status === 'running') {
        setGoing(s);
        timer = setTimeout(() => void look(), POLL_MS);
        return;
      }
      setGoing(null);
      setRunId(undefined);
      setEnded(s.status === 'finished' && s.complete ? null : s);
      props.onFinished();
    };
    timer = setTimeout(() => void look(), POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
    // the package and the run decide what is polled; onFinished is the caller's reload
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, props.workspaceId, props.packageId, runId]);

  async function start() {
    setStarting(true);
    setProblem(undefined);
    setEnded(null);
    const r = await client.startSuiteRun(props.workspaceId, props.packageId);
    setStarting(false);
    if (!r.ok) {
      setProblem(r.problem);
      return;
    }
    setGoing(r.value.run);
    setRunId(r.value.run.runId);
  }

  const latest = props.latest;
  return (
    <section className="suite" aria-label={`${props.packageName} on your model`}>
      <h4 className="suite-title">On your model</h4>
      {latest !== null ? (
        <>
          <div className="suite-scores" role="group" aria-label="Scores on its own tests">
            <ScoreRow label="With this XO" value={latest.withXo} strong />
            <ScoreRow label="Your model alone" value={latest.alone} />
          </div>
          <p className="muted small">
            {latest.scored} {latest.scored === 1 ? 'task' : 'tasks'} scored on {latest.model}, {when(latest.finishedAt ?? latest.startedAt)}
            .{latest.complete ? '' : ` It ended early: ${latest.why ?? 'not every task was asked'}.`} {reproducedLine(latest) ?? ''}
          </p>
        </>
      ) : (
        <p className="muted small">
          Not tested on your model yet. Its own tests ask your model each task twice, once with this XO and once without it, so you can see
          what it adds before you install it.
        </p>
      )}
      {going !== null ? <Progress label="Asking your model" done={going.progress.done} total={going.progress.of} /> : null}
      {ended !== null ? (
        <p className="notice notice-warning small" role="status">
          The last run {ended.status === 'failed' ? 'failed' : 'ended early'}: {ended.why ?? 'not every task was asked'}.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="suite-actions">
        <Button
          variant={latest === null ? 'primary' : 'secondary'}
          disabled={!props.canRun || going !== null}
          pending={starting}
          title={props.cannotRunWhy}
          onClick={() => void start()}
        >
          {going !== null ? 'Running…' : latest === null ? 'Run its tests on your model' : 'Run the tests again'}
        </Button>
        <span className="muted small">Uses two model calls per task.</span>
      </div>
      {latest !== null ? (
        <Disclosure summary="Every task">
          <SuiteTasks workspaceId={props.workspaceId} packageId={props.packageId} runId={latest.runId} />
        </Disclosure>
      ) : null}
    </section>
  );
}

function ScoreRow(props: { label: string; value: number | null; strong?: boolean }) {
  return (
    <div className="suite-score">
      <span className="suite-score-label">{props.label}</span>
      <span className="suite-bar" aria-hidden="true">
        <span className={props.strong === true ? 'suite-fill is-xo' : 'suite-fill'} style={{ width: `${props.value ?? 0}%` }} />
      </span>
      <span className="suite-score-value mono">{pct(props.value)}</span>
    </div>
  );
}

function mark(a: SuiteArm): { text: string; tone: 'right' | 'wrong' | 'none' } {
  if (a.failed) return { text: 'Not answered', tone: 'none' };
  if (a.correct === true) return { text: 'Right', tone: 'right' };
  const parts = a.fields !== null && a.fields.of > 1 ? ` (${a.fields.right} of ${a.fields.of} fields)` : '';
  return { text: `Wrong${parts}`, tone: 'wrong' };
}

function SuiteTasks(props: { workspaceId: string; packageId: string; runId: string }) {
  const { client } = useSession();
  const detail = useLoad(
    () => client.getSuiteRun(props.workspaceId, props.packageId, props.runId),
    [client, props.workspaceId, props.packageId, props.runId],
  );
  const d: SuiteRunDetail | undefined = loadedValue(detail.state);
  if (detail.state.phase === 'loading') return <Skeleton label="Loading the tasks" rows={3} />;
  if (detail.state.phase === 'error' && d === undefined) return <ProblemNotice problem={detail.state.problem} onRetry={detail.reload} />;
  if (d === undefined) return null;
  const notScored = new Map(d.notScored.map((n) => [n.id, n.why]));
  return (
    <div className="suite-tasks">
      <p className="muted small">
        {d.suiteName !== null ? `${d.suiteName}: ` : ''}
        {d.asked} of its {d.tasks} {d.tasks === 1 ? 'task' : 'tasks'} asked
        {d.unusable > 0 ? `; ${d.unusable} more cannot be run (no expected answer, or not readable)` : ''}.
        {d.methodology !== null ? ` ${d.methodology}` : ''}
      </p>
      {d.adapter !== null ? (
        <p className="small" role="note">
          {d.adapter.appliedAs !== null
            ? `With this XO, your model was asked with the XO’s weight adapter for ${d.adapter.baseModel} applied.`
            : `This XO’s weight adapter for ${d.adapter.baseModel} was not applied${d.adapter.notApplied !== null ? `: ${d.adapter.notApplied}` : ''}. The scores are the XO’s without it.`}
        </p>
      ) : null}
      <table className="desk-table" aria-label="Every task, with this XO and without it">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">Kind</th>
            <th scope="col">Your model alone</th>
            <th scope="col">With this XO</th>
          </tr>
        </thead>
        <tbody>
          {d.results.map((r) => {
            const alone = mark(r.alone);
            const withXo = mark(r.withXo);
            const why = notScored.get(r.id);
            return (
              <tr key={r.id}>
                <th scope="row" className="mono">
                  {r.id}
                  {why !== undefined ? <span className="suite-note">Not scored: {why}</span> : null}
                </th>
                <td>{r.category.replace(/_/g, ' ')}</td>
                <td data-tone={alone.tone} title={r.alone.note ?? undefined}>
                  {alone.text}
                </td>
                <td data-tone={withXo.tone} title={r.withXo.note ?? undefined}>
                  {withXo.text}
                  {r.withXo.note !== null && !r.withXo.failed ? <span className="suite-note">{r.withXo.note}</span> : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {d.notScored.some((n) => !d.results.some((r) => r.id === n.id)) ? (
        <p className="muted small">
          Not asked:{' '}
          {d.notScored
            .filter((n) => !d.results.some((r) => r.id === n.id))
            .map((n) => n.id)
            .join(', ')}
          .
        </p>
      ) : null}
    </div>
  );
}
