import { useState } from 'react';
import { downloadText } from '../domain/download';
import { datesInWords, formatDate, formatMoney, formatMonth, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { FeeView, ResultLineView, ResultMonthView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, EmptyState, Field, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0111 — what XO can show it brought in, a month at a time. The business accepts or strikes out every line; only what it accepts
 * is a result. What came in and does not count is shown under it, with why.
 */
const monthName = (m: string) => formatMonth(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
const STATE = {
  open: { label: 'Still running', status: 'running' },
  to_accept: { label: 'For you to accept', status: 'waiting' },
  closed: { label: 'Closed', status: 'done' },
} as const;
const KIND: Readonly<Record<ResultLineView['kind'], string>> = {
  found: 'Found and paid',
  caused: 'Shown by a fair test',
  given_back: 'Given back',
};

export function ResultsScreen(props: { workspaceId: string; canAccept: boolean; canClose: boolean; onAgreed: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.results(props.workspaceId), [client, props.workspaceId]);
  const v = loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Working out what came in" rows={4} />
    );
  const shown = v.months.filter((m) => m.lines.length > 0 || m.notCounted.length > 0);
  const none = v.months.every((m) => m.lines.length === 0);
  return (
    <div className="goals">
      <p className="goals-lede">
        What XO can show it brought in. You accept or strike out each line, and only what you accept is a result. Money that would have come
        anyway is not counted.
      </p>
      {v.fee !== null ? (
        <p className="goal-words">
          Your plan charges {formatNumber(v.fee.sharePercent)}% of what you accept, and never more than{' '}
          {formatMoney(v.fee.capAMonth, v.fee.currency)} a month.
        </p>
      ) : null}
      {v.waiting.map((w) => (
        <section key={w.currency} className="goal" aria-label="Asked for and still to come">
          <p className="goal-now">{formatMoney(w.amount, w.currency)}</p>
          <p className="goal-words">
            has been found and asked for on {w.lines === 1 ? '1 line' : `${formatNumber(w.lines)} lines`}, and has not come yet.
          </p>
        </section>
      ))}
      {none ? (
        <EmptyState title="Nothing can be shown yet" action={<Button onClick={props.onAgreed}>Record what was agreed</Button>}>
          Two things count: money short of an agreed rate that comes in after you ask for it, and what a fair test under Following up shows.
        </EmptyState>
      ) : null}
      {shown.map((m) => (
        <Month key={m.month} {...props} month={m} fee={v.fee} onChanged={got.reload} />
      ))}
    </div>
  );
}

function Month(props: {
  workspaceId: string;
  canAccept: boolean;
  canClose: boolean;
  month: ResultMonthView;
  fee: FeeView | null;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [striking, setStriking] = useState<string | undefined>();
  const [why, setWhy] = useState('');
  const m = props.month;
  const id = `month-${m.month}`;
  const undecided = m.lines.filter((l) => l.said === null).length;
  const act = (fn: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly problem: ApiProblem }>, after?: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      after?.();
      props.onChanged();
    });
  return (
    <article className="goal" aria-labelledby={id}>
      <div className="goal-top">
        <h2 id={id} className="goal-title">
          {monthName(m.month)}
        </h2>
        <StatusPill {...STATE[m.state]} />
      </div>
      {m.totals.map((t) => (
        <div key={t.currency}>
          <p className="goal-now">{formatMoney(undecided === m.lines.length ? t.shown : t.accepted, t.currency)}</p>
          <p className="goal-words">
            {undecided === m.lines.length
              ? 'shown, and nobody has accepted it yet'
              : `accepted${t.undecided !== 0 ? `; ${formatMoney(t.undecided, t.currency)} still to decide` : ''}`}
          </p>
        </div>
      ))}
      {m.lines.length > 0 ? (
        <ul className="goal-holds">
          {m.lines.map((l) => (
            <li key={l.id}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <strong>{l.label}</strong>
                  <span className="goals-num">{formatMoney(l.amount, l.currency)}</span>
                </p>
                <p className="goal-hold-why">
                  {KIND[l.kind]}: {datesInWords(l.how)}
                </p>
                {l.said?.say === 'struck_out' ? <p className="goal-hold-why">Struck out: {l.said.why}</p> : null}
              </div>
              {m.state !== 'closed' && props.canAccept ? (
                striking === l.id ? (
                  <form
                    className="goal-hand"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (why.trim() !== '')
                        act(
                          () => client.sayResult(props.workspaceId, m.month, { lineId: l.id, say: 'struck_out', why: why.trim() }),
                          () => {
                            setStriking(undefined);
                            setWhy('');
                          },
                        );
                    }}
                  >
                    <Field label="Why does it not count?">
                      <TextField value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
                    </Field>
                    <Button type="submit" variant="secondary" loading={busy} disabledReason={why.trim() === '' ? 'Say why.' : undefined}>
                      Strike it out
                    </Button>
                    <Button variant="quiet" onClick={() => setStriking(undefined)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <div className="goal-acts">
                    {l.said?.say === 'accepted' ? (
                      <StatusPill status="done" label="Accepted" />
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={busy}
                        onClick={() => act(() => client.sayResult(props.workspaceId, m.month, { lineId: l.id, say: 'accepted' }))}
                      >
                        Accept
                      </Button>
                    )}
                    {l.said?.say !== 'struck_out' ? (
                      <Button variant="quiet" size="sm" onClick={() => setStriking(l.id)}>
                        Strike out
                      </Button>
                    ) : null}
                  </div>
                )
              ) : l.said !== null ? (
                <StatusPill
                  status={l.said.say === 'accepted' ? 'done' : 'draft'}
                  label={l.said.say === 'accepted' ? 'Accepted' : 'Struck out'}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="goal-words">Nothing XO can show this month.</p>
      )}
      {m.notCounted.map((n) => (
        <div key={`${n.label}-${n.currency}`} className="result-not">
          <p>
            <strong>Not counted: {formatMoney(n.amount, n.currency)}</strong> {n.label.charAt(0).toLowerCase() + n.label.slice(1)}.
          </p>
          <p className="sides-meta">{n.why}</p>
        </div>
      ))}
      {m.fee !== null && props.fee !== null && m.lines.length > 0 ? (
        <p className="goal-words">
          {m.state === 'closed' ? 'What you accepted comes to' : 'As it stands, your plan comes to'}{' '}
          <strong className="goals-num">{formatMoney(m.fee.amount, props.fee.currency)}</strong>
          {m.fee.capped ? ', the most it can be in a month' : ''}.
        </p>
      ) : null}
      {m.closedAt !== null ? (
        <p className="goal-from">
          Closed on {formatDate(m.closedAt)}. It cannot be changed; anything that goes back is taken off the next month.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        {m.state === 'to_accept' && undecided > 1 && props.canAccept ? (
          <Button
            variant="primary"
            loading={busy}
            onClick={() => act(() => client.sayResult(props.workspaceId, m.month, { say: 'accepted' }))}
          >
            Accept all {formatNumber(undecided)}
          </Button>
        ) : null}
        {m.state === 'to_accept' && undecided === 0 && m.lines.length > 0 && props.canClose ? (
          <Button variant="primary" loading={busy} onClick={() => act(() => client.closeResults(props.workspaceId, m.month))}>
            Close {monthName(m.month)}
          </Button>
        ) : null}
        {m.state === 'closed' ? (
          <Button
            variant="secondary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                setProblem(undefined);
                const r = await client.resultsFile(props.workspaceId, m.month);
                if (!r.ok) return setProblem(r.problem);
                downloadText(`results ${m.month}.json`, JSON.stringify(r.value, null, 1), 'application/json');
              })
            }
          >
            Save the sealed statement
          </Button>
        ) : null}
      </div>
    </article>
  );
}
