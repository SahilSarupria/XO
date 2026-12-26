/**
 * ADR 0123 — signing in to XO from an assistant (OAuth 2.1 as the Model Context Protocol asks for it: authorization code with PKCE,
 * open registration, refresh credentials that change at each use). Every person signs in as themselves.
 *
 * Nothing is stored for an assistant that only registered, or for a sign-in nobody finished: what they were told comes back to XO in a
 * text XO sealed itself. Only a person's yes makes a record (`service.ts`).
 */
import { createHash, createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { approvalKeyring } from '../pre-execution/approval-keys.js';

export const INSIDE_PATH = '/inside';
export const SIGNIN_PATH = `${INSIDE_PATH}/signin`;
export const SIGNIN_LIMITS = { redirects: 5, address: 500, name: 80, state: 4000, minutes: 20 } as const;

/** Whose assistants a workspace lets in before anybody adds another, by the address they return to. */
export const KNOWN: readonly { readonly host: string; readonly name: string }[] = [
  { host: 'claude.ai', name: 'Claude' },
  { host: 'claude.com', name: 'Claude' },
  { host: 'chatgpt.com', name: 'ChatGPT' },
];
/** A program on the person's own computer (Claude Code, an editor): it returns to an address only that computer has. */
export const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export interface App {
  readonly name: string;
  readonly redirects: readonly string[];
}
export interface SignIn {
  readonly app: App;
  readonly clientId: string;
  readonly redirect: string;
  readonly challenge: string;
  readonly state?: string;
  readonly until: number;
}

export async function sealingKey(dataRootDir: string, env: Readonly<Record<string, string | undefined>>): Promise<Buffer> {
  const { active } = await approvalKeyring(dataRootDir, env);
  return Buffer.from(hkdfSync('sha256', active.privateKeyPem, '', 'xo/assistant-sign-in/v1', 32));
}
const mac = (key: Buffer, what: string, body: string) => createHmac('sha256', key).update(`${what}.${body}`).digest('base64url');
const sealed = (key: Buffer, what: string, v: unknown): string => {
  const body = Buffer.from(JSON.stringify(v)).toString('base64url');
  return `${what}_${body}.${mac(key, what, body)}`;
};
function opened<T>(key: Buffer, what: string, s: string): T | undefined {
  const m = new RegExp(`^${what}_([A-Za-z0-9_-]{2,20000})\\.([A-Za-z0-9_-]{43})$`).exec(s);
  if (m === null) return undefined;
  if (!timingSafeEqual(Buffer.from(mac(key, what, m[1]!)), Buffer.from(m[2]!))) return undefined;
  return JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')) as T;
}

/** An address an assistant may be sent back to: https, or http on the person's own computer. Never one that hides where it goes. */
export function returnAddress(v: unknown): URL | undefined {
  if (typeof v !== 'string' || v.length > SIGNIN_LIMITS.address) return undefined;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return undefined;
  }
  if (u.username !== '' || u.password !== '' || u.hash !== '') return undefined;
  return u.protocol === 'https:' || (u.protocol === 'http:' && LOOPBACK.has(u.hostname)) ? u : undefined;
}
/** The same address, the port left out on the person's own computer: a program there takes the port it is given (RFC 8252, 7.3). */
export function sameReturn(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  const [a, b] = [returnAddress(registered), returnAddress(asked)];
  return (
    a !== undefined &&
    b !== undefined &&
    a.protocol === 'http:' &&
    b.protocol === 'http:' &&
    a.hostname === b.hostname &&
    a.pathname === b.pathname &&
    a.search === b.search
  );
}
const clean = (s: string) =>
  s
    .replace(/[\p{C}<>]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** What a registration asks for, or the problem in the protocol's words. The name is what the app calls itself, and proves nothing. */
export function readRegistration(b: unknown): App | { readonly error: string; readonly say: string } {
  const wrong = (error: string, say: string) => ({ error, say });
  if (typeof b !== 'object' || b === null || Array.isArray(b)) return wrong('invalid_client_metadata', 'the body is an object');
  const r = b as Record<string, unknown>;
  const list = r['redirect_uris'];
  if (!Array.isArray(list) || list.length === 0 || list.length > SIGNIN_LIMITS.redirects || !list.every((x) => returnAddress(x)))
    return wrong('invalid_redirect_uri', 'one to five return addresses, each https or on the person’s own computer');
  const method = r['token_endpoint_auth_method'];
  if (method !== undefined && method !== 'none') return wrong('invalid_client_metadata', 'token_endpoint_auth_method is "none"');
  const name = typeof r['client_name'] === 'string' ? clean(r['client_name']).slice(0, SIGNIN_LIMITS.name) : '';
  return { name: name !== '' ? name : 'An assistant', redirects: list as string[] };
}
export const clientIdFor = (key: Buffer, app: App): string => sealed(key, 'xoc', { n: app.name, r: app.redirects });
export function appOf(key: Buffer, clientId: string): App | undefined {
  const v = opened<{ n: string; r: string[] }>(key, 'xoc', clientId);
  return v === undefined ? undefined : { name: v.n, redirects: v.r };
}

/**
 * What an assistant asked for when it sent the person here. `page`: it cannot be sent back, because where it would go is not
 * established; the person reads why. `back`: it is sent back with the problem.
 */
export function readAuthorize(
  key: Buffer,
  q: URLSearchParams,
  resource: string,
  now = Date.now(),
): { readonly ok: SignIn } | { readonly page: string } | { readonly back: URL } {
  const clientId = q.get('client_id') ?? '';
  const app = appOf(key, clientId);
  if (app === undefined) return { page: 'XO does not know the app that sent you here. Remove XO from that app and add it again.' };
  const redirect = q.get('redirect_uri') ?? (app.redirects.length === 1 ? app.redirects[0]! : '');
  if (returnAddress(redirect) === undefined || !app.redirects.some((r) => sameReturn(r, redirect)))
    return { page: 'The app that sent you here asked to be answered at an address it had not named. Nothing was let in.' };
  const state = q.get('state') ?? undefined;
  const back = (error: string, say: string) => {
    const u = new URL(redirect);
    u.searchParams.set('error', error);
    u.searchParams.set('error_description', say);
    if (state !== undefined && state.length <= SIGNIN_LIMITS.state) u.searchParams.set('state', state);
    return { back: u };
  };
  if (state !== undefined && state.length > SIGNIN_LIMITS.state) return back('invalid_request', 'state is too long');
  if (q.get('response_type') !== 'code') return back('unsupported_response_type', 'response_type is "code"');
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge') ?? ''))
    return back('invalid_request', 'PKCE with S256 is required');
  const forWhat = q.get('resource');
  if (forWhat !== null && forWhat.replace(/\/+$/, '') !== resource) return back('invalid_target', 'this sign-in is for another address');
  return {
    ok: {
      app,
      clientId,
      redirect,
      challenge: q.get('code_challenge')!,
      ...(state !== undefined ? { state } : {}),
      until: now + SIGNIN_LIMITS.minutes * 60_000,
    },
  };
}
export const requestText = (key: Buffer, s: SignIn): string => sealed(key, 'xor', s);
export function openRequest(key: Buffer, t: string, now = Date.now()): SignIn | undefined {
  const s = opened<SignIn>(key, 'xor', t);
  return s === undefined || s.until <= now ? undefined : s;
}
/** Where the browser goes once the person said yes (`code`) or no. `iss`: who answers, so an assistant with several cannot mix them up. */
export function answerTo(s: SignIn, issuer: string, code?: string): string {
  const u = new URL(s.redirect);
  if (code !== undefined) u.searchParams.set('code', code);
  else {
    u.searchParams.set('error', 'access_denied');
    u.searchParams.set('error_description', 'the person said no');
  }
  if (s.state !== undefined) u.searchParams.set('state', s.state);
  u.searchParams.set('iss', issuer);
  return u.toString();
}
export const provesChallenge = (verifier: string, challenge: string): boolean =>
  /^[A-Za-z0-9._~-]{43,128}$/.test(verifier) && createHash('sha256').update(verifier).digest('base64url') === challenge;

/** What an assistant reads first: which address this is and who signs people in. */
export const resourceAbout = (api: string) => ({
  resource: `${api}${INSIDE_PATH}`,
  authorization_servers: [`${api}${SIGNIN_PATH}`],
  bearer_methods_supported: ['header'],
  scopes_supported: ['xo'],
  resource_name: 'XO',
});
/** Read as OAuth metadata and, by assistants that find it only there, as an OpenID configuration: no identity token is given out. */
export const signinAbout = (api: string) => ({
  issuer: `${api}${SIGNIN_PATH}`,
  authorization_endpoint: `${api}${SIGNIN_PATH}/authorize`,
  token_endpoint: `${api}${SIGNIN_PATH}/token`,
  registration_endpoint: `${api}${SIGNIN_PATH}/register`,
  jwks_uri: `${api}${SIGNIN_PATH}/keys`,
  scopes_supported: ['xo'],
  response_types_supported: ['code'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['EdDSA'],
  authorization_response_iss_parameter_supported: true,
});
