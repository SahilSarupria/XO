import { failAuth, okAuth, type AuthResult } from './oidc';
import { XoAuthApi, parseSession, type XoSessionTokens } from './xoSession';

/**
 * Client for the sign-in routes in docs/studio/SIGN_IN_API_CONTRACT.md: email link, GitHub / Google / single sign-on through
 * the browser, and the signing key. Every route is unauthenticated and answers a session (or a refusal). Studio holds no
 * secret here: the API owns client secrets, PKCE verifiers and `state`; this class only carries values between the page and
 * the API, and turns each refusal into one plain sentence.
 */
type ApiFetch = (input: string, init?: RequestInit) => Promise<Response>;

export type OAuthProvider = 'github' | 'google' | 'sso';

export const PROVIDER_LABEL: Readonly<Record<OAuthProvider, string>> = { github: 'GitHub', google: 'Google', sso: 'Single sign-on' };

export interface ProviderSupport {
  readonly emailLink: boolean;
  readonly google: boolean;
  readonly github: boolean;
  readonly sso: boolean;
  readonly signingKey: boolean;
}

export interface EmailLinkSent {
  readonly expiresInMinutes: number;
  readonly resendAfterSeconds: number;
}

export interface OAuthStarted {
  readonly authorizationUrl: string;
  readonly state: string;
}

export const UNBOUND_SENTENCE = 'XO did not accept this sign-in. Your administrator may not have enabled XO for this account yet.';
const BUSY = 'XO is busy or unavailable. Try again shortly.';
const RATE = 'Too many attempts. Wait a minute, then try again.';
const NO_REACH = 'Could not reach XO.';

interface Reply {
  readonly status: number;
  readonly json: unknown;
}

function errorCode(r: Reply): string | undefined {
  const c = (r.json as { error?: { code?: unknown } } | undefined)?.error?.code;
  return typeof c === 'string' ? c : undefined;
}

/** The refusals every route shares. `undefined` means this route's own mapping decides. */
function common(r: Reply): AuthResult<never> | undefined {
  const code = errorCode(r);
  if (r.status === 429 || code === 'XO_AUTH_RATE_LIMITED') return failAuth('network', RATE);
  if (code === 'XO_AUTH_IDENTITY_UNBOUND') return failAuth('provider_error', UNBOUND_SENTENCE);
  if (r.status >= 500) return failAuth('network', BUSY);
  return undefined;
}

const bad = (message: string): AuthResult<never> => failAuth('provider_error', message);

export class SigninApi {
  private readonly base: string;
  private readonly challenges: XoAuthApi;

  constructor(
    baseUrl: string | undefined,
    private readonly doFetch: ApiFetch,
  ) {
    this.base = (baseUrl ?? '/api').replace(/\/$/, '');
    this.challenges = new XoAuthApi(baseUrl, doFetch);
  }

  private async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply | undefined> {
    try {
      const res = await this.doFetch(`${this.base}${path}`, {
        method,
        headers: { Accept: 'application/json', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
      });
      let json: unknown;
      try {
        json = res.status === 204 ? undefined : await res.json();
      } catch {
        json = undefined;
      }
      return { status: res.status, json };
    } catch {
      return undefined;
    }
  }

  /** What this server can do. Failure-tolerant by design: the page works without it, only less informatively. */
  async providers(): Promise<AuthResult<ProviderSupport>> {
    const r = await this.call('GET', '/auth/providers');
    if (r === undefined) return failAuth('network', NO_REACH);
    const o = r.json as Partial<Record<keyof ProviderSupport, unknown>> | undefined;
    if (r.status !== 200 || typeof o !== 'object' || o === null)
      return failAuth('malformed', 'XO did not say which sign-in methods it offers.');
    return okAuth({
      emailLink: o.emailLink === true,
      google: o.google === true,
      github: o.github === true,
      sso: o.sso === true,
      signingKey: o.signingKey === true,
    });
  }

  async requestEmailLink(email: string): Promise<AuthResult<EmailLinkSent>> {
    const r = await this.call('POST', '/auth/email-link', { email });
    if (r === undefined) return failAuth('network', NO_REACH);
    if (r.status === 202) {
      const o = r.json as { expiresInMinutes?: unknown; resendAfterSeconds?: unknown } | undefined;
      const exp = typeof o?.expiresInMinutes === 'number' && o.expiresInMinutes > 0 ? o.expiresInMinutes : 15;
      const resend = typeof o?.resendAfterSeconds === 'number' && o.resendAfterSeconds >= 0 ? o.resendAfterSeconds : 60;
      return okAuth({ expiresInMinutes: Math.round(exp), resendAfterSeconds: Math.round(resend) });
    }
    if (r.status === 412) return bad('Email sign-in isn’t set up on this server yet.');
    if (r.status === 400) return bad('Enter a valid email address.');
    return common(r) ?? bad('XO could not send the sign-in link.');
  }

  async verifyEmailLink(token: string): Promise<AuthResult<XoSessionTokens>> {
    const r = await this.call('POST', '/auth/email-link/verify', { token });
    if (r === undefined) return failAuth('network', NO_REACH);
    if (r.status === 201) return parseSession(r.json);
    const c = common(r);
    if (c !== undefined) return c;
    return bad('This sign-in link is not valid or has expired. Request a new one.');
  }

  async oauthStart(a: { provider: OAuthProvider; redirectUri: string; email?: string }): Promise<AuthResult<OAuthStarted>> {
    const r = await this.call('POST', '/auth/oauth/start', {
      provider: a.provider,
      redirectUri: a.redirectUri,
      ...(a.email !== undefined ? { email: a.email } : {}),
    });
    if (r === undefined) return failAuth('network', NO_REACH);
    if (r.status === 201) {
      const o = r.json as { authorizationUrl?: unknown; state?: unknown } | undefined;
      if (typeof o?.authorizationUrl !== 'string' || typeof o.state !== 'string' || o.state.length === 0)
        return failAuth('malformed', 'XO returned a sign-in address Studio could not read.');
      let url: URL;
      try {
        url = new URL(o.authorizationUrl);
      } catch {
        return failAuth('malformed', 'XO returned a sign-in address Studio could not read.');
      }
      // Only ever send the browser to an https page (or a loopback http page used by a local test provider).
      const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
      if (url.protocol !== 'https:' && !loopback) return failAuth('malformed', 'XO returned a sign-in address Studio will not open.');
      return okAuth({ authorizationUrl: url.toString(), state: o.state });
    }
    if (r.status === 501)
      return bad(`${a.provider === 'sso' ? 'Single sign-on' : PROVIDER_LABEL[a.provider]} sign-in isn’t set up on this server.`);
    if (r.status === 404 && a.provider === 'sso') return bad('Single sign-on isn’t set up for that email’s company.');
    if (r.status === 400)
      return bad(a.provider === 'sso' ? 'Enter your work email to continue with single sign-on.' : 'That sign-in could not be started.');
    return common(r) ?? bad('That sign-in could not be started.');
  }

  async oauthComplete(a: { state: string; code: string }): Promise<AuthResult<XoSessionTokens>> {
    const r = await this.call('POST', '/auth/oauth/complete', { state: a.state, code: a.code });
    if (r === undefined) return failAuth('network', NO_REACH);
    if (r.status === 201) return parseSession(r.json);
    const code = errorCode(r);
    if (code === 'XO_AUTH_CHALLENGE_INVALID') return bad('The sign-in took too long or was already used. Please try again.');
    const c = common(r);
    if (c !== undefined) return c;
    if (code === 'XO_AUTH_PROVIDER_UNAVAILABLE') return failAuth('network', BUSY);
    return bad('The sign-in provider did not accept this sign-in. Please try again.');
  }

  createChallenge(): Promise<AuthResult<{ challengeId: string; nonce: string }>> {
    return this.challenges.createChallenge();
  }

  async signingKeySession(a: { challengeId: string; publicKey: string; signature: string }): Promise<AuthResult<XoSessionTokens>> {
    const r = await this.call('POST', '/auth/signing-key/session', a);
    if (r === undefined) return failAuth('network', NO_REACH);
    if (r.status === 201) return parseSession(r.json);
    const code = errorCode(r);
    if (code === 'XO_AUTH_CHALLENGE_INVALID') return bad('The sign-in took too long or was already used. Please try again.');
    const c = common(r);
    if (c !== undefined) return c;
    return bad('That signing key was not accepted. Check that it is registered with XO.');
  }
}
