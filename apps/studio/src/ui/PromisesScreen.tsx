import { useState } from 'react';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { PromisesView, PromiseStateView, WordStanding } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { CompanyNote } from './CompanyNote';
import { OwnWords } from './OwnWords';
import { Button, EmptyState, Field, Select, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0103 — what companies said they would pay, by when, and whether they did. The money promised for the days ahead comes first,
 * split by what the word of whoever promised it has been worth.
 */
const STATE: Readonly<Record<PromiseStateView, { label: string; status: 'waiting' | 'done' | 'attention' | 'failed' | 'draft' }>> = {
  waiting: { label: 'Still to come', status: 'waiting' },
  kept: { label: 'Kept', status: 'done' },
  late: { label: 'Paid late', status: 'attention' },
  moved: { label: 'Moved to a later day', status: 'attention' },
  broken: { label: 'Not paid', status: 'failed' },
};
const STANDING: Readonly<Record<WordStanding, { label: string; status: 'done' | 'attention' | 'draft' }>> = {
  keeps: { label: 'Keeps its word', status: 'done' },
  often_late: { label: 'Often late', status: 'attention' },
  too_new: { label: 'Too few to say', status: 'draft' },
};
const AHEAD: readonly { key: 'keeps' | 'oftenLate' | 'tooNew'; label: string }[] = [
  { key: 'keeps', label: 'from companies that keep their word' },
  { key: 'oftenLate', label: 'from companies that are often late' },
  { key: 'tooNew', label: 'from companies it is too early to judge' },
];

export function PromisesScreen(props: { workspaceId: string; canRecord: boolean; ledgerId?: string }) {
  const { client } = useSession();
  const ledgers = useLoad(() => client.ledgerChoices(props.workspaceId), [client, props.workspaceId]);
  const choices = loadedValue(ledgers.state);
  const [chosen, setChosen] = useState<string | undefined>(props.ledgerId);
  if (choices === undefined)
    return ledgers.state.phase === 'error' ? (
      <ProblemNotice problem={ledgers.state.problem} onRetry={ledgers.reload} />
    ) : (
      <Skeleton label="Loading promises" rows={3} />
    );
  const ledgerId = choices.some((l) => l.ledgerId === chosen) ? chosen! : choices[0]?.ledgerId;
  return (
    <div className="goals">
      <p className="goals-lede">
        What companies said they would pay, by when, and whether they did. XO does not remind anyone about money they have promised until
        the day has passed.
      </p>
      {ledgerId === undefined ? (
        <EmptyState title="There is no ledger yet">
          Promises are kept against what a company owes you, so they start with a ledger of payments due.
        </EmptyState>
      ) : (
        <>
          {choices.length > 1 ? (
            <div className="goal-set-row">
              <Field label="Ledger">
                <Select
                  value={ledgerId}
                  onChange={(e) => setChosen(e.target.value)}
                  options={choices.map((l) => ({ value: l.ledgerId, label: l.name }))}
                />
              </Field>
            </div>
          ) : null}
          <Book key={ledgerId} workspaceId={props.workspaceId} ledgerId={ledgerId} canRecord={props.canRecord} />
        </>
      )}
      <OwnWords workspaceId={props.workspaceId} canRecord={props.canRecord} />
    </div>
  );
}

function Book(props: { workspaceId: string; ledgerId: string; canRecord: boolean }) {
  const { client } = useSession();
  const book = useLoad(() => client.promises(props.workspaceId, props.ledgerId), [client, props.workspaceId, props.ledgerId]);
  const [telling, setTelling] = useState(false);
  const v = loadedValue(book.state);
  if (v === undefined)
    return book.state.phase === 'error' ? (
      <ProblemNotice problem={book.state.problem} onRetry={book.reload} />
    ) : (
      <Skeleton label="Loading promises" rows={3} />
    );
  const tell = props.canRecord ? (
    <Button variant={v.promises.length === 0 ? 'primary' : 'secondary'} onClick={() => setTelling(true)}>
      Record a promise
    </Button>
  ) : undefined;
  const form = telling ? (
    <TellForm
      {...props}
      onClose={() => setTelling(false)}
      onTold={() => {
        setTelling(false);
        book.reload();
      }}
    />
  ) : null;
  if (v.promises.length === 0)
    return (
      form ?? (
        <EmptyState title="No one has promised a day yet" action={tell}>
          A promise is taken from a reply, from the other company’s own answer, or from what you were told on the phone.
        </EmptyState>
      )
    );
  // The days still to come first, the nearest on top; then what has happened, the latest first.
  const rows = [
    ...v.promises.filter((p) => p.state === 'waiting').sort((a, b) => a.payBy.localeCompare(b.payBy)),
    ...v.promises.filter((p) => p.state !== 'waiting').sort((a, b) => b.payBy.localeCompare(a.payBy)),
  ];
  return (
    <>
      <section className="goal" aria-labelledby="ahead-h">
        <div className="goal-top">
          <h2 id="ahead-h" className="goal-title">
            Promised for the days ahead
          </h2>
          {telling ? null : tell}
        </div>
        <p className="goal-now">{formatMoney(v.ahead.total, v.currency)}</p>
        {v.ahead.total > 0 ? <Split book={v} /> : <p className="goal-words">Nobody has given a day that is still to come.</p>}
      </section>
      {form}
      <section aria-labelledby="word-h">
        <h2 id="word-h" className="goals-sub">
          What each company’s word has been worth
        </h2>
        <ul className="sides-companies">
          {v.companies.map((c) => (
            <li key={c.party}>
              <span className="sides-who promise-who">{c.party}</span>
              {c.ahead > 0 ? <span className="goals-num">{formatMoney(c.ahead, v.currency)} to come</span> : null}
              <StatusPill {...STANDING[c.standing]} />
              <span className="sides-meta">{c.inWords.charAt(0).toUpperCase() + c.inWords.slice(1)}</span>
            </li>
          ))}
        </ul>
      </section>
      <section aria-labelledby="every-h">
        <h2 id="every-h" className="goals-sub">
          Every promise
        </h2>
        <ul className="sides-companies">
          {rows.map((p) => (
            <li key={`${p.party}-${p.saidAt}-${p.payBy}`}>
              <span className="sides-who promise-who">{p.party}</span>
              <span className="goals-num">{formatMoney(p.promised, v.currency)}</span>
              <StatusPill
                status={STATE[p.state].status}
                label={
                  p.state === 'late' && p.daysLate !== null
                    ? `Paid ${p.daysLate === 1 ? '1 day' : `${formatNumber(p.daysLate)} days`} late`
                    : STATE[p.state].label
                }
              />
              <span className="sides-meta">
                By {formatDate(p.payBy)}, said on {formatDate(p.saidAt)}{' '}
                {p.via === 'reply' ? 'in a reply' : p.via === 'both_sides' ? 'on Both sides' : 'to a person here'}
                {p.quote !== null ? `: “${p.quote}”` : ''}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

/** One bar split three ways; the amounts beside it say the same in words. */
function Split(props: { book: PromisesView }) {
  const { ahead, currency } = props.book;
  const parts = AHEAD.filter((x) => ahead[x.key] > 0);
  return (
    <div className="goal-way">
      <div className="promise-split" aria-hidden="true">
        {parts.map((x) => (
          <span key={x.key} data-word={x.key} style={{ flexGrow: ahead[x.key] }} />
        ))}
      </div>
      <ul className="use-legend">
        {parts.map((x) => (
          <li key={x.key}>
            <span className="use-key" data-word={x.key} aria-hidden="true" />
            <span>
              <span className="goals-num">{formatMoney(ahead[x.key], currency)}</span> {x.label}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TellForm(props: { workspaceId: string; ledgerId: string; onClose: () => void; onTold: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const parties = useLoad(() => client.openParties(props.workspaceId, props.ledgerId), [client, props.workspaceId, props.ledgerId]);
  const open = loadedValue(parties.state) ?? [];
  const [party, setParty] = useState<string | undefined>();
  const [payBy, setPayBy] = useState('');
  const [who, setWho] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const chosen = party ?? open[0]?.party ?? '';
  return (
    <form
      className="goal goal-set"
      aria-label="Record a promise"
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen === '' || payBy === '') return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.recordPromise(props.workspaceId, props.ledgerId, {
            party: chosen,
            payBy,
            ...(who.trim() !== '' ? { who: who.trim() } : {}),
            ...(note.trim() !== '' ? { note: note.trim() } : {}),
          });
          if (!r.ok) return setProblem(r.problem);
          props.onTold();
        });
      }}
    >
      <div className="goal-set-row">
        <Field
          label="The company"
          hint={parties.state.phase === 'ready' && open.length === 0 ? 'Nothing is owed in this ledger.' : 'For everything it owes here.'}
        >
          <Select
            value={chosen}
            onChange={(e) => setParty(e.target.value)}
            options={open.map((p) => ({ value: p.party, label: `${p.party}: ${formatNumber(p.amount)}` }))}
          />
        </Field>
        <Field label="Will pay by">
          <TextField type="date" value={payBy} onChange={(e) => setPayBy(e.target.value)} />
        </Field>
      </div>
      <div className="goal-set-row">
        <Field label="Who said so" optional>
          <TextField value={who} maxLength={120} onChange={(e) => setWho(e.target.value)} />
        </Field>
        <Field label="A note" optional>
          <TextField value={note} maxLength={500} placeholder="On the phone" onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
      {chosen !== '' ? <CompanyNote key={chosen} workspaceId={props.workspaceId} company={chosen} canWrite={false} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabledReason={chosen === '' ? 'Choose a company.' : payBy === '' ? 'Choose the day they gave.' : undefined}
        >
          Record it
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
