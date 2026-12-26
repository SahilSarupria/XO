/**
 * K11 — an expert interview that builds the XO's decision. Two questions first (what it answers; what the expert looks at, and for
 * an amount or a count the values that make a difference), then one case at a time: "what would you decide here?". XO builds the
 * simplest decision that agrees with every answer and says it back in words. To know whether to trust it, the expert answers 50
 * fresh cases without seeing XO's answer; then the decision, with every answer as a worked example, goes into the XO.
 */
import { useState } from 'react';
import { factName } from '../domain/conditions';
import type { ApiProblem } from '../platform/client';
import type { DraftDetail, DraftTree, InterviewFact, InterviewView } from '../platform/wire-drafts';
import { Banner, Field, Select, TextArea, TextField } from './kit';
import { Button, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

interface SetupFact {
  readonly label: string;
  readonly kind: InterviewFact['kind'];
  /** What the expert typed: the values that make a difference, or the values of a choice. */
  readonly values: string;
}

const outcomesOf = (t: DraftTree): string[] => [
  ...new Set(
    Object.values(t.nodes)
      .filter((n) => n.type === 'leaf')
      .map((n) => (n.type === 'leaf' ? String(n.output['outcome'] ?? '') : ''))
      .filter(Boolean),
  ),
];

function setupFrom(d: DraftDetail, v: InterviewView | undefined): { question: string; outcomes: string; facts: SetupFact[] } {
  if (v?.started === true)
    return {
      question: v.question ?? '',
      outcomes: v.outcomes.join('\n'),
      facts: v.facts.map((f) => ({
        label: f.label,
        kind: f.kind,
        values: (f.kind === 'number' ? (f.points ?? []).map(String) : (f.values ?? [])).join(', '),
      })),
    };
  const t = d.draft.tree;
  return {
    question: t.description,
    outcomes: outcomesOf(t).join('\n'),
    facts: t.inputs.map((i) => ({
      label: i.description || i.name,
      kind: i.type === 'number' ? 'number' : i.type === 'boolean' ? 'boolean' : 'choice',
      values: (i.enum ?? []).join(', '),
    })),
  };
}

export function XoInterview(props: {
  readonly ws: string;
  readonly draftId: string;
  readonly detail: DraftDetail;
  readonly editable: boolean;
  readonly onApplied: (d: DraftDetail) => void;
}) {
  const { client } = useSession();
  const load = useLoad(() => client.xoInterview(props.ws, props.draftId), [props.ws, props.draftId]);
  const [view, setView] = useState<InterviewView | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  if (load.state.phase === 'loading') return <Skeleton label="Opening the interview" rows={2} />;
  if (load.state.phase === 'error') return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  const v = view ?? load.state.value;
  const call = async (what: string, f: () => Promise<{ ok: true; value: InterviewView } | { ok: false; problem: ApiProblem }>) => {
    setBusy(what);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setView(r.value);
    setEditing(false);
  };

  if (!v.started || editing)
    return (
      <Setup
        detail={props.detail}
        view={v.started ? v : undefined}
        editable={props.editable}
        busy={busy === 'setup'}
        problem={problem}
        onCancel={v.started ? () => setEditing(false) : undefined}
        onStart={(body, restart) =>
          void call('setup', () => client.setupXoInterview(props.ws, props.draftId, { ...body, ...(restart ? { restart } : {}) }))
        }
      />
    );

  const next = v.next;
  const apply = async () => {
    setBusy('apply');
    setProblem(undefined);
    const r = await client.applyXoInterview(props.ws, props.draftId, props.detail.draft.revision);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onApplied(r.value);
    setDone('The decision is in the XO, with every answer as a worked example. Save is not needed: it is saved.');
  };
  const checking = v.check !== undefined && next?.phase === 'check';
  return (
    <div className="stack xi">
      <p className="muted">
        {v.question} · {v.progress.answered === 1 ? '1 case answered' : `${v.progress.answered} cases answered`}
        {v.progress.minutes > 0 ? `, about ${v.progress.minutes} ${v.progress.minutes === 1 ? 'minute' : 'minutes'}` : ''}
      </p>
      {next !== undefined && props.editable ? (
        <section className="xi-case" aria-labelledby="xi-case-h">
          <h3 id="xi-case-h">
            {next.phase === 'check'
              ? `Check case ${(v.check?.answered ?? 0) + 1} of ${v.check?.asked ?? 0}`
              : next.confirming !== undefined
                ? 'Once more, to be sure'
                : 'What would you decide here?'}
          </h3>
          {next.confirming !== undefined ? (
            <p className="small">
              You said “{next.confirming.said}” for this case, but “{next.confirming.usual}” for cases like it. Which is right for this one?
            </p>
          ) : null}
          {next.phase === 'check' ? <p className="small muted">XO keeps its own answer back until you have given yours.</p> : null}
          <ul className="xi-facts" aria-label="The case">
            {next.words.split('; ').map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
          <div className="row" role="group" aria-label="Your answer">
            {v.outcomes.map((o) => (
              <Button
                key={o}
                variant="primary"
                disabled={busy !== undefined}
                onClick={() => void call('answer', () => client.answerXoInterview(props.ws, props.draftId, next.caseId, o))}
              >
                {o}
              </Button>
            ))}
            <Button
              variant="quiet"
              disabled={busy !== undefined}
              onClick={() => void call('answer', () => client.answerXoInterview(props.ws, props.draftId, next.caseId, 'skip'))}
            >
              I can’t say
            </Button>
          </div>
        </section>
      ) : next === undefined && v.check === undefined ? (
        <Banner tone="info" title="XO has asked about every combination">
          Check the decision on fresh cases, or use it.
        </Banner>
      ) : null}
      {v.check !== undefined && v.check.agreement !== null && !checking ? (
        <Banner
          tone={v.check.agreement >= 0.9 ? 'positive' : 'attention'}
          title={`Matches you on ${v.check.agreed} of ${v.check.answered} fresh cases (${Math.round(v.check.agreement * 100)}%)`}
        >
          {v.check.disagreements.length > 0 ? (
            <ul className="small">
              {v.check.disagreements.slice(0, 10).map((d) => (
                <li key={d.caseId}>
                  {d.words}: you said “{d.expert}”, XO said “{d.xo}”
                </li>
              ))}
            </ul>
          ) : (
            'Every fresh case agrees.'
          )}
        </Banner>
      ) : null}
      {v.tree !== undefined ? (
        <section aria-labelledby="xi-tree-h">
          <h3 id="xi-tree-h">The decision so far</h3>
          <ol className="xi-tree" aria-label="The decision so far, in words">
            {v.tree.words.map((l, i) => (
              <li key={i} style={{ paddingLeft: `${l.depth * 1.25}rem` }}>
                {l.text}
              </li>
            ))}
          </ol>
          {v.tree.conflicting > 0 ? (
            <p className="small">Some of your answers disagree with each other; the decision follows the most common one at each step.</p>
          ) : null}
        </section>
      ) : null}
      {props.editable ? (
        <div className="row">
          {v.tree !== undefined && !checking ? (
            <Button
              pending={busy === 'check'}
              disabled={busy !== undefined}
              onClick={() => void call('check', () => client.checkXoInterview(props.ws, props.draftId, 50))}
            >
              Check it on 50 fresh cases
            </Button>
          ) : null}
          {v.tree !== undefined && !checking ? (
            <Button variant="primary" pending={busy === 'apply'} disabled={busy !== undefined} onClick={() => void apply()}>
              Use this decision in the XO
            </Button>
          ) : null}
          <Button variant="quiet" disabled={busy !== undefined} onClick={() => setEditing(true)}>
            Change the questions
          </Button>
        </div>
      ) : null}
      {done !== undefined ? (
        <p role="status" className="small">
          {done}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function Setup(props: {
  detail: DraftDetail;
  view: InterviewView | undefined;
  editable: boolean;
  busy: boolean;
  problem: ApiProblem | undefined;
  onCancel: (() => void) | undefined;
  onStart: (body: { question: string; outcomes: string[]; facts: InterviewFact[] }, restart: boolean) => void;
}) {
  const first = setupFrom(props.detail, props.view);
  const [question, setQuestion] = useState(first.question);
  const [outcomes, setOutcomes] = useState(first.outcomes);
  const [facts, setFacts] = useState<SetupFact[]>(first.facts.length > 0 ? first.facts : [{ label: '', kind: 'number', values: '' }]);
  const parsedFacts = facts.map((f): InterviewFact => {
    const name = factName(f.label) || 'fact';
    const list = f.values
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
    return f.kind === 'number'
      ? {
          name,
          label: f.label.trim(),
          kind: 'number',
          points: list.map((x) => Number(x.replace(/[,\s₹]/g, ''))).filter((x) => Number.isFinite(x)),
        }
      : f.kind === 'choice'
        ? { name, label: f.label.trim(), kind: 'choice', values: list }
        : { name, label: f.label.trim(), kind: 'boolean' };
  });
  const answered = (props.view?.progress.answered ?? 0) > 0;
  return (
    <div className="stack">
      <p className="muted">
        XO asks you about cases, one at a time, and builds the decision from your answers. About 30 minutes of answers is usually enough.
        First, two questions.
      </p>
      <Field label="1. What does the decision answer?" hint="In a sentence: “Is this refund paid now, looked at by a person, or refused?”">
        <TextField value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} disabled={!props.editable} />
      </Field>
      <Field label="Its possible answers" hint="One per line: “pay now”, “needs a person”, “refused”.">
        <TextArea rows={3} value={outcomes} onChange={(e) => setOutcomes(e.target.value)} disabled={!props.editable} />
      </Field>
      <h3>2. What do you look at to decide?</h3>
      <ol className="xe-list" aria-label="What you look at">
        {facts.map((f, i) => (
          <li key={i} className="xe-card xe-fact">
            <Field label="What it is">
              <TextField
                value={f.label}
                onChange={(e) => setFacts(facts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                disabled={!props.editable}
              />
            </Field>
            <Field label="Kind">
              <Select
                value={f.kind}
                disabled={!props.editable}
                onChange={(e) => setFacts(facts.map((x, j) => (j === i ? { ...x, kind: e.target.value as SetupFact['kind'] } : x)))}
                options={[
                  { value: 'number', label: 'An amount or a count' },
                  { value: 'boolean', label: 'Yes or no' },
                  { value: 'choice', label: 'One of a few values' },
                ]}
              />
            </Field>
            {f.kind !== 'boolean' ? (
              <Field
                label={f.kind === 'number' ? 'The values that make a difference' : 'Its values'}
                hint={f.kind === 'number' ? 'Comma separated, for example “30” for 30 days, or “5000, 20000”.' : 'Comma separated.'}
              >
                <TextField
                  value={f.values}
                  onChange={(e) => setFacts(facts.map((x, j) => (j === i ? { ...x, values: e.target.value } : x)))}
                  disabled={!props.editable}
                />
              </Field>
            ) : null}
            {props.editable && facts.length > 1 ? (
              <Button variant="quiet" onClick={() => setFacts(facts.filter((_, j) => j !== i))}>
                Remove
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
      {props.editable ? (
        <div className="row">
          <Button onClick={() => setFacts([...facts, { label: '', kind: 'number', values: '' }])}>Add something you look at</Button>
          <Button
            variant="primary"
            pending={props.busy}
            onClick={() =>
              props.onStart(
                {
                  question: question.trim(),
                  outcomes: outcomes
                    .split('\n')
                    .map((x) => x.trim())
                    .filter(Boolean),
                  facts: parsedFacts,
                },
                answered,
              )
            }
          >
            {answered ? 'Start again with these questions' : 'Start the interview'}
          </Button>
          {props.onCancel !== undefined ? (
            <Button variant="quiet" onClick={props.onCancel}>
              Cancel
            </Button>
          ) : null}
        </div>
      ) : null}
      {answered ? (
        <p className="small">Changing what you look at starts the interview again: your answers were about the facts as they were.</p>
      ) : null}
      {props.problem !== undefined ? <ProblemNotice problem={props.problem} /> : null}
    </div>
  );
}
