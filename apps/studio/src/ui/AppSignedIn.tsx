import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiProblem } from '../platform/client';
import { AppChrome } from './AppChrome';
import { Button, ProblemNotice, Spinner } from './primitives';
import { useSession } from './session';

/**
 * ADR 0130 — where an app sends a person back to after they signed in to it: `/app-signed-in?state=…&code=…`. What it brought is taken
 * out of the address at once and handed to XO with the person who began; then Apps opens on that app.
 */
export const APP_SIGNED_IN_PATH = '/app-signed-in';
interface Back {
  readonly state: string;
  readonly code?: string;
  readonly iss?: string;
  readonly error?: string;
}
const KEY = 'xo.app-signed-in';
let brought: Back | undefined;
const store = (v: Back | undefined): void => {
  brought = v;
  try {
    if (v === undefined) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // a browser that stores nothing: it is still held in this page
  }
};
const read = (): Back | undefined => {
  if (brought !== undefined) return brought;
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null') as Back | null;
    return typeof v?.state === 'string' ? v : undefined;
  } catch {
    return undefined;
  }
};
/** Called before anything is drawn, so that a code is never left in the address bar or the history. */
export function keepAppSignIn(loc: Pick<Location, 'pathname' | 'search'> = window.location): void {
  if (loc.pathname !== APP_SIGNED_IN_PATH || loc.search === '') return;
  const q = new URLSearchParams(loc.search);
  const state = q.get('state');
  if (state !== null)
    store({
      state,
      ...(q.get('code') !== null ? { code: q.get('code')! } : {}),
      ...(q.get('iss') !== null ? { iss: q.get('iss')! } : {}),
      ...(q.get('error') !== null ? { error: q.get('error_description') ?? q.get('error')! } : {}),
    });
  window.history.replaceState(null, '', APP_SIGNED_IN_PATH);
}
const goTo = (path: string): void => {
  window.history.replaceState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
};

export function AppSignedInGate(props: { account: ReactNode; children: ReactNode }) {
  const [back, setBack] = useState(read);
  const { client } = useSession();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const sent = useRef(false);
  const ws = back?.state.split('.')[0] ?? '';
  const leave = (path: string) => {
    store(undefined);
    goTo(path);
    setBack(undefined);
  };
  useEffect(() => {
    if (back === undefined || back.code === undefined || sent.current) return;
    // a code works once
    sent.current = true;
    store(undefined);
    void client.plugSignedIn(ws, { state: back.state, code: back.code, ...(back.iss !== undefined ? { iss: back.iss } : {}) }).then((r) => {
      if (r.ok) leave(`/w/${encodeURIComponent(ws)}/sources/apps?app=${encodeURIComponent(r.value.plugId)}`);
      else setProblem(r.problem);
    });
    // once, on arrival
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (back === undefined) return <>{props.children}</>;
  return (
    <AppChrome account={props.account}>
      <main className="page narrow">
        {back.code === undefined || problem !== undefined ? (
          <>
            <h1>The sign-in did not finish</h1>
            {problem !== undefined ? <ProblemNotice problem={problem} /> : <p>The app said: {(back.error ?? 'nothing').slice(0, 300)}</p>}
            <Button variant="primary" onClick={() => leave(`/w/${encodeURIComponent(ws)}/sources/apps`)}>
              Back to Apps
            </Button>
          </>
        ) : (
          <Spinner label="Finishing the sign-in" />
        )}
      </main>
    </AppChrome>
  );
}
