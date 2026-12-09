import { failAuth, parseCallback, validateRedirectUri, type AuthFailure, type AuthResult } from './oidc';
import type { SystemBrowserLogin } from './oidcSession';
import type { OAuthProvider, SigninApi } from './signinApi';
import type { XoSessionTokens } from './xoSession';

/**
 * The browser-side halves of the sign-in flows in docs/studio/SIGN_IN_API_CONTRACT.md. Nothing secret lives here: the API owns the
 * client secret and the PKCE verifier. The page remembers only the `state` the API returned and which provider it was for (in
 * sessionStorage, this tab only) so the return trip can be checked against the trip out.
 *
 * Constants for a session made this way and kept by the desktop app (the web app keeps nothing): the credential is bound to
 * these values instead of to the Google settings of the older desktop flow.
 */
export const XO_SESSION_ISSUER = 'xo';
export const XO_SESSION_CLIENT = 'xo-studio';

const PENDING_KEY = 'xo-studio:signin-pending';
export const CALLBACK_PATH = '/auth/callback';
export const EMAIL_PATH = '/auth/email';

export interface PendingOAuth {
  readonly state: string;
  readonly provider: OAuthProvider;
}

export function rememberPending(p: PendingOAuth): void {
  try {
    window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
  } catch {
    /* without storage the return trip cannot be checked, and is then refused: the person simply tries again */
  }
}

/** Reads and removes: a pending sign-in can be completed once. */
export function takePending(): PendingOAuth | undefined {
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY);
    window.sessionStorage.removeItem(PENDING_KEY);
    if (raw === null) return undefined;
    const o = JSON.parse(raw) as { state?: unknown; provider?: unknown };
    if (typeof o.state !== 'string' || o.state.length === 0) return undefined;
    if (o.provider !== 'github' && o.provider !== 'google' && o.provider !== 'sso') return undefined;
    return { state: o.state, provider: o.provider };
  } catch {
    return undefined;
  }
}

export type SignInRoute = { readonly kind: 'callback'; readonly query: string } | { readonly kind: 'email'; readonly token: string };

/** Which return trip this address is, if any. Pure. */
export function readSignInRoute(loc: {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}): SignInRoute | undefined {
  if (loc.pathname === CALLBACK_PATH) return { kind: 'callback', query: loc.search };
  if (loc.pathname === EMAIL_PATH) {
    const t = new URLSearchParams(loc.hash.startsWith('#') ? loc.hash.slice(1) : loc.hash).get('token') ?? '';
    return { kind: 'email', token: /^[A-Za-z0-9_-]{16,256}$/.test(t) ? t : '' };
  }
  return undefined;
}

/** The provider has sent the browser back: check it against the trip out, then let the API finish the sign-in. */
export async function finishCallback(api: SigninApi, query: string): Promise<AuthResult<XoSessionTokens>> {
  const pending = takePending();
  if (pending === undefined) return failAuth('state_mismatch', 'That sign-in was not started in this browser tab. Please try again.');
  const cb = parseCallback(query, pending.state);
  if (!cb.ok) return cb;
  return api.oauthComplete({ state: pending.state, code: cb.value.code });
}

export async function finishEmailLink(api: SigninApi, token: string): Promise<AuthResult<XoSessionTokens>> {
  if (token === '') return failAuth('provider_error', 'This sign-in link is not valid or has expired. Request a new one.');
  return api.verifyEmailLink(token);
}

export interface ProviderStart {
  readonly api: SigninApi;
  readonly provider: OAuthProvider;
  readonly email?: string;
}

/** Web: the whole page goes to the provider and comes back to /auth/callback. Resolves only when starting failed. */
export async function startInThisTab(
  d: ProviderStart & { readonly origin: string; readonly navigate: (url: string) => void },
): Promise<AuthFailure | undefined> {
  const r = await d.api.oauthStart({
    provider: d.provider,
    redirectUri: `${d.origin}${CALLBACK_PATH}`,
    ...(d.email !== undefined ? { email: d.email } : {}),
  });
  if (!r.ok) return r.failure;
  rememberPending({ state: r.value.state, provider: d.provider });
  d.navigate(r.value.authorizationUrl);
  return undefined;
}

/** Desktop: the system browser, with a one-shot loopback listener for the return trip. */
export async function signInThroughSystemBrowser(
  d: ProviderStart & { readonly login: SystemBrowserLogin },
): Promise<AuthResult<XoSessionTokens>> {
  let redirectUri: string;
  try {
    redirectUri = (await d.login.begin()).redirectUri;
  } catch {
    return failAuth('config', 'This device could not start a sign-in listener.');
  }
  const ru = validateRedirectUri(redirectUri);
  if (!ru.ok) return ru;
  const started = await d.api.oauthStart({ provider: d.provider, redirectUri, ...(d.email !== undefined ? { email: d.email } : {}) });
  if (!started.ok) return started;
  try {
    await d.login.openBrowser(started.value.authorizationUrl);
  } catch {
    return failAuth('config', 'The system browser could not be opened.');
  }
  let query: string;
  try {
    query = await d.login.awaitCallback();
  } catch {
    return failAuth('cancelled', 'Sign-in was not completed.');
  }
  const cb = parseCallback(query, started.value.state);
  if (!cb.ok) return cb;
  return d.api.oauthComplete({ state: started.value.state, code: cb.value.code });
}
