import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { OwnWordState, OwnWordsView, OwnWordView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Button, Disclosure, Field, StatusPill, TextField, type Status } from './kit';
import { loadedValue, useLoad, ProblemNotice } from './primitives';
import { useSession } from './session';

const STATE: Readonly<Record<OwnWordState, { label: string; status: Status }>> = {
  late: { label: 'Late', status: 'failed' },
  soon: { label: 'Soon', status: 'attention' },
  ahead: { label: 'Ahead', status: 'waiting' },
  kept: { label: 'Kept', status: 'done' },
  kept_late: { label: 'Done late', status: 'attention' },
  dropped: { label: 'Not needed', status: 'left-out' },
};
const when = (w: OwnWordView) =>
  w.days === 0
    ? 'today'
    : w.days > 0
      ? `in ${w.days === 1 ? '1 day' : `${formatNumber(w.days)} days`}`
      : `${w.days === -1 ? '1 day' : `${formatNumber(-w.days)} days`} ago`;

/**
 * ADR 0119 — what this business said it would do for another company, by which day, and whether it did. The day first given is the one
 * that counts: the other company was told that one.
 */
export function OwnWords(props: { workspaceId: string; canRecord: boolean }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const got = useLoad(() => client.ownWords(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<OwnWordsView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [adding, setAdding] = useState(false);
  const [company, setCompany] = useState('');
  const [what, setWhat] = useState('');
  const [by, setBy] = useState('');
  const act = (fn: () => Promise<Result<OwnWordsView>>, then: () => void = () => undefined) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      setNow(r.value);
      then();
    });
  const v = now ?? loadedValue(got.state);
  // beside what others promised: when it cannot be read, the page works without it
  if (v === undefined) return null;
  const open = v.words.filter((w) => w.state === 'late' || w.state === 'soon' || w.state === 'ahead');
  const settled = v.words.filter((w) => !open.includes(w));
  const missing = company.trim() === '' || what.trim() === '' || by === '';
  return (
    <section className="goal" aria-label="What you said you would do">
      <div className="goal-top">
        <h2 className="goal-title follow-name">What you said you would do</h2>
        {v.record.times > 0 ? (
          <p className="goal-from">
            {formatNumber(v.record.kept)} of {formatNumber(v.record.times)} kept by the day first given
          </p>
        ) : null}
      </div>
      {open.length === 0 ? (
        <p className="goal-words">Nothing is open. Write it down when you tell a company you will do something, and XO reminds you.</p>
      ) : (
        <ul className="goal-holds">
          {open.map((w) => (
            <One
              key={w.wordId}
              of={w}
              canRecord={props.canRecord}
              busy={busy}
              onSettle={(s) => act(() => client.settleOwnWord(props.workspaceId, w.wordId, s))}
            />
          ))}
        </ul>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {adding ? (
        <form
          className="due-form"
          aria-label="Write down what you said"
          onSubmit={(e) => {
            e.preventDefault();
            if (missing) return;
            act(
              () => client.sayOwnWord(props.workspaceId, { company: company.trim(), what: what.trim(), by }),
              () => {
                setAdding(false);
                setCompany('');
                setWhat('');
                setBy('');
              },
            );
          }}
        >
          <div className="goal-set-row">
            <Field label="To which company?">
              <TextField value={company} maxLength={200} onChange={(e) => setCompany(e.target.value)} />
            </Field>
            <Field label="By which day?">
              <TextField type="date" min={new Date().toISOString().slice(0, 10)} value={by} onChange={(e) => setBy(e.target.value)} />
            </Field>
          </div>
          <Field label="What did you say you would do?" hint="In the words you gave them. They can see it if you let them ask.">
            <TextField value={what} maxLength={300} onChange={(e) => setWhat(e.target.value)} />
          </Field>
          <div className="goal-acts">
            <Button type="submit" variant="primary" loading={busy} disabledReason={missing ? 'Fill in all three.' : undefined}>
              Write it down
            </Button>
            <Button variant="quiet" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : props.canRecord ? (
        <div className="goal-acts">
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            Write down what you said
          </Button>
        </div>
      ) : null}
      {settled.length > 0 ? (
        <Disclosure summary={settled.length === 1 ? '1 settled' : `${formatNumber(settled.length)} settled`}>
          <ul className="goal-holds">
            {settled.map((w) => (
              <li key={w.wordId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{w.what}</strong>
                    <StatusPill {...STATE[w.state]} />
                  </p>
                  <p className="goal-hold-why">
                    {w.company}, for {formatDate(w.first ?? w.by)}
                    {w.doneAt !== null ? `, done on ${formatDate(w.doneAt)}` : ''}
                    {w.dropped !== null ? `. ${w.dropped}` : ''}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </section>
  );
}

function One(props: {
  of: OwnWordView;
  canRecord: boolean;
  busy: boolean;
  onSettle: (s: { say: 'done' | 'keep' } | { say: 'move'; to: string; why: string } | { say: 'drop'; why: string }) => void;
}) {
  const w = props.of;
  const [doing, setDoing] = useState<'move' | 'drop' | undefined>();
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const missing = why.trim() === '' || (doing === 'move' && to === '');
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{w.what}</strong>
          <StatusPill {...STATE[w.state]} />
        </p>
        <p className="goal-hold-why">
          {w.company}, by {formatDate(w.by)}, {when(w)}
          {w.first !== null ? `. First said for ${formatDate(w.first)}` : ''}
          {!w.keptBy.me ? `. Kept by ${calledInWords(w.keptBy)}` : ''}.
        </p>
        {doing !== undefined ? (
          <form
            className="due-form"
            aria-label={doing === 'move' ? `Another day for: ${w.what}` : `Not needed: ${w.what}`}
            onSubmit={(e) => {
              e.preventDefault();
              if (missing) return;
              props.onSettle(doing === 'move' ? { say: 'move', to, why: why.trim() } : { say: 'drop', why: why.trim() });
              setDoing(undefined);
            }}
          >
            {doing === 'move' ? (
              <Field label="The new day" hint="Tell them too: XO writes to nobody.">
                <TextField type="date" min={new Date().toISOString().slice(0, 10)} value={to} onChange={(e) => setTo(e.target.value)} />
              </Field>
            ) : null}
            <Field label="Why?">
              <TextField value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
            </Field>
            <div className="goal-acts">
              <Button type="submit" variant="primary" loading={props.busy} disabledReason={missing ? 'Say why.' : undefined}>
                Save
              </Button>
              <Button variant="quiet" onClick={() => setDoing(undefined)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </div>
      {props.canRecord && doing === undefined ? (
        <div className="goal-acts">
          <Button variant="secondary" size="sm" loading={props.busy} onClick={() => props.onSettle({ say: 'done' })}>
            It is done
          </Button>
          <Button variant="quiet" size="sm" onClick={() => setDoing('move')}>
            Another day
          </Button>
          <Button variant="quiet" size="sm" onClick={() => setDoing('drop')}>
            Not needed
          </Button>
        </div>
      ) : null}
    </li>
  );
}
