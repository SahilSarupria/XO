import { AuthError, ErrorCode } from '@xo/errors';
import type { CodeExchanger } from '../session/code-exchanger.js';
import type { IdTokenVerifier, VerifiedLogin } from '../session/id-token-verifier.js';

/**
 * One provider of the browser redirect flow (`oauth.ts`). It knows where to send the browser and how to turn the `code` that comes
 * back into a verified identity; everything after that (the binding, the company domain, the session) is the same for all of them.
 * The OAuth client secret and the PKCE verifier stay in this process: the browser carries only `state` and `code`.
 */
export interface LoginProvider {
  /** What is written into the in-flight record, to find this provider again on the way back: `github`, `google`, `sso:<connection>`. */
  readonly id: string;
  authorizationUrl(a: {
    readonly state: string;
    readonly redirectUri: string;
    readonly codeChallenge: string;
    readonly nonce: string;
    readonly loginHint?: string;
  }): string;
  complete(a: {
    readonly code: string;
    readonly codeVerifier: string;
    readonly redirectUri: string;
    readonly nonce: string;
  }): Promise<ProviderLogin>;
}

export interface ProviderLogin extends VerifiedLogin {
  /** Overrides self sign-up for this identity (a single sign-on connection decides for itself). */
  readonly provision?: boolean;
}

const UNAVAILABLE = 'sign-in cannot be completed right now; try again shortly';
const unavailable = (): AuthError => new AuthError(ErrorCode.AUTH_PROVIDER_UNAVAILABLE, UNAVAILABLE);
const refused = (): AuthError => new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'the sign-in provider did not accept this sign-in');

// ------------------------------------------------------------------------------------------------------------- OpenID Connect

export interface OidcProviderOptions {
  readonly id: string;
  readonly authorizationEndpoint: string;
  readonly clientId: string;
  readonly scope?: string;
  readonly extraParams?: Readonly<Record<string, string>>;
  readonly exchanger: CodeExchanger;
  readonly verifier: IdTokenVerifier;
  /** Runs on the verified login; throw to refuse (single sign-on checks the company domain here). */
  readonly accept?: (login: VerifiedLogin) => ProviderLogin;
}

/** Google and every company identity provider: authorization-code + PKCE + nonce, the ID token verified like any other. */
export function oidcProvider(o: OidcProviderOptions): LoginProvider {
  return {
    id: o.id,
    authorizationUrl(a) {
      const u = new URL(o.authorizationEndpoint);
      u.search = new URLSearchParams({
        response_type: 'code',
        client_id: o.clientId,
        redirect_uri: a.redirectUri,
        scope: o.scope ?? 'openid email',
        state: a.state,
        nonce: a.nonce,
        code_challenge: a.codeChallenge,
        code_challenge_method: 'S256',
        ...(a.loginHint !== undefined ? { login_hint: a.loginHint } : {}),
        ...(o.extraParams ?? {}),
      }).toString();
      return u.toString();
    },
    async complete(a) {
      const idToken = await o.exchanger.exchange({ code: a.code, codeVerifier: a.codeVerifier, redirectUri: a.redirectUri });
      const login = await o.verifier.verify(idToken, a.nonce); // throws AuthError
      return o.accept === undefined ? login : o.accept(login);
    },
  };
}

// ------------------------------------------------------------------------------------------------------------------- GitHub

export const GITHUB_ISSUER = 'https://github.com';

export interface GithubProviderOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch?: typeof fetch;
  readonly timeoutMs?: number;
  /** Tests (and GitHub Enterprise) only. */
  readonly webBase?: string;
  readonly apiBase?: string;
}

/**
 * GitHub is OAuth 2, not OpenID Connect: there is no ID token, so identity comes from asking GitHub who the access token belongs
 * to. The identity is the account's NUMERIC id (it survives a rename), and an address counts as verified only when GitHub lists it
 * as the account's primary AND verified one. The access token is used for those two reads and then revoked: nothing GitHub
 * issued is kept, and nothing about the account but its id is.
 */
export function githubProvider(o: GithubProviderOptions): LoginProvider {
  const doFetch = o.fetch ?? fetch;
  const timeoutMs = o.timeoutMs ?? 10_000;
  const web = (o.webBase ?? 'https://github.com').replace(/\/$/, '');
  const api = (o.apiBase ?? 'https://api.github.com').replace(/\/$/, '');
  const headers = (token: string): Record<string, string> => ({
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'xo-forge-signin',
    'X-GitHub-Api-Version': '2022-11-28',
  });

  async function getJson(url: string, token: string): Promise<unknown> {
    let res: Response;
    try {
      res = await doFetch(url, { headers: headers(token), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw unavailable();
    }
    if (res.status === 401 || res.status === 403) throw refused();
    if (!res.ok) throw unavailable();
    try {
      return (await res.json()) as unknown;
    } catch {
      throw unavailable();
    }
  }

  return {
    id: 'github',
    authorizationUrl(a) {
      const u = new URL(`${web}/login/oauth/authorize`);
      u.search = new URLSearchParams({
        client_id: o.clientId,
        redirect_uri: a.redirectUri,
        scope: 'read:user user:email',
        state: a.state,
        code_challenge: a.codeChallenge,
        code_challenge_method: 'S256',
        allow_signup: 'true',
      }).toString();
      return u.toString();
    },
    async complete(a) {
      let res: Response;
      try {
        res = await doFetch(`${web}/login/oauth/access_token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': 'xo-forge-signin' },
          body: new URLSearchParams({
            client_id: o.clientId,
            client_secret: o.clientSecret,
            code: a.code,
            redirect_uri: a.redirectUri,
            code_verifier: a.codeVerifier,
          }).toString(),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw unavailable();
      }
      let body: { access_token?: unknown; error?: unknown } | undefined;
      try {
        body = (await res.json()) as typeof body;
      } catch {
        throw unavailable();
      }
      // GitHub answers 200 with `error` in the body for a bad or reused code.
      if (typeof body?.access_token !== 'string' || body.access_token.length === 0 || body.access_token.length > 512) {
        if (res.status >= 500) throw unavailable();
        throw refused();
      }
      const token = body.access_token;
      try {
        const user = (await getJson(`${api}/user`, token)) as { id?: unknown };
        if (typeof user?.id !== 'number' || !Number.isSafeInteger(user.id) || user.id <= 0) throw refused();
        let email: string | undefined;
        try {
          const emails = (await getJson(`${api}/user/emails`, token)) as unknown;
          if (Array.isArray(emails)) {
            const primary = emails.find(
              (e): e is { email: string; primary: true; verified: true } =>
                typeof e === 'object' && e !== null && (e as { primary?: unknown }).primary === true && (e as { verified?: unknown }).verified === true && typeof (e as { email?: unknown }).email === 'string',
            );
            email = primary?.email.toLowerCase();
          }
        } catch {
          email = undefined; // identity does not depend on the address; only the company-domain join does
        }
        return {
          issuer: GITHUB_ISSUER,
          subject: String(user.id),
          ...(email !== undefined ? { address: { email, emailVerified: true } } : {}),
        };
      } finally {
        // best effort: GitHub's revoke call authenticates as the OAuth app
        void doFetch(`${api}/applications/${encodeURIComponent(o.clientId)}/token`, {
          method: 'DELETE',
          headers: {
            Authorization: `Basic ${Buffer.from(`${o.clientId}:${o.clientSecret}`).toString('base64')}`,
            Accept: 'application/vnd.github+json',
            'Content-Type': 'application/json',
            'User-Agent': 'xo-forge-signin',
          },
          body: JSON.stringify({ access_token: token }),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        }).catch(() => undefined);
      }
    },
  };
}
