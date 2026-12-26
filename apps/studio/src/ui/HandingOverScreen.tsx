import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { HandedHow, HandoverItemView, HandoverView, KnowHowView, SubjectView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords, NoteForm, NoteText } from './CompanyNote';
import { Button, EmptyState, Field, Select, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0110 — what rests on one person here: the companies only they deal with and the questions only they judge. They write down what
 * the next person needs, and when somebody leaves there is a list of what to hand over. It is about the work, never about how well
 * anybody does it.
 */
export function HandingOverScreen(props: { workspaceId: string; canWrite: boolean }) {
  const { client } = useSession();
  const book = useLoad(() => client.knowHow(props.workspaceId), [client, props.workspaceId]);
  const handovers = useLoad(() => client.handovers(props.workspaceId), [client, props.workspaceId]);
  const [starting, setStarting] = useState(false);
  const v = loadedValue(book.state);
  const reload = () => {
    book.reload();
    handovers.reload();
  };
  if (v === undefined)
    return book.state.phase === 'error' ? (
      <ProblemNotice problem={book.state.problem} onRetry={book.reload} />
    ) : (
      <Skeleton label="Looking at who settles what" rows={4} />
    );
  const risk = v.subjects.filter((s) => s.atRisk);
  const rest = v.subjects.filter((s) => !s.atRisk);
  const open = (loadedValue(handovers.state) ?? []).filter((h) => h.closedAt === null);
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          What only one person here has dealt with in the last year. A short note from them means the work does not stop when they are away,
          or leave.
        </p>
        {props.canWrite && !starting ? (
          <Button variant="secondary" onClick={() => setStarting(true)}>
            {v.manages ? 'Start a handover' : 'I am leaving'}
          </Button>
        ) : null}
      </div>
      {starting ? (
        <StartForm
          workspaceId={props.workspaceId}
          book={v}
          onClose={() => setStarting(false)}
          onStarted={() => {
            setStarting(false);
            reload();
          }}
        />
      ) : null}
      {handovers.state.phase === 'error' ? <ProblemNotice problem={handovers.state.problem} onRetry={handovers.reload} /> : null}
      {open.map((h) => (
        <Handover key={h.handoverId} {...props} handover={h} manages={v.manages} onChanged={reload} />
      ))}
      {v.subjects.length === 0 ? (
        <EmptyState title="Nothing to say yet">
          XO looks at what people settle by hand: payments matched, letters approved, answers checked. After {v.minTimes} of the same kind
          it can say whether they rest on one person.
        </EmptyState>
      ) : null}
      {risk.length > 0 ? (
        <Subjects {...props} title="Nothing is written down yet" subjects={risk} onChanged={reload} />
      ) : v.subjects.length > 0 ? (
        <p className="goal-words">Everything that rests on one person has a note.</p>
      ) : null}
      {rest.length > 0 ? (
        <Subjects {...props} title="Written down, or shared by two people or more" subjects={rest} onChanged={reload} />
      ) : null}
    </div>
  );
}

const RESTS: Readonly<Record<SubjectView['restsOn'], { label: string; status: 'attention' | 'failed' | 'done' }>> = {
  one_person: { label: 'One person', status: 'attention' },
  nobody_here: { label: 'Nobody here now', status: 'failed' },
  shared: { label: 'Shared', status: 'done' },
};

function Subjects(props: {
  workspaceId: string;
  canWrite: boolean;
  title: string;
  subjects: readonly SubjectView[];
  onChanged: () => void;
}) {
  const [writing, setWriting] = useState<string | undefined>();
  return (
    <section className="goal" aria-label={props.title}>
      <h2 className="goal-title follow-name">{props.title}</h2>
      <ul className="goal-holds">
        {props.subjects.slice(0, 50).map((s) => {
          const who = s.onMe
            ? 'you'
            : s.who
                .filter((w) => w.here || s.restsOn === 'nobody_here')
                .map(calledInWords)
                .join(', ');
          return (
            <li key={s.id}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <strong>{s.label}</strong>
                  <StatusPill {...RESTS[s.restsOn]} />
                </p>
                <p className="goal-hold-why">
                  {s.kind === 'question' ? 'Judged' : 'Dealt with'} by hand {formatNumber(s.times)} times in a year
                  {who !== '' ? `, by ${who}` : ''}. Last on {formatDate(s.last)}.
                </p>
                {s.note !== null ? <NoteText note={s.note} /> : null}
              </div>
              {writing === s.id ? (
                <NoteForm
                  workspaceId={props.workspaceId}
                  about={{ subjectId: s.id }}
                  label={s.label}
                  {...(s.note !== null ? { was: s.note.text } : {})}
                  onClose={() => setWriting(undefined)}
                  onDone={() => {
                    setWriting(undefined);
                    props.onChanged();
                  }}
                />
              ) : props.canWrite && (s.onMe || s.note !== null || s.restsOn !== 'one_person') ? (
                <Button variant={s.onMe && s.atRisk ? 'primary' : 'secondary'} size="sm" onClick={() => setWriting(s.id)}>
                  {s.note === null ? 'Write a note' : s.noteIsOld ? 'Is it still true?' : 'Change the note'}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StartForm(props: { workspaceId: string; book: KnowHowView; onClose: () => void; onStarted: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const others = props.book.members;
  const [person, setPerson] = useState(others.find((m) => !m.me)?.id ?? others[0]?.id ?? '');
  const [lastDay, setLastDay] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <form
      className="goal goal-set"
      aria-label="Start a handover"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          setProblem(undefined);
          const r = await client.startHandover(props.workspaceId, {
            ...(props.book.manages && person !== '' ? { person } : {}),
            ...(lastDay !== '' ? { lastDay } : {}),
          });
          if (!r.ok) return setProblem(r.problem);
          props.onStarted();
        });
      }}
    >
      <p className="goal-words">
        XO lists what rests on {props.book.manages ? 'them' : 'you'}: companies, kinds of question, goals, due dates, and any permission to
        send. {props.book.manages ? 'They see the list too.' : 'Whoever manages the workspace sees the list too.'}
      </p>
      <div className="goal-set-row">
        {props.book.manages ? (
          <Field label="Who is leaving, or will be away?">
            <Select
              value={person}
              onChange={(e) => setPerson(e.target.value)}
              options={others.map((m) => ({ value: m.id, label: m.me ? `${m.name} (you)` : m.name }))}
            />
          </Field>
        ) : null}
        <Field label="The last day" optional>
          <TextField type="date" value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
        </Field>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy}>
          Make the list
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const HOW: Readonly<Record<HandedHow, string>> = {
  note: 'Written down',
  taken: 'Taken over',
  given_again: 'Given again',
  ended: 'Ended',
  not_needed: 'Not needed',
};

function Handover(props: { workspaceId: string; canWrite: boolean; handover: HandoverView; manages: boolean; onChanged: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [writing, setWriting] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const h = props.handover;
  const act = (fn: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly problem: ApiProblem }>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      props.onChanged();
    });
  const settle = (x: HandoverItemView, how: 'take' | 'end' | 'not_needed') =>
    act(() => client.settleHandover(props.workspaceId, h.handoverId, x.id, how));
  const title = h.person.me ? 'Your handover' : `${h.person.name ?? 'A colleague'}’s handover`;
  return (
    <article className="goal" aria-label={title}>
      <div className="goal-top">
        <div>
          <h2 className="goal-title">{title}</h2>
          {h.lastDay !== null ? <p className="goal-from">Last day {formatDate(h.lastDay)}</p> : null}
        </div>
        <StatusPill
          status={h.left === 0 ? 'done' : 'attention'}
          label={h.left === 0 ? 'All handed over' : `${formatNumber(h.left)} to go`}
        />
      </div>
      {h.items.length === 0 ? <p className="goal-words">Nothing here rests on {h.person.me ? 'you' : 'them'} alone.</p> : null}
      <ul className="goal-holds">
        {h.items.map((x) => (
          <li key={x.id}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{x.label}</strong>
              </p>
              <p className="goal-hold-why">
                {x.done !== null
                  ? `${HOW[x.done.how]}${x.done.by !== null ? ` by ${calledInWords(x.done.by)}` : ''} on ${formatDate(x.done.at)}`
                  : x.why}
              </p>
            </div>
            {x.done !== null ? (
              <StatusPill status="done" label={HOW[x.done.how]} />
            ) : writing === x.id ? (
              <NoteForm
                workspaceId={props.workspaceId}
                about={{ subjectId: x.id }}
                label={x.label}
                onClose={() => setWriting(undefined)}
                onDone={() => {
                  setWriting(undefined);
                  props.onChanged();
                }}
              />
            ) : props.canWrite ? (
              <div className="goal-acts">
                {x.kind === 'know_how' ? (
                  <Button variant="secondary" size="sm" onClick={() => setWriting(x.id)}>
                    Write a note
                  </Button>
                ) : null}
                {x.kind === 'permission' ? (
                  <Button variant="secondary" size="sm" loading={busy} onClick={() => settle(x, 'end')}>
                    End it now
                  </Button>
                ) : !h.person.me ? (
                  <Button
                    variant={x.kind === 'goal' || x.kind === 'due_date' || x.kind === 'own_word' ? 'secondary' : 'quiet'}
                    size="sm"
                    loading={busy}
                    onClick={() => settle(x, 'take')}
                  >
                    I take this over
                  </Button>
                ) : null}
                <Button variant="quiet" size="sm" onClick={() => settle(x, 'not_needed')}>
                  Not needed
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {props.manages ? (
        <div className="goal-acts">
          <Button
            variant={h.left === 0 ? 'primary' : 'quiet'}
            loading={busy}
            onClick={() => act(() => client.closeHandover(props.workspaceId, h.handoverId))}
          >
            Close the handover
          </Button>
        </div>
      ) : null}
    </article>
  );
}
