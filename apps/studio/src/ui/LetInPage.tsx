import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { ApiProblem } from '../platform/client';
import type { AskedToLetInView } from '../platform/wire-memory';
import { useGuardedAction } from './actions';
import { AppChrome } from './AppChrome';
import { whatItCan } from './AssistantPanel';
import { Banner, Button, RadioGroup } from './kit';
import { ProblemNotice, Spinner } from './primitives';
import { useSession } from './session';

/**
 * ADR 0123 — where an assistant sends its person: `/let-in#<request>`. They sign in to XO if they have to, see who asks and for what, and
 * say yes or no; the browser then goes back to the assistant.
 *
 * Signing in may leave this page and come back elsewhere (a provider, a link in an email), so the request is kept in this browser until
 * it is answered or its twenty minutes are over. It is no secret: it says what the assistant asked for, sealed by XO.
 */
export const LET_IN_PATH = '/let-in';
const KEY = 'xo.let-in';
const KEPT_MS = 20 * 60_000;

const kept = {
  put(request: string): void {
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ request, at: Date.now() }));
    } catch {
      // a browser that stores nothing: signing in on this page still works
    }
  },
  get(): string | undefined {
    try {
      const v = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as { request?: unknown; at?: unknown } | null;
      return typeof v?.request === 'string' && typeof v.at === 'number' && Date.now() - v.at < KEPT_MS ? v.request : undefined;
    } catch {
      return undefined;
    }
  },
  drop(): void {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      // nothing was stored
    }
  },
};
/** Called before the sign-in page is drawn: takes the request out of the address, so it is not left in the bar or the history. */
export function keepLetInRequest(loc: Pick<Location, 'pathname' | 'hash'> = window.location): void {
  if (loc.pathname !== LET_IN_PATH || loc.hash.length < 2) return;
  kept.put(loc.hash.slice(1));
  window.history.replaceState(null, '', LET_IN_PATH);
}

/** Whether an assistant waits for an answer, for the page where its person signs in. */
export const letInWaits = (): boolean => typeof window !== 'undefined' && kept.get() !== undefined;

/** Shows the question while an assistant waits for an answer, and the rest of the app otherwise. */
export function LetInGate(props: { account: ReactNode; children: ReactNode; go?: (url: string) => void }) {
  const [request, setRequest] = useState(() => kept.get());
  const leave = useCallback(() => {
    kept.drop();
    setRequest(undefined);
    if (window.location.pathname === LET_IN_PATH) {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }
  }, []);
  if (request === undefined && window.location.pathname !== LET_IN_PATH) return <>{props.children}</>;
  return (
    <AppChrome account={props.account}>
      <main className="page narrow">
        {request === undefined ? (
          <Over onLeave={leave} />
        ) : (
          <LetIn request={request} onLeave={leave} go={props.go ?? ((url) => window.location.assign(url))} />
        )}
      </main>
    </AppChrome>
  );
}

function Over(props: { onLeave: () => void }) {
  return (
    <div className="goals">
      <h1>Nothing to answer</h1>
      <p className="goal-words">The request is over, or this browser did not keep it. Go back to your assistant and connect XO again.</p>
      <div className="goal-acts">
        <Button variant="primary" onClick={props.onLeave}>
          Open XO
        </Button>
      </div>
    </div>
  );
}

function LetIn(props: { request: string; onLeave: () => void; go: (url: string) => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [asked, setAsked] = useState<AskedToLetInView | undefined>();
  const [chosen, setChosen] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [over, setOver] = useState(false);
  useEffect(() => {
    let on = true;
    void client.askedToLetIn(props.request).then((r) => {
      if (!on) return;
      if (!r.ok) return r.problem.status === 412 ? setOver(true) : setProblem(r.problem);
      setAsked(r.value);
      setChosen(
        (r.value.workspaces.find((w) => w.letsIn) ?? r.value.workspaces.find((w) => w.manages) ?? r.value.workspaces[0])?.workspaceId,
      );
    });
    return () => {
      on = false;
    };
  }, [client, props.request]);
  if (over) return <Over onLeave={props.onLeave} />;
  if (asked === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Looking at who asks" />;
  const who = asked.known ?? asked.app;
  const ws = asked.workspaces.find((w) => w.workspaceId === chosen);
  const go = (url: string) => {
    kept.drop();
    props.go(url);
  };
  const yes = () =>
    void run(async () => {
      if (ws === undefined) return;
      setProblem(undefined);
      if (!ws.on) {
        const s = await client.setInside(ws.workspaceId, { on: true });
        if (!s.ok) return setProblem(s.problem);
      }
      const r = await client.letAssistantIn(ws.workspaceId, props.request);
      if (!r.ok) return setProblem(r.problem);
      go(r.value.to);
    });
  // a known maker's assistant may be let in by who manages the workspace, switching it on with the same yes
  const canSwitchOn = ws !== undefined && !ws.on && ws.manages && (asked.known !== null || asked.own);
  const mayYes = ws !== undefined && (ws.letsIn || canSwitchOn);
  return (
    <div className="goals">
      <h1>{who} wants to use XO as you</h1>
      {asked.known === null ? (
        <Banner tone="attention" title={asked.own ? 'A program on this computer asks' : `It answers to ${asked.host}`}>
          {asked.own
            ? `It calls itself “${asked.app}”. Say yes only if you just connected XO from a program you started.`
            : `It calls itself “${asked.app}”, which anybody can. Say yes only if you know ${asked.host}.`}
        </Banner>
      ) : null}
      {asked.workspaces.length === 0 ? (
        <p className="goal-words">You are in no workspace yet, so there is nothing to let it into.</p>
      ) : asked.workspaces.length > 1 ? (
        <RadioGroup
          legend="In which workspace?"
          value={chosen}
          onChange={setChosen}
          options={asked.workspaces.map((w) => ({ value: w.workspaceId, label: w.name }))}
        />
      ) : null}
      {ws !== undefined && mayYes ? (
        <section className="goal" aria-label="What it can do">
          <h2 className="goal-title follow-name">In {ws.name} it can</h2>
          <ul className="due-plain">
            {whatItCan(ws.can).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="goal-words">
            It cannot approve anything. What it looks up goes to {asked.known ?? 'its maker'}. You can end it at any time under Settings,
            Your assistant.
          </p>
        </section>
      ) : null}
      {ws !== undefined && !mayYes ? (
        <p className="goal-words">
          {!ws.on
            ? `Using XO from an assistant is switched off in ${ws.name}. ${ws.manages ? 'Switch it on under Settings, Your assistant, then connect again.' : 'Ask whoever manages it to switch it on.'}`
            : `${ws.name} does not let ${asked.host} in. ${ws.manages ? 'If you know it, add it under Settings, Your assistant, then connect again.' : 'Ask whoever manages it.'}`}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        {mayYes ? (
          <Button variant="primary" loading={busy} onClick={yes}>
            {canSwitchOn ? `Switch it on and let ${who} in` : `Let ${who} in`}
          </Button>
        ) : null}
        <Button variant="secondary" onClick={() => go(asked.no)}>
          No
        </Button>
      </div>
    </div>
  );
}
