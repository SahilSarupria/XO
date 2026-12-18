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
import { SamlSignInRefused, type SamlSso } from './saml.js';
import type { VerifiedLogin } from '../session/id-token-verifier.js';

/**
 * The browser redirect flow for GitHub, Google and single sign-on, owned by the API:
 *
 *   start(provider, redirectUri[, email]) -> { authorizationUrl, state }   Studio sends the browser to authorizationUrl
 *   ... the provider sends the browser to redirectUri?code&state ...
 *   complete(state, code)                 -> session                       the API redeems the code with its own secret
 *
 * S8: a SAML connection takes the same path. start() sends the browser to the identity provider with an AuthnRequest and the state
 * as RelayState; the provider posts to samlAcs(), which spends the state, checks the assertion (`saml.ts`) and sends the browser to
 * redirectUri?code=xosaml.<token>&state=<state>; complete() then redeems that code (single use, bound to the state).
 *
 * The PKCE verifier and the nonce are chosen here and kept here (never given to the browser); `state` is the single-use,
 * 10-minute key to them. A callback that does not carry a state this API issued, or one already used, gets nothing.
 */
export const OAUTH_FLOW_TTL_MS = 10 * 60 * 1000;
const LOOPBACK_REDIRECT = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/callback$/;
const CODE_SHAPE = /^[\x21-\x7e]{1,2048}$/;

export type OAuthProviderName = 'github' | 'google' | 'sso';

interface FlowRecord {
  readonly provider: string; // LoginProvider.id, or `saml:<connection id>`
  readonly verifier: string;
  readonly nonce: string;
  readonly redirectUri: string;
  /** S8: the AuthnRequest's ID; only the response to it is accepted. */
  readonly requestId?: string;
}

/** S8: a checked SAML sign-in waiting for complete(); bound to the sign-in's state. */
interface SamlLoginRecord {
  readonly stateHash: string;
  readonly login: VerifiedLogin;
  readonly provision: boolean;
}

const SAML_CODE = 'xosaml.';
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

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
  /** S8: SAML 2.0 connections; absent = a SAML connection answers "not set up". */
  readonly saml?: SamlSso;
  readonly startLimit: RateLimiter;
  readonly completeLimit: RateLimiter;
  readonly now?: () => number;
}

const rateLimited = (): AuthError => new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');
const flowInvalid = (): AuthError =>
  new AuthError(ErrorCode.AUTH_CHALLENGE_INVALID, 'the sign-in attempt is invalid or has expired; start again');

export class OAuthLoginService {
  private readonly vault: FsVault<FlowRecord>;
  private readonly samlLogins: FsVault<SamlLoginRecord>;
  constructor(private readonly deps: OAuthDeps) {
    const opts = { ttlMs: OAUTH_FLOW_TTL_MS, ...(deps.now !== undefined ? { now: deps.now } : {}) };
    this.vault = new FsVault<FlowRecord>(deps.dir, 'oauth-flows', opts);
    this.samlLogins = new FsVault<SamlLoginRecord>(deps.dir, 'saml-logins', opts);
  }

  private async putFlow(record: FlowRecord): Promise<{ token: string; expiresAt: string }> {
    try {
      return await this.vault.put(record);
    } catch (cause) {
      if (cause instanceof VaultFull) throw rateLimited();
      throw cause;
    }
  }

  private assertRedirect(uri: unknown): string {
    if (typeof uri !== 'string' || uri.length === 0 || uri.length > 512)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, '"redirectUri" is not valid');
    if (this.deps.publicRedirectUri !== undefined && uri === this.deps.publicRedirectUri) return uri; // compared whole, never as a prefix
    const m = LOOPBACK_REDIRECT.exec(uri);
    const port = m === null ? 0 : Number(m[1]);
    if (m === null || port < 1024 || port > 65535) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"redirectUri" is not valid');
    return uri;
  }

  async start(
    clientKey: string,
    input: { provider: unknown; redirectUri: unknown; email?: unknown },
  ): Promise<{ authorizationUrl: string; state: string; expiresAt: string }> {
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
      if (connection.protocol === 'saml') {
        const saml = this.deps.saml;
        if (saml === undefined) throw new XoError(ErrorCode.UNIMPLEMENTED, 'SAML sign-in is not set up on this instance');
        saml.acsUrl(connection); // refuses now, before anything is kept, when the API's public address is unknown
        const requestId = saml.newRequestId();
        const issued = await this.putFlow({ provider: `saml:${connection.id}`, verifier: '', nonce: '', redirectUri, requestId });
        const authorizationUrl = await saml.authorizationUrl(connection, issued.token, requestId);
        return { authorizationUrl, state: issued.token, expiresAt: issued.expiresAt };
      }
      provider = await this.deps.ssoProvider(connection.id);
      loginHint = email;
    } else provider = name === 'github' ? this.deps.github : this.deps.google;
    if (provider === undefined) throw new XoError(ErrorCode.UNIMPLEMENTED, `${name} sign-in is not set up on this instance`);

    const verifier = randomCredential('');
    const nonce = randomCredential('');
    const issued = await this.putFlow({ provider: provider.id, verifier, nonce, redirectUri });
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
    if (input.code.startsWith(SAML_CODE)) {
      // S8: a SAML sign-in the ACS checked; its code is single use and only redeems with the state it was issued for
      const held = await this.samlLogins.take(input.code.slice(SAML_CODE.length));
      if (held === undefined || held.stateHash !== sha256(input.state)) throw flowInvalid();
      return this.deps.completer.completeLogin(held.login, { provision: held.provision });
    }
    const flow = await this.vault.take(input.state); // spent whether or not the rest succeeds
    if (flow === undefined || flow.provider.startsWith('saml:')) throw flowInvalid();
    let provider: LoginProvider | undefined;
    if (flow.provider === 'github') provider = this.deps.github;
    else if (flow.provider === 'google') provider = this.deps.google;
    else if (flow.provider.startsWith('sso:')) provider = await this.deps.ssoProvider(flow.provider.slice(4));
    if (provider === undefined) throw flowInvalid();
    const login = await provider.complete({
      code: input.code,
      codeVerifier: flow.verifier,
      redirectUri: flow.redirectUri,
      nonce: flow.nonce,
    });
    const { provision, ...verified } = login;
    return this.deps.completer.completeLogin(verified, provision !== undefined ? { provision } : {});
  }

  /**
   * S8: the identity provider posted a SAMLResponse (the Assertion Consumer Service). The sign-in's state (RelayState) is spent
   * here, whatever happens. Returns where to send the browser: back to the sign-in page with a single-use code, or with an error
   * code saying why (never the provider's own text). A post that names no pending sign-in for this connection gets no redirect.
   */
  async samlAcs(
    clientKey: string,
    connectionId: string,
    form: { SAMLResponse?: unknown; RelayState?: unknown },
  ): Promise<{ location: string }> {
    if (!this.deps.completeLimit.allow(clientKey)) throw rateLimited();
    const relay = form.RelayState;
    if (typeof relay !== 'string' || relay.length === 0 || relay.length > 256) throw flowInvalid();
    const flow = await this.vault.take(relay);
    if (flow === undefined || flow.provider !== `saml:${connectionId}` || flow.requestId === undefined) throw flowInvalid();
    const back = (params: Record<string, string>): { location: string } => {
      const u = new URL(flow.redirectUri);
      for (const [k, v] of Object.entries({ ...params, state: relay })) u.searchParams.set(k, v);
      return { location: u.toString() };
    };
    const connection = await this.deps.sso.get(connectionId);
    if (connection === undefined || connection.protocol !== 'saml' || this.deps.saml === undefined)
      return back({ error: 'saml_not_set_up' });
    const response = form.SAMLResponse;
    if (typeof response !== 'string' || response.length === 0 || response.length > 1_000_000) return back({ error: 'saml_invalid' });
    let login: VerifiedLogin;
    try {
      login = await this.deps.saml.verify(connection, response, flow.requestId);
    } catch (e) {
      if (e instanceof SamlSignInRefused) return back({ error: e.code });
      throw e;
    }
    let issued: { token: string };
    try {
      issued = await this.samlLogins.put({ stateHash: sha256(relay), login, provision: connection.autoProvision === true });
    } catch (cause) {
      if (cause instanceof VaultFull) return back({ error: 'temporarily_unavailable' });
      throw cause;
    }
    return back({ code: `${SAML_CODE}${issued.token}` });
  }
}
