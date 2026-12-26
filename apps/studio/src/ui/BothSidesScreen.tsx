import { useState } from 'react';
import { downloadText } from '../domain/download';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { AnswerView, AskedStatus, AskedView, ConnectionState, NewLinkView, SaysView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { CompanyNote } from './CompanyNote';
import { OwnAccounts } from './OwnAccounts';
import { Button, Checkbox, EmptyState, Field, Select, StatusPill, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0101 — both sides of the same lines: asking another company to confirm what your records show, reading its answers line by
 * line, and answering when another company asks you.
 */
const SAYS_WORDS: Readonly<Record<SaysView, string>> = {
  agree: 'Agrees',
  different: 'Has another amount',
  paid: 'Says it is paid',
  dispute: 'Does not accept it',
  no_record: 'Has no record of it',
};
const MY_WORDS: Readonly<Record<SaysView, string>> = {
  agree: 'We agree',
  different: 'We have a different amount',
  paid: 'Already paid',
  dispute: 'We do not accept it',
  no_record: 'We have no record of it',
};
const STATUS: Readonly<Record<AskedStatus, { label: string; status: 'running' | 'waiting' | 'done' | 'draft' }>> = {
  waiting: { label: 'No answer yet', status: 'waiting' },
  part_answered: { label: 'Partly answered', status: 'running' },
  answered: { label: 'Answered', status: 'done' },
  ended: { label: 'Link ended', status: 'draft' },
  withdrawn: { label: 'Withdrawn', status: 'draft' },
};

export interface BothSidesStart {
  readonly requestId?: string;
  readonly ask?: { readonly ledgerId: string; readonly party: string };
}

export function BothSidesScreen(props: {
  workspaceId: string;
  canAsk: boolean;
  canDecide: boolean;
  canManage: boolean;
  myName: string;
  start?: BothSidesStart;
}) {
  const { client } = useSession();
  const all = useLoad(() => client.bothSides(props.workspaceId), [client, props.workspaceId]);
  const [asking, setAsking] = useState(props.start?.ask !== undefined);
  const [open, setOpen] = useState<{ id: string; mine: boolean } | undefined>(
    props.start?.requestId !== undefined ? { id: props.start.requestId, mine: true } : undefined,
  );
  const v = loadedValue(all.state);
  if (v === undefined)
    return all.state.phase === 'error' ? (
      <ProblemNotice problem={all.state.problem} onRetry={all.reload} />
    ) : (
      <Skeleton label="Loading requests" rows={4} />
    );
  const mine = open?.mine === true ? v.asked.find((a) => a.requestId === open.id) : undefined;
  if (mine !== undefined) return <OneAsked {...props} asked={mine} onBack={() => setOpen(undefined)} onChanged={all.reload} />;
  if (open !== undefined && !open.mine)
    return <OneReceived {...props} requestId={open.id} onBack={() => setOpen(undefined)} onSent={all.reload} />;
  const nothing = v.asked.length === 0 && v.received.length === 0;
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Send another company the lines your records show. It answers line by line through a private link, with no account.
        </p>
        {props.canAsk && !asking && !nothing ? (
          <Button variant="primary" onClick={() => setAsking(true)}>
            Ask a company
          </Button>
        ) : null}
      </div>
      {asking ? (
        <AskForm
          workspaceId={props.workspaceId}
          canSend={props.canDecide}
          {...(props.start?.ask !== undefined ? { start: props.start.ask } : {})}
          onClose={() => setAsking(false)}
          onAsked={all.reload}
        />
      ) : null}
      {nothing && !asking ? (
        <EmptyState
          title="No company has been asked yet"
          action={
            props.canAsk ? (
              <Button variant="primary" onClick={() => setAsking(true)}>
                Ask a company
              </Button>
            ) : undefined
          }
        >
          Their answers change nothing in your records until you take them in.
        </EmptyState>
      ) : null}
      {v.connections.some((c) => c.state === 'to_decide') ? (
        <section aria-label="Connections to decide">
          {v.connections
            .filter((c) => c.state === 'to_decide')
            .map((c) => (
              <ConnectionRow key={c.connectionId} {...props} id={c.connectionId} state={c.state} name={c.peerName} onChanged={all.reload} />
            ))}
        </section>
      ) : null}
      {v.asked.length > 0 ? (
        <section aria-labelledby="asked-h">
          <h2 id="asked-h" className="goals-sub">
            Asked by you
          </h2>
          <ul className="sides-list">
            {v.asked.map((a) => (
              <li key={a.requestId}>
                <button type="button" className="sides-row" onClick={() => setOpen({ id: a.requestId, mine: true })}>
                  <span className="sides-who">{a.to}</span>
                  <span className="goals-num">
                    {formatMoney(
                      a.lines.reduce((n, l) => n + (l.amount ?? 0), 0),
                      a.currency,
                    )}
                  </span>
                  <span className="sides-meta">
                    {a.answered} of {a.lines.length} answered, asked {formatDate(a.askedAt)}
                  </span>
                  <span className="sides-state">
                    {a.toTake > 0 ? <StatusPill status="waiting" label={`${a.toTake} to take in`} /> : <StatusPill {...STATUS[a.status]} />}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section aria-labelledby="received-h">
        <h2 id="received-h" className="goals-sub">
          Asked of you
        </h2>
        {v.received.length > 0 ? (
          <ul className="sides-list">
            {v.received.map((r) => (
              <li key={r.requestId}>
                <button type="button" className="sides-row" onClick={() => setOpen({ id: r.requestId, mine: false })}>
                  <span className="sides-who">{r.from}</span>
                  <span className="goals-num">{formatMoney(r.total, r.currency)}</span>
                  <span className="sides-meta">
                    {r.answered} of {r.of} answered
                  </span>
                  <span className="sides-state">
                    <StatusPill
                      status={!r.open ? 'draft' : r.answered < r.of ? 'waiting' : 'done'}
                      label={!r.open ? 'Ended' : r.answered < r.of ? 'To answer' : 'Answered'}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {props.canAsk ? <OpenLink workspaceId={props.workspaceId} onOpened={(id) => (all.reload(), setOpen({ id, mine: false }))} /> : null}
      </section>
      {v.companies.length > 0 ? (
        <section aria-labelledby="companies-h">
          <h2 id="companies-h" className="goals-sub">
            How each company answers
          </h2>
          <ul className="sides-companies">
            {v.companies.map((c) => {
              const link = v.connections.find((x) => x.party.toUpperCase() === c.party.toUpperCase() && x.state !== 'to_decide');
              return (
                <li key={c.party}>
                  <span className="sides-who">{c.party}</span>
                  <span className="sides-meta">
                    {c.answered === 0
                      ? `Asked ${c.asked === 1 ? 'once' : `${c.asked} times`}, no answer yet`
                      : `Answers in ${c.usualDays === null || c.usualDays < 1 ? 'under a day' : `${formatNumber(c.usualDays)} days`}${
                          c.agreedShare !== null ? `, agrees with ${Math.round(c.agreedShare * 100)}% of lines` : ''
                        }${c.disputed > 0 ? `, ${c.disputed} not accepted` : ''}`}
                  </span>
                  {link !== undefined ? (
                    <ConnectionRow {...props} id={link.connectionId} state={link.state} name={link.peerName} onChanged={all.reload} />
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      <OwnAccounts workspaceId={props.workspaceId} canManage={props.canManage} />
    </div>
  );
}

function ConnectionRow(props: {
  workspaceId: string;
  canManage: boolean;
  id: string;
  state: ConnectionState;
  name: string;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const set = (state: 'on' | 'off') =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.setOtherSideConnection(props.workspaceId, props.id, state);
      if (!r.ok) return setProblem(r.problem);
      props.onChanged();
    });
  if (props.state === 'to_decide')
    return (
      <div className="sides-offer" role="group" aria-label={`Connection with ${props.name}`}>
        <p>
          <strong>{props.name}</strong> also uses XO and offers to keep a connection. Your next requests would go straight to them, and
          either of you can end it at any time.
        </p>
        {props.canManage ? (
          <div className="goal-acts">
            <Button variant="primary" loading={busy} onClick={() => set('on')}>
              Keep the connection
            </Button>
            <Button variant="quiet" onClick={() => set('off')}>
              Not now
            </Button>
          </div>
        ) : (
          <p className="sides-meta">A workspace admin decides this.</p>
        )}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
    );
  return (
    <span className="sides-conn">
      {props.state === 'on' ? 'Connected' : props.state === 'offered' ? 'Connection offered' : 'Not connected'}
      {props.state === 'on' && props.canManage ? (
        <Button variant="quiet" size="sm" loading={busy} onClick={() => set('off')}>
          End it
        </Button>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </span>
  );
}

function OpenLink(props: { workspaceId: string; onOpened: (id: string) => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [link, setLink] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <form
      className="sides-open"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          setProblem(undefined);
          const r = await client.openReceived(props.workspaceId, link);
          if (!r.ok) return setProblem(r.problem);
          setLink('');
          props.onOpened(r.value.requestId);
        });
      }}
    >
      <Field label="A company sent you a link?" hint="Open it here, and XO prepares the answer from your own lists.">
        <TextField required value={link} placeholder="Paste the link" onChange={(e) => setLink(e.target.value)} />
      </Field>
      <Button type="submit" variant="secondary" loading={busy}>
        Open it
      </Button>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </form>
  );
}

const TYPED = 'typed';
/** "INV-12, 4500, 2026-10-01" per line: a reference, an amount and a day (the last two may be left out). */
export function linesTyped(text: string): { lines: { reference: string; amount?: number; date?: string }[]; wrong?: string } {
  const lines: { reference: string; amount?: number; date?: string }[] = [];
  for (const raw of text.split('\n')) {
    const row = raw.trim();
    if (row === '') continue;
    const cells = row.split(/\t|,(?!\d{2,3}(?:\D|$))|;/).map((x) => x.trim());
    const [reference = '', amount = '', date = ''] = cells;
    const n = amount === '' ? undefined : Number(amount.replace(/[,\s₹$€£]/g, ''));
    if (
      reference === '' ||
      cells.length > 3 ||
      (n !== undefined && !Number.isFinite(n)) ||
      (date !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(date))
    )
      return { lines: [], wrong: row };
    lines.push({ reference, ...(n !== undefined ? { amount: n } : {}), ...(date !== '' ? { date } : {}) });
  }
  return { lines };
}

function AskForm(props: {
  workspaceId: string;
  canSend: boolean;
  start?: { ledgerId: string; party: string };
  onClose: () => void;
  onAsked: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const ledgers = useLoad(() => client.ledgerChoices(props.workspaceId), [client, props.workspaceId]);
  const choices = loadedValue(ledgers.state) ?? [];
  const [from, setFrom] = useState<string | undefined>(props.start?.ledgerId);
  const source = from ?? choices[0]?.ledgerId ?? TYPED;
  const parties = useLoad(
    () => (source === TYPED ? Promise.resolve({ ok: true as const, value: [] }) : client.openParties(props.workspaceId, source)),
    [client, props.workspaceId, source],
  );
  const open = loadedValue(parties.state) ?? [];
  const [party, setParty] = useState<string | undefined>(props.start?.party);
  const who = party ?? open[0]?.party ?? '';
  const [to, setTo] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [made, setMade] = useState<(NewLinkView & { delivered: boolean; to: string; requestId: string }) | undefined>();
  const typed = linesTyped(text);
  const ready = source === TYPED ? to.trim() !== '' && typed.lines.length > 0 : who !== '';
  if (made !== undefined)
    return made.delivered ? (
      <div className="goal" role="status">
        <p>
          <strong>It is with {made.to}.</strong> You keep a connection, so it went straight to their XO.
        </p>
        <div className="goal-acts">
          <Button variant="primary" onClick={props.onClose}>
            Done
          </Button>
        </div>
      </div>
    ) : (
      <GiveLink
        workspaceId={props.workspaceId}
        canSend={props.canSend}
        requestId={made.requestId}
        made={made}
        to={made.to}
        onClose={props.onClose}
      />
    );
  return (
    <form
      className="goal goal-set"
      aria-label="Ask a company"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        void run(async () => {
          setProblem(undefined);
          const words = message.trim() !== '' ? { message: message.trim() } : {};
          const r = await client.askOtherSide(
            props.workspaceId,
            source === TYPED ? { to: to.trim(), currency, lines: typed.lines, ...words } : { ledgerId: source, party: who, ...words },
          );
          if (!r.ok) return setProblem(r.problem);
          setMade({
            link: r.value.link,
            message: r.value.message,
            delivered: r.value.delivered,
            to: r.value.request.to,
            requestId: r.value.request.requestId,
          });
          props.onAsked();
        });
      }}
    >
      <Field label="Where the lines are">
        <Select
          value={source}
          onChange={(e) => {
            setFrom(e.target.value);
            setParty(undefined);
          }}
          options={[...choices.map((l) => ({ value: l.ledgerId, label: l.name })), { value: TYPED, label: 'I type or paste them' }]}
        />
      </Field>
      {source === TYPED ? (
        <>
          <div className="goal-set-row">
            <Field label="The company">
              <TextField value={to} maxLength={200} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Field label="Currency">
              <Select
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                options={['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'].map((c) => ({ value: c, label: c }))}
              />
            </Field>
          </div>
          <Field
            label="The lines"
            hint="One a line: reference, amount, due date. Or paste three columns from a spreadsheet."
            error={typed.wrong !== undefined ? `This line cannot be read: ${typed.wrong}` : undefined}
          >
            <TextArea
              rows={5}
              value={text}
              placeholder={'SO-1042, 12000, 2026-10-01\nSO-1043, 8500'}
              onChange={(e) => setText(e.target.value)}
            />
          </Field>
        </>
      ) : (
        <Field
          label="The company"
          hint={parties.state.phase === 'ready' && open.length === 0 ? 'Nothing is open in this ledger.' : undefined}
        >
          <Select
            value={who}
            onChange={(e) => setParty(e.target.value)}
            options={open.map((p) => ({
              value: p.party,
              label: `${p.party}: ${p.lines === 1 ? '1 line' : `${p.lines} lines`}, ${formatNumber(p.amount)}`,
            }))}
          />
        </Field>
      )}
      <Field label="A message to them" optional>
        <TextArea rows={2} maxLength={2000} value={message} onChange={(e) => setMessage(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabledReason={ready ? undefined : source === TYPED ? 'Name the company and add at least one line.' : 'Choose a company.'}
        >
          Make the request
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The link, shown once, with the email ready: copied into any mail or chat, or sent from a connected account. */
function GiveLink(props: { workspaceId: string; canSend: boolean; requestId: string; made: NewLinkView; to: string; onClose: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const accounts = useLoad(() => client.emailAccounts(props.workspaceId), [client, props.workspaceId]);
  const senders = (loadedValue(accounts.state) ?? []).filter((a) => a.state === 'active');
  const address = client.linkAddress(props.made.link);
  const body = props.made.message.body.replace('(the link)', address);
  const [copied, setCopied] = useState<'link' | 'message' | undefined>();
  const [email, setEmail] = useState('');
  const [note, setNote] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const copy = (what: 'link' | 'message') =>
    void run(async () => {
      await navigator.clipboard.writeText(what === 'link' ? address : body);
      setCopied(what);
    });
  const send = () =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.sendAsked(props.workspaceId, props.requestId, {
        credentialId: senders[0]!.credentialId,
        to: email.trim(),
        subject: props.made.message.subject,
        body,
      });
      if (!r.ok) return setProblem(r.problem);
      setNote(
        r.value.outcome === 'sent'
          ? `Sent to ${email.trim()}.`
          : r.value.outcome === 'failed'
            ? `Not sent: ${r.value.why ?? 'the mail system refused it'}.`
            : 'It may have gone: look in your Sent folder before sending it again.',
      );
    });
  return (
    <div className="goal" aria-label="The link for them">
      <h2 className="goal-title">Give {props.to} this link</h2>
      <p className="goal-from">It is shown only now. Whoever has it can answer, so send it to the person who should.</p>
      <p className="sides-link">{address}</p>
      <div className="goal-acts">
        <Button variant="primary" loading={busy} onClick={() => copy('message')}>
          {copied === 'message' ? 'Copied' : 'Copy a ready message'}
        </Button>
        <Button variant="secondary" onClick={() => copy('link')}>
          {copied === 'link' ? 'Copied' : 'Copy the link'}
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Done
        </Button>
      </div>
      {props.canSend && senders.length > 0 ? (
        <form
          className="sides-open"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <Field
            label="Or email it now"
            hint={`From ${senders[0]!.accountLabel ?? 'your connected account'}. The address must be one of your contacts.`}
          >
            <TextField type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" variant="secondary" loading={busy}>
            Send it
          </Button>
        </form>
      ) : null}
      {note !== undefined ? <p role="status">{note}</p> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

const answerWords = (a: AnswerView, currency: string): string =>
  [
    SAYS_WORDS[a.says],
    a.amount !== undefined ? formatMoney(a.amount, currency) : '',
    a.date !== undefined ? (a.says === 'agree' ? `and will pay by ${formatDate(a.date)}` : `on ${formatDate(a.date)}`) : '',
    a.reference !== undefined ? `reference ${a.reference}` : '',
    a.note !== undefined ? `“${a.note}”` : '',
  ]
    .filter((x) => x !== '')
    .join(', ');

function OneAsked(props: {
  workspaceId: string;
  canAsk: boolean;
  canDecide: boolean;
  asked: AskedView;
  onBack: () => void;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const a = props.asked;
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [link, setLink] = useState<NewLinkView | undefined>();
  const live = a.status !== 'ended' && a.status !== 'withdrawn';
  const paid = a.lines.filter((l) => l.answer?.says === 'paid');
  return (
    <div className="goals">
      <Button variant="quiet" onClick={props.onBack}>
        Back to all requests
      </Button>
      <div className="goal-top">
        <div>
          <h2 className="goal-title">{a.to}</h2>
          <p className="goal-from">
            {a.about}. Asked {formatDate(a.askedAt)}; the link {live ? `works until ${formatDate(a.expiresAt)}` : 'opens nothing now'}.
            {a.lastBy !== null ? ` Answered by ${a.lastBy}${a.theirXo !== null ? `, from the XO of ${a.theirXo}` : ''}.` : ''}
          </p>
        </div>
        <StatusPill {...STATUS[a.status]} />
      </div>
      <CompanyNote workspaceId={props.workspaceId} company={a.to} canWrite={props.canDecide} />
      {a.toTake > 0 && props.canDecide ? (
        <div className="sides-offer" role="group" aria-label="Take their answers in">
          <p>
            {a.toTake === 1 ? 'One answer is' : `${a.toTake} answers are`} new. Taking them in marks what they do not accept as disputed in
            your ledger, and keeps any day they gave as a promise. Nothing is recorded as paid until the money arrives.
          </p>
          <Button
            variant="primary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                setProblem(undefined);
                const r = await client.takeAnswers(props.workspaceId, a.requestId);
                if (!r.ok) return setProblem(r.problem);
                const { markedDisputed: d, promised: p } = r.value;
                setNote(
                  [
                    'Taken in.',
                    d > 0 ? `${d === 1 ? '1 line is' : `${d} lines are`} marked disputed.` : '',
                    p > 0 ? `${p === 1 ? '1 line is' : `${p} lines are`} promised, and not chased until then.` : '',
                  ]
                    .filter((x) => x !== '')
                    .join(' '),
                );
                props.onChanged();
              })
            }
          >
            Take their answers in
          </Button>
        </div>
      ) : null}
      {note !== undefined ? <p role="status">{note}</p> : null}
      {paid.length > 0 ? (
        <p className="goal-words">
          They say {paid.length === 1 ? '1 line is' : `${paid.length} lines are`} paid already. Look for{' '}
          {paid.length === 1 ? 'this payment' : 'these payments'} in your bank by the references below.
        </p>
      ) : null}
      <table className="sides-table">
        <caption className="visually-hidden">Each line and what {a.to} said</caption>
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col">Your record</th>
            <th scope="col">Their answer</th>
          </tr>
        </thead>
        <tbody>
          {a.lines.map((l) => (
            <tr key={l.id} data-says={l.answer?.says ?? 'waiting'}>
              <th scope="row">
                {l.reference}
                {l.date !== null ? <span className="sides-meta">due {formatDate(l.date)}</span> : null}
              </th>
              <td className="goals-num">{l.amount !== null ? formatMoney(l.amount, a.currency) : ''}</td>
              <td>{l.answer === null ? <span className="sides-meta">Not answered</span> : answerWords(l.answer, a.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {link !== undefined ? (
        <GiveLink
          workspaceId={props.workspaceId}
          canSend={props.canDecide}
          requestId={a.requestId}
          made={link}
          to={a.to}
          onClose={() => setLink(undefined)}
        />
      ) : null}
      <div className="goal-acts">
        {live && props.canAsk ? (
          <Button
            variant="secondary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                setProblem(undefined);
                const r = await client.newOtherSideLink(props.workspaceId, a.requestId);
                if (!r.ok) return setProblem(r.problem);
                setLink(r.value);
              })
            }
          >
            {a.answered === 0 ? 'Remind them with a new link' : 'Make a new link'}
          </Button>
        ) : null}
        <Button
          variant="quiet"
          onClick={() =>
            void run(async () => {
              const r = await client.bothSidesRecord(props.workspaceId, a.requestId);
              if (!r.ok) return setProblem(r.problem);
              downloadText(`record-${a.requestId}.json`, r.value, 'application/json');
            })
          }
        >
          Download the signed record
        </Button>
        {live && props.canAsk ? (
          <Button
            variant="quiet"
            onClick={() =>
              void run(async () => {
                const r = await client.withdrawAsked(props.workspaceId, a.requestId);
                if (!r.ok) return setProblem(r.problem);
                props.onChanged();
              })
            }
          >
            Withdraw it
          </Button>
        ) : null}
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function OneReceived(props: {
  workspaceId: string;
  canDecide: boolean;
  myName: string;
  requestId: string;
  onBack: () => void;
  onSent: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const one = useLoad(() => client.received(props.workspaceId, props.requestId), [client, props.workspaceId, props.requestId]);
  const [edits, setEdits] = useState<Readonly<Record<string, Partial<AnswerView>>>>({});
  const [name, setName] = useState(props.myName);
  const [keep, setKeep] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [sent, setSent] = useState(false);
  const r = loadedValue(one.state);
  if (r === undefined)
    return one.state.phase === 'error' ? (
      <ProblemNotice problem={one.state.problem} onRetry={one.reload} />
    ) : (
      <Skeleton label="Preparing your answer" rows={4} />
    );
  const answerOf = (id: string): Partial<AnswerView> =>
    edits[id] ?? r.lines.find((l) => l.id === id)?.answer ?? r.prepared.get(id)?.answer ?? {};
  const set = (id: string, patch: Partial<AnswerView>) => setEdits((e) => ({ ...e, [id]: { ...answerOf(id), ...patch } }));
  const ready = r.lines
    .map((l) => ({ line: l.id, ...answerOf(l.id) }))
    .filter((x): x is AnswerView & { line: string } => x.says !== undefined);
  const short = ready.find(
    (x) => (x.says === 'different' && x.amount === undefined) || (x.says === 'dispute' && (x.note ?? '').trim() === ''),
  );
  const left = r.lines.length - ready.length;
  return (
    <div className="goals">
      <Button variant="quiet" onClick={props.onBack}>
        Back to all requests
      </Button>
      <div>
        <h2 className="goal-title">{r.from} asks you</h2>
        <p className="goal-from">
          {r.about}.{' '}
          {r.preparedFrom !== null
            ? `XO prepared this answer from your list “${r.preparedFrom}”. Read it before it goes.`
            : r.open
              ? 'None of your lists has these lines, so answer them yourself.'
              : 'This request has ended.'}
        </p>
      </div>
      <ul className="sides-answers">
        {r.lines.map((l) => {
          const a = answerOf(l.id);
          const why = edits[l.id] === undefined && l.answer === null ? r.prepared.get(l.id)?.why : undefined;
          return (
            <li key={l.id}>
              <p className="goal-hold-what">
                <strong>{l.reference}</strong>
                <span className="goals-num">{l.amount !== null ? formatMoney(l.amount, r.currency) : ''}</span>
              </p>
              <div className="goal-set-row">
                <Field
                  label={`Your answer on ${l.reference}`}
                  hint={why !== undefined ? `${why.charAt(0).toUpperCase()}${why.slice(1)}.` : undefined}
                >
                  <Select
                    value={a.says ?? ''}
                    disabled={!r.open || !props.canDecide}
                    onChange={(e) => set(l.id, { says: e.target.value as SaysView })}
                    options={[
                      ...(a.says === undefined ? [{ value: '', label: 'Choose' }] : []),
                      ...(Object.keys(MY_WORDS) as SaysView[]).map((s) => ({ value: s, label: MY_WORDS[s] })),
                    ]}
                  />
                </Field>
                {a.says === 'agree' ? (
                  <Field label="You will pay by" optional>
                    <TextField
                      type="date"
                      value={a.date ?? ''}
                      onChange={(e) => {
                        const { date: _old, ...rest } = answerOf(l.id);
                        setEdits((x) => ({ ...x, [l.id]: e.target.value !== '' ? { ...rest, date: e.target.value } : rest }));
                      }}
                    />
                  </Field>
                ) : null}
                {a.says === 'different' ? (
                  <Field label="Your amount">
                    <TextField
                      inputMode="decimal"
                      defaultValue={a.amount ?? ''}
                      onChange={(e) => {
                        const n = Number(e.target.value.replace(/[,\s]/g, ''));
                        const { amount: _old, ...rest } = answerOf(l.id);
                        setEdits((x) => ({
                          ...x,
                          [l.id]: e.target.value.trim() !== '' && Number.isFinite(n) ? { ...rest, amount: n } : rest,
                        }));
                      }}
                    />
                  </Field>
                ) : null}
                {a.says === 'paid' ? (
                  <Field label="Payment reference" optional>
                    <TextField value={a.reference ?? ''} maxLength={120} onChange={(e) => set(l.id, { reference: e.target.value })} />
                  </Field>
                ) : null}
                {a.says === 'dispute' ? (
                  <Field label="Why not">
                    <TextField value={a.note ?? ''} maxLength={500} onChange={(e) => set(l.id, { note: e.target.value })} />
                  </Field>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {r.open && props.canDecide && !sent ? (
        <form
          className="goal goal-set"
          aria-label="Send your answer"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              setProblem(undefined);
              const done = await client.replyReceived(props.workspaceId, r.requestId, {
                by: { name: name.trim() },
                answers: ready.map(({ line, says, amount, date, reference, note }) => ({
                  line,
                  says,
                  ...(says === 'different' && amount !== undefined ? { amount } : {}),
                  ...((says === 'paid' || says === 'agree') && date !== undefined ? { date } : {}),
                  ...(says === 'paid' && reference !== undefined && reference !== '' ? { reference } : {}),
                  ...(note !== undefined && note !== '' ? { note } : {}),
                })),
                keepConnection: keep,
              });
              if (!done.ok) return setProblem(done.problem);
              setSent(true);
              props.onSent();
            });
          }}
        >
          <Field label="Your name, as they will see it">
            <TextField value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          {r.connection === null || r.connection === 'off' ? (
            <Checkbox
              checked={keep}
              onChange={setKeep}
              label={`Offer ${r.from} a connection, so their next requests come here by themselves`}
            />
          ) : null}
          <div className="goal-acts">
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabledReason={
                name.trim() === ''
                  ? 'Enter your name.'
                  : ready.length === 0
                    ? 'Answer at least one line.'
                    : short !== undefined
                      ? 'One answer still needs an amount or a reason.'
                      : undefined
              }
            >
              {left > 0 ? `Send ${ready.length} of ${r.lines.length} answers` : 'Send your answers'}
            </Button>
          </div>
        </form>
      ) : null}
      {sent ? <p role="status">Your answers are with {r.from}.</p> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
