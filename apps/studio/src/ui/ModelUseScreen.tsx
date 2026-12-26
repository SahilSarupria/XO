import { useEffect, useState } from 'react';
import { formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { ExamsView, IndependenceView, JudgmentsView, LearnedRuleView, PaperView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Checkbox, Field, Select, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { LookBack } from './LookBack';
import { useSession } from './session';

/**
 * ADR 0100 — how much of the work still needs an AI model: what keeps running without one, which judgments the business's own
 * answers now decide, the rules those answers show, and how any model does on the workspace's own exam.
 */
export function ModelUseScreen(props: { workspaceId: string; canDecide: boolean; canManage: boolean }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const independence = useLoad(() => client.modelIndependence(ws), [client, ws]);
  const judgments = useLoad(() => client.judgments(ws), [client, ws]);
  const exams = useLoad(() => client.modelExams(ws), [client, ws]);
  const i = loadedValue(independence.state);
  const j = loadedValue(judgments.state);
  const e = loadedValue(exams.state);
  const { reload } = exams;
  // While an exam runs, its results are read again every few seconds.
  const running = e?.running !== null && e?.running !== undefined;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(reload, 3000);
    return () => clearInterval(t);
  }, [running, reload]);
  return (
    <div className="goals">
      {i !== undefined ? <Independence view={i} /> : null}
      {independence.state.phase === 'error' ? <ProblemNotice problem={independence.state.problem} onRetry={independence.reload} /> : null}
      {independence.state.phase === 'loading' && i === undefined ? <Skeleton label="Checking every workflow" rows={3} /> : null}
      {j !== undefined ? <Judgments view={j} workspaceId={ws} canDecide={props.canDecide} onChanged={judgments.reload} /> : null}
      {j !== undefined && j.remembered > 0 ? (
        <LookBack
          workspaceId={ws}
          canDecide={props.canDecide}
          asOf={`${j.remembered}/${j.corrected}/${j.rules.map((r) => r.id + r.state).join()}`}
        />
      ) : null}
      {judgments.state.phase === 'error' ? <ProblemNotice problem={judgments.state.problem} onRetry={judgments.reload} /> : null}
      {e !== undefined ? <Exam view={e} workspaceId={ws} canManage={props.canManage} onChanged={reload} /> : null}
      {exams.state.phase === 'error' ? <ProblemNotice problem={exams.state.problem} onRetry={reload} /> : null}
    </div>
  );
}

const STANDING: Readonly<
  Record<IndependenceView['workflows'][number]['standing'], { label: string; status: 'done' | 'ready' | 'attention' }>
> = {
  no_model: { label: 'Uses no model', status: 'done' },
  decided_by_you: { label: 'Decided by your answers', status: 'done' },
  can_move: { label: 'Can move to another model', status: 'ready' },
  would_wait: { label: 'Would wait for a person', status: 'attention' },
};
function Independence(props: { view: IndependenceView }) {
  const v = props.view;
  return (
    <section aria-labelledby="indep-h">
      <h2 id="indep-h" className="goal-title">
        If your AI provider went away
      </h2>
      <p className="goals-lede">{v.headline}</p>
      {v.workflows.length > 0 ? (
        <ul className="sides-companies">
          {v.workflows.map((w) => (
            <li key={w.workflowId}>
              <span className="sides-who">{w.name}</span>
              <StatusPill {...STANDING[w.standing]} />
              <span className="sides-meta">{w.say}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });

function Judgments(props: { view: JudgmentsView; workspaceId: string; canDecide: boolean; onChanged: () => void }) {
  const v = props.view;
  const months = v.months.slice(-12);
  const last = months.at(-1);
  const proposed = v.rules.filter((r) => r.state === 'proposed');
  const standing = v.rules.filter((r) => r.state === 'approved' || r.state === 'stopped');
  return (
    <section aria-labelledby="judg-h">
      <h2 id="judg-h" className="goal-title">
        Decisions your own answers make
      </h2>
      <p className="goals-lede">
        {v.remembered === 0
          ? 'When a person approves or corrects an answer in a run, XO keeps it. The same question is never sent to a model again.'
          : `XO keeps ${formatNumber(v.remembered)} answers people stand behind${v.corrected > 0 ? `, ${formatNumber(v.corrected)} of them corrected` : ''}.${
              last !== undefined
                ? ` In ${monthName(last.month)}, ${Math.round((1 - last.modelShare) * 100)}% of decisions needed no model.`
                : ''
            }`}
      </p>
      {months.length > 0 ? <Months months={months} /> : null}
      {proposed.length > 0 ? (
        <>
          <h3 className="goals-sub">Rules your answers show</h3>
          <p className="sides-meta">
            Approve one, and XO decides those cases by it, without a model. Correct one of its answers later, and it stops.
          </p>
          <ul className="goal-holds">
            {proposed.map((r) => (
              <Rule key={r.id} rule={r} {...props} />
            ))}
          </ul>
        </>
      ) : null}
      {standing.length > 0 ? (
        <>
          <h3 className="goals-sub">Rules in use</h3>
          <ul className="goal-holds">
            {standing.map((r) => (
              <Rule key={r.id} rule={r} {...props} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function Rule(props: { rule: LearnedRuleView; workspaceId: string; canDecide: boolean; onChanged: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const r = props.rule;
  const act = (a: 'approve' | 'decline' | 'retire') =>
    void run(async () => {
      setProblem(undefined);
      const done = await client.decideLearnedRule(props.workspaceId, r.id, a);
      if (!done.ok) return setProblem(done.problem);
      props.onChanged();
    });
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">{r.inWords}</p>
        {r.from !== null ? <p className="goal-hold-why">Taken from {r.from}.</p> : null}
        {r.state === 'stopped' ? <p className="goal-hold-why">Stopped, because a person corrected an answer it gave.</p> : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      {props.canDecide ? (
        <div className="goal-acts">
          {r.state === 'proposed' ? (
            <>
              <Button size="sm" variant="primary" loading={busy} onClick={() => act('approve')}>
                Use this rule
              </Button>
              <Button size="sm" variant="quiet" onClick={() => act('decline')}>
                Don’t use it
              </Button>
            </>
          ) : (
            <Button size="sm" variant="quiet" loading={busy} onClick={() => act('retire')}>
              Stop using it
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}

/** Each month's decisions: the part a model was asked for in grey, the part the business's own answers made in the accent colour. */
function Months(props: { months: JudgmentsView['months'] }) {
  const [near, setNear] = useState<string | undefined>();
  const top = Math.max(1, ...props.months.map((m) => m.byModel + m.byYou));
  const shown = props.months.find((m) => m.month === near);
  return (
    <figure className="use-months">
      <ul className="use-legend" aria-label="Legend">
        <li>
          <span className="use-key" data-who="you" aria-hidden="true" /> Your own answers and rules
        </li>
        <li>
          <span className="use-key" data-who="model" aria-hidden="true" /> Asked of a model
        </li>
      </ul>
      <div className="use-plot" aria-hidden="true" onPointerLeave={() => setNear(undefined)}>
        {props.months.map((m) => (
          <div
            key={m.month}
            className="use-col"
            data-near={near === m.month || undefined}
            onPointerEnter={() => setNear(m.month)}
            onClick={() => setNear(m.month)}
          >
            <div className="use-stack">
              {m.byYou > 0 ? <span className="use-bar" data-who="you" style={{ height: `${(m.byYou / top) * 100}%` }} /> : null}
              {m.byModel > 0 ? <span className="use-bar" data-who="model" style={{ height: `${(m.byModel / top) * 100}%` }} /> : null}
            </div>
            <span className="use-label">{monthName(m.month)}</span>
          </div>
        ))}
      </div>
      <figcaption>
        {shown !== undefined
          ? `${monthName(shown.month)}: ${formatNumber(shown.byYou)} by your own answers, ${formatNumber(shown.byModel)} asked of a model`
          : 'Decisions a month'}
      </figcaption>
      <details>
        <summary>The numbers</summary>
        <table className="goal-readings">
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col">Your own answers</th>
              <th scope="col">Asked of a model</th>
              <th scope="col">Left to a person</th>
            </tr>
          </thead>
          <tbody>
            {props.months.map((m) => (
              <tr key={m.month}>
                <td>{monthName(m.month)}</td>
                <td className="goals-num">{formatNumber(m.byYou)}</td>
                <td className="goals-num">{formatNumber(m.byModel)}</td>
                <td className="goals-num">{formatNumber(m.unanswered)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

const VERDICT: Readonly<
  Record<NonNullable<PaperView['score']>['verdict'], { label: string; status: 'done' | 'failed' | 'draft' | 'attention' }>
> = {
  passed: { label: 'Passed', status: 'done' },
  failed: { label: 'Did not pass', status: 'failed' },
  too_few_questions: { label: 'Too few questions', status: 'draft' },
  did_not_finish: { label: 'Did not finish', status: 'attention' },
};
function Exam(props: { view: ExamsView; workspaceId: string; canManage: boolean; onChanged: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const settings = useLoad(() => client.getSettings(props.workspaceId), [client, props.workspaceId]);
  const providers = (loadedValue(settings.state)?.effect.providers ?? []).filter((p) => p.configured && p.allowedByResidency !== false);
  const [provider, setProvider] = useState<string | undefined>();
  const [model, setModel] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const v = props.view;
  const who = provider ?? providers[0]?.id ?? '';
  const act = (fn: () => Promise<{ ok: true } | { ok: false; problem: ApiProblem }>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      props.onChanged();
    });
  return (
    <section aria-labelledby="exam-h">
      <h2 id="exam-h" className="goal-title">
        Your own exam for any AI model
      </h2>
      <p className="goals-lede">
        {v.questions === 0
          ? 'The exam is made of answers people approved or corrected here. It has no questions yet.'
          : `${v.questions} questions from your own work${v.corrected > 0 ? `, ${v.corrected} of them where a model was wrong before` : ''}. A model passes with ${Math.round(v.passMark * 100)}% right and no made-up answers.`}
        {v.questions > 0 && v.questions < v.minQuestions ? ` It counts from ${v.minQuestions} questions.` : ''}
      </p>
      {v.models.length > 0 ? (
        <ul className="sides-companies">
          {v.models.map((m) => (
            <li key={`${m.provider}/${m.model}`}>
              <span className="sides-who">{m.model}</span>
              {m.score !== null ? <StatusPill {...VERDICT[m.score.verdict]} /> : <StatusPill status="running" />}
              <span className="sides-meta">
                {m.score !== null
                  ? `${m.score.right} of ${m.score.asked} right${m.score.correctedOf > 0 ? `; ${m.score.correctedRight} of ${m.score.correctedOf} on the ones a person had to correct` : ''}${
                      m.score.madeUp > 0 ? `; ${m.score.madeUp} made up` : ''
                    }`
                  : m.provider}
                {m.problem !== null ? `. ${m.problem}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {v.running !== null ? (
        <p role="status" className="sides-meta">
          The exam is running for {v.running.map((p) => p.model).join(', ')}.
        </p>
      ) : null}
      {props.canManage && v.questions > 0 && v.running === null ? (
        providers.length > 0 ? (
          <form
            className="goal-set-row"
            aria-label="Run the exam"
            onSubmit={(ev) => {
              ev.preventDefault();
              if (model.trim() !== '') act(() => client.startModelExam(props.workspaceId, [{ provider: who, model: model.trim() }]));
            }}
          >
            <Field label="Provider">
              <Select
                value={who}
                onChange={(ev) => setProvider(ev.target.value)}
                options={providers.map((p) => ({ value: p.id, label: p.id }))}
              />
            </Field>
            <Field label="Model">
              <TextField required value={model} autoComplete="off" onChange={(ev) => setModel(ev.target.value)} />
            </Field>
            <Button type="submit" variant="secondary" loading={busy}>
              Run the exam
            </Button>
          </form>
        ) : (
          <p className="sides-meta">No provider has credentials on this server, so no model can sit the exam yet.</p>
        )
      ) : null}
      {props.canManage ? (
        <Checkbox
          label="Only allow a model that passed this exam"
          hint="Changing the model in Settings is refused until the new one passes."
          checked={v.required}
          disabled={busy}
          onChange={(on) => act(() => client.setExamRequired(props.workspaceId, on))}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
