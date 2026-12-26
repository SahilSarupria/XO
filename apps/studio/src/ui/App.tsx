import { useLocale } from '../domain/locale';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { XoClient, type ApiProblem, type FetchLike } from '../platform/client';
import { Button, Field, TextField } from './kit';
import { ProblemNotice, Spinner } from './primitives';
import { SessionProvider, useSession } from './session';
import { JoinGate } from './JoinPage';
import { AppSignedInGate, keepAppSignIn } from './AppSignedIn';
import { keepLetInRequest, letInWaits, LetInGate } from './LetInPage';
import { WorkspaceHome } from './WorkspaceHome';
import { SignInPage } from './signin/SignInPage';
import { HelpPage, helpRoute } from './HelpCentre';
import { ErrorBoundary } from './ErrorBoundary';
import { PlatformGate } from './platformInfo';
import { ErrorReporter } from '../platform/errorReport';
import { ReporterContext } from './reporter';
import { useShell } from '../shell/services';
import { decodeCredential, encodeCredential, type StoredCredential } from '../auth/envelope';
import type { AuthFailure, OidcConfig } from '../auth/oidc';
import { OidcSession, restoreFromRefreshToken, signInWithSystemBrowser } from '../auth/oidcSession';
import { XoAuthApi, XoSession, restoreXoSession, signInWithGoogle, type XoSessionTokens } from '../auth/xoSession';
import { SigninApi, type EmailLinkSent, type OAuthProvider, type ProviderSupport } from '../auth/signinApi';
import {
  XO_SESSION_CLIENT,
  XO_SESSION_ISSUER,
  finishCallback,
  finishEmailLink,
  readSignInRoute,
  signInThroughSystemBrowser,
  startInThisTab,
} from '../auth/signinFlow';
import { signInWithSigningKey } from '../auth/signingKey';
import type { AuthResult } from '../auth/oidc';

export interface AppProps {
  /** Test seam: lets tests inject a fake transport. Production uses the browser's fetch. */
  readonly fetchImpl?: FetchLike;
  readonly baseUrl?: string;
  /** Production sign-in settings (provider-neutral OIDC). Absent = development sign-in only. */
  readonly oidc?: OidcConfig;
  /** Show the development access-key sign-in. Default true. */
  readonly devSignIn?: boolean;
  readonly now?: () => number;
}

type Auth =
  | { readonly kind: 'dev-key'; readonly key: string }
  | { readonly kind: 'oidc'; readonly session: OidcSession }
  | { readonly kind: 'xo'; readonly session: XoSession };

interface Notice {
  readonly tone: 'danger' | 'info';
  readonly text: string;
}

const failureNotice = (f: AuthFailure): Notice => ({ tone: 'danger', text: f.message });

/**
 * Credentials: the dev key and OIDC access token live in memory. Only a shell that reports
 * `persistentCredentials` ever stores anything (a dev key or an OIDC *refresh* token, in the OS
 * keychain); the web shell stores nothing. The client never decides who the user is or what they
 * may do: the API derives the principal from the credential (docs/studio/AUTH_API_CONTRACT.md).
 */
export function App(props: AppProps) {
  // U10: a change of language or formats redraws every screen in it (nothing below is memoised away from this render)
  useLocale();
  const shell = useShell();
  const now = props.now ?? Date.now;
  const [auth, setAuth] = useState<Auth | null>(null);
  const [restoring, setRestoring] = useState(shell.capabilities.persistentCredentials);
  // A provider or an emailed link has just sent the browser back here: finish that before showing any form.
  const [finishing, setFinishing] = useState(() => typeof window !== 'undefined' && readSignInRoute(window.location) !== undefined);
  const [support, setSupport] = useState<ProviderSupport | undefined>();
  const [notice, setNotice] = useState<Notice | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  // M6: `/help` is a page for anyone, signed in or not
  const [help, setHelp] = useState(() => (typeof window !== 'undefined' ? helpRoute(window.location.pathname) : undefined));
  useEffect(() => {
    const onPop = () => setHelp(helpRoute(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // ADR 0123: an assistant sent the person here; what it asked for is kept while they sign in
  useState(() => (typeof window !== 'undefined' ? keepLetInRequest() : undefined));
  // ADR 0130: an app sent the person back with a code; it is taken out of the address before anything is drawn
  useState(() => (typeof window !== 'undefined' ? keepAppSignIn() : undefined));
  const oidcCfg = props.oidc;
  const fetchFn = useMemo<FetchLike>(() => props.fetchImpl ?? ((i, init) => globalThis.fetch(i, init)), [props.fetchImpl]);

  const persist = useCallback(
    (c: StoredCredential) => {
      if (!shell.capabilities.persistentCredentials) return;
      shell.credentials.save(encodeCredential(c)).catch(() => {
        setNotice({ tone: 'info', text: 'Secure storage is unavailable on this device, so you will need to sign in again next time.' });
      });
    },
    [shell],
  );
  const forget = useCallback(async () => {
    try {
      await shell.credentials.clear();
    } catch {
      setNotice({ tone: 'info', text: 'Secure storage is unavailable; a saved sign-in could not be removed.' });
    }
  }, [shell]);

  const startedRef = useRef(false);
  // Restore from the credential store (desktop only). Verified with real calls; a credential is
  // discarded only when the server/provider PERMANENTLY rejected it, never on a transient failure.
  useEffect(() => {
    if (!shell.capabilities.persistentCredentials || startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      try {
        let raw: string | null;
        try {
          raw = await shell.credentials.load();
        } catch {
          setNotice({ tone: 'info', text: 'Secure storage is unavailable on this device, so a saved sign-in could not be used.' });
          return;
        }
        if (raw === null) return;
        const stored = decodeCredential(raw);
        if (stored === null) {
          await forget();
          return;
        }
        if (stored.kind === 'dev-key') {
          if (props.devSignIn === false) {
            await forget();
            return;
          }
          const r = await new XoClient({
            apiKey: stored.key,
            fetch: fetchFn,
            ...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {}),
          }).listWorkspaces();
          if (r.ok) setAuth({ kind: 'dev-key', key: stored.key });
          else {
            setProblem(r.problem);
            if (r.problem.kind !== 'network') await forget();
          }
          return;
        }
        if (stored.kind === 'xo-session') {
          // An XO session made by the unified sign-in (email link, GitHub, Google, single sign-on, signing key) carries the fixed
          // constants below; an older Google session is only valid for the Google settings it came from. Any other credential is discarded.
          const unified = stored.issuer === XO_SESSION_ISSUER && stored.clientId === XO_SESSION_CLIENT;
          if (
            !unified &&
            (oidcCfg === undefined ||
              oidcCfg.provider !== 'google' ||
              stored.issuer !== oidcCfg.issuer ||
              stored.clientId !== oidcCfg.clientId)
          ) {
            await forget();
            setNotice({ tone: 'info', text: 'Sign-in settings have changed, so you need to sign in again.' });
            return;
          }
          const xo = await restoreXoSession(
            {
              api: new XoAuthApi(props.baseUrl, fetchFn),
              now,
              onRefreshCredential: (t) => persist({ ...stored, refreshCredential: t }),
              onEnded: () => endSession(),
            },
            stored.refreshCredential,
          );
          if (xo.ok) setAuth({ kind: 'xo', session: xo.value });
          else if (xo.failure.kind === 'invalid_grant') {
            await forget();
            setNotice({ tone: 'danger', text: 'Your saved sign-in is no longer valid. Please sign in again.' });
          } else setNotice(failureNotice(xo.failure)); // transient: credential kept
          return;
        }
        // oidc-refresh
        if (
          oidcCfg === undefined ||
          oidcCfg.provider === 'google' ||
          stored.issuer !== oidcCfg.issuer ||
          stored.clientId !== oidcCfg.clientId
        ) {
          await forget();
          setNotice({ tone: 'info', text: 'Sign-in settings have changed, so you need to sign in again.' });
          return;
        }
        const r = await restoreFromRefreshToken(
          {
            config: oidcCfg,
            fetch: fetchFn,
            now,
            onRefreshToken: (t) => persist({ ...stored, refreshToken: t }),
            onEnded: () => endSession(),
          },
          stored.refreshToken,
        );
        if (r.ok) setAuth({ kind: 'oidc', session: r.value });
        else if (r.failure.kind === 'invalid_grant') {
          await forget();
          setNotice({ tone: 'danger', text: 'Your saved sign-in is no longer valid. Please sign in again.' });
        } else setNotice(failureNotice(r.failure)); // transient: credential kept
      } finally {
        setRestoring(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restore runs once per mount
  }, []);

  const endSession = useCallback(() => {
    setAuth(null);
    setNotice({ tone: 'danger', text: 'Your session has ended. Please sign in again.' });
    void forget();
  }, [forget]);

  const signOut = useCallback(() => {
    const a = auth;
    setAuth(null);
    setNotice(undefined);
    setProblem(undefined);
    if (a?.kind === 'oidc' || a?.kind === 'xo') void a.session.signOut();
    void forget();
  }, [auth, forget]);

  const connectedDev = useCallback(
    (key: string) => {
      setAuth({ kind: 'dev-key', key });
      persist({ kind: 'dev-key', key });
    },
    [persist],
  );

  const signInExternal = useCallback(async (): Promise<AuthFailure | undefined> => {
    if (oidcCfg === undefined || shell.login === undefined) return { kind: 'config', message: 'Sign-in is not available in this app.' };
    if (oidcCfg.provider === 'google') {
      const api = new XoAuthApi(props.baseUrl, fetchFn);
      const g = await signInWithGoogle({ config: oidcCfg, authFetch: fetchFn, api, login: shell.login, now });
      if (!g.ok) return g.failure;
      let latest = g.value.refreshCredential;
      const xo = new XoSession(
        {
          api,
          now,
          onRefreshCredential: (t) => {
            latest = t;
            persist({ kind: 'xo-session', refreshCredential: t, issuer: oidcCfg.issuer, clientId: oidcCfg.clientId });
          },
          onEnded: () => endSession(),
        },
        g.value,
      );
      // XO verified Google's ID token and bound the identity; confirm with a real authorized call before showing the app.
      const check = await new XoClient({
        bearer: xo.getAccessToken,
        fetch: fetchFn,
        ...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {}),
      }).listWorkspaces();
      if (!check.ok) {
        void xo.signOut();
        return {
          kind: check.problem.kind === 'network' ? 'network' : 'provider_error',
          message: check.problem.kind === 'unauthenticated' ? 'XO did not accept this sign-in.' : check.problem.message,
        };
      }
      persist({ kind: 'xo-session', refreshCredential: latest, issuer: oidcCfg.issuer, clientId: oidcCfg.clientId });
      setNotice(undefined);
      setAuth({ kind: 'xo', session: xo });
      return undefined;
    }
    const r = await signInWithSystemBrowser({ config: oidcCfg, fetch: fetchFn, login: shell.login, now });
    if (!r.ok) return r.failure;
    let latest = r.value.tokens.refreshToken;
    const session = new OidcSession(
      {
        config: oidcCfg,
        endpoints: r.value.endpoints,
        fetch: fetchFn,
        now,
        onRefreshToken: (t) => {
          latest = t;
          persist({ kind: 'oidc-refresh', refreshToken: t, issuer: oidcCfg.issuer, clientId: oidcCfg.clientId });
        },
        onEnded: () => endSession(),
      },
      r.value.tokens,
    );
    // The API, not Studio, decides whether this token is acceptable: verify with a real call.
    const probe = await new XoClient({
      bearer: session.getAccessToken,
      fetch: fetchFn,
      ...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {}),
    }).listWorkspaces();
    if (!probe.ok) {
      void session.signOut();
      return {
        kind: probe.problem.kind === 'network' ? 'network' : 'provider_error',
        message:
          probe.problem.kind === 'unauthenticated'
            ? 'XO did not accept this sign-in. Your administrator may not have enabled single sign-on for XO yet.'
            : probe.problem.message,
      };
    }
    if (latest !== undefined) persist({ kind: 'oidc-refresh', refreshToken: latest, issuer: oidcCfg.issuer, clientId: oidcCfg.clientId });
    setNotice(undefined);
    setAuth({ kind: 'oidc', session });
    return undefined;
  }, [oidcCfg, shell, fetchFn, now, persist, endSession, props.baseUrl]);

  const authApi = useMemo(() => new XoAuthApi(props.baseUrl, fetchFn), [props.baseUrl, fetchFn]);
  const signinApi = useMemo(() => new SigninApi(props.baseUrl, fetchFn), [props.baseUrl, fetchFn]);

  useEffect(() => {
    let live = true;
    void signinApi.providers().then((r) => {
      if (live && r.ok) setSupport(r.value);
    });
    return () => {
      live = false;
    };
  }, [signinApi]);

  /** Turns tokens from any sign-in method into the signed-in app, after one real authorized call (the API, not Studio, decides). */
  const acceptTokens = useCallback(
    async (tokens: XoSessionTokens): Promise<string | undefined> => {
      let latest = tokens.refreshCredential;
      const keep = (t: string) =>
        persist({ kind: 'xo-session', refreshCredential: t, issuer: XO_SESSION_ISSUER, clientId: XO_SESSION_CLIENT });
      const xo = new XoSession(
        {
          api: authApi,
          now,
          onRefreshCredential: (t) => {
            latest = t;
            keep(t);
          },
          onEnded: () => endSession(),
        },
        tokens,
      );
      const check = await new XoClient({
        bearer: xo.getAccessToken,
        fetch: fetchFn,
        ...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {}),
      }).listWorkspaces();
      if (!check.ok) {
        void xo.signOut();
        return check.problem.kind === 'unauthenticated'
          ? 'XO did not accept this sign-in. Your administrator may not have enabled XO for this account yet.'
          : check.problem.message;
      }
      keep(latest);
      setNotice(undefined);
      setAuth({ kind: 'xo', session: xo });
      return undefined;
    },
    [authApi, now, persist, endSession, fetchFn, props.baseUrl],
  );

  // Return trips: /auth/callback?code&state (GitHub, Google, single sign-on) and /auth/email#token (the emailed link).
  const finishedRef = useRef(false);
  useEffect(() => {
    if (finishedRef.current || typeof window === 'undefined') return;
    const route = readSignInRoute(window.location);
    if (route === undefined) return;
    finishedRef.current = true;
    void (async () => {
      const result =
        route.kind === 'callback' ? await finishCallback(signinApi, route.query) : await finishEmailLink(signinApi, route.token);
      try {
        window.history.replaceState(null, '', '/');
      } catch {
        /* the address bar keeps the old path; nothing secret is in it any more */
      }
      if (result.ok) {
        const message = await acceptTokens(result.value);
        if (message !== undefined) setNotice({ tone: 'danger', text: message });
      } else setNotice(failureNotice(result.failure));
      setFinishing(false);
    })();
  }, [signinApi, acceptTokens]);

  const onEmail = useCallback((email: string): Promise<AuthResult<EmailLinkSent>> => signinApi.requestEmailLink(email), [signinApi]);

  const onProvider = useCallback(
    async (provider: OAuthProvider, email?: string): Promise<string | undefined> => {
      const extra = email !== undefined ? { email } : {};
      // A desktop app already set up for Google keeps its tested loopback sign-in; every other method uses the unified flow.
      if (provider === 'google' && oidcCfg?.provider === 'google' && shell.capabilities.systemBrowserLogin && shell.login !== undefined)
        return (await signInExternal())?.message;
      if (shell.capabilities.systemBrowserLogin && shell.login !== undefined) {
        const r = await signInThroughSystemBrowser({ api: signinApi, provider, login: shell.login, ...extra });
        return r.ok ? acceptTokens(r.value) : r.failure.message;
      }
      const failure = await startInThisTab({
        api: signinApi,
        provider,
        origin: window.location.origin,
        navigate: (url) => window.location.assign(url),
        ...extra,
      });
      return failure?.message;
    },
    [shell, signinApi, acceptTokens, oidcCfg, signInExternal],
  );

  const onSigningKey = useCallback(
    async (pem: string): Promise<string | undefined> => {
      const r = await signInWithSigningKey({ api: signinApi, pem });
      return r.ok ? acceptTokens(r.value) : r.failure.message;
    },
    [signinApi, acceptTokens],
  );

  if (help !== undefined)
    return (
      <HelpPage
        article={help.article}
        signedIn={auth !== null}
        onLeave={() => {
          window.history.pushState(null, '', '/');
          setHelp(undefined);
        }}
      />
    );
  if (restoring || finishing) return <Spinner label={finishing ? 'Signing you in' : 'Reconnecting to XO'} />;
  if (auth === null) {
    const devForm =
      props.devSignIn !== false && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('dev') === '1' ? (
        <DevKeyForm {...props} initialProblem={problem} onConnected={connectedDev} />
      ) : undefined;
    return (
      <SignInPage
        notice={
          notice ?? (letInWaits() ? { tone: 'info', text: 'Sign in to XO. Then you say whether your assistant may use it.' } : undefined)
        }
        support={support}
        onEmail={onEmail}
        onProvider={onProvider}
        onSigningKey={onSigningKey}
        devForm={devForm}
      />
    );
  }
  return (
    <SessionProvider
      {...(auth.kind === 'dev-key' ? { apiKey: auth.key } : { bearer: auth.session.getAccessToken })}
      onSignOut={signOut}
      {...(oidcCfg !== undefined && shell.capabilities.systemBrowserLogin
        ? { onReauthenticate: async () => (await signInExternal())?.message }
        : {})}
      {...(props.fetchImpl !== undefined ? { fetchImpl: props.fetchImpl } : {})}
      {...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {})}
    >
      <Shell notice={notice} onDismissNotice={() => setNotice(undefined)} />
    </SessionProvider>
  );
}

interface DevKeyProps extends AppProps {
  readonly onConnected: (key: string) => void;
  readonly initialProblem: ApiProblem | undefined;
}

/**
 * The development access-key sign-in. The approved sign-in design has no such control, so it is not part of the page: it appears
 * only at `/?dev=1`, and only when the instance allows it (`XO_DEV_SIGN_IN` not 0).
 */
function DevKeyForm(props: DevKeyProps) {
  const shell = useShell();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(props.initialProblem);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = key.trim();
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    setProblem(undefined);
    // Verification is a real authenticated call; there is no local "looks valid" shortcut.
    const probe = new XoClient({
      apiKey: trimmed,
      ...(props.fetchImpl !== undefined ? { fetch: props.fetchImpl } : {}),
      ...(props.baseUrl !== undefined ? { baseUrl: props.baseUrl } : {}),
    });
    const r = await probe.listWorkspaces();
    setBusy(false);
    if (r.ok) props.onConnected(trimmed);
    else setProblem(r.problem);
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="si-dev" aria-label="Development sign-in">
      <Field label="Access key" id="api-key" hint="Development sign-in, provided by your XO administrator. Not for production use.">
        <TextField
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="xoak_…"
        />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <Button
        type="submit"
        variant="primary"
        loading={busy}
        disabledReason={key.trim().length === 0 ? 'Enter your access key to continue.' : undefined}
      >
        {busy ? 'Checking…' : 'Continue'}
      </Button>
      <p className="connect-note">
        {shell.capabilities.persistentCredentials
          ? 'Your key is stored in this device\u2019s secure credential store until you sign out.'
          : 'Your key is kept in this tab only and is forgotten when you close it or sign out.'}
      </p>
    </form>
  );
}

/**
 * The signed-in app. A notice raised after sign-in (such as secure storage being unavailable, so the sign-in will not be
 * remembered) is shown above it until the person dismisses it; it is never left for a sign-in page they will not see.
 */
function Shell(props: { readonly notice: Notice | undefined; readonly onDismissNotice: () => void }) {
  const { signOut, client } = useSession();
  // S1-3: uncaught errors and failed renders are reported without content, once each per page load.
  const reporter = useMemo(() => new ErrorReporter((r) => client.reportClientError(r)), [client]);
  useEffect(() => reporter.install(), [reporter]);
  // Before a workspace is open there is no workspace menu, so Sign out stays reachable here. Inside a workspace it is in the menu.
  const account = (
    <Button variant="quiet" onClick={signOut}>
      Sign out
    </Button>
  );
  return (
    <ErrorBoundary onError={(e, c) => reporter.report('render', e, c)}>
      <ReporterContext.Provider value={reporter}>
        {props.notice !== undefined ? (
          <div className={`notice notice-${props.notice.tone} app-notice`} role={props.notice.tone === 'danger' ? 'alert' : 'status'}>
            <span>{props.notice.text}</span>
            <Button variant="quiet" onClick={props.onDismissNotice}>
              Dismiss
            </Button>
          </div>
        ) : null}
        <PlatformGate>
          <LetInGate account={account}>
            <JoinGate account={account}>
              <AppSignedInGate account={account}>
                <WorkspaceHome account={account} />
              </AppSignedInGate>
            </JoinGate>
          </LetInGate>
        </PlatformGate>
      </ReporterContext.Provider>
    </ErrorBoundary>
  );
}
