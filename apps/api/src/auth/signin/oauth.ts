import { createHash } from 'node:crypto';
import { AuthError, ErrorCode, XoError } from '@xo/errors';
import type { RateLimiter } from '../session/rate-limiter.js';
import type { SessionResponse } from '../session/service.js';
import { randomCredential } from '../session/fs-util.js';
import { FsVault, VaultFull } from './vault.js';
import type { LoginCompleter } from './types.js';
import type { LoginProvider } from './providers.js';
import { normalizeEmail } from './email-link.js';
import type { SsoRegistry } from './sso.js';

/**
 * The browser redirect flow for GitHub, Google and single sign-on, owned by the API:
 *
 *   start(provider, redirectUri[, email]) -> { authorizationUrl, state }   Studio sends the browser to authorizationUrl
 *   ... the provider sends the browser to redirectUri?code&state ...
 *   complete(state, code)                 -> session                       the API redeems the code with its own secret
 *
 * The PKCE verifier and the nonce are chosen here and kept here (never given to the browser); `state` is the single-use,
 * 10-minute key to them. A callback that does not carry a state this API issued, or one already used, gets nothing.
 */
export const OAUTH_FLOW_TTL_MS = 10 * 60 * 1000;
const LOOPBACK_REDIRECT = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/callback$/;
const CODE_SHAPE = /^[\x21-\x7e]{1,2048}$/;

export type OAuthProviderName = 'github' | 'google' | 'sso';

interface FlowRecord {
  readonly provider: string; // LoginProvider.id
  readonly verifier: string;
  readonly nonce: string;
  readonly redirectUri: string;
}

export interface OAuthDeps {
  readonly dir: string;
  readonly completer: LoginCompleter;
  /** `${XO_PUBLIC_BASE_URL}/auth/callback`; absent = only desktop loopback redirects are accepted. */
  readonly publicRedirectUri: string | undefined;
  readonly github: LoginProvider | undefined;
  readonly google: LoginProvider | undefined;
  readonly sso: SsoRegistry;
  /** Builds the provider for one single sign-on connection (secrets resolved from the environment here, never stored). */
  readonly ssoProvider: (connectionId: string) => Promise<LoginProvider | undefined>;
  readonly startLimit: RateLimiter;
  readonly completeLimit: RateLimiter;
  readonly now?: () => number;
}

const rateLimited = (): AuthError => new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');
const flowInvalid = (): AuthError => new AuthError(ErrorCode.AUTH_CHALLENGE_INVALID, 'the sign-in attempt is invalid or has expired; start again');

export class OAuthLoginService {
  private readonly vault: FsVault<FlowRecord>;
  constructor(private readonly deps: OAuthDeps) {
    this.vault = new FsVault<FlowRecord>(deps.dir, 'oauth-flows', { ttlMs: OAUTH_FLOW_TTL_MS, ...(deps.now !== undefined ? { now: deps.now } : {}) });
  }

  private assertRedirect(uri: unknown): string {
    if (typeof uri !== 'string' || uri.length === 0 || uri.length > 512) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"redirectUri" is not valid');
    if (this.deps.publicRedirectUri !== undefined && uri === this.deps.publicRedirectUri) return uri; // compared whole, never as a prefix
    const m = LOOPBACK_REDIRECT.exec(uri);
    const port = m === null ? 0 : Number(m[1]);
    if (m === null || port < 1024 || port > 65535) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"redirectUri" is not valid');
    return uri;
  }

  async start(clientKey: string, input: { provider: unknown; redirectUri: unknown; email?: unknown }): Promise<{ authorizationUrl: string; state: string; expiresAt: string }> {
    if (!this.deps.startLimit.allow(clientKey)) throw rateLimited();
    const { provider: name } = input;
    if (name !== 'github' && name !== 'google' && name !== 'sso')
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"provider" must be "github", "google" or "sso"');
    const redirectUri = this.assertRedirect(input.redirectUri);

    let provider: LoginProvider | undefined;
    let loginHint: string | undefined;
    if (name === 'sso') {
      const email = normalizeEmail(input.email);
      const connection = await this.deps.sso.forEmail(email);
      if (connection === undefined) throw new XoError(ErrorCode.NOT_FOUND, 'single sign-on is not set up for this address');
      provider = await this.deps.ssoProvider(connection.id);
      loginHint = email;
    } else provider = name === 'github' ? this.deps.github : this.deps.google;
    if (provider === undefined) throw new XoError(ErrorCode.UNIMPLEMENTED, `${name} sign-in is not set up on this instance`);

    const verifier = randomCredential('');
    const nonce = randomCredential('');
    let issued: { token: string; expiresAt: string };
    try {
      issued = await this.vault.put({ provider: provider.id, verifier, nonce, redirectUri });
    } catch (cause) {
      if (cause instanceof VaultFull) throw rateLimited();
      throw cause;
    }
    const authorizationUrl = provider.authorizationUrl({
      state: issued.token,
      redirectUri,
      codeChallenge: createHash('sha256').update(verifier).digest('base64url'),
      nonce,
      ...(loginHint !== undefined ? { loginHint } : {}),
    });
    return { authorizationUrl, state: issued.token, expiresAt: issued.expiresAt };
  }

  async complete(clientKey: string, input: { state: unknown; code: unknown }): Promise<SessionResponse> {
    if (!this.deps.completeLimit.allow(clientKey)) throw rateLimited();
    if (typeof input.state !== 'string' || typeof input.code !== 'string' || !CODE_SHAPE.test(input.code))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"state" and "code" must be strings');
    const flow = await this.vault.take(input.state); // spent whether or not the rest succeeds
    if (flow === undefined) throw flowInvalid();
    let provider: LoginProvider | undefined;
    if (flow.provider === 'github') provider = this.deps.github;
    else if (flow.provider === 'google') provider = this.deps.google;
    else if (flow.provider.startsWith('sso:')) provider = await this.deps.ssoProvider(flow.provider.slice(4));
    if (provider === undefined) throw flowInvalid();
    const login = await provider.complete({ code: input.code, codeVerifier: flow.verifier, redirectUri: flow.redirectUri, nonce: flow.nonce });
    const { provision, ...verified } = login;
    return this.deps.completer.completeLogin(verified, provision !== undefined ? { provision } : {});
  }
}
