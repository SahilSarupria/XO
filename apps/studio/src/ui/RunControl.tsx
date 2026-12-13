/**
 * ADR 0097 in Studio: what a run of a workflow XO built says about itself, and a person's control over it.
 *
 *   - XO found it stopped in the middle of a step (the server restarted) and picked it up again, or handed it to a person and why
 *   - a cancel: asked for, and applied
 *   - why it failed
 *   - how much of it went: all, part (and how much a retry would take), or none
 *   - Cancel this run, while it runs or waits; Try again, for only what did not go, once it has finished
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { ConstructedRunView } from '../platform/wire-constructed';
import { Button, ProblemNotice, formatWhen } from './primitives';
import { useSession } from './session';

const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;
const ENDED = new Set(['completed', 'failed', 'escalated', 'cancelled', 'compensated']);
export const runEnded = (state: string): boolean => ENDED.has(state);

const stateWords: Readonly<Record<string, string>> = {
  completed: 'it finished',
  waiting: 'it is waiting for a person again',
  running: 'it is running',
  escalated: 'it needs a person',
  failed: 'it failed',
  cancelled: 'it was cancelled',
  not_resumed: 'XO could not pick it up',
};

/** What a run says about an interruption, a cancel, a failure and how much went (nothing when there is nothing to say). */
export function RunFacts(props: { run: ConstructedRunView }) {
  const r = props.run;
  const lines: { tone: 'info' | 'warning' | 'danger'; text: string }[] = [];
  if (r.retryOf !== undefined) lines.push({ tone: 'info', text: 'This run tries again only what did not go in an earlier run.' });
  if (r.interrupted !== undefined) {
    const i = r.interrupted;
    lines.push({
      tone: i.outcome === 'escalated' || i.outcome === 'not_resumed' ? 'warning' : 'info',
      text: `XO stopped in the middle of this run (${i.steps.join(', ') || 'between steps'}), found it at ${formatWhen(i.at)} and picked it up again: ${
        i.outcome !== undefined ? (stateWords[i.outcome] ?? i.outcome) : 'it is being picked up'
      }.${i.reason !== undefined ? ` ${i.reason}` : ''}`,
    });
  }
  if (r.cancellation !== undefined)
    lines.push({
      tone: 'info',
      text: r.cancellation.applied
        ? `Cancelled ${formatWhen(r.cancellation.at)}${r.cancellation.reason !== undefined ? `: ${r.cancellation.reason}` : ''}. What finished before stays done; nothing after it was started.`
        : 'Cancelling: it stops before its next step.',
    });
  if (r.failure !== undefined) lines.push({ tone: 'danger', text: `It stopped at “${r.failure.step}”: ${r.failure.message}` });
  const d = r.delivery;
  if (d !== undefined && d.outcome !== 'all_completed')
    lines.push({
      tone: d.sent > 0 ? 'warning' : 'danger',
      text: `${d.sent > 0 ? 'Partly done' : 'Nothing went'}: ${d.sent} sent${d.notSent > 0 ? `, ${d.notSent} not sent` : ''}${
        d.inDoubt > 0 ? `, ${d.inDoubt} may have gone (check with the other side before anything is sent again)` : ''
      }.`,
    });
  const n = r.items;
  if (n !== undefined && n.completed < n.total)
    lines.push({
      tone: 'warning',
      text: `${plural(n.total, 'item')}: ${[
        `${n.completed} done`,
        n.escalated > 0 ? `${n.escalated} with a person` : '',
        n.failed > 0 ? `${n.failed} failed` : '',
        n.cancelled > 0 ? `${n.cancelled} cancelled` : '',
        n.notStarted > 0 ? `${n.notStarted} not started` : '',
      ]
        .filter((x) => x !== '')
        .join(', ')}.`,
    });
  if (lines.length === 0) return null;
  return (
    <div className="stack" aria-label="About this run">
      {lines.map((l) => (
        <p key={l.text} className={`notice notice-${l.tone} small`} role={l.tone === 'danger' ? 'alert' : 'status'}>
          {l.text}
        </p>
      ))}
    </div>
  );
}

/** Cancel a run that runs or waits; try again only what did not go in one that ended. */
export function RunActions(props: {
  workspaceId: string;
  workflowId: string;
  run: ConstructedRunView;
  canManage: boolean;
  /** The run as it now stands (after a cancel), or the new run (after a retry). */
  onRun: (run: ConstructedRunView, isNew: boolean) => void;
}) {
  const { client } = useSession();
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const r = props.run;
  if (!props.canManage) return null;
  const ended = runEnded(r.state);
  const cancel = async () => {
    setProblem(undefined);
    const out = await client.cancelConstructedRun(props.workspaceId, props.workflowId, r.runId, reason);
    if (!out.ok) return setProblem(out.problem);
    setAsking(false);
    setReason('');
    if (out.value.run !== undefined) props.onRun(out.value.run, false);
  };
  const retry = async () => {
    setProblem(undefined);
    const out = await client.retryConstructedRun(props.workspaceId, props.workflowId, r.runId);
    if (!out.ok) return setProblem(out.problem);
    if (out.value.run !== undefined) props.onRun(out.value.run, true);
  };
  const retriable = r.retriable ?? 0;
  if (ended && retriable === 0 && problem === undefined) return null;
  return (
    <div className="stack">
      {!ended && !asking ? (
        <div className="cmp-actions">
          <Button variant="quiet" onClick={() => setAsking(true)}>
            Cancel this run
          </Button>
        </div>
      ) : null}
      {!ended && asking ? (
        <div className="stack" role="group" aria-label="Cancel this run">
          <p className="small">It stops before its next step. What already finished stays done; nothing waiting for approval is sent.</p>
          <label className="stack small">
            <span>Why (optional)</span>
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="cmp-actions">
            <Button variant="danger" onClick={() => cancel()}>
              Cancel the run
            </Button>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              Keep it running
            </Button>
          </div>
        </div>
      ) : null}
      {ended && retriable > 0 ? (
        <div className="cmp-actions">
          <Button variant="secondary" onClick={() => retry()}>
            Try again what did not go ({retriable})
          </Button>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
