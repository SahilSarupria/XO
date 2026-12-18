/**
 * S8 — SAML 2.0 sign-in for a company whose identity provider speaks SAML (Okta, Entra ID, ADFS, Google Workspace, OneLogin,
 * PingFederate, ...). XO is the service provider; the browser flow is the one OAuth sign-in already uses, so Studio needs nothing
 * new:
 *
 *   POST /auth/oauth/start { provider: "sso", email }   a SAML connection serves the domain: the browser goes to the provider with
 *                                                       a signed-nothing AuthnRequest (HTTP-Redirect) and RelayState = the state
 *   ... the provider POSTs the SAMLResponse to /auth/saml/{connectionId}/acs ...
 *   the ACS checks it and sends the browser to the redirect URI with ?code=xosaml.<token>&state=<state>
 *   POST /auth/oauth/complete { state, code }          the verified sign-in becomes a session (`LoginCompleter`)
 *
 * What is checked (by `@node-saml/node-saml`, configured here, and then by XO):
 *  - the assertion is signed by one of the connection's certificates (an unsigned assertion is refused even in a signed response);
 *  - the response's issuer is the connection's entity id; the audience is this connection's service-provider entity id; the
 *    assertion is inside its time window (2 minutes of clock skew) and at most 10 minutes old;
 *  - it answers the request XO sent for THIS sign-in (InResponseTo, kept in `saml-cache` and consumed once, so two copies of a
 *    response cannot both be used, nor one meant for another browser's sign-in); each assertion id is accepted once;
 *  - the NameID is not transient (it is the person's identity here), and the address belongs to one of the connection's domains.
 * Sign-in started at the provider (IdP-initiated) is refused: nothing ties it to a browser that asked. Encrypted assertions and
 * signed requests are not offered.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SAML, ValidateInResponseTo, type CacheItem, type CacheProvider, type Profile } from '@node-saml/node-saml';
import { AuthError, ErrorCode, XoError } from '@xo/errors';
import type { VerifiedLogin } from '../session/id-token-verifier.js';
import type { SamlSsoConnection } from './sso.js';

export const SAML_ASSERTION_MAX_AGE_MS = 10 * 60 * 1000;
export const SAML_CLOCK_SKEW_MS = 2 * 60 * 1000;
const TRANSIENT = 'urn:oasis:names:tc:SAML:2.0:nameid-format:transient';
const EMAIL_FORMAT = 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
/** Where providers usually put the address, after the connection's own `emailAttribute`. */
const EMAIL_ATTRIBUTES = [
  'email',
  'mail',
  'emailAddress',
  'Email',
  'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  'urn:oid:0.9.2342.19200300.100.1.3',
];

const hash = (s: string): string => createHash('sha256').update(s).digest('hex');

/**
 * The request ids XO sent and the assertion ids it has accepted, as files (shared by every process using the sign-in folder).
 * Taking an id is an atomic rename, and remembering an assertion id an exclusive create, so of two concurrent copies only one
 * wins. Expired entries are swept as new ones are written.
 */
export class FsSamlCache implements CacheProvider {
  private writes = 0;
  constructor(
    private readonly dir: string,
    private readonly ttlMs: number,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private path(key: string): string {
    return join(this.dir, `${hash(key)}.json`);
  }

  private async read(path: string): Promise<{ value: string; createdAt: number; expiresAt: number } | undefined> {
    try {
      const r = JSON.parse(await readFile(path, 'utf8')) as { value?: unknown; createdAt?: unknown; expiresAt?: unknown };
      return typeof r.value === 'string' && typeof r.createdAt === 'number' && typeof r.expiresAt === 'number'
        ? { value: r.value, createdAt: r.createdAt, expiresAt: r.expiresAt }
        : undefined;
    } catch {
      return undefined;
    }
  }

  private async write(path: string, value: string, expiresAt: number, flag: 'w' | 'wx'): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if ((this.writes += 1) % 50 === 0) await this.sweep();
    const body = JSON.stringify({ value, createdAt: this.now(), expiresAt });
    if (flag === 'wx') {
      await writeFile(path, body, { flag: 'wx', mode: 0o600 });
      return;
    }
    const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, body, { mode: 0o600 });
    await rename(tmp, path);
  }

  async saveAsync(key: string, value: string): Promise<CacheItem | null> {
    const createdAt = this.now();
    await this.write(this.path(key), value, createdAt + this.ttlMs, 'w');
    return { value, createdAt };
  }

  async getAsync(key: string): Promise<string | null> {
    const r = await this.read(this.path(key));
    return r !== undefined && r.expiresAt > this.now() ? r.value : null;
  }

  async removeAsync(key: string | null): Promise<string | null> {
    if (key === null) return null;
    const value = await this.getAsync(key);
    await unlink(this.path(key)).catch(() => undefined);
    return value;
  }

  async consumeAsync(key: string): Promise<string | null> {
    const taken = `${this.path(key)}.${randomBytes(6).toString('hex')}.taken`;
    try {
      await rename(this.path(key), taken);
    } catch {
      return null;
    }
    const r = await this.read(taken);
    await unlink(taken).catch(() => undefined);
    return r !== undefined && r.expiresAt > this.now() ? r.value : null;
  }

  async saveIfAbsentAsync(key: string, value: string, expiresAtMs: number): Promise<boolean> {
    const path = this.path(key);
    try {
      await this.write(path, value, Math.max(expiresAtMs, this.now() + 1000), 'wx');
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const held = await this.read(path);
    if (held !== undefined && held.expiresAt > this.now()) return false;
    // an expired entry gives way, once: whoever removes it first may write
    const stale = `${path}.${randomBytes(6).toString('hex')}.stale`;
    try {
      await rename(path, stale);
      await unlink(stale).catch(() => undefined);
      await this.write(path, value, Math.max(expiresAtMs, this.now() + 1000), 'wx');
      return true;
    } catch {
      return false;
    }
  }

  async sweep(): Promise<void> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return;
    }
    const now = this.now();
    for (const n of names) {
      if (!n.endsWith('.json')) continue;
      const r = await this.read(join(this.dir, n));
      if (r === undefined || r.expiresAt <= now) await unlink(join(this.dir, n)).catch(() => undefined);
    }
  }
}

/** Why a SAML sign-in was refused, as the error code the browser is sent back with (never the provider's free text). */
export type SamlRefusal = 'saml_invalid' | 'saml_wrong_domain' | 'saml_no_address' | 'saml_transient_id' | 'saml_not_set_up';

export class SamlSignInRefused extends Error {
  constructor(
    readonly code: SamlRefusal,
    message: string,
  ) {
    super(message);
  }
}

export class SamlSso {
  private readonly cache: FsSamlCache;

  constructor(
    private readonly deps: {
      readonly dir: string;
      /** The API's public address (`XO_PUBLIC_API_URL`, else `${XO_PUBLIC_BASE_URL}/api`). Absent: SAML cannot be offered. */
      readonly publicApiUrl: string | undefined;
      readonly flowTtlMs: number;
      readonly now?: () => number;
    },
  ) {
    this.cache = new FsSamlCache(join(deps.dir, 'saml-cache'), deps.flowTtlMs, deps.now);
  }

  private base(): string {
    if (this.deps.publicApiUrl === undefined)
      throw new XoError(
        ErrorCode.UNIMPLEMENTED,
        'SAML sign-in needs the API’s public address: set XO_PUBLIC_BASE_URL (or XO_PUBLIC_API_URL when the API has its own)',
      );
    return this.deps.publicApiUrl;
  }

  /** This connection's service-provider entity id: what the identity provider is configured with as the audience. */
  spEntityId(c: SamlSsoConnection): string {
    return `${this.base()}/auth/saml/${c.id}`;
  }

  /** Where the identity provider posts its response (the Assertion Consumer Service). */
  acsUrl(c: SamlSsoConnection): string {
    return `${this.base()}/auth/saml/${c.id}/acs`;
  }

  private saml(c: SamlSsoConnection, cache: CacheProvider, requestId: string): SAML {
    return new SAML({
      entryPoint: c.idpSsoUrl,
      issuer: this.spEntityId(c),
      callbackUrl: this.acsUrl(c),
      idpCert: [...c.idpCertificates],
      idpIssuer: c.idpEntityId,
      audience: this.spEntityId(c),
      wantAssertionsSigned: true,
      wantAuthnResponseSigned: false,
      validateInResponseTo: ValidateInResponseTo.always,
      rejectReplayedAssertions: true,
      requestIdExpirationPeriodMs: this.deps.flowTtlMs,
      maxAssertionAgeMs: SAML_ASSERTION_MAX_AGE_MS,
      acceptedClockSkewMs: SAML_CLOCK_SKEW_MS,
      cacheProvider: cache,
      generateUniqueId: () => requestId,
      identifierFormat: null,
      disableRequestedAuthnContext: true,
      signatureAlgorithm: 'sha256',
    });
  }

  /** A new request id: the AuthnRequest's ID, kept with the sign-in so only the response to it is accepted. */
  newRequestId(): string {
    return `_${randomBytes(20).toString('hex')}`;
  }

  /** The provider's sign-in URL carrying this request (HTTP-Redirect binding) and the sign-in's state as RelayState. */
  async authorizationUrl(c: SamlSsoConnection, relayState: string, requestId: string): Promise<string> {
    return this.saml(c, this.cache, requestId).getAuthorizeUrlAsync(relayState, {});
  }

  /** The service-provider metadata an administrator gives the identity provider (entity id, ACS, NameID formats). */
  metadata(c: SamlSsoConnection): string {
    return this.saml(c, this.cache, this.newRequestId()).generateServiceProviderMetadata(null, null);
  }

  /**
   * Checks a posted SAMLResponse against the request this sign-in sent (`requestId`) and returns who signed in. Throws
   * `SamlSignInRefused` with the reason.
   */
  async verify(c: SamlSsoConnection, samlResponse: string, requestId: string): Promise<VerifiedLogin> {
    let consumed: string | undefined;
    const cache: CacheProvider = {
      saveAsync: (k, v) => this.cache.saveAsync(k, v),
      getAsync: (k) => this.cache.getAsync(k),
      removeAsync: (k) => this.cache.removeAsync(k),
      saveIfAbsentAsync: (k, v, e) => this.cache.saveIfAbsentAsync(k, v, e),
      consumeAsync: async (k) => {
        consumed = k;
        return this.cache.consumeAsync(k);
      },
    };
    let profile: Profile | null;
    try {
      ({ profile } = await this.saml(c, cache, requestId).validatePostResponseAsync({ SAMLResponse: samlResponse }));
    } catch (e) {
      throw new SamlSignInRefused('saml_invalid', `the SAML response was refused: ${(e as Error).message.slice(0, 200)}`);
    }
    // the response must answer THIS browser's request, not another pending one (a response delivered to the wrong browser)
    if (profile === null || consumed !== requestId)
      throw new SamlSignInRefused('saml_invalid', 'the SAML response does not answer this sign-in');
    if (profile.nameIDFormat === TRANSIENT)
      throw new SamlSignInRefused(
        'saml_transient_id',
        'the identity provider sends a transient NameID; configure it to send a persistent one or the email address',
      );
    const subject = typeof profile.nameID === 'string' ? profile.nameID.trim() : '';
    if (subject === '' || subject.length > 255) throw new SamlSignInRefused('saml_invalid', 'the SAML response names no one');
    const email = addressOf(profile, c);
    if (email === undefined) throw new SamlSignInRefused('saml_no_address', 'the SAML response carries no email address');
    const domain = email.slice(email.lastIndexOf('@') + 1);
    if (!c.domains.includes(domain)) throw new SamlSignInRefused('saml_wrong_domain', 'this sign-in is not valid for that organization');
    // the connection's provider is the authority for its domains, as with an OpenID Connect connection
    return { issuer: `saml:${c.idpEntityId}`, subject, address: { email, emailVerified: true } };
  }
}

function addressOf(profile: Profile, c: SamlSsoConnection): string | undefined {
  const first = (v: unknown): string | undefined => {
    const s = Array.isArray(v) ? v.find((x) => typeof x === 'string') : v;
    return typeof s === 'string' ? s : undefined;
  };
  const candidates = [...(c.emailAttribute !== undefined ? [c.emailAttribute] : []), ...EMAIL_ATTRIBUTES].map((a) => first(profile[a]));
  if (profile.nameIDFormat === EMAIL_FORMAT || (typeof profile.nameID === 'string' && profile.nameID.includes('@')))
    candidates.push(profile.nameID);
  for (const raw of candidates) {
    const e = raw?.trim().toLowerCase();
    if (e !== undefined && e.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return e;
  }
  return undefined;
}

/** For the ACS route: a refusal that is not the sign-in's fault (no flow) gets no redirect, only this. */
export function samlFlowInvalid(): AuthError {
  return new AuthError(ErrorCode.AUTH_CHALLENGE_INVALID, 'the sign-in attempt is invalid or has expired; start again');
}
