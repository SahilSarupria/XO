import { createHash, randomBytes } from 'node:crypto';
import { pinnedFetch } from './pinned-fetch.js';
import { ConnectorError } from './types.js';

/**
 * ADR 0130 — signing in to an app that offers a connector, the way the Model Context Protocol says: the app names who signs people in
 * (RFC 9728), that service describes itself (RFC 8414), XO makes itself known there (a client document of its own, or RFC 7591), a person
 * agrees in their browser (OAuth 2.1 with PKCE), and what comes back is for this app alone (RFC 8707).
 *
 * Addresses in these documents come from outside. Each is fetched through {@link pinnedFetch} (public addresses only, no redirects), has
 * to be https, and is read up to a small limit.
 */
export interface McpSignIn {
  /** What the token is for: the app's own address, as it names itself. */
  readonly resource: string;
  readonly issuer: string;
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly registrationEndpoint?: string;
  readonly revocationEndpoint?: string;
  /** Asked for where the app names what it needs. */
  readonly scope?: string;
  /** It takes the address of a document as the client's id. */
  readonly takesClientDocument: boolean;
  /** It says who it is when it sends the person back (RFC 9207). */
  readonly namesItself: boolean;
}
export interface McpClient {
  readonly clientId: string;
  readonly clientSecret?: string;
  /** How the secret goes to the token endpoint. */
  readonly secretIn?: 'body' | 'header';
}
export interface McpTokens {
  readonly accessToken: string;
  readonly refreshToken?: string;
  readonly expiresAt?: string;
  readonly scope?: string;
}
const MAX = 256 * 1024;
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Rec) : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const refuse = (m: string): never => {
  throw new ConnectorError('DENIED', m, 'none');
};

async function http(
  url: URL,
  allowPrivate: boolean,
  init: { method: string; headers?: Record<string, string>; body?: string } = { method: 'GET' },
): Promise<{ readonly status: number; readonly body: Rec }> {
  if (url.protocol !== 'https:' && !allowPrivate) refuse('the app names a sign-in address that is not https');
  const res = await pinnedFetch(
    url,
    {
      method: init.method,
      headers: { accept: 'application/json', ...(init.headers ?? {}) },
      ...(init.body !== undefined ? { body: init.body } : {}),
      signal: AbortSignal.timeout(20_000),
    },
    { allowPrivate },
  );
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const r = await reader?.read();
    if (r === undefined || r.done) break;
    n += r.value.byteLength;
    if (n > MAX) {
      await reader?.cancel();
      return refuse('the app’s sign-in answered with more than XO reads');
    }
    chunks.push(r.value);
  }
  try {
    return { status: res.status, body: rec(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown) };
  } catch {
    return { status: res.status, body: {} };
  }
}
/** `https://a/b` → `https://a/.well-known/<name>/b`, then without the path. */
const wellKnown = (at: URL, name: string): URL[] => {
  const path = at.pathname.replace(/\/+$/, '');
  return [...new Set([`${at.origin}/.well-known/${name}${path}`, `${at.origin}/.well-known/${name}`])].map((u) => new URL(u));
};
const addressIn = (v: unknown, allowPrivate: boolean): string | undefined => {
  const s = str(v);
  if (s === undefined || s.length > 2000) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || (allowPrivate && u.protocol === 'http:') ? s : undefined;
  } catch {
    return undefined;
  }
};
/** The parameters of a Bearer challenge. */
export function challengeOf(header: string): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const m of header.matchAll(/([a-z_]+)\s*=\s*(?:"([^"]*)"|([^\s,"]+))/gi)) out[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? '';
  return out;
}

/** Where to sign in for this app; undefined when it does not say. */
export async function findMcpSignIn(server: URL, challenge: string, allowPrivate = false): Promise<McpSignIn | undefined> {
  const asked = challengeOf(challenge);
  const named = addressIn(asked['resource_metadata'], allowPrivate);
  let about: Rec = {};
  for (const u of [...(named !== undefined ? [new URL(named)] : []), ...wellKnown(server, 'oauth-protected-resource')]) {
    const r = await http(u, allowPrivate).catch(() => undefined);
    if (r?.status === 200 && Object.keys(r.body).length > 0) {
      about = r.body;
      break;
    }
  }
  const resource = str(about['resource']);
  // a document that speaks for another place would have XO ask for a token that opens that place
  if (resource !== undefined) {
    let there: URL | undefined;
    try {
      there = new URL(resource);
    } catch {
      return refuse('the app’s sign-in names no address');
    }
    const under = there.pathname.replace(/\/+$/, '');
    if (there.origin !== server.origin || !(server.pathname === under || server.pathname.startsWith(`${under}/`) || under === ''))
      return refuse('the app’s sign-in is for another address than this one');
  }
  const servers = Array.isArray(about['authorization_servers']) ? about['authorization_servers'] : [];
  // before RFC 9728 an app signed people in itself
  const issuer = addressIn(servers[0], allowPrivate) ?? (Object.keys(about).length === 0 ? server.origin : undefined);
  if (issuer === undefined) return undefined;
  const at = new URL(issuer);
  let meta: Rec | undefined;
  const oidc = `${at.origin}${at.pathname.replace(/\/+$/, '')}/.well-known/openid-configuration`;
  for (const u of [...wellKnown(at, 'oauth-authorization-server'), ...wellKnown(at, 'openid-configuration'), new URL(oidc)]) {
    const r = await http(u, allowPrivate).catch(() => undefined);
    if (r?.status === 200 && str(r.body['authorization_endpoint']) !== undefined) {
      meta = r.body;
      break;
    }
  }
  if (meta === undefined) return undefined;
  if (str(meta['issuer']) !== undefined && str(meta['issuer'])!.replace(/\/+$/, '') !== issuer.replace(/\/+$/, ''))
    return refuse('whoever signs people in for this app says it is somebody else');
  const authorizationEndpoint = addressIn(meta['authorization_endpoint'], allowPrivate);
  const tokenEndpoint = addressIn(meta['token_endpoint'], allowPrivate);
  if (authorizationEndpoint === undefined || tokenEndpoint === undefined) return undefined;
  const methods = meta['code_challenge_methods_supported'];
  if (Array.isArray(methods) && !methods.includes('S256'))
    return refuse('the app’s sign-in lacks the protection XO needs (PKCE with S256)');
  const scopes = [...(Array.isArray(about['scopes_supported']) ? about['scopes_supported'] : [])].filter(
    (s): s is string => typeof s === 'string',
  );
  const scope = str(asked['scope']) ?? (scopes.length > 0 ? scopes.join(' ') : undefined);
  const registrationEndpoint = addressIn(meta['registration_endpoint'], allowPrivate);
  const revocationEndpoint = addressIn(meta['revocation_endpoint'], allowPrivate);
  return {
    resource: resource ?? server.href,
    issuer,
    authorizationEndpoint,
    tokenEndpoint,
    ...(registrationEndpoint !== undefined ? { registrationEndpoint } : {}),
    ...(revocationEndpoint !== undefined ? { revocationEndpoint } : {}),
    ...(scope !== undefined ? { scope: scope.slice(0, 2000) } : {}),
    takesClientDocument: meta['client_id_metadata_document_supported'] === true,
    namesItself: meta['authorization_response_iss_parameter_supported'] === true,
  };
}
/** What XO says of itself, in its client document and when it registers. */
export const mcpClientMetadata = (redirectUri: string, clientUri?: string): Rec => ({
  client_name: 'XO',
  ...(clientUri !== undefined ? { client_uri: clientUri } : {}),
  redirect_uris: [redirectUri],
  grant_types: ['authorization_code', 'refresh_token'],
  response_types: ['code'],
  token_endpoint_auth_method: 'none',
});
/** Makes XO known to whoever signs people in for the app; undefined when that takes a client id a person fetches there. */
export async function registerMcpClient(
  s: McpSignIn,
  redirectUri: string,
  o: { readonly clientDocument?: string; readonly clientUri?: string; readonly allowPrivate?: boolean } = {},
): Promise<McpClient | undefined> {
  if (s.takesClientDocument && o.clientDocument?.startsWith('https://') === true) return { clientId: o.clientDocument };
  if (s.registrationEndpoint === undefined) return undefined;
  const r = await http(new URL(s.registrationEndpoint), o.allowPrivate === true, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...mcpClientMetadata(redirectUri, o.clientUri), ...(s.scope !== undefined ? { scope: s.scope } : {}) }),
  });
  const clientId = str(r.body['client_id']);
  if (r.status >= 400 || clientId === undefined)
    return refuse(
      `the app does not let XO make itself known there${str(r.body['error_description']) !== undefined ? `: ${str(r.body['error_description'])!.slice(0, 200)}` : ''}`,
    );
  const clientSecret = str(r.body['client_secret']);
  return {
    clientId,
    ...(clientSecret !== undefined && r.body['token_endpoint_auth_method'] !== 'none'
      ? { clientSecret, secretIn: r.body['token_endpoint_auth_method'] === 'client_secret_post' ? ('body' as const) : ('header' as const) }
      : {}),
  };
}
export const newVerifier = (): string => randomBytes(48).toString('base64url');
export function mcpAuthorizationUrl(
  s: McpSignIn,
  c: McpClient,
  p: { readonly redirectUri: string; readonly state: string; readonly verifier: string },
): string {
  const u = new URL(s.authorizationEndpoint);
  for (const [k, v] of Object.entries({
    response_type: 'code',
    client_id: c.clientId,
    redirect_uri: p.redirectUri,
    state: p.state,
    code_challenge: createHash('sha256').update(p.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    resource: s.resource,
    ...(s.scope !== undefined ? { scope: s.scope } : {}),
  }))
    u.searchParams.set(k, v);
  return u.href;
}
export class McpSignInRefused extends ConnectorError {
  constructor(m: string) {
    super('DENIED', m, 'none');
    this.name = 'McpSignInRefused';
  }
}
async function tokens(s: McpSignIn, c: McpClient, form: Record<string, string>, allowPrivate: boolean, now: Date): Promise<McpTokens> {
  const body = new URLSearchParams({ ...form, resource: s.resource });
  const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
  if (c.clientSecret !== undefined && c.secretIn !== 'body')
    headers['authorization'] =
      `Basic ${Buffer.from(`${encodeURIComponent(c.clientId)}:${encodeURIComponent(c.clientSecret)}`).toString('base64')}`;
  else {
    body.set('client_id', c.clientId);
    if (c.clientSecret !== undefined) body.set('client_secret', c.clientSecret);
  }
  const r = await http(new URL(s.tokenEndpoint), allowPrivate, { method: 'POST', headers, body: body.toString() });
  const accessToken = str(r.body['access_token']);
  if (r.status >= 500) throw new ConnectorError('FAILED', 'the app’s sign-in could not be reached', 'none');
  if (r.status >= 400 || accessToken === undefined)
    throw new McpSignInRefused('the app does not accept the sign-in any more; sign in again');
  if (str(r.body['token_type']) !== undefined && str(r.body['token_type'])!.toLowerCase() !== 'bearer')
    throw new McpSignInRefused('the app’s sign-in gave XO a kind of key it cannot use');
  const lasts = Number(r.body['expires_in']);
  const refreshToken = str(r.body['refresh_token']);
  const scope = str(r.body['scope']);
  return {
    accessToken,
    ...(refreshToken !== undefined ? { refreshToken } : {}),
    ...(Number.isFinite(lasts) && lasts > 0 ? { expiresAt: new Date(now.getTime() + lasts * 1000).toISOString() } : {}),
    ...(scope !== undefined ? { scope } : {}),
  };
}
export const mcpTokensFromCode = (
  s: McpSignIn,
  c: McpClient,
  p: { readonly code: string; readonly verifier: string; readonly redirectUri: string },
  allowPrivate = false,
  now = new Date(),
): Promise<McpTokens> =>
  tokens(
    s,
    c,
    { grant_type: 'authorization_code', code: p.code, code_verifier: p.verifier, redirect_uri: p.redirectUri },
    allowPrivate,
    now,
  );
/** A new token for an old one. Where the app gives no new refresh token, the old one stays good. */
export async function refreshMcpTokens(
  s: McpSignIn,
  c: McpClient,
  refreshToken: string,
  allowPrivate = false,
  now = new Date(),
): Promise<McpTokens> {
  const t = await tokens(s, c, { grant_type: 'refresh_token', refresh_token: refreshToken }, allowPrivate, now);
  return { refreshToken, ...t };
}
/** Tells the app that the sign-in is over, where it wants to know. Best effort. */
export async function revokeMcpToken(s: McpSignIn, c: McpClient, token: string, allowPrivate = false): Promise<boolean> {
  if (s.revocationEndpoint === undefined) return false;
  const body = new URLSearchParams({
    token,
    client_id: c.clientId,
    ...(c.clientSecret !== undefined ? { client_secret: c.clientSecret } : {}),
  });
  const r = await http(new URL(s.revocationEndpoint), allowPrivate, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  }).catch(() => undefined);
  return r !== undefined && r.status < 300;
}
