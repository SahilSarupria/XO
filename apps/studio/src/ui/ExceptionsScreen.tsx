import { useState } from 'react';
import { factsInWords } from '../domain/company-words';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { DecisionView, RuleDecisionsView, RuleRecordView, WaitingRowView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { tidyName } from '../domain/work';
import { Button, Disclosure, EmptyState, Field, StatusPill, TextArea } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0115 — rows one of the business's rules left for a person. The person says go ahead or no, and why; the reason is there the next
 * time. Under it, the rules by what people did with them, and a better one where the decisions show it.
 */
export function ExceptionsScreen(props: { workspaceId: string; canDecide: boolean; canManage: boolean; onRules: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.ruleDecisions(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<RuleDecisionsView | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const v = now ?? loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at what your rules left for a person" rows={4} />
    );
  const live = v.decisions.filter((d) => !d.takenBack);
  return (
    <div className="goals">
      <p className="goals-lede">
        When one of your rules stops something for a person to look at, decide it here and say why. The next time the rule asks, XO shows
        what was decided before.
      </p>
      <p role="status" className={said === undefined ? 'visually-hidden' : 'goal-words'}>
        {said ?? ''}
      </p>
      {v.waiting.length === 0 ? (
        v.rules.length === 0 ? (
          <EmptyState title="No rule asks for a person yet" action={<Button onClick={props.onRules}>See your rules</Button>}>
            A rule can say: a person looks at this first. For example, when an amount is over 10,000.
          </EmptyState>
        ) : (
          <p className="goal-words">Nothing waits for you. Your rules have left nothing to look at in the last 30 days.</p>
        )
      ) : (
        v.waiting.map((w, i) => (
          <Waiting
            key={`${w.rule}|${w.row}|${w.runId}`}
            {...props}
            of={w}
            first={i === 0}
            days={v.days}
            onDecided={(next, say) => {
              setNow(next);
              setSaid(say);
            }}
          />
        ))
      )}
      {v.rules.length > 0 ? <Rules {...props} rules={v.rules} onChanged={setNow} /> : null}
      {live.length > 0 ? (
        <Disclosure summary={live.length === 1 ? '1 decision so far' : `${formatNumber(live.length)} decisions so far`}>
          <ul className="goal-holds">
            {live.map((d) => (
              <Decided key={d.decisionId} {...props} of={d} onChanged={setNow} />
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

function useAct() {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = <T,>(fn: () => Promise<Result<T>>, then: (v: T) => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      then(r.value);
    });
  return { act, busy, problem };
}

const who = (d: DecisionView) => (d.by.me ? 'You' : (d.by.name ?? 'A colleague'));

function Waiting(props: {
  workspaceId: string;
  canDecide: boolean;
  of: WaitingRowView;
  /** The first one is open: whoever comes here comes to decide. */
  first: boolean;
  days: number;
  onDecided: (v: RuleDecisionsView, say: string) => void;
}) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [why, setWhy] = useState('');
  const [opened, setOpened] = useState(false);
  const deciding = opened || props.first;
  const w = props.of;
  const workflow = tidyName(w.workflow, 80);
  const id = `ex-${w.row}-${w.runId}`;
  const [unsaid, setUnsaid] = useState(false);
  const say = (s: 'go_ahead' | 'no') => {
    if (why.trim() === '') return setUnsaid(true);
    act(
      () => client.decideRow(props.workspaceId, { rule: w.rule, row: w.row, runId: w.runId, say: s, why: why.trim() }),
      (v) =>
        props.onDecided(
          v,
          s === 'go_ahead'
            ? `${w.label}: XO does it in the next run of “${workflow}”. It covers this row as it is now, for ${formatNumber(props.days)} days.`
            : `${w.label}: XO will not do it, and will not ask about it again while it stays the same.`,
        ),
    );
  };
  return (
    <article className="goal" aria-labelledby={id}>
      <div className="goal-top">
        <div>
          <h2 id={id} className="goal-title">
            {w.label}
          </h2>
          <p className="goal-from">
            {`${w.step}, in “${workflow}”${w.company !== null && w.company !== w.label ? `, for ${w.company}` : ''}. Left on ${formatDate(w.at)}.`}
          </p>
        </div>
        <StatusPill status="waiting" label={w.rule} />
      </div>
      <p className="goal-words">
        {w.facts.length > 0 ? <strong>{sentence(factsInWords(w.facts))}. </strong> : null}
        Your rule asks for a person: {w.because}.
        {w.missing.length > 0 ? ` The row does not say ${w.missing.join(' or ')}, so XO could not check it.` : ''}
      </p>
      {w.before.length > 0 ? (
        <section aria-label="What was decided before">
          <h3 className="goals-sub">What was decided before</h3>
          <ul className="ex-before">
            {w.before.map((d) => (
              <li key={d.decisionId}>
                <StatusPill status={d.said === 'go_ahead' ? 'done' : 'left-out'} label={d.said === 'go_ahead' ? 'Went ahead' : 'Said no'} />
                <span>
                  “{d.why}”{' '}
                  <span className="sides-meta">
                    {who(d)}, {formatDate(d.at)}
                    {d.sameCompany ? ', the same company' : d.company !== null ? `, for ${d.company}` : ''}
                    {d.facts.length > 0 ? `. ${sentence(factsInWords(d.facts))}` : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
          <p className="sides-meta">
            {formatNumber(w.record.wentAhead)} of {formatNumber(w.record.times)} went ahead under this rule.
          </p>
        </section>
      ) : (
        <p className="goal-from">Nobody has decided one like this yet.</p>
      )}
      {props.canDecide && !deciding ? (
        <div className="goal-acts">
          <Button variant="secondary" onClick={() => setOpened(true)}>
            Decide<span className="visually-hidden"> on {w.label}</span>
          </Button>
        </div>
      ) : null}
      {props.canDecide && deciding ? (
        <form className="ex-say" aria-label={`Decide on ${w.label}`} onSubmit={(e) => e.preventDefault()}>
          <Field
            label="Why?"
            hint="In your own words. The next person who is asked will read it."
            error={unsaid && why.trim() === '' ? 'Say why first.' : undefined}
          >
            <TextArea rows={2} maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
          <div className="goal-acts">
            <Button variant="primary" loading={busy} onClick={() => say('go_ahead')}>
              Go ahead
            </Button>
            <Button variant="secondary" loading={busy} onClick={() => say('no')}>
              No
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Rules(props: {
  workspaceId: string;
  canManage: boolean;
  rules: readonly RuleRecordView[];
  onChanged: (v: RuleDecisionsView) => void;
}) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const with_ = [...props.rules].sort((a, b) => Number(b.better !== null) - Number(a.better !== null) || b.record.times - a.record.times);
  return (
    <section className="goal" aria-label="Rules that ask for a person">
      <h2 className="goal-title follow-name">Rules that ask for a person</h2>
      <ul className="goal-holds">
        {with_.map((r) => (
          <li key={r.policyId}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{r.name}</strong>
              </p>
              <p className="goal-hold-why">{r.inWords}</p>
              <p className="goal-hold-why">
                {r.record.times === 0
                  ? 'Nobody has had to decide under it yet.'
                  : `Asked ${r.record.times === 1 ? 'once' : `${formatNumber(r.record.times)} times`}: ${formatNumber(r.record.wentAhead)} went ahead, ${formatNumber(r.record.refused)} did not.`}
              </p>
              {r.better !== null ? (
                <div className="ex-better">
                  <p>
                    <strong>It is set aside nearly every time.</strong> Your decisions fit one that{' '}
                    {r.better.inWords.charAt(0).toLowerCase() + r.better.inWords.slice(1)}
                  </p>
                  <p className="sides-meta">
                    It would not have asked in {formatNumber(r.better.notAsked)} of those cases
                    {r.better.stillAsked > 0
                      ? `, and would still have asked in the ${formatNumber(r.better.stillAsked)} where somebody said no`
                      : ''}
                    .
                  </p>
                  {props.canManage ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={busy}
                      onClick={() => act(() => client.takeBetterRule(props.workspaceId, r.policyId, r.better!.when), props.onChanged)}
                    >
                      Use this rule
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function Decided(props: { workspaceId: string; canDecide: boolean; of: DecisionView; onChanged: (v: RuleDecisionsView) => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const d = props.of;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{d.label ?? d.company ?? 'A row'}</strong>
          <StatusPill status={d.said === 'go_ahead' ? 'done' : 'left-out'} label={d.said === 'go_ahead' ? 'Went ahead' : 'Said no'} />
        </p>
        <p className="goal-hold-why">
          “{d.why}” {sentence(calledInWords(d.by))}, {formatDate(d.at)}
          {d.rule !== null ? `, under “${d.rule}”` : ''}
          {d.until !== null ? `. It covers the row until ${formatDate(d.until)}` : ''}.
        </p>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      {props.canDecide ? (
        <Button
          variant="quiet"
          size="sm"
          loading={busy}
          onClick={() => act(() => client.undoDecision(props.workspaceId, d.decisionId), props.onChanged)}
        >
          Take it back
        </Button>
      ) : null}
    </li>
  );
}
