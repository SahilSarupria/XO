import { useState } from 'react';
import { dutyInWords, periodName, sentence, whenInWords } from '../domain/duty-words';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { ClientView, DueSeenView, InvitedView, PracticeView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { DutyForm } from './DutyForm';
import { Button, ConfirmButton, Disclosure, EmptyState, Field, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${formatNumber(n)} ${more}`);

/**
 * ADR 0113 — a firm and the businesses that let it in: what needs doing across all of them, and the one way of working it offers each.
 * It shows what the clients were told it shows, and nothing else.
 */
export function ClientsScreen(props: {
  workspaceId: string;
  canManage: boolean;
  canOffer: boolean;
  onOpen: (workspaceId: string) => void;
}) {
  const { client } = useSession();
  const got = useLoad(() => client.practice(props.workspaceId), [client, props.workspaceId]);
  const [inviting, setInviting] = useState(false);
  const p = loadedValue(got.state);
  if (p === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking across your clients" rows={4} />
    );
  if (p === null)
    return (
      <EmptyState title="This workspace looks after no other businesses">
        If it does, say so in Settings, under Firms and clients. Each client then decides whether to let you in.
      </EmptyState>
    );
  const live = p.clients.filter((c) => c.state === 'in');
  const asked = p.clients.filter((c) => c.state === 'invited' || c.state === 'code_over');
  const over = p.clients.filter((c) => c.state === 'ended');
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          The businesses that let {p.name} in. You see the due dates and rules they took from you, and nothing else of theirs.
        </p>
        {props.canManage && !inviting ? (
          <Button variant="secondary" onClick={() => setInviting(true)}>
            Ask a client
          </Button>
        ) : null}
      </div>
      {inviting ? <InviteForm workspaceId={props.workspaceId} onClose={() => setInviting(false)} onMade={got.reload} /> : null}
      <Across clients={live} />
      <Sent {...props} practice={p} onChanged={got.reload} />
      {live.length > 0 ? (
        <section className="goal" aria-label="Clients">
          <h2 className="goal-title follow-name">{many(live.length, 'client', 'clients')}</h2>
          <ul className="goal-holds">
            {live.map((c) => (
              <Client key={c.linkId} {...props} of={c} onChanged={got.reload} />
            ))}
          </ul>
        </section>
      ) : !inviting ? (
        <EmptyState title="No client has let you in yet">
          Ask a client and send them the code. They see what you would see before they decide, and can end it any day.
        </EmptyState>
      ) : null}
      <Method {...props} practice={p} clients={live.length} onChanged={got.reload} />
      {asked.length > 0 ? (
        <section className="goal" aria-label="Asked, and not in yet">
          <h2 className="goal-title follow-name">Asked, and not in yet</h2>
          <ul className="goal-holds">
            {asked.map((c) => (
              <Client key={c.linkId} {...props} of={c} onChanged={got.reload} />
            ))}
          </ul>
        </section>
      ) : null}
      {over.length > 0 ? (
        <p className="goal-words">No longer clients here: {over.map((c) => c.name).join(', ')}. Nothing of theirs is shown.</p>
      ) : null}
    </div>
  );
}

/** The morning's list: one row for each thing due, with the clients it is late or due at. */
function Across(props: { clients: readonly ClientView[] }) {
  const rows = new Map<string, { of: DueSeenView; who: string[] }>();
  for (const c of props.clients)
    for (const d of [...c.late, ...c.soon]) {
      const k = `${d.title}|${d.period}|${d.due}`;
      rows.set(k, { of: d, who: [...(rows.get(k)?.who ?? []), c.name] });
    }
  const all = [...rows.values()].sort((a, b) => a.of.due.localeCompare(b.of.due) || b.who.length - a.who.length);
  if (props.clients.length === 0) return null;
  if (all.length === 0) return <p className="goal-words">Nothing is late at any client, and nothing is due in the next seven days.</p>;
  return (
    <section className="goal" aria-label="Across your clients">
      <h2 className="goal-title follow-name">Late or due this week, across your clients</h2>
      <ul className="goal-holds">
        {all.slice(0, 40).map((r) => (
          <li key={`${r.of.itemId}-${r.of.period}-${r.of.due}`}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{r.of.title}</strong>
                <StatusPill status={r.of.days < 0 ? 'failed' : 'attention'} label={sentence(whenInWords(r.of.days))} />
              </p>
              <p className="goal-hold-why">
                For {periodName(r.of.period)}, by {formatDate(r.of.due)}.
              </p>
              <p className="goal-hold-why">
                <span className="due-count">{many(r.who.length, 'client', 'clients')}:</span> {r.who.slice(0, 12).join(', ')}
                {r.who.length > 12 ? ` and ${formatNumber(r.who.length - 12)} more` : ''}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function useAct(onChanged: () => void) {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = (fn: () => Promise<Result<unknown>>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      onChanged();
    });
  return { act, busy, problem };
}

function Client(props: {
  workspaceId: string;
  canManage: boolean;
  of: ClientView;
  onOpen: (workspaceId: string) => void;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { act, problem } = useAct(props.onChanged);
  const c = props.of;
  const waits = c.state === 'invited' || c.state === 'code_over';
  const says = [
    c.kept.times === 0 ? 'nothing has fallen due yet' : `${formatNumber(c.kept.onTime)} of ${formatNumber(c.kept.times)} on time in a year`,
    ...(c.lessons.inUse > 0 ? [`uses ${many(c.lessons.inUse, 'rule', 'rules')} of yours`] : []),
    ...(c.lessons.stopped > 0 ? [`stopped ${many(c.lessons.stopped, 'rule', 'rules')} that was wrong there`] : []),
    ...(c.waiting > 0 ? [`${many(c.waiting, 'suggestion', 'suggestions')} not answered`] : []),
  ].join(', ');
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{c.name}</strong>
          {c.state === 'in' ? (
            <StatusPill
              status={c.late.length > 0 ? 'failed' : c.soon.length > 0 ? 'attention' : 'done'}
              label={
                c.late.length > 0
                  ? `${formatNumber(c.late.length)} late`
                  : c.soon.length > 0
                    ? `${formatNumber(c.soon.length)} due soon`
                    : 'Up to date'
              }
            />
          ) : (
            <StatusPill
              status={c.state === 'invited' ? 'waiting' : 'draft'}
              label={c.state === 'invited' ? 'Has a code' : 'Code has run out'}
            />
          )}
        </p>
        {!waits ? <p className="goal-hold-why">{sentence(says)}.</p> : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
      <div className="goal-acts">
        {c.workspaceId !== null ? (
          <Button variant="secondary" size="sm" onClick={() => props.onOpen(c.workspaceId!)}>
            Open
          </Button>
        ) : null}
        {props.canManage ? (
          <ConfirmButton
            variant="quiet"
            size="sm"
            consequence={waits ? 'The code stops working.' : `You see nothing of ${c.name} from now on. They keep what they took.`}
            confirmLabel={waits ? 'Take the code back' : 'Stop looking after them'}
            onConfirm={() => act(() => client.endClient(props.workspaceId, c.linkId))}
          >
            {waits ? 'Take the code back' : 'Stop'}
            <span className="visually-hidden">{waits ? ` from ${c.name}` : ` looking after ${c.name}`}</span>
          </ConfirmButton>
        ) : null}
      </div>
    </li>
  );
}

function InviteForm(props: { workspaceId: string; onClose: () => void; onMade: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [name, setName] = useState('');
  const [made, setMade] = useState<InvitedView | undefined>();
  const [copied, setCopied] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (made !== undefined)
    return (
      <section className="goal goal-set" aria-label={`Code for ${made.name}`}>
        <h2 className="goal-title follow-name">Send {made.name} this code</h2>
        <p className="goal-words">
          It is shown once, and works until {formatDate(made.expiresAt)}. In their XO they open Settings, then Firms and clients, and enter
          it. Nothing happens until they say yes.
        </p>
        <code className="due-code">{made.code}</code>
        <p role="status" className="sides-meta">
          {copied ?? ''}
        </p>
        <div className="goal-acts">
          <Button
            variant="primary"
            onClick={() =>
              void (async () => {
                try {
                  await navigator.clipboard.writeText(made.code);
                  setCopied('Copied.');
                } catch {
                  setCopied('This browser did not let XO copy it. Select the code and copy it yourself.');
                }
              })()
            }
          >
            Copy the code
          </Button>
          <Button variant="quiet" onClick={props.onClose}>
            Done
          </Button>
        </div>
      </section>
    );
  return (
    <form
      className="goal goal-set"
      aria-label="Ask a client"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() === '') return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.inviteClient(props.workspaceId, name.trim());
          if (!r.ok) return setProblem(r.problem);
          setMade(r.value);
          props.onMade();
        });
      }}
    >
      <Field label="What do you call them?" hint="They see this name when they enter the code.">
        <TextField value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={name.trim() === '' ? 'Say which client.' : undefined}>
          Make a code
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Rules clients sent: somebody here looks at each before any other client does. */
function Sent(props: { workspaceId: string; canOffer: boolean; practice: PracticeView; onChanged: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const p = props.practice;
  if (p.sent.length === 0) return null;
  return (
    <section className="goal" aria-label="Rules your clients sent">
      <h2 className="goal-title follow-name">Rules your clients sent</h2>
      <p className="goal-words">
        Each was learned at one client, and XO found no name or number of theirs in it. Read it before you offer it to the others.
      </p>
      <ul className="goal-holds">
        {p.sent.map((s) => (
          <li key={s.lessonId}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{s.inWords}</strong>
              </p>
              <p className="goal-hold-why">
                For “{s.question}”. From {s.from} on {formatDate(s.at)}, where it covered {many(s.covers, 'answer', 'answers')}.
              </p>
            </div>
            {props.canOffer ? (
              <div className="goal-acts">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onClick={() => act(() => client.decideLesson(props.workspaceId, s.lessonId, 'add'))}
                >
                  Offer it to everyone
                </Button>
                <Button variant="quiet" size="sm" onClick={() => act(() => client.decideLesson(props.workspaceId, s.lessonId, 'leave'))}>
                  Leave it
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

/** What every client is offered. */
function Method(props: { workspaceId: string; canOffer: boolean; practice: PracticeView; clients: number; onChanged: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const [form, setForm] = useState<string | undefined>();
  const p = props.practice;
  const changing = p.items.find((i) => i.itemId === form);
  return (
    <>
      {form !== undefined ? (
        <DutyForm
          label={changing !== undefined ? 'Change what every client is offered' : 'Offer every client a due date'}
          save={changing !== undefined ? 'Offer the change' : 'Offer it'}
          {...(changing?.kind === 'duty' ? { was: changing.duty } : {})}
          onSave={(d) => client.offerDuty(props.workspaceId, d, changing?.itemId)}
          onClose={() => setForm(undefined)}
          onDone={() => {
            setForm(undefined);
            props.onChanged();
          }}
        />
      ) : null}
      <section className="goal" aria-label="What every client is offered">
        <div className="goal-top">
          <h2 className="goal-title follow-name">What every client is offered</h2>
          {props.canOffer && form === undefined ? (
            <Button variant="secondary" size="sm" onClick={() => setForm('')}>
              Add a due date
            </Button>
          ) : null}
        </div>
        {p.items.length === 0 ? (
          <p className="goal-words">Nothing yet. Write a due date once, and each client can take it with one click.</p>
        ) : (
          <ul className="goal-holds">
            {p.items.map((i) => (
              <li key={i.itemId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{i.kind === 'duty' ? i.duty.title : i.inWords}</strong>
                    {i.clients.stopped > 0 ? <StatusPill status="attention" label={`Wrong at ${formatNumber(i.clients.stopped)}`} /> : null}
                  </p>
                  <p className="goal-hold-why">{i.kind === 'duty' ? `${dutyInWords(i.duty)}.` : `For “${i.question}”.`}</p>
                  {props.clients > 0 ? (
                    <p className="goal-hold-why">
                      Taken by {formatNumber(i.clients.taken)} of {formatNumber(props.clients)}
                      {i.clients.waiting > 0 ? `, ${formatNumber(i.clients.waiting)} to answer` : ''}
                      {i.clients.left > 0 ? `, ${formatNumber(i.clients.left)} left it` : ''}.
                    </p>
                  ) : null}
                </div>
                {props.canOffer ? (
                  <div className="goal-acts">
                    {i.kind === 'duty' ? (
                      <Button variant="quiet" size="sm" onClick={() => setForm(i.itemId)}>
                        Change it
                      </Button>
                    ) : null}
                    <ConfirmButton
                      variant="quiet"
                      size="sm"
                      consequence="Nobody new is offered it. Clients who took it keep it."
                      confirmLabel="Stop offering it"
                      onConfirm={() => act(() => client.dropFromMethod(props.workspaceId, i.itemId))}
                    >
                      Stop offering it
                    </ConfirmButton>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </section>
    </>
  );
}
