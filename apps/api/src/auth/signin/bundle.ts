import type { SystemMail } from '../../lifecycle/system-mail.js';
import type { DomainJoin } from '../session/service.js';
import { SessionAuthService } from '../session/service.js';
import type { SessionGate } from '../session/gate.js';
import { ChallengeCapReached, FsChallengeStore, type IssuedChallenge } from '../session/challenge-store.js';
import { FsUnboundLog } from '../session/unbound-log.js';
import type { FsSessionStore } from '../session/session-store.js';
import type { IdentityBindingStore } from '../oidc/binding-store.interface.js';
import type { CodeExchanger } from '../session/code-exchanger.js';
import type { IdTokenVerifier, VerifiedLogin } from '../session/id-token-verifier.js';
import { createRateLimiter } from '../session/rate-limiter.js';
import type { SessionAuthConfig } from '../session/config.js';
import { GOOGLE_ISSUER } from '../session/config.js';
import { EmailLinkService } from './email-link.js';
import type { SigninConfig } from './config.js';
import { OAUTH_FLOW_TTL_MS, OAuthLoginService } from './oauth.js';
import { SamlSso } from './saml.js';
import { githubProvider, oidcProvider, type LoginProvider } from './providers.js';
import { FsSigningKeyStore, SigningKeyService } from './signing-keys.js';
import { SsoRegistry, type SsoConnection } from './sso.js';
import { AuthError, ErrorCode } from '@xo/errors';

const MINUTE = 60_000;

/** The pieces that need `jose` or the network stay behind this seam, so the services themselves are plain and testable. */
export interface OidcFactory {
  exchanger(config: SessionAuthConfig): CodeExchanger | undefined;
  verifier(config: SessionAuthConfig): IdTokenVerifier;
}

export interface SigninBundle {
  readonly email: EmailLinkService;
  readonly oauth: OAuthLoginService;
  readonly keys: SigningKeyService;
  readonly sso: SsoRegistry;
  /** S8: SAML 2.0 connections (service-provider metadata, the assertion consumer). */
  readonly saml: SamlSso;
  readonly completer: SessionAuthService;
  readonly challenges: FsChallengeStore;
  /** A login challenge, rate limited; the same kind Google sign-in issues. */
  createChallenge(clientKey: string): Promise<IssuedChallenge>;
  /** What this instance can do, for `GET /auth/providers`. */
  providers(): Promise<{ emailLink: boolean; google: boolean; github: boolean; sso: boolean; signingKey: boolean }>;
}

export interface SigninDeps {
  readonly sessions: FsSessionStore;
  readonly bindings: IdentityBindingStore;
  /** Where the login challenges live: Google's sessions directory when Google sign-in owns one, so both see the same challenges. */
  readonly challengesDir: string;
  readonly mail?: SystemMail | undefined;
  readonly domainJoin?: DomainJoin;
  readonly onVerifiedAddress?: (identityId: string, email: string) => Promise<void>;
  readonly gate?: SessionGate;
  readonly google?: SessionAuthConfig | undefined;
  readonly oidc: OidcFactory;
  readonly fetch?: typeof fetch;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly now?: () => number;
  readonly githubBases?: { readonly webBase?: string; readonly apiBase?: string };
}

/** What the browser is redirected back to: `${XO_PUBLIC_BASE_URL}/auth/callback`. */
export function publicCallback(config: SigninConfig): string | undefined {
  return config.publicBaseUrl === undefined ? undefined : `${config.publicBaseUrl}/auth/callback`;
}

export function createSigninAuth(config: SigninConfig, d: SigninDeps): SigninBundle {
  const now = d.now ?? ((): number => Date.now());
  const never: IdTokenVerifier = {
    verify(): Promise<VerifiedLogin> {
      return Promise.reject(new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'ID tokens are not accepted here'));
    },
  };
  const challenges = new FsChallengeStore(d.challengesDir, { now });
  const completer = new SessionAuthService({
    challenges,
    sessions: d.sessions,
    verifier: never,
    bindings: d.bindings,
    unbound: new FsUnboundLog(d.challengesDir),
    limits: {
      challenge: createRateLimiter({ windowMs: MINUTE, max: 20 }),
      exchange: createRateLimiter({ windowMs: MINUTE, max: 10 }),
      refresh: createRateLimiter({ windowMs: MINUTE, max: 30 }),
    },
    selfSignup: config.selfSignup,
    selfSignupMaxPerDay: config.selfSignupMaxPerDay,
    now,
    ...(d.gate !== undefined ? { gate: d.gate } : {}),
    ...(d.domainJoin !== undefined ? { domainJoin: d.domainJoin } : {}),
    ...(d.onVerifiedAddress !== undefined ? { onVerifiedAddress: d.onVerifiedAddress } : {}),
  });

  const callback = publicCallback(config);
  const sso = new SsoRegistry(config.dir);
  const env = d.env ?? process.env;

  const github: LoginProvider | undefined =
    config.github === undefined
      ? undefined
      : githubProvider({ ...config.github, ...(d.fetch !== undefined ? { fetch: d.fetch } : {}), ...(d.githubBases ?? {}) });

  // Google through the redirect needs the OAuth client SECRET (the code is redeemed here), like the desktop code exchange.
  let google: LoginProvider | undefined;
  if (d.google?.clientSecret !== undefined) {
    const exchanger = d.oidc.exchanger(d.google);
    if (exchanger !== undefined)
      google = oidcProvider({
        id: 'google',
        authorizationEndpoint:
          d.google.issuer === GOOGLE_ISSUER
            ? 'https://accounts.google.com/o/oauth2/v2/auth'
            : new URL('/authorize', d.google.issuer).toString(),
        clientId: d.google.clientId,
        scope: 'openid email profile',
        extraParams: { prompt: 'select_account' },
        exchanger,
        verifier: d.oidc.verifier(d.google),
      });
  }

  async function ssoProvider(connectionId: string): Promise<LoginProvider | undefined> {
    const c: SsoConnection | undefined = await sso.get(connectionId);
    if (c === undefined || c.protocol !== 'oidc') return undefined; // SAML connections sign in through auth/signin/saml.ts
    const secret = env[c.clientSecretEnv];
    if (secret === undefined || secret.trim() === '') return undefined; // the operator has not provided the secret: not set up
    const cfg: SessionAuthConfig = {
      clientId: c.clientId,
      issuer: c.issuer,
      acceptedIssuerClaims: [c.issuer],
      sessionsDir: config.sessionsDir,
      bindingsDir: config.bindingsDir,
      ...(c.jwksUri !== undefined ? { jwksUri: c.jwksUri } : {}),
      clientSecret: secret.trim(),
      tokenUri: c.tokenEndpoint,
      selfSignup: false,
      selfSignupMaxPerDay: 0,
    };
    const exchanger = d.oidc.exchanger(cfg);
    if (exchanger === undefined) return undefined;
    return oidcProvider({
      id: `sso:${c.id}`,
      authorizationEndpoint: c.authorizationEndpoint,
      clientId: c.clientId,
      ...(c.scopes !== undefined ? { scope: c.scopes } : {}),
      exchanger,
      verifier: d.oidc.verifier(cfg),
      accept: (login) => {
        // The provider must vouch for an address at one of THIS connection's domains: nobody signs in through a company's
        // provider as a person of another company.
        const email = login.address?.email?.toLowerCase();
        const domain = email?.slice(email.lastIndexOf('@') + 1);
        if (email === undefined || domain === undefined || !c.domains.includes(domain) || login.address?.emailVerified === false)
          throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this sign-in is not valid for that organization');
        return { ...login, address: { ...login.address, emailVerified: true }, provision: c.autoProvision === true };
      },
    });
  }

  const challengeLimit = createRateLimiter({ windowMs: MINUTE, max: 20, now });
  const requestLimit = createRateLimiter({ windowMs: MINUTE, max: 10, now });
  const email = new EmailLinkService({
    dir: config.dir,
    completer,
    mail: d.mail,
    publicBaseUrl: config.publicBaseUrl,
    requestLimit,
    perAddressLimit: createRateLimiter({ windowMs: 60 * MINUTE, max: 5, now }),
    verifyLimit: createRateLimiter({ windowMs: MINUTE, max: 20, now }),
    now,
  });
  const saml = new SamlSso({ dir: config.dir, publicApiUrl: config.publicApiUrl, flowTtlMs: OAUTH_FLOW_TTL_MS, now });
  const oauth = new OAuthLoginService({
    dir: config.dir,
    completer,
    publicRedirectUri: callback,
    github,
    google,
    sso,
    ssoProvider,
    saml,
    startLimit: createRateLimiter({ windowMs: MINUTE, max: 20, now }),
    completeLimit: createRateLimiter({ windowMs: MINUTE, max: 20, now }),
    now,
  });
  const keys = new SigningKeyService({
    store: new FsSigningKeyStore(config.dir),
    bindings: d.bindings,
    challenges,
    completer,
    signInLimit: createRateLimiter({ windowMs: MINUTE, max: 10, now }),
    now,
  });

  return {
    email,
    oauth,
    keys,
    sso,
    saml,
    completer,
    challenges,
    async createChallenge(clientKey) {
      if (!challengeLimit.allow(clientKey)) throw new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');
      try {
        return await challenges.create();
      } catch (cause) {
        if (cause instanceof ChallengeCapReached) throw new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');
        throw cause;
      }
    },
    async providers() {
      return {
        emailLink: email.available,
        google: google !== undefined && callback !== undefined,
        github: github !== undefined && callback !== undefined,
        sso: callback !== undefined && (await sso.list()).length > 0,
        signingKey: true,
      };
    },
  };
}
