import { useState } from 'react';
import { formatDate } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import { useGuardedAction } from './actions';
import { Button, Field, TextField } from './kit';
import { loadedValue, ProblemNotice, useLoad } from './primitives';
import { useSession } from './session';

/** Where this business itself is paid, said once from its own XO: every company with a connection is told, and nobody else. */
export function OwnAccounts(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const got = useLoad(() => client.ownAccounts(props.workspaceId), [client, props.workspaceId]);
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = (fn: () => Promise<Result<unknown>>, then: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      then();
    });
  const [number, setNumber] = useState('');
  const v = loadedValue(got.state);
  // a help beside the requests: when it cannot be read, the page works without it
  if (v === undefined || (v.accounts.length === 0 && !props.canManage)) return null;
  return (
    <section className="goal goal-set" aria-label="Where you are paid">
      <h2 className="goal-title follow-name">Where you are paid</h2>
      <p className="goal-words">
        Say it here once.{' '}
        {v.told.length === 0
          ? 'A company you keep a connection with will see it in its own XO, which stops at a paper in your name that gives another account.'
          : `${v.told.join(', ')} ${v.told.length === 1 ? 'sees' : 'see'} it in their own XO, which stops at a paper in your name that gives another account.`}
      </p>
      {v.accounts.length > 0 ? (
        <ul className="goal-holds">
          {v.accounts.map((a) => (
            <li key={a.digest}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <strong>{a.shown.includes('@') ? a.shown : `Account ending ${a.shown}`}</strong>
                </p>
                <p className="goal-hold-why">Said on {formatDate(a.at)}.</p>
              </div>
              {props.canManage ? (
                <Button
                  variant="quiet"
                  size="sm"
                  loading={busy}
                  onClick={() => act(() => client.dropOwnAccount(props.workspaceId, a.digest), got.reload)}
                >
                  We are not paid there any more
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {props.canManage ? (
        <form
          className="goal-hand"
          onSubmit={(e) => {
            e.preventDefault();
            if (number.trim() !== '')
              act(
                () => client.stateOwnAccount(props.workspaceId, number.trim()),
                () => {
                  setNumber('');
                  got.reload();
                },
              );
          }}
        >
          <Field label="Your account" hint="XO reads it once and keeps the last four characters.">
            <TextField value={number} maxLength={80} autoComplete="off" onChange={(e) => setNumber(e.target.value)} />
          </Field>
          <Button type="submit" variant="secondary" loading={busy} disabledReason={number.trim() === '' ? 'Enter the account.' : undefined}>
            Say it
          </Button>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
