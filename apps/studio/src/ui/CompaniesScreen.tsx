import { useState } from 'react';
import { accountEnds, happenedInWords, knowInWords, wordSaid } from '../domain/company-words';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { AccountStateView, AccountView, CompanyPageView, HowView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords, NoteForm, NoteText } from './CompanyNote';
import { GoneQuiet } from './GoneQuiet';
import { Button, Checkbox, Disclosure, EmptyState, Field, RadioGroup, StatusPill, TextField, type Status } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const key = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '');
/**
 * ADR 0117 — each company this business deals with, on one page: what to know before talking to them, where they are paid, what they owe
 * and promised, the exceptions made for them, and what happened. Nothing scores a company.
 */
export function CompaniesScreen(props: {
  workspaceId: string;
  canSettle: boolean;
  canWrite: boolean;
  company?: string;
  onCompany: (company: string | undefined) => void;
}) {
  const { client } = useSession();
  const got = useLoad(() => client.companies(props.workspaceId), [client, props.workspaceId]);
  const [find, setFind] = useState('');
  const v = loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Gathering who you deal with" rows={5} />
    );
  const chosen = props.company === undefined ? undefined : v.companies.find((c) => key(c.company) === key(props.company!));
  if (chosen !== undefined)
    return (
      <Page key={chosen.companyId} {...props} companyId={chosen.companyId} onBack={() => (props.onCompany(undefined), got.reload())} />
    );
  const rows = v.companies.filter((c) => key(c.company).includes(key(find)));
  return (
    <div className="goals">
      <p className="goals-lede">Everyone your records name. Open one before you call them: it holds everything settled with them.</p>
      <GoneQuiet workspaceId={props.workspaceId} canSay={props.canWrite} onCompany={props.onCompany} />
      {v.companies.length === 0 ? (
        <EmptyState title="No companies yet">
          They come from what you keep in XO: money owed, rates agreed, and what you asked other companies to check.
        </EmptyState>
      ) : (
        <>
          {v.companies.length > 8 ? (
            <Field label="Find a company">
              <TextField type="search" value={find} onChange={(e) => setFind(e.target.value)} />
            </Field>
          ) : null}
          <section className="goal" aria-label="Companies">
            <ul className="goal-holds">
              {rows.slice(0, 100).map((c) => (
                <li key={c.companyId}>
                  <div className="goal-hold-text">
                    <p className="goal-hold-what">
                      <strong>{c.company}</strong>
                      {c.accountChanged ? <StatusPill status="failed" label="Another account named" /> : null}
                    </p>
                    <p className="goal-hold-why">
                      {c.overdue.length === 0
                        ? 'Nothing overdue'
                        : `${c.overdue.map((o) => formatMoney(o.amount, o.currency)).join(' and ')} overdue`}
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => props.onCompany(c.company)}>
                    Open<span className="visually-hidden"> {c.company}</span>
                  </Button>
                </li>
              ))}
            </ul>
            {rows.length > 100 ? <p className="sides-meta">{formatNumber(rows.length - 100)} more: search for one by name.</p> : null}
            {rows.length === 0 ? <p className="goal-words">No company here is called that.</p> : null}
          </section>
          {v.unsure > 0 ? (
            <p className="goal-from">
              {v.unsure === 1 ? '1 paper names' : `${formatNumber(v.unsure)} papers name`} an account and more than one company, or none XO
              knows. XO does not guess whose it is.
            </p>
          ) : null}
        </>
      )}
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

function Page(props: { workspaceId: string; companyId: string; canSettle: boolean; canWrite: boolean; onBack: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.companyPage(props.workspaceId, props.companyId), [client, props.workspaceId, props.companyId]);
  const [now, setNow] = useState<CompanyPageView | undefined>();
  const [writing, setWriting] = useState(false);
  const p = now ?? loadedValue(got.state);
  if (p === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Gathering what was settled with them" rows={5} />
    );
  const know = p.know.flatMap((k) => knowInWords(k, p.company) ?? []);
  const open = p.owes.filter((o) => o.open > 0);
  return (
    <div className="goals">
      <div className="goals-head">
        <h2 className="company-name">{p.company}</h2>
        <Button variant="quiet" onClick={props.onBack}>
          All companies
        </Button>
      </div>
      <section className="goal" aria-label="Before you talk to them">
        <h3 className="goal-title follow-name">Before you talk to them</h3>
        {know.length === 0 ? (
          <p className="goal-words">Nothing is open with them, and nothing is out of the ordinary.</p>
        ) : (
          <ul className="company-know">
            {know.map((k) => (
              <li key={k.say} data-urgent={k.urgent || undefined}>
                {k.say}
              </li>
            ))}
          </ul>
        )}
        {writing ? (
          <NoteForm
            workspaceId={props.workspaceId}
            about={{ company: p.company }}
            label={p.company}
            {...(p.note !== null ? { was: p.note.text } : {})}
            onClose={() => setWriting(false)}
            onDone={() => {
              setWriting(false);
              setNow(undefined);
              got.reload();
            }}
          />
        ) : (
          <>
            {p.note !== null ? <NoteText note={p.note} /> : null}
            {props.canWrite ? (
              <div className="goal-acts">
                <Button variant="quiet" size="sm" onClick={() => setWriting(true)}>
                  {p.note !== null ? 'Change the note' : 'Leave a note for the next person'}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>
      <PaidAt {...props} page={p} onChanged={setNow} />
      {p.owes.length > 0 || p.rates.length > 0 ? (
        <section className="goal" aria-label="Money">
          <h3 className="goal-title follow-name">Money</h3>
          <ul className="goal-holds">
            {p.owes.map((o) => (
              <li key={o.ledgerId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{o.ledger}</strong>
                    <span className="goals-num">{formatMoney(o.open, o.currency)}</span>
                  </p>
                  <p className="goal-hold-why">
                    {o.open === 0
                      ? 'Nothing is open.'
                      : `Open on ${o.lines === 1 ? '1 line' : `${formatNumber(o.lines)} lines`}${o.overdue > 0 ? `, ${formatMoney(o.overdue, o.currency)} of it overdue` : ''}.`}{' '}
                    {wordSaid(p.word.find((w) => w.ledger === o.ledger)?.inWords ?? '')}
                  </p>
                </div>
              </li>
            ))}
            {p.rates.map((r) => (
              <li key={`${r.from}-${r.startsWith ?? ''}`}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>
                      {formatNumber(r.rate)}
                      {r.per === 'percent' ? '%' : ' each'} agreed
                    </strong>
                  </p>
                  <p className="goal-hold-why">
                    From {formatDate(r.from)}
                    {r.startsWith !== null ? `, for references that start with ${r.startsWith}` : ''}.
                  </p>
                </div>
              </li>
            ))}
          </ul>
          {open.length === 0 && p.owes.length > 0 ? <p className="goal-words">They owe nothing now.</p> : null}
        </section>
      ) : null}
      {p.exceptions.length > 0 ? (
        <section className="goal" aria-label="Exceptions made for them">
          <h3 className="goal-title follow-name">Exceptions made for them</h3>
          <ul className="ex-before">
            {p.exceptions.map((d) => (
              <li key={d.decisionId}>
                <StatusPill status={d.said === 'go_ahead' ? 'done' : 'left-out'} label={d.said === 'go_ahead' ? 'Went ahead' : 'Said no'} />
                <span>
                  “{d.why}”{' '}
                  <span className="sides-meta">
                    {d.label ?? ''}
                    {d.rule !== null ? `, under “${d.rule}”` : ''}, {formatDate(d.at)}
                    {d.takenBack ? '. Taken back since' : ''}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {p.happened.length > 0 ? (
        <section className="goal" aria-label="What happened">
          <h3 className="goal-title follow-name">What happened</h3>
          <Happened of={p.happened.slice(0, 8)} />
          {p.happened.length > 8 ? (
            <Disclosure summary={`${formatNumber(p.happened.length - 8)} earlier`}>
              <Happened of={p.happened.slice(8)} />
            </Disclosure>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
const Happened = (props: { of: CompanyPageView['happened'] }) => (
  <ol className="company-happened">
    {props.of.map((h, i) => (
      <li key={`${h.at}-${h.kind}-${i}`}>
        <span className="sides-meta">{formatDate(h.at)}</span>
        <span>{happenedInWords(h)}</span>
      </li>
    ))}
  </ol>
);

const STATE: Readonly<Record<AccountStateView, { label: string; status: Status }>> = {
  first: { label: 'From their own paper', status: 'draft' },
  new: { label: 'Not confirmed', status: 'failed' },
  confirmed: { label: 'Confirmed', status: 'done' },
  old: { label: 'Not used any more', status: 'draft' },
  refused: { label: 'Not theirs', status: 'left-out' },
};
const HOW_WORDS: Readonly<Record<string, string>> = {
  rang: 'by ringing a number we already had',
  met: 'in person',
  paid_before: 'because it was paid before',
};

/** ADR 0116 — where they are paid. A new account waits for somebody to confirm it by a way that did not come with the paper. */
function PaidAt(props: {
  workspaceId: string;
  companyId: string;
  canSettle: boolean;
  page: CompanyPageView;
  onChanged: (p: CompanyPageView) => void;
}) {
  const p = props.page;
  const [settling, setSettling] = useState<string | undefined>();
  const [adding, setAdding] = useState(false);
  const first = [...p.accounts].sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
  const done = (next: CompanyPageView) => {
    setSettling(undefined);
    setAdding(false);
    props.onChanged(next);
  };
  return (
    <section className="goal" aria-label="Where they are paid">
      <h3 className="goal-title follow-name">Where they are paid</h3>
      {p.theirWord.length > 0 ? (
        <p className="goal-words">
          {p.company} says itself, from its own XO, that it is paid at the account{p.theirWord.length > 1 ? 's' : ''}{' '}
          {p.theirWord.map((w) => accountEnds(w.shown)).join(' and ')}.
        </p>
      ) : null}
      {first.length === 0 && p.theirWord.length === 0 ? (
        <p className="goal-words">No paper of theirs names an account yet.</p>
      ) : (
        <ul className="goal-holds">
          {first.map((a) => (
            <li key={a.accountId}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <strong>{a.shown.includes('@') ? a.shown : `Account ending ${a.shown}`}</strong>
                  <StatusPill {...STATE[a.state]} />
                </p>
                <p className="goal-hold-why">{accountStory(a)}</p>
              </div>
              {props.canSettle && settling !== a.accountId && (a.state === 'new' || a.state === 'first' || a.again) ? (
                <Button variant={a.state === 'first' ? 'quiet' : 'secondary'} size="sm" onClick={() => setSettling(a.accountId)}>
                  Is it theirs?<span className="visually-hidden"> The account {accountEnds(a.shown)}</span>
                </Button>
              ) : null}
              {settling === a.accountId ? <SettleForm {...props} account={a} onClose={() => setSettling(undefined)} onDone={done} /> : null}
            </li>
          ))}
        </ul>
      )}
      <p className="sides-meta">XO keeps the last characters and a fingerprint, not the number. It pays nobody.</p>
      {props.canSettle ? (
        adding ? (
          <AddForm {...props} onClose={() => setAdding(false)} onDone={done} />
        ) : (
          <div className="goal-acts">
            <Button variant="quiet" size="sm" onClick={() => setAdding(true)}>
              Add one you know
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}
const ORDER: readonly AccountStateView[] = ['new', 'confirmed', 'first', 'refused', 'old'];
function accountStory(a: AccountView): string {
  const seen = a.papers.length > 0 ? `${a.papers[0]!.name}, ${formatDate(a.papers[0]!.at)}` : `added on ${formatDate(a.firstSeen)}`;
  const by = a.settled !== null ? calledInWords(a.settled.by) : '';
  const settled =
    a.settled === null
      ? ''
      : a.settled.how === 'their_xo'
        ? ` Their own XO says so, seen on ${formatDate(a.settled.at)}.`
        : a.state === 'confirmed'
          ? ` Confirmed on ${formatDate(a.settled.at)} by ${by}${a.settled.how !== null ? `, ${HOW_WORDS[a.settled.how] ?? ''}` : ''}${a.settled.with !== null ? ` (${a.settled.with})` : ''}.`
          : a.state === 'refused'
            ? ` On ${formatDate(a.settled.at)} ${by} said it is not theirs.`
            : a.state === 'old'
              ? ` Not used since ${formatDate(a.settled.at)}.`
              : '';
  return `${a.again ? 'Named again on ' : a.papers.length > 0 ? 'Last named on ' : 'It was '}${seen}${a.bank !== null ? `, bank or branch ${a.bank}` : ''}.${settled}`;
}

const HOWS: readonly { value: HowView; label: string; hint?: string }[] = [
  { value: 'rang', label: 'I rang a number we already had', hint: 'Not the one on the paper that names this account.' },
  { value: 'met', label: 'I asked them in person' },
  { value: 'paid_before', label: 'We have paid this account before' },
];

function SettleForm(props: {
  workspaceId: string;
  companyId: string;
  page: CompanyPageView;
  account: AccountView;
  onClose: () => void;
  onDone: (p: CompanyPageView) => void;
}) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [how, setHow] = useState<HowView | undefined>();
  const [who, setWho] = useState('');
  const others = props.page.accounts.filter(
    (a) => a.accountId !== props.account.accountId && (a.state === 'first' || a.state === 'confirmed'),
  );
  const [keep, setKeep] = useState(false);
  const missing =
    how === undefined ? 'Say how you know.' : how !== 'paid_before' && who.trim() === '' ? 'Say who confirmed it.' : undefined;
  return (
    <form
      className="due-form"
      aria-label={`Is the account ${accountEnds(props.account.shown)} theirs?`}
      onSubmit={(e) => e.preventDefault()}
    >
      <p className="goal-words">
        An answer to the message that brought the paper does not count: whoever sent it can answer it too. Ask them another way.
      </p>
      <RadioGroup legend="How do you know it is theirs?" value={how} onChange={setHow} options={HOWS} />
      {how === 'rang' || how === 'met' ? (
        <Field label="Who confirmed it?">
          <TextField value={who} maxLength={120} onChange={(e) => setWho(e.target.value)} />
        </Field>
      ) : null}
      {others.length > 0 ? (
        <Checkbox
          label={`They are still paid at the one ${others.map((o) => accountEnds(o.shown)).join(' and ')} too`}
          checked={keep}
          onChange={setKeep}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button
          variant="primary"
          loading={busy}
          disabledReason={missing}
          onClick={() =>
            act(
              () =>
                client.settleAccount(props.workspaceId, props.companyId, props.account.accountId, {
                  say: 'theirs',
                  how: how!,
                  ...(who.trim() !== '' ? { with: who.trim() } : {}),
                  keepOthers: keep || others.length === 0,
                }),
              props.onDone,
            )
          }
        >
          It is theirs
        </Button>
        <Button
          variant="secondary"
          loading={busy}
          onClick={() =>
            act(
              () => client.settleAccount(props.workspaceId, props.companyId, props.account.accountId, { say: 'not_theirs' }),
              props.onDone,
            )
          }
        >
          It is not theirs
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Not yet
        </Button>
      </div>
    </form>
  );
}

function AddForm(props: { workspaceId: string; companyId: string; onClose: () => void; onDone: (p: CompanyPageView) => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [number, setNumber] = useState('');
  const [how, setHow] = useState<HowView | undefined>();
  const [who, setWho] = useState('');
  const missing =
    number.trim() === ''
      ? 'Enter the account.'
      : how === undefined
        ? 'Say how you know.'
        : how !== 'paid_before' && who.trim() === ''
          ? 'Say who confirmed it.'
          : undefined;
  return (
    <form
      className="due-form"
      aria-label="Add an account you know"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined) return;
        act(
          () =>
            client.addAccount(props.workspaceId, props.companyId, {
              number: number.trim(),
              how: how!,
              ...(who.trim() !== '' ? { with: who.trim() } : {}),
            }),
          props.onDone,
        );
      }}
    >
      <Field label="The account" hint="A number, an IBAN or a payment address. XO reads it once and keeps the last four characters.">
        <TextField value={number} maxLength={80} autoComplete="off" onChange={(e) => setNumber(e.target.value)} />
      </Field>
      <RadioGroup legend="How do you know it is theirs?" value={how} onChange={setHow} options={HOWS} />
      {how === 'rang' || how === 'met' ? (
        <Field label="Who confirmed it?">
          <TextField value={who} maxLength={120} onChange={(e) => setWho(e.target.value)} />
        </Field>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          Add it
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
