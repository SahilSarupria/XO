import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { DeskKind, DeskLinkView, DeskQuestionView, DeskView, LinkView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Button, Checkbox, ConfirmButton, Disclosure, EmptyState, Field, StatusPill, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0118 — questions from outside. What waits for a person comes first; then the answers given once for everybody; then who may ask,
 * and what. XO answers the rest from the records without anybody here, and writes no answer of its own.
 */
export function QuestionsScreen(props: { workspaceId: string; canAnswer: boolean; canManage: boolean }) {
  const { client } = useSession();
  const got = useLoad(() => client.desk(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<DeskView | undefined>();
  const [letting, setLetting] = useState(false);
  const [given, setGiven] = useState<{ readonly linkId: string; readonly address: LinkView } | undefined>();
  const v = now ?? loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at what was asked" rows={4} />
    );
  const live = v.links.filter((l) => l.state === 'on');
  const month = live.reduce((n, l) => n + (l.months[0]?.xo ?? 0), 0);
  const fresh = live.length === 0 && v.waiting.length === 0 && v.answered.length === 0;
  const shared = { ...props, onChanged: setNow };
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Give a company one private address. Somebody there, or the assistant they use, asks, and XO answers from your records, about them
          only. What it cannot answer comes to you here.
        </p>
        {props.canManage && !letting && !fresh ? (
          <Button variant="secondary" onClick={() => setLetting(true)}>
            Let a company ask
          </Button>
        ) : null}
      </div>
      {letting ? (
        <LetAsk
          {...props}
          view={v}
          onClose={() => setLetting(false)}
          onMade={(desk, linkId, address) => {
            setNow(desk);
            setGiven({ linkId, address });
            setLetting(false);
          }}
        />
      ) : null}
      {given !== undefined ? (
        <Address
          address={given.address}
          company={v.links.find((l) => l.linkId === given.linkId)?.company ?? 'them'}
          onClose={() => setGiven(undefined)}
        />
      ) : null}
      {fresh && !letting ? (
        <EmptyState
          title="Nobody can ask yet"
          action={
            props.canManage ? (
              <Button variant="primary" onClick={() => setLetting(true)}>
                Let a company ask
              </Button>
            ) : undefined
          }
        >
          For example: has our payment arrived, what is still open, is this account really yours?
        </EmptyState>
      ) : null}
      {v.waiting.map((q, i) => (
        <Waiting key={q.questionId} {...shared} of={q} first={i === 0} />
      ))}
      {v.waiting.length === 0 && !fresh ? (
        <p className="goal-words">
          Nobody waits for an answer.
          {month > 0 ? ` XO answered ${month === 1 ? 'one question' : `${formatNumber(month)} questions`} this month without you.` : ''}
        </p>
      ) : null}
      {!fresh || v.answers.length > 0 ? <ForEverybody {...shared} view={v} /> : null}
      {v.links.length > 0 ? (
        <section className="goal" aria-label="Who may ask">
          <h2 className="goal-title follow-name">Who may ask</h2>
          <ul className="goal-holds">
            {v.links.map((l) => (
              <OneLink
                key={l.linkId}
                {...shared}
                of={l}
                titles={v.canBeAsked}
                onAddress={(desk, address) => {
                  setNow(desk);
                  setGiven({ linkId: l.linkId, address });
                }}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {v.answered.length > 0 ? (
        <Disclosure summary={v.answered.length === 1 ? '1 question answered' : `${formatNumber(v.answered.length)} questions answered`}>
          <ul className="goal-holds">
            {v.answered.map((q) => (
              <li key={q.questionId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{q.company}</strong>
                  </p>
                  <p className="goal-hold-why">“{q.text}”</p>
                  <p>{q.answer!.text}</p>
                  <p className="goal-hold-why">
                    Answered on {formatDate(q.answer!.at)} by {calledInWords(q.answer!.by)}
                  </p>
                </div>
              </li>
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
interface Shared {
  readonly workspaceId: string;
  readonly canAnswer: boolean;
  readonly canManage: boolean;
  readonly onChanged: (v: DeskView) => void;
}
const today = () => new Date().toISOString().slice(0, 10);

function Waiting(props: Shared & { of: DeskQuestionView; first: boolean }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const q = props.of;
  const [opened, setOpened] = useState(false);
  const [text, setText] = useState('');
  const [doing, setDoing] = useState(false);
  const [what, setWhat] = useState('');
  const [by, setBy] = useState('');
  const [all, setAll] = useState(false);
  const [question, setQuestion] = useState(q.text.slice(0, 300));
  const [tried, setTried] = useState(false);
  const id = `ask-${q.questionId}`;
  const missing = text.trim() === '' || (doing && (what.trim() === '' || by === '')) || (all && question.trim() === '');
  return (
    <article className="goal" aria-labelledby={id}>
      <div className="goal-top">
        <div>
          <h2 id={id} className="goal-title">
            {q.company} asks
          </h2>
          <p className="goal-from">
            {formatDate(q.at)}
            {q.who !== null ? `, signed “${q.who}”` : ''}
            {q.via === 'assistant' ? ', through their assistant' : ''}
          </p>
        </div>
      </div>
      <p className="desk-question">{q.text}</p>
      {props.canAnswer && !opened && !props.first ? (
        <div className="goal-acts">
          <Button variant="secondary" onClick={() => setOpened(true)}>
            Answer<span className="visually-hidden"> {q.company}</span>
          </Button>
        </div>
      ) : null}
      {props.canAnswer && (opened || props.first) ? (
        <form
          className="ex-say"
          aria-label={`Answer ${q.company}`}
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (missing) return;
            act(
              () =>
                client.answerOutside(props.workspaceId, q.questionId, {
                  text: text.trim(),
                  ...(doing ? { word: { what: what.trim(), by } } : {}),
                  ...(all ? { everybody: { question: question.trim() } } : {}),
                }),
              props.onChanged,
            );
          }}
        >
          <Field
            label="Your answer"
            hint="They read it where they asked. XO sends nothing."
            error={tried && text.trim() === '' ? 'Write the answer first.' : undefined}
          >
            <TextArea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <Checkbox label="We say we will do something" hint="XO reminds you before the day." checked={doing} onChange={setDoing} />
          {doing ? (
            <div className="goal-set-row">
              <Field label="What will we do?" error={tried && what.trim() === '' ? 'Say what.' : undefined}>
                <TextField value={what} maxLength={300} onChange={(e) => setWhat(e.target.value)} />
              </Field>
              <Field label="By which day?" error={tried && by === '' ? 'Choose the day.' : undefined}>
                <TextField type="date" min={today()} value={by} onChange={(e) => setBy(e.target.value)} />
              </Field>
            </div>
          ) : null}
          <Checkbox
            label="Give everybody who asks this answer"
            hint="Only when it holds for every company, and names none."
            checked={all}
            onChange={setAll}
          />
          {all ? (
            <Field
              label="The question, as anybody would ask it"
              error={tried && question.trim() === '' ? 'Write the question.' : undefined}
            >
              <TextField value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} />
            </Field>
          ) : null}
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
          <div className="goal-acts">
            <Button type="submit" variant="primary" loading={busy}>
              Answer
            </Button>
            <Button
              variant="quiet"
              loading={busy}
              onClick={() => act(() => client.putAsideOutside(props.workspaceId, q.questionId), props.onChanged)}
            >
              Put it aside
            </Button>
          </div>
        </form>
      ) : null}
    </article>
  );
}

function ForEverybody(props: Shared & { view: DeskView }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [writing, setWriting] = useState<string | undefined>();
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const open = (id: string, q = '', a = '') => {
    setWriting(id);
    setQuestion(q);
    setAnswer(a);
  };
  const all = props.view.answers;
  return (
    <section className="goal" aria-label="Answers for everybody">
      <h2 className="goal-title follow-name">Answers for everybody</h2>
      <p className="goal-words">
        {all.length === 0
          ? 'Answer something once, and every company you let ask gets it in your words: opening hours, how to return something, who to write to.'
          : 'Every company you let ask gets these, in your words.'}
      </p>
      {all.length > 0 ? (
        <ul className="goal-holds">
          {all.map((a) => (
            <li key={a.answerId}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <strong>{a.question}</strong>
                </p>
                <p>{a.answer}</p>
                <p className="goal-hold-why">Holds since {formatDate(a.at)}</p>
              </div>
              {props.canAnswer ? (
                <div className="goal-acts">
                  <Button variant="quiet" size="sm" onClick={() => open(a.answerId, a.question, a.answer)}>
                    Change<span className="visually-hidden"> {a.question}</span>
                  </Button>
                  <Button
                    variant="quiet"
                    size="sm"
                    loading={busy}
                    onClick={() => act(() => client.dropAnswerForAll(props.workspaceId, a.answerId), props.onChanged)}
                  >
                    Take it back<span className="visually-hidden"> {a.question}</span>
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {writing !== undefined ? (
        <form
          className="due-form"
          aria-label="An answer for everybody"
          onSubmit={(e) => {
            e.preventDefault();
            if (question.trim() === '' || answer.trim() === '') return;
            act(
              () =>
                client.answerForAll(props.workspaceId, {
                  question: question.trim(),
                  answer: answer.trim(),
                  ...(writing !== 'new' ? { answerId: writing } : {}),
                }),
              (v) => {
                setWriting(undefined);
                props.onChanged(v);
              },
            );
          }}
        >
          <Field label="The question">
            <TextField value={question} maxLength={300} onChange={(e) => setQuestion(e.target.value)} />
          </Field>
          <Field label="The answer">
            <TextArea rows={3} maxLength={2000} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          </Field>
          <div className="goal-acts">
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabledReason={question.trim() === '' || answer.trim() === '' ? 'Write the question and the answer.' : undefined}
            >
              Save
            </Button>
            <Button variant="quiet" onClick={() => setWriting(undefined)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : props.canAnswer ? (
        <div className="goal-acts">
          <Button variant="secondary" size="sm" onClick={() => open('new')}>
            Add an answer
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function Kinds(props: { titles: DeskView['canBeAsked']; chosen: ReadonlySet<DeskKind>; onChange: (v: ReadonlySet<DeskKind>) => void }) {
  return (
    <fieldset className="desk-kinds">
      <legend className="k-label">What may they ask?</legend>
      {props.titles.map((k) => (
        <Checkbox
          key={k.kind}
          label={k.title}
          checked={props.chosen.has(k.kind)}
          onChange={(on) => {
            const next = new Set(props.chosen);
            if (on) next.add(k.kind);
            else next.delete(k.kind);
            props.onChange(next);
          }}
        />
      ))}
      <p className="sides-meta">They can always ask a person here.</p>
    </fieldset>
  );
}

function LetAsk(props: {
  workspaceId: string;
  view: DeskView;
  onClose: () => void;
  onMade: (v: DeskView, linkId: string, address: LinkView) => void;
}) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const known = useLoad(() => client.companies(props.workspaceId), [client, props.workspaceId]);
  const has = new Set(props.view.links.filter((l) => l.state === 'on').map((l) => l.company.toUpperCase()));
  const names = (loadedValue(known.state)?.companies ?? []).map((c) => c.company).filter((c) => !has.has(c.toUpperCase()));
  const [company, setCompany] = useState('');
  const [chosen, setChosen] = useState<ReadonlySet<DeskKind>>(new Set<DeskKind>(['answers', 'open', 'received']));
  return (
    <form
      className="goal goal-set"
      aria-label="Let a company ask"
      onSubmit={(e) => {
        e.preventDefault();
        if (company.trim() === '') return;
        act(
          () => client.letAsk(props.workspaceId, company.trim(), [...chosen]),
          (r) => props.onMade(r.desk, r.linkId, r.address),
        );
      }}
    >
      <h2 className="goal-title follow-name">Let a company ask</h2>
      <Field label="Which company?" hint="As your records name it: XO answers about this name and no other.">
        <TextField value={company} maxLength={200} list="desk-companies" autoComplete="off" onChange={(e) => setCompany(e.target.value)} />
      </Field>
      <datalist id="desk-companies">
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Kinds titles={props.view.canBeAsked} chosen={chosen} onChange={setChosen} />
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={company.trim() === '' ? 'Say which company.' : undefined}>
          Make their address
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Address(props: { address: LinkView; company: string; onClose: () => void }) {
  const { client } = useSession();
  const { run } = useGuardedAction();
  const [copied, setCopied] = useState<'page' | 'assistant' | undefined>();
  const page = client.linkAddress(props.address);
  const assistant = `${page}/assistant`;
  const copy = (what: 'page' | 'assistant') =>
    void run(async () => {
      await navigator.clipboard.writeText(what === 'page' ? page : assistant).then(
        () => setCopied(what),
        () => undefined,
      );
    });
  return (
    <section className="goal goal-set" aria-label={`The address for ${props.company}`}>
      <h2 className="goal-title follow-name">The address for {props.company}</h2>
      <p className="goal-words">It is shown only now. Send it to somebody you know there: whoever has it can ask.</p>
      <p className="sides-link">{page}</p>
      <div className="goal-acts">
        <Button variant="primary" onClick={() => copy('page')}>
          {copied === 'page' ? 'Copied' : 'Copy the address'}
        </Button>
        <Button variant="secondary" onClick={() => copy('assistant')}>
          {copied === 'assistant' ? 'Copied' : 'Copy it for an assistant'}
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Done
        </Button>
      </div>
      <p className="sides-meta">
        In Claude, ChatGPT and others it is added as a connector, with no sign-in. The page tells them how. The assistant has to reach this
        address over the internet.
      </p>
    </section>
  );
}

function OneLink(
  props: Shared & { of: DeskLinkView; titles: DeskView['canBeAsked']; onAddress: (v: DeskView, address: LinkView) => void },
) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const l = props.of;
  const [changing, setChanging] = useState(false);
  const [chosen, setChosen] = useState<ReadonlySet<DeskKind>>(new Set(l.kinds));
  const m = l.months[0];
  const asked =
    m === undefined
      ? 'Not asked yet'
      : `Asked XO ${m.xo === 1 ? 'once' : `${formatNumber(m.xo)} times`} and a person ${m.person === 1 ? 'once' : `${formatNumber(m.person)} times`} in ${monthName(m.month)}`;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{l.company}</strong>
          {l.state !== 'on' ? <StatusPill status="left-out" label={l.state === 'over' ? 'Its year is over' : 'Ended'} /> : null}
        </p>
        <p className="goal-hold-why">
          {l.state === 'on'
            ? `${asked}. ${l.kinds.length === 0 ? 'It may ask a person only' : `It may ask ${l.kinds.length === 1 ? 'one kind of question' : `${l.kinds.length} kinds of question`}`}, until ${formatDate(l.endsAt)}.`
            : `${asked}.`}
        </p>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {changing ? (
          <form
            className="due-form"
            aria-label={`What ${l.company} may ask`}
            onSubmit={(e) => {
              e.preventDefault();
              act(
                () => client.mayAsk(props.workspaceId, l.linkId, [...chosen]),
                (v) => {
                  setChanging(false);
                  props.onChanged(v);
                },
              );
            }}
          >
            <Kinds titles={props.titles} chosen={chosen} onChange={setChosen} />
            <div className="goal-acts">
              <Button type="submit" variant="primary" loading={busy}>
                Save
              </Button>
              <Button variant="quiet" onClick={() => setChanging(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </div>
      {props.canManage && l.state === 'on' && !changing ? (
        <div className="goal-acts">
          <Button variant="quiet" size="sm" onClick={() => setChanging(true)}>
            Change<span className="visually-hidden"> what {l.company} may ask</span>
          </Button>
          <ConfirmButton
            size="sm"
            variant="quiet"
            confirmLabel="Make a new address"
            consequence="The address they have stops at once."
            onConfirm={() =>
              act(
                () => client.newDeskAddress(props.workspaceId, l.linkId),
                (r) => props.onAddress(r.desk, r.address),
              )
            }
          >
            New address
          </ConfirmButton>
          <ConfirmButton
            size="sm"
            variant="quiet"
            confirmLabel="End it"
            consequence={`${l.company} cannot ask any more.`}
            onConfirm={() => act(() => client.endDeskLink(props.workspaceId, l.linkId), props.onChanged)}
          >
            End
          </ConfirmButton>
        </div>
      ) : null}
    </li>
  );
}
const monthName = (m: string) =>
  new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
