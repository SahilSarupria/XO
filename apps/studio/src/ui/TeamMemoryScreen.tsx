import { useMemo, useState } from 'react';
import { downloadText } from '../domain/download';
import { formatDate, formatNumber } from '../domain/locale';
import { whereFrom } from '../domain/memory-words';
import type { ApiProblem, Result } from '../platform/client';
import type { HowToView, HowToWholeView, MemoryLineView, SuggestedLineView, TeamMemoryView } from '../platform/wire-memory';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Button, ConfirmButton, Disclosure, EmptyState, Field, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0121 — what the team knows, a line at a time, and how work is done here. What an assistant suggested waits at the top for a
 * person; the rest is read by XO and by every assistant the team uses, so it stays when one of them is changed for another.
 */
interface Shared {
  readonly workspaceId: string;
  readonly canWrite: boolean;
  readonly onChanged: (v: TeamMemoryView) => void;
}
const SEARCH_FROM = 9;

export function TeamMemoryScreen(props: { workspaceId: string; canWrite: boolean; onBring: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.teamMemory(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<TeamMemoryView | undefined>();
  const [adding, setAdding] = useState(false);
  const [look, setLook] = useState('');
  const v = now ?? loadedValue(got.state);
  const groups = useMemo(() => {
    const q = look.trim().toLowerCase();
    const by = new Map<string, MemoryLineView[]>();
    for (const l of v?.lines ?? []) {
      if (q !== '' && !`${l.topic ?? ''} ${l.text}`.toLowerCase().includes(q)) continue;
      by.set(l.topic ?? '', [...(by.get(l.topic ?? '') ?? []), l]);
    }
    return [...by].sort(([a], [b]) => Number(a === '') - Number(b === '') || a.localeCompare(b));
  }, [v, look]);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at what the team knows" rows={5} />
    );
  const shared: Shared = { workspaceId: props.workspaceId, canWrite: props.canWrite, onChanged: setNow };
  const empty = v.lines.length + v.waiting.length + v.howTos.length === 0;
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          One line for each thing worth remembering, with who said it and when. XO reads it, and so does every assistant your team uses. It
          stays here when you change one for another.
        </p>
        {!empty && props.canWrite ? (
          <div className="goal-acts">
            {!adding ? (
              <Button variant="secondary" onClick={() => setAdding(true)}>
                Add a line
              </Button>
            ) : null}
            <Button variant="secondary" onClick={props.onBring}>
              Bring from Claude or ChatGPT
            </Button>
          </div>
        ) : null}
      </div>
      {adding ? <AddLine {...shared} onClose={() => setAdding(false)} /> : null}
      {empty && !adding ? (
        <EmptyState
          title="Nothing is remembered yet"
          action={
            props.canWrite ? (
              <div className="goal-acts">
                <Button variant="primary" onClick={props.onBring}>
                  Bring from Claude or ChatGPT
                </Button>
                <Button variant="quiet" onClick={() => setAdding(true)}>
                  Add a line
                </Button>
              </div>
            ) : undefined
          }
        >
          What your assistant learned about your work does not have to be told again. Bring it, and choose line by line.
        </EmptyState>
      ) : null}
      {v.waiting.length > 0 ? (
        <section className="goal" aria-label="Suggested to remember">
          <h2 className="goal-title follow-name">
            {v.waiting.length === 1 ? 'One line waits for you' : `${formatNumber(v.waiting.length)} lines wait for you`}
          </h2>
          <p className="goal-words">An assistant suggested the team remember this. Nobody uses it until a person accepts it.</p>
          <ul className="goal-holds">
            {v.waiting.map((l, i) => (
              <Waiting key={l.factId} {...shared} of={l} first={i === 0} />
            ))}
          </ul>
        </section>
      ) : null}
      {v.howTos.length > 0 ? (
        <section className="goal" aria-label="How we do it here">
          <h2 className="goal-title follow-name">How we do it here</h2>
          <ul className="goal-holds">
            {v.howTos.map((h) => (
              <OneHowTo key={h.howToId} {...shared} of={h} />
            ))}
          </ul>
        </section>
      ) : null}
      {v.lines.length > 0 ? (
        <section className="goal" aria-label="What we know">
          <div className="goal-top">
            <h2 className="goal-title follow-name">What we know</h2>
            <TakeIt workspaceId={props.workspaceId} />
          </div>
          {v.lines.length >= SEARCH_FROM ? (
            <Field label="Find a line">
              <TextField type="search" value={look} onChange={(e) => setLook(e.target.value)} />
            </Field>
          ) : null}
          {groups.map(([topic, lines]) => (
            <section key={topic} aria-label={topic === '' ? 'Without a topic' : topic}>
              {topic !== '' || groups.length > 1 ? <h3 className="goals-sub">{topic === '' ? 'Everything else' : topic}</h3> : null}
              <ul className="goal-holds">
                {lines.map((l) => (
                  <OneLine key={l.factId} {...shared} of={l} />
                ))}
              </ul>
            </section>
          ))}
          {groups.length === 0 ? <p className="goal-words">No line says “{look.trim()}”.</p> : null}
        </section>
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

function AddLine(props: Shared & { onClose: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [text, setText] = useState('');
  const [topic, setTopic] = useState('');
  const [said, setSaid] = useState<{ readonly secret?: true; readonly other?: string } | undefined>();
  const add = (anyway: boolean) =>
    act(
      () =>
        client.remember(props.workspaceId, {
          lines: [{ text: text.trim(), ...(topic.trim() !== '' ? { topic: topic.trim() } : {}) }],
          ...(anyway ? { anyway } : {}),
        }),
      (b) => {
        const x = b.became[0];
        props.onChanged(b.memory);
        if (x?.state === 'secret') return setSaid({ secret: true });
        if (x?.state === 'differs') return setSaid({ other: x.from?.text ?? '' });
        props.onClose();
      },
    );
  return (
    <form
      className="goal goal-set"
      aria-label="Add a line"
      onSubmit={(e) => {
        e.preventDefault();
        add(false);
      }}
    >
      <Field label="What should the team remember?" hint="One sentence that makes sense on its own.">
        <TextArea
          rows={2}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaid(undefined);
          }}
        />
      </Field>
      <Field label="What is it about?" hint="A word or two, if you like: Refunds, Opening hours.">
        <TextField value={topic} onChange={(e) => setTopic(e.target.value)} />
      </Field>
      {said?.secret === true ? (
        <p className="goal-words" role="alert">
          This looks like a password or a key. Everybody here and their assistants read these lines, so XO keeps none in them.
        </p>
      ) : null}
      {said?.other !== undefined ? (
        <p className="goal-words" role="alert">
          The team remembers something else already: “{said.other}”
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        {said?.other !== undefined ? (
          <Button variant="primary" loading={busy} onClick={() => add(true)}>
            Keep both
          </Button>
        ) : (
          <Button type="submit" variant="primary" loading={busy} disabledReason={text.trim() === '' ? 'Write the line first.' : undefined}>
            Remember it
          </Button>
        )}
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Waiting(props: Shared & { of: SuggestedLineView; first: boolean }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const l = props.of;
  const [text, setText] = useState<string | undefined>();
  const accept = (o: { text?: string; instead?: string } = {}) =>
    act(
      () => client.acceptLine(props.workspaceId, l.factId, { ...(text !== undefined ? { text: text.trim() } : {}), ...o }),
      props.onChanged,
    );
  return (
    <li>
      <div className="goal-hold-text">
        {text === undefined ? (
          <p className="goal-hold-what">{l.text}</p>
        ) : (
          <Field label="In your words">
            <TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        {l.differs !== null ? <p className="goal-words">The team remembers now: “{l.differs.text}”</p> : null}
        <p className="goal-hold-why">
          {l.label ?? 'An assistant'}, used by {calledInWords(l.by)}, on {formatDate(l.at)}
        </p>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      {props.canWrite ? (
        <div className="goal-acts">
          {l.differs !== null ? (
            <Button
              variant={props.first ? 'primary' : 'secondary'}
              size="sm"
              loading={busy}
              onClick={() => accept({ instead: l.differs!.factId })}
            >
              Use this instead
            </Button>
          ) : null}
          <Button variant={props.first && l.differs === null ? 'primary' : 'secondary'} size="sm" loading={busy} onClick={() => accept()}>
            {l.differs !== null ? 'Keep both' : 'Remember it'}
          </Button>
          {text === undefined ? (
            <Button variant="quiet" size="sm" onClick={() => setText(l.text)}>
              Change the words
            </Button>
          ) : null}
          <Button variant="quiet" size="sm" onClick={() => act(() => client.dropLine(props.workspaceId, l.factId), props.onChanged)}>
            Leave it out
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function OneLine(props: Shared & { of: MemoryLineView }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const l = props.of;
  const [text, setText] = useState<string | undefined>();
  const say = (t?: string) =>
    act(
      () => client.sayLine(props.workspaceId, l.factId, t),
      (v) => {
        setText(undefined);
        props.onChanged(v);
      },
    );
  return (
    <li>
      <div className="goal-hold-text">
        {text === undefined ? (
          <p className="goal-hold-what">{l.text}</p>
        ) : (
          <Field label="In other words">
            <TextArea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <p className="goal-hold-why">{whereFrom(l, calledInWords(l.by))}</p>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      {props.canWrite ? (
        <div className="goal-acts">
          {text === undefined ? (
            <>
              <Button variant="quiet" size="sm" onClick={() => setText(l.text)}>
                Change
              </Button>
              <Button variant="quiet" size="sm" loading={busy} onClick={() => say()}>
                Still true
              </Button>
              <ConfirmButton
                variant="quiet"
                size="sm"
                consequence="The team and its assistants stop using this line."
                confirmLabel="Take it out"
                onConfirm={() => act(() => client.dropLine(props.workspaceId, l.factId), props.onChanged)}
              >
                Take out
              </ConfirmButton>
            </>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                loading={busy}
                disabledReason={text.trim() === '' ? 'Write the line first.' : undefined}
                onClick={() => say(text.trim())}
              >
                Save
              </Button>
              <Button variant="quiet" size="sm" onClick={() => setText(undefined)}>
                Cancel
              </Button>
            </>
          )}
        </div>
      ) : null}
    </li>
  );
}

function OneHowTo(props: Shared & { of: HowToView }) {
  const { client } = useSession();
  const { act, problem } = useAct();
  const [whole, setWhole] = useState<HowToWholeView | undefined>();
  const h = props.of;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{h.title}</strong>
        </p>
        <p className="goal-words">{h.when}</p>
        <p className="goal-hold-why">
          {whereFrom({ from: h.from, at: h.at, holds: null }, calledInWords(h.by))}
          {h.before > 0 ? `. Changed ${h.before === 1 ? 'once' : `${formatNumber(h.before)} times`}` : ''}
        </p>
        {whole !== undefined ? (
          <>
            <pre className="tm-body">{whole.body}</pre>
            {whole.versions.map((x) => (
              <Disclosure key={x.at} summary={`Before ${formatDate(x.at)}, by ${calledInWords(x.by)}`}>
                <pre className="tm-body">{x.body}</pre>
              </Disclosure>
            ))}
          </>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      <div className="goal-acts">
        <Button
          variant="quiet"
          size="sm"
          onClick={() => (whole !== undefined ? setWhole(undefined) : act(() => client.howTo(props.workspaceId, h.howToId), setWhole))}
        >
          {whole !== undefined ? 'Close' : 'Read it'}
        </Button>
        {props.canWrite ? (
          <ConfirmButton
            variant="quiet"
            size="sm"
            consequence="The team and its assistants stop working by this."
            confirmLabel="Take it out"
            onConfirm={() => act(() => client.endHowTo(props.workspaceId, h.howToId), props.onChanged)}
          >
            Take out
          </ConfirmButton>
        ) : null}
      </div>
    </li>
  );
}

function TakeIt(props: { workspaceId: string }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  return (
    <div>
      <Button
        variant="quiet"
        size="sm"
        loading={busy}
        onClick={() =>
          act(
            () => client.teamMemoryFile(props.workspaceId),
            (f) => downloadText(f.filename, f.text, 'text/markdown'),
          )
        }
      >
        Download as text
      </Button>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
