import { ErrorCode, XoError } from '@xo/errors';
import { DEFAULT_BINDINGS_DIR, DEFAULT_SESSIONS_DIR, DEFAULT_SELF_SIGNUP_MAX_PER_DAY } from '../session/config.js';

/**
 * Operator configuration for the sign-in page's methods (email link, GitHub, single sign-on, signing key) and for Google sign-in
 * through the browser redirect. Off unless `XO_API_SIGNIN=1`. With it off, none of the routes in `routes/auth-signin-routes.ts`
 * exist and the list of unauthenticated paths is unchanged.
 *
 *   XO_API_SIGNIN                   1 to offer the methods below. Each one still needs its own setup to work.
 *   XO_API_SIGNIN_DIR               where links, in-flight sign-ins, signing keys and single sign-on connections are kept.
 *   XO_API_GITHUB_CLIENT_ID/SECRET  a GitHub OAuth app whose callback is `${XO_PUBLIC_BASE_URL}/auth/callback`. Both or neither.
 *   XO_PUBLIC_BASE_URL              needed for email links and for browser redirects; the page's own address.
 *
 * Email links also need a mail service (`ServerDeps.systemMail`); Google through the browser needs `XO_API_GOOGLE_CLIENT_SECRET`.
 */
export const DEFAULT_SIGNIN_DIR = '.xo-data/signin';

export interface SigninConfig {
  readonly dir: string;
  /** Used only when neither Google nor password sign-in already owns a session store. */
  readonly sessionsDir: string;
  readonly bindingsDir: string;
  /** `https://studio.example.com` (no trailing slash), from `XO_PUBLIC_BASE_URL`. */
  readonly publicBaseUrl?: string;
  /**
   * S8: the API's own public address (no trailing slash), where a SAML identity provider posts: `XO_PUBLIC_API_URL`, else
   * `${XO_PUBLIC_BASE_URL}/api` (the instance serves Studio and the API on one origin).
   */
  readonly publicApiUrl?: string;
  readonly github?: { readonly clientId: string; readonly clientSecret: string };
  readonly selfSignup: boolean;
  readonly selfSignupMaxPerDay: number;
}

const unset = (v: string | undefined): boolean => v === undefined || v.trim() === '';
const bad = (name: string, why: string): XoError => new XoError(ErrorCode.CONFIG_INVALID_VALUE, `invalid ${name}: ${why}`);

function token(env: Readonly<Record<string, string | undefined>>, name: string): string | undefined {
  if (unset(env[name])) return undefined;
  const v = (env[name] as string).trim();
  if (v.length > 256 || !/^[\x21-\x7e]+$/.test(v)) throw bad(name, 'must be a single printable token of at most 256 characters');
  return v;
}

export function loadSigninConfig(env: Readonly<Record<string, string | undefined>> = process.env): SigninConfig | undefined {
  const on = /^(1|true)$/i.test((env['XO_API_SIGNIN'] ?? '').trim());
  if (!on) {
    for (const name of ['XO_API_SIGNIN_DIR', 'XO_API_GITHUB_CLIENT_ID', 'XO_API_GITHUB_CLIENT_SECRET'] as const)
      if (!unset(env[name])) throw bad(name, 'set without XO_API_SIGNIN=1');
    return undefined;
  }
  const id = token(env, 'XO_API_GITHUB_CLIENT_ID');
  const secret = token(env, 'XO_API_GITHUB_CLIENT_SECRET');
  if ((id === undefined) !== (secret === undefined))
    throw bad(
      id === undefined ? 'XO_API_GITHUB_CLIENT_ID' : 'XO_API_GITHUB_CLIENT_SECRET',
      'GitHub sign-in needs both the client id and the client secret',
    );
  let publicBaseUrl: string | undefined;
  if (!unset(env['XO_PUBLIC_BASE_URL'])) {
    const u = new URL((env['XO_PUBLIC_BASE_URL'] as string).trim());
    publicBaseUrl = `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  }
  let publicApiUrl = publicBaseUrl === undefined ? undefined : `${publicBaseUrl}/api`;
  if (!unset(env['XO_PUBLIC_API_URL'])) {
    let u: URL;
    try {
      u = new URL((env['XO_PUBLIC_API_URL'] as string).trim());
    } catch {
      throw bad('XO_PUBLIC_API_URL', 'must be an absolute URL');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) throw bad('XO_PUBLIC_API_URL', 'must use https');
    if (u.search !== '' || u.hash !== '') throw bad('XO_PUBLIC_API_URL', 'must not carry a query or a fragment');
    publicApiUrl = `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
  }
  const max = Number((env['XO_API_SELF_SIGNUP_MAX_PER_DAY'] ?? '').trim());
  return {
    dir: unset(env['XO_API_SIGNIN_DIR']) ? DEFAULT_SIGNIN_DIR : (env['XO_API_SIGNIN_DIR'] as string).trim(),
    sessionsDir: unset(env['XO_API_SESSIONS_DIR']) ? DEFAULT_SESSIONS_DIR : (env['XO_API_SESSIONS_DIR'] as string).trim(),
    bindingsDir: unset(env['XO_API_OIDC_BINDINGS_DIR']) ? DEFAULT_BINDINGS_DIR : (env['XO_API_OIDC_BINDINGS_DIR'] as string).trim(),
    ...(publicBaseUrl !== undefined ? { publicBaseUrl } : {}),
    ...(publicApiUrl !== undefined ? { publicApiUrl } : {}),
    ...(id !== undefined && secret !== undefined ? { github: { clientId: id, clientSecret: secret } } : {}),
    selfSignup: /^(1|true)$/i.test((env['XO_API_SELF_SIGNUP'] ?? '').trim()),
    selfSignupMaxPerDay: Number.isInteger(max) && max >= 1 ? max : DEFAULT_SELF_SIGNUP_MAX_PER_DAY,
  };
}
