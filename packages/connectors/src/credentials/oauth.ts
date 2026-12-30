/**
 * UW-9 (ADR 0036) — OAuth 2.0 authorization code with PKCE (RFC 7636, S256), for the providers XO connects to.
 *
 * Least privilege (UAC-14). XO never asks for scopes by name: it asks for CAPABILITIES (`message.send`), and each provider maps a
 * capability to the narrowest scope that does it (`gmail.send`, `Mail.Send`), plus the identity scopes needed to know which account
 * was connected. After consent, the granted scopes must include every one a capability needs AND must not exceed what was asked
 * for (OpenID identity scopes aside); a broader grant is refused and not stored.
 *
 * Every request to a provider goes through `egress`: HTTPS only, to that provider's hosts only, to a vetted, pinned address, with
 * no redirects followed. Provider facts (endpoints, scopes, revocation) and their sources are in docs/CREDENTIALS.md.
 */
import { createHash, randomBytes } from 'node:crypto';
import { egress, type EgressDeps, type EgressPolicy } from '../egress.js';
import { ConnectorError } from '../types.js';

/**
 * `mail.lookup` (UW-10, ADR 0041 amended): find an earlier send by its Message-ID before deciding an uncertain outcome. Separate from
 * `message.send` and optional: a connection without it treats an uncertain send like the send-only tier (it waits for a person).
 */
/**
 * `mail.read` (Phase 1.1, ADR 0068): read the messages of a mailbox, with their attachments, to bring them in as sources. Never
 * sends, moves, flags or deletes.
 */
/**
 * `directory.read` (K9): read the organization's people (name, work address, title, department, manager, whether the account is
 * on) and, with Microsoft, whether they are out of office in the coming days, so an approval reaches the right person. Never
 * writes, never reads a mailbox or a calendar's events.
 */
/**
 * `files.write` (G2g): file a workflow's documents into the person's drive, in folders XO makes there, and read each one back. Never
 * reads, changes or deletes anything else in the drive.
 */
export type OAuthCapability =
  'message.send' | 'files.read' | 'mail.lookup' | 'mail.read' | 'forms.read' | 'directory.read' | 'calendar.read' | 'files.write';
export const OAUTH_CAPABILITIES: readonly OAuthCapability[] = [
  'message.send',
  'files.read',
  'mail.lookup',
  'mail.read',
  'forms.read',
  'directory.read',
  'calendar.read',
  'files.write',
];

export interface OAuthClientConfig {
  readonly clientId: string;
  /** Confidential web clients send it on the token request; a public client (PKCE only) has none. */
  readonly clientSecret?: string;
  /** Microsoft: `common`, `organizations`, `consumers` or a tenant id. Ignored by Google. */
  readonly tenant?: string;
}

export interface OAuthProvider {
  readonly id: 'google' | 'microsoft';
  readonly displayName: string;
  readonly hosts: readonly string[];
  authorizeUrl(c: OAuthClientConfig): string;
  tokenUrl(c: OAuthClientConfig): string;
  /** Absent: the provider has no endpoint a client can call to revoke a grant (consent must be withdrawn at the provider). */
  revokeUrl?: string;
  /** Scopes that identify the account and make offline (refresh) access possible. */
  readonly identityScopes: readonly string[];
  /** A capability a provider has no scope for is absent: asking for it is refused. */
  readonly capabilityScopes: Readonly<Partial<Record<OAuthCapability, readonly string[]>>>;
  /** Extra authorization parameters (offline access, forced consent). */
  readonly authorizeParams: Readonly<Record<string, string>>;
  /** OpenID scopes a provider may report though they were implied (never counted as "more than asked for"). */
  readonly implicitScopes: readonly string[];
  normalizeScope(raw: string): string;
  /** The issuer an id_token from this client must name. */
  issuerOk(iss: string, c: OAuthClientConfig, claims: Readonly<Record<string, unknown>>): boolean;
}

const MS_LOGIN = 'login.microsoftonline.com';

export const GOOGLE: OAuthProvider = {
  id: 'google',
  displayName: 'Google',
  hosts: ['accounts.google.com', 'oauth2.googleapis.com'],
  authorizeUrl: () => 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUrl: () => 'https://oauth2.googleapis.com/token',
  revokeUrl: 'https://oauth2.googleapis.com/revoke',
  identityScopes: ['openid', 'email'],
  // gmail.send: send only, no read or modify of the mailbox (a "sensitive" scope: verification, no security assessment).
  // drive.readonly (UW-12a part 2, source connections): see and download Drive files, no change. Google classes it as RESTRICTED:
  // an app outside testing needs Google's verification and a security assessment. (drive.file would be narrower, but only reaches
  // files the person opens through Google's Picker in a browser, not a folder synced in the background.)
  capabilityScopes: {
    'message.send': ['https://www.googleapis.com/auth/gmail.send'],
    'files.read': ['https://www.googleapis.com/auth/drive.readonly'],
    // mail.lookup: messages.list with q=rfc822msgid:<id>. The `q` parameter is not allowed with gmail.metadata, so the narrowest scope
    // that can search is gmail.readonly (checked against the messages.list reference, 2026-11-22). Google classes it as RESTRICTED.
    'mail.lookup': ['https://www.googleapis.com/auth/gmail.readonly'],
    // mail.read: messages.list and messages.get with format=raw. gmail.readonly is the narrowest scope that returns the raw message.
    'mail.read': ['https://www.googleapis.com/auth/gmail.readonly'],
    // forms.read (K14): forms.responses.list, so a Google Form in a connected folder is read as its responses. drive.readonly reads
    // a form's questions but not its responses; forms.responses.readonly is the one read-only scope that does (Forms API reference,
    // 2026-12). Google classes it as SENSITIVE.
    'forms.read': ['https://www.googleapis.com/auth/forms.responses.readonly'],
    // directory.read (K9): users.list with projection=full (organizations, relations) in the Admin SDK Directory API. The consenting
    // person must be a Workspace administrator with the Users > Read privilege; admin.directory.user.readonly is the read-only scope.
    'directory.read': ['https://www.googleapis.com/auth/admin.directory.user.readonly'],
    // calendar.read (K2): events.list on the calendars a person chooses. calendar.events.readonly reads events and nothing else (not
    // the calendar list's settings, not free/busy of others); Google classes it as SENSITIVE.
    'calendar.read': ['https://www.googleapis.com/auth/calendar.events.readonly'],
    // files.write (G2g): files.create and files.get on files and folders the app made. drive.file reaches only what the app created
    // (or a person opened with it), so XO files into folders it makes and never sees the rest of the drive; a person may move those
    // folders anywhere in their drive and XO still reaches them. Google classes it as NON-SENSITIVE (no verification of the scope).
    'files.write': ['https://www.googleapis.com/auth/drive.file'],
  },
  // offline: a refresh token; consent: Google issues the refresh token only on a consent screen. No include_granted_scopes: a
  // grant never silently picks up scopes from an earlier consent.
  authorizeParams: { access_type: 'offline', prompt: 'consent' },
  implicitScopes: [
    'openid',
    'email',
    'https://www.googleapis.com/auth/userinfo.email',
    'profile',
    'https://www.googleapis.com/auth/userinfo.profile',
  ],
  normalizeScope: (s) => s,
  issuerOk: (iss) => iss === 'https://accounts.google.com' || iss === 'accounts.google.com',
};

export const MICROSOFT: OAuthProvider = {
  id: 'microsoft',
  displayName: 'Microsoft',
  hosts: [MS_LOGIN],
  authorizeUrl: (c) => `https://${MS_LOGIN}/${encodeURIComponent(c.tenant ?? 'common')}/oauth2/v2.0/authorize`,
  tokenUrl: (c) => `https://${MS_LOGIN}/${encodeURIComponent(c.tenant ?? 'common')}/oauth2/v2.0/token`,
  identityScopes: ['openid', 'email', 'offline_access'],
  // Mail.Send (delegated): send mail as the signed-in user; no read of the mailbox. A bare name means Microsoft Graph.
  // Files.Read.All (delegated, UW-12a part 2): read the files the signed-in person can access, including SharePoint libraries and
  // shared folders; no write. (Files.Read reaches only their own OneDrive.) Delegated: never more than the person can see.
  // mail.lookup: GET /me/messages?$filter=internetMessageId eq '…'. Mail.ReadBasic is the least-privileged delegated permission for
  // listing messages and excludes body, preview and attachments (checked against the Graph references, 2026-11-22).
  // mail.read: /me/mailFolders/{id}/messages and /me/messages/{id}/$value. Mail.Read is the least-privileged permission that returns
  // bodies and attachments; it works for personal Outlook.com / Hotmail accounts as well as work and school ones.
  capabilityScopes: {
    'message.send': ['Mail.Send'],
    'files.read': ['Files.Read.All'],
    'mail.lookup': ['Mail.ReadBasic'],
    'mail.read': ['Mail.Read'],
    // directory.read (K9): GET /users with jobTitle, department, accountEnabled and $expand=manager needs User.Read.All (delegated,
    // admin consent); out of office comes from POST /me/calendar/getSchedule, whose least-privileged delegated permission is
    // Calendars.ReadBasic (free/busy and "oof", never an event's subject or body).
    'directory.read': ['User.Read.All', 'Calendars.ReadBasic'],
    // calendar.read (K2): GET /me/calendars/{id}/events (series masters and single events, with their recurrence, attendees and
    // body preview). Calendars.Read is the least-privileged delegated permission that returns an event's subject and body.
    'calendar.read': ['Calendars.Read'],
    // files.write (G2g): PUT /me/drive/root:/{path}:/content and createUploadSession into the signed-in person's own OneDrive, then GET
    // the item back. Files.ReadWrite (delegated) is the least-privileged permission that writes into folders of their own choosing
    // (Files.ReadWrite.AppFolder keeps to one folder named after the app, which a person cannot move out of it); no SharePoint
    // library and no one else's files (that would be Files.ReadWrite.All).
    'files.write': ['Files.ReadWrite'],
  },
  authorizeParams: { prompt: 'select_account' },
  implicitScopes: ['openid', 'email', 'profile', 'offline_access'],
  normalizeScope: (s) => (s.toLowerCase().startsWith('https://graph.microsoft.com/') ? s.slice('https://graph.microsoft.com/'.length) : s),
  issuerOk: (iss, c, claims) => {
    const tid = typeof claims['tid'] === 'string' ? claims['tid'] : '';
    if (c.tenant !== undefined && !['common', 'organizations', 'consumers'].includes(c.tenant))
      return iss === `https://${MS_LOGIN}/${c.tenant}/v2.0`;
    return /^[0-9a-f-]{36}$/i.test(tid) && iss === `https://${MS_LOGIN}/${tid}/v2.0`;
  },
};

export const OAUTH_PROVIDERS: Readonly<Record<OAuthProvider['id'], OAuthProvider>> = { google: GOOGLE, microsoft: MICROSOFT };

const b64url = (b: Buffer): string => b.toString('base64url');

export interface Pkce {
  readonly verifier: string;
  readonly challenge: string;
}
/** 32 random bytes → a 43-character verifier (RFC 7636 §4.1); S256 challenge (§4.2). */
export function newPkce(): Pkce {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier, 'ascii').digest()) };
}
export const newState = (): string => b64url(randomBytes(32));

/** The scopes to ask for: identity plus each capability's narrowest scope, deduplicated, in a stable order. */
export function requestedScopes(p: OAuthProvider, capabilities: readonly OAuthCapability[]): string[] {
  if (capabilities.length === 0) throw new ConnectorError('DENIED', 'name at least one capability to connect for');
  const out = new Set(p.identityScopes);
  for (const c of capabilities) {
    const s = p.capabilityScopes[c];
    if (s === undefined) throw new ConnectorError('DENIED', `${p.displayName} has no scope for capability "${c}"`);
    for (const x of s) out.add(x);
  }
  return [...out];
}

export function authorizationUrl(
  p: OAuthProvider,
  c: OAuthClientConfig,
  a: {
    readonly redirectUri: string;
    readonly state: string;
    readonly codeChallenge: string;
    readonly scopes: readonly string[];
    readonly loginHint?: string;
  },
): string {
  const u = new URL(p.authorizeUrl(c));
  u.searchParams.set('client_id', c.clientId);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('redirect_uri', a.redirectUri);
  u.searchParams.set('scope', a.scopes.join(' '));
  u.searchParams.set('state', a.state);
  u.searchParams.set('code_challenge', a.codeChallenge);
  u.searchParams.set('code_challenge_method', 'S256');
  for (const [k, v] of Object.entries(p.authorizeParams)) u.searchParams.set(k, v);
  if (a.loginHint !== undefined) u.searchParams.set('login_hint', a.loginHint);
  return u.toString();
}

export type ScopeVerdict =
  | { readonly ok: true; readonly granted: readonly string[] }
  | { readonly ok: false; readonly missing: readonly string[]; readonly extra: readonly string[] };

/** UAC-14: the grant covers what the capabilities need and is no broader than what was asked for. */
export function checkGrantedScopes(p: OAuthProvider, requested: readonly string[], grantedRaw: readonly string[]): ScopeVerdict {
  const norm = (xs: readonly string[]): Set<string> => new Set(xs.map((x) => p.normalizeScope(x).toLowerCase()));
  const granted = norm(grantedRaw);
  const asked = norm(requested);
  const implicit = norm(p.implicitScopes);
  const needed = [...asked].filter((s) => !implicit.has(s));
  const missing = needed.filter((s) => !granted.has(s));
  const extra = [...granted].filter((s) => !asked.has(s) && !implicit.has(s));
  if (missing.length > 0 || extra.length > 0) return { ok: false, missing, extra };
  return { ok: true, granted: [...grantedRaw].map((x) => p.normalizeScope(x)).sort() };
}

export interface TokenSet {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresInSec: number;
  /** As the provider reported them (absent: the provider did not say, so the requested set stands — checked again on use). */
  readonly scopes?: readonly string[];
  readonly idTokenClaims?: Readonly<Record<string, unknown>>;
}

export class OAuthError extends Error {
  constructor(
    /** `invalid_grant`: the code or refresh token is no longer valid (revoked, expired, reused). */
    readonly code: 'invalid_grant' | 'provider_error' | 'malformed_response' | 'unreachable',
    message: string,
  ) {
    super(message);
  }
}

const policyOf = (p: OAuthProvider): EgressPolicy => ({ allowedHosts: p.hosts, maxRequestBytes: 16_384, maxResponseBytes: 262_144 });

function decodeIdToken(jwt: string): Record<string, unknown> | undefined {
  const parts = jwt.split('.');
  if (parts.length !== 3) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as unknown;
    return typeof claims === 'object' && claims !== null && !Array.isArray(claims) ? (claims as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

async function tokenRequest(
  p: OAuthProvider,
  c: OAuthClientConfig,
  form: Record<string, string>,
  deps: EgressDeps,
  timeoutMs: number,
): Promise<TokenSet> {
  const body = new URLSearchParams({
    client_id: c.clientId,
    ...(c.clientSecret !== undefined ? { client_secret: c.clientSecret } : {}),
    ...form,
  });
  let res;
  try {
    res = await egress(
      {
        url: p.tokenUrl(c),
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: body.toString(),
        signal: AbortSignal.timeout(timeoutMs),
      },
      policyOf(p),
      deps,
    );
  } catch (e) {
    if (e instanceof ConnectorError && e.code === 'DENIED') throw e; // a policy refusal is not "unreachable"
    throw new OAuthError('unreachable', `${p.displayName} could not be reached`);
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(res.body) as Record<string, unknown>;
  } catch {
    throw new OAuthError('malformed_response', `${p.displayName} answered with something that is not JSON (status ${res.status})`);
  }
  if (res.status !== 200) {
    // Only the error CODE is kept: an error description can echo the request.
    const code = typeof json['error'] === 'string' ? json['error'] : 'error';
    throw new OAuthError(
      code === 'invalid_grant' ? 'invalid_grant' : 'provider_error',
      `${p.displayName} refused the token request (${code})`,
    );
  }
  const access = json['access_token'];
  const expires = Number(json['expires_in']);
  if (typeof access !== 'string' || access === '' || !Number.isFinite(expires) || expires <= 0)
    throw new OAuthError('malformed_response', `${p.displayName} returned no usable access token`);
  if (typeof json['token_type'] === 'string' && json['token_type'].toLowerCase() !== 'bearer')
    throw new OAuthError('malformed_response', `${p.displayName} returned a "${json['token_type']}" token; only bearer tokens are used`);
  const claims = typeof json['id_token'] === 'string' ? decodeIdToken(json['id_token']) : undefined;
  return {
    accessToken: access,
    ...(typeof json['refresh_token'] === 'string' && json['refresh_token'] !== '' ? { refreshToken: json['refresh_token'] } : {}),
    expiresInSec: Math.min(expires, 86_400),
    ...(typeof json['scope'] === 'string' ? { scopes: json['scope'].split(/\s+/).filter((x) => x !== '') } : {}),
    ...(claims !== undefined ? { idTokenClaims: claims } : {}),
  };
}

export interface Account {
  /** The provider's stable id for the account (`sub`, or Microsoft's `oid`). */
  readonly id: string;
  readonly label?: string;
}

/**
 * The account a code exchange connected. The id_token came straight from the provider's token endpoint over TLS, which OpenID
 * Connect Core (§3.1.3.7) accepts in place of checking its signature; its audience and issuer are still checked here.
 */
export function accountOf(p: OAuthProvider, c: OAuthClientConfig, t: TokenSet): Account {
  const claims = t.idTokenClaims;
  if (claims === undefined) throw new OAuthError('malformed_response', `${p.displayName} returned no id_token, so the account is unknown`);
  const aud = claims['aud'];
  if (aud !== c.clientId && !(Array.isArray(aud) && aud.includes(c.clientId)))
    throw new OAuthError('malformed_response', 'the id_token is not for this client');
  if (typeof claims['iss'] !== 'string' || !p.issuerOk(claims['iss'], c, claims))
    throw new OAuthError('malformed_response', 'the id_token was not issued by the provider this client uses');
  const id = p.id === 'microsoft' && typeof claims['oid'] === 'string' ? claims['oid'] : claims['sub'];
  if (typeof id !== 'string' || id === '') throw new OAuthError('malformed_response', 'the id_token names no account');
  const label =
    typeof claims['email'] === 'string'
      ? claims['email']
      : typeof claims['preferred_username'] === 'string'
        ? claims['preferred_username']
        : undefined;
  return { id, ...(label !== undefined ? { label: label.slice(0, 320) } : {}) };
}

export interface OAuthDeps extends EgressDeps {
  readonly timeoutMs?: number;
}

export function exchangeCode(
  p: OAuthProvider,
  c: OAuthClientConfig,
  a: { readonly code: string; readonly codeVerifier: string; readonly redirectUri: string },
  deps: OAuthDeps = {},
): Promise<TokenSet> {
  return tokenRequest(
    p,
    c,
    { grant_type: 'authorization_code', code: a.code, code_verifier: a.codeVerifier, redirect_uri: a.redirectUri },
    deps,
    deps.timeoutMs ?? 15_000,
  );
}

export function refreshTokens(
  p: OAuthProvider,
  c: OAuthClientConfig,
  refreshToken: string,
  scopes: readonly string[],
  deps: OAuthDeps = {},
): Promise<TokenSet> {
  // Microsoft requires the scopes again on refresh; asking for the same set never widens it.
  return tokenRequest(
    p,
    c,
    { grant_type: 'refresh_token', refresh_token: refreshToken, ...(p.id === 'microsoft' ? { scope: scopes.join(' ') } : {}) },
    deps,
    deps.timeoutMs ?? 15_000,
  );
}

/** `performed` when the provider confirmed it; `not_available` when it has no revocation endpoint. */
export async function revokeAtProvider(
  p: OAuthProvider,
  token: string,
  deps: OAuthDeps = {},
): Promise<'performed' | 'not_available' | 'failed'> {
  if (p.revokeUrl === undefined) return 'not_available';
  try {
    const res = await egress(
      {
        url: p.revokeUrl,
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
        signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
      },
      policyOf(p),
      deps,
    );
    // 200 revoked; 400 invalid_token means it was already not valid — either way it no longer works.
    return res.status === 200 || res.status === 400 ? 'performed' : 'failed';
  } catch {
    return 'failed';
  }
}
