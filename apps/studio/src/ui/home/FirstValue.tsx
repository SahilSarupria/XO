import { useState } from 'react';
import { can, whyNot } from '../../domain/access';
import type { ApiProblem } from '../../platform/client';
import { useQuery, wsKey } from '../../platform/query';
import type { WorkspaceRole } from '../../platform/wire';
import type { OrganisationAnswer, OrganisationView } from '../../platform/wire-organisation';
import { useGuardedAction } from '../actions';
import { Question } from '../HowXoSeesYourBusiness';
import { loadedValue, ProblemNotice } from '../primitives';
import { useSession } from '../session';
import { tr, trAround } from '../../i18n/tr';

/**
 * U2 — the first-value path: one sitting from an empty workspace to a first useful run. Connect one source, see how XO sees the
 * business, answer a few of XO's questions right here, run one goal XO suggests. Each step's state is what the platform reports
 * (sources, the organisation model, what the person told XO, runs); nothing is ticked because a screen was opened. The questions
 * can be left for later: they sharpen how goals are read, they are not a gate.
 */
export const FIRST_VALUE_STEPS = [
  'Connect one source',
  'See how XO sees your business',
  'Answer three of XO’s questions',
  'Run one goal XO suggests',
] as const;

/** Three answers are enough to start: XO reads goals through them; the rest can wait. */
export const ANSWERS_TO_START = 3;

export interface FirstValueProps {
  readonly workspaceId: string;
  readonly role: WorkspaceRole | undefined;
  readonly hasSources: boolean;
  readonly hasRun: boolean;
  /** The goal XO suggests first (from what it found in the business), or a general one when it has nothing better. */
  readonly suggestion: { readonly label: string; readonly ask: string; readonly fromBusiness: boolean } | undefined;
  readonly onConnect: () => void;
  readonly onSeeBusiness: () => void;
  readonly onStart: (ask: string) => void;
}

export function FirstValue(props: FirstValueProps) {
  return props.hasSources ? <WithBusiness {...props} /> : <Path {...props} org={undefined} />;
}

function WithBusiness(props: FirstValueProps) {
  const { client } = useSession();
  const org = useQuery(wsKey(props.workspaceId, 'organisation'), () => client.organisation(props.workspaceId), { pollMs: 20_000 });
  return <Path {...props} org={{ state: org.state, reload: org.reload }} />;
}

type OrgState = ReturnType<typeof useQuery<OrganisationView>>['state'];

function Path(props: FirstValueProps & { org: { state: OrgState; reload: () => void } | undefined }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [answered, setAnswered] = useState<OrganisationView | undefined>();
  const [later, setLater] = useState(false);
  const [skip, setSkip] = useState(0);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const o = answered ?? (props.org !== undefined ? loadedValue(props.org.state) : undefined);

  const read = o !== undefined && o.things.length + o.documentKinds.length > 0;
  const told = o?.statements.filter((s) => !s.learned).length ?? 0;
  const questionsLeft = o?.questions.length ?? 0;
  const done = [props.hasSources, read, read && (told >= ANSWERS_TO_START || questionsLeft === 0 || later), props.hasRun] as const;
  const at = done.findIndex((d) => !d);
  const current = at === -1 ? FIRST_VALUE_STEPS.length : at;
  const count = done.filter(Boolean).length;
  const pct = Math.round((count / FIRST_VALUE_STEPS.length) * 100);
  const author = can(props.role, 'author');

  const answer = (a: OrganisationAnswer, saved: string) =>
    void run(async () => {
      setProblem(undefined);
      setNote(undefined);
      const r = await client.answerOrganisation(props.workspaceId, a);
      if (!r.ok) return setProblem(r.problem);
      setAnswered(r.value);
      setSkip(0);
      setNote(saved);
    });

  const question = o !== undefined && questionsLeft > 0 ? o.questions[skip % questionsLeft] : undefined;
  const found = o === undefined ? '' : summaryOf(o);
  const lead = trAround(
    props.suggestion?.fromBusiness === true ? 'From what XO found, it suggests: {goal}.' : 'A good first goal: {goal}.',
    'goal',
  );

  return (
    <section className="hm-cardbox" aria-labelledby="gs-h">
      <header>
        <h3 id="gs-h">{tr('Getting started')}</h3>
        <span className="hm-spacer" />
        <span className="hm-row-sub">{tr('{done} of {total}', { done: count, total: FIRST_VALUE_STEPS.length })}</span>
      </header>
      <div
        className="hm-bar"
        role="progressbar"
        aria-label={tr('Getting started')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <ol className="hm-gs">
        {FIRST_VALUE_STEPS.map((t, i) => (
          <li key={t} data-state={done[i] ? 'done' : i === current ? 'current' : 'todo'} aria-current={i === current ? 'step' : undefined}>
            <span className="hm-gs-n" aria-hidden="true">
              {done[i] ? '✓' : i + 1}
            </span>
            {i === 2 && read && told > 0 && told < ANSWERS_TO_START && !later
              ? `${tr(t)} (${tr('{done} of {total}', { done: told, total: ANSWERS_TO_START })})`
              : tr(t)}
            {done[i] ? <span className="visually-hidden"> (done)</span> : null}
          </li>
        ))}
      </ol>

      {current === 0 ? (
        <div className="stack">
          <p className="small">{tr('A spreadsheet you work from, your procedures, or a shared folder works well.')}</p>
          <button type="button" className="hm-btn" onClick={props.onConnect}>
            {tr('Connect a source')}
          </button>
        </div>
      ) : null}

      {current === 1 ? (
        <div className="stack" role="status">
          {props.org !== undefined && props.org.state.phase === 'error' ? (
            <ProblemNotice problem={props.org.state.problem} onRetry={props.org.reload} />
          ) : (
            <>
              <p className="small">
                {tr(
                  'XO is reading what you connected. When it has read it, this shows what it found: the lists you keep, your kinds of documents and whose they are.',
                )}
              </p>
              <button type="button" className="hm-btn" onClick={props.onConnect}>
                {tr('See how it is being read')}
              </button>
            </>
          )}
        </div>
      ) : null}

      {read && current >= 2 ? (
        <div className="stack" aria-label="How XO sees your business">
          <p className="small">{found}</p>
          <button type="button" className="hm-btn" onClick={props.onSeeBusiness}>
            {tr('Open how XO sees your business')}
          </button>
        </div>
      ) : null}

      {current === 2 && question !== undefined && o !== undefined ? (
        <div className="stack">
          <p className="small">
            {tr(
              'Your answers become what XO knows about your business, and it reads every goal through them. You can change or forget any of them later.',
            )}
          </p>
          <Question
            key={question.id}
            q={question}
            view={o}
            disabled={busy || !author}
            title={author ? undefined : whyNot(props.role, 'author', 'telling XO about your organisation')}
            onAnswer={answer}
          />
          <div className="cc-actions">
            {questionsLeft > 1 ? (
              <button type="button" className="hm-btn" onClick={() => setSkip((n) => n + 1)}>
                {tr('Ask me another')}
              </button>
            ) : null}
            <button type="button" className="hm-btn" onClick={() => setLater(true)}>
              {tr('Answer later')}
            </button>
          </div>
        </div>
      ) : null}

      {current === 3 ? (
        <div className="stack">
          {props.suggestion !== undefined ? (
            <>
              <p className="small">
                {lead[0]}
                <strong>{props.suggestion.label}</strong>
                {lead[1]} {tr('XO shows you the steps and asks before it does anything.')}
              </p>
              <button type="button" className="hm-btn" onClick={() => props.onStart(props.suggestion!.ask)}>
                {tr('Try it')}
              </button>
            </>
          ) : (
            <>
              <p className="small">
                {tr('Say what you want done, in your own words.')} {tr('XO shows you the steps and asks before it does anything.')}
              </p>
              <button type="button" className="hm-btn" onClick={() => props.onStart('')}>
                {tr('Ask for an outcome')}
              </button>
            </>
          )}
        </div>
      ) : null}

      {note !== undefined ? (
        <p className="small" role="status">
          {note}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

const names = (xs: readonly string[]) => (xs.length <= 3 ? xs.join(', ') : `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more`);

/** One sentence of what XO found: its lists and kinds of documents, by the names it has for them. */
export function summaryOf(o: OrganisationView): string {
  const lists = o.things.map((t) => t.name);
  const kinds = o.documentKinds.map((k) => k.name);
  const parts = [
    lists.length > 0 ? `${lists.length === 1 ? 'one list' : `${lists.length} lists`} (${names(lists)})` : '',
    kinds.length > 0 ? `${kinds.length === 1 ? 'one kind of document' : `${kinds.length} kinds of documents`} (${names(kinds)})` : '',
  ].filter((p) => p !== '');
  return `XO found ${parts.join(' and ')}.${o.questions.length > 0 ? ` It has ${o.questions.length === 1 ? 'one question' : `${o.questions.length} questions`} about them.` : ''}`;
}
