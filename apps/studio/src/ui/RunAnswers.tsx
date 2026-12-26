import { useState } from 'react';
import { plural } from '../domain/connect';
import type { ApiProblem } from '../platform/client';
import type { RunAnswerView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Field, Select, TextField } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0100 — what a run decided and who decided it, so a person can say an answer is right or put it right. Either way XO keeps
 * the answer, and the same question is not sent to a model again. Shows nothing when the run made no judgments.
 */
const FIRST = 6;
export function RunAnswers(props: {
  workspaceId: string;
  runId: string;
  canDecide: boolean;
  /** The run is still waiting for approval. */ waiting: boolean;
}) {
  const { client } = useSession();
  const answers = useLoad(() => client.runAnswers(props.workspaceId, props.runId), [client, props.workspaceId, props.runId]);
  const [all, setAll] = useState(false);
  const [note, setNote] = useState<string | undefined>();
  const list = loadedValue(answers.state);
  if (list === undefined || list.length === 0) return null;
  // Those still to look at come first: the ones a model gave.
  const rank = (c: RunAnswerView) => (c.state !== 'open' ? 2 : c.who === 'you' ? 1 : 0);
  const sorted = [...list].sort((a, b) => rank(a) - rank(b));
  const byYou = list.filter((c) => c.who === 'you').length;
  const byModel = list.filter((c) => c.who === 'model').length;
  return (
    <details className="cmp-more">
      <summary>
        {plural(list.length, 'decision')}: {byModel} by a model, {byYou} by your own answers
      </summary>
      {note !== undefined ? <p role="status">{note}</p> : null}
      <ul className="goal-holds">
        {(all ? sorted : sorted.slice(0, FIRST)).map((c) => (
          <OneAnswer
            key={c.id}
            {...props}
            answer={c}
            onSettled={(corrected, stopped, before) => {
              setNote(
                [
                  corrected ? 'Kept, and used from the next run on.' : 'Kept. This question will not be sent to a model again.',
                  stopped ? 'The rule that gave the old answer is stopped.' : '',
                  before > 0
                    ? `${before === 1 ? '1 past answer was' : `${before} past answers were`} wrong the same way: put ${before === 1 ? 'it' : 'them'} right in Knowledge, AI models.`
                    : '',
                  corrected && props.waiting
                    ? 'This run still holds the old answer: to send the right one, don’t send this run, and run it again.'
                    : '',
                ]
                  .filter((x) => x !== '')
                  .join(' '),
              );
              answers.reload();
            }}
          />
        ))}
      </ul>
      {!all && sorted.length > FIRST ? (
        <Button variant="quiet" onClick={() => setAll(true)}>
          Show all {sorted.length}
        </Button>
      ) : null}
    </details>
  );
}

const SETTLED: Readonly<Record<RunAnswerView['state'], string | undefined>> = {
  open: undefined,
  approved: 'Approved with the run',
  checked: 'Checked by a person',
  corrected: 'Corrected by a person',
};
function OneAnswer(props: {
  workspaceId: string;
  runId: string;
  canDecide: boolean;
  answer: RunAnswerView;
  onSettled: (corrected: boolean, stoppedRule: boolean, before: number) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const c = props.answer;
  const now = new Map(c.standing ?? c.answer);
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries(c.into.map((k) => [k, now.get(k) ?? ''])),
  );
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const settle = (answers?: Readonly<Record<string, string>>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.settleAnswer(props.workspaceId, props.runId, c.id, answers);
      if (!r.ok) return setProblem(r.problem);
      setEditing(false);
      props.onSettled(answers !== undefined, r.value.stoppedRule, r.value.before);
    });
  const by = c.who === 'model' ? 'Asked of a model' : c.who === 'you' ? (c.how ?? 'Your own answer') : 'Nobody decided it yet';
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>
            {c.into
              .map((k) => now.get(k))
              .filter((x) => x !== undefined && x !== '')
              .join(', ') || 'No answer'}
          </strong>
        </p>
        <p className="goal-hold-why">
          {c.fields
            .filter(([, x]) => x !== '')
            .slice(0, 4)
            .map(([k, x]) => `${k}: ${x}`)
            .join(' · ')}
        </p>
        <p className="sides-meta">{SETTLED[c.state] ?? by}</p>
        {editing ? (
          <div className="goal-set-row">
            {c.into.map((k) => (
              <Field key={k} label={k}>
                {c.labels !== null && c.into.length === 1 ? (
                  <Select
                    value={values[k] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))}
                    options={[
                      ...(values[k] === '' ? [{ value: '', label: 'Choose' }] : []),
                      ...c.labels.map((l) => ({ value: l, label: l })),
                    ]}
                  />
                ) : (
                  <TextField value={values[k] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} />
                )}
              </Field>
            ))}
            <Button variant="primary" loading={busy} onClick={() => settle(values)}>
              Save the right answer
            </Button>
          </div>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      {props.canDecide && !editing ? (
        <div className="goal-acts">
          {(c.state === 'open' || c.state === 'approved') && c.answer.some(([, x]) => x !== '') ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={() => settle()}>
              It is right
            </Button>
          ) : null}
          <Button size="sm" variant="quiet" onClick={() => setEditing(true)}>
            Put it right
          </Button>
        </div>
      ) : null}
    </li>
  );
}
