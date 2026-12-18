import { ErrorCode, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import type { ApiRequest, ApiResponse } from '../http/types.js';
import { json } from '../http/types.js';
import type { SigninBundle } from '../auth/signin/bundle.js';

/**
 * The sign-in page's endpoints (see docs/studio/SIGN_IN_API_CONTRACT.md). Registered ONLY when `XO_API_SIGNIN=1`; unset, none
 * of these paths exist. Unauthenticated, rate limited per client address, never logged with a body, `Cache-Control: no-store`.
 * Registering, listing and removing signing keys are the only authenticated routes here.
 */
const noStore = { 'cache-control': 'no-store' };
const MAX_FIELD = 8192;

const clientKey = (req: ApiRequest): string => req.remoteAddress ?? 'unknown';

async function body(req: ApiRequest): Promise<Record<string, unknown>> {
  const parsed = await req.json<unknown>();
  if (!parsed.ok) throw parsed.error;
  if (typeof parsed.value !== 'object' || parsed.value === null || Array.isArray(parsed.value))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, 'request body must be a JSON object');
  const b = parsed.value as Record<string, unknown>;
  for (const v of Object.values(b))
    if (typeof v === 'string' && v.length > MAX_FIELD) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'a field is too long');
  return b;
}

/** S8: where a SAML identity provider posts, and the metadata it is configured from (`/auth/saml/{connectionId}/…`). */
export const SAML_PUBLIC_PREFIX = '/auth/saml/';
/** A SAMLResponse is a few kilobytes; a signed one with a certificate chain, rarely more than 100 KB. */
const MAX_SAML_POST_BYTES = 1_000_000;

const page = (status: number, text: string): ApiResponse => ({
  status,
  headers: { 'content-type': 'text/plain; charset=utf-8', ...noStore },
  body: Buffer.from(text, 'utf8'),
});

export const SIGNIN_PUBLIC_PATHS: readonly string[] = [
  '/auth/providers',
  '/auth/email-link',
  '/auth/email-link/verify',
  '/auth/oauth/start',
  '/auth/oauth/complete',
  '/auth/signing-key/session',
];

function principalId(req: ApiRequest): string {
  const id = req.principal?.id ?? req.identity?.identityId;
  if (typeof id !== 'string' || id.length === 0) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'sign in first');
  return id;
}

export function registerSigninRoutes(router: Router, signin: SigninBundle, options: { readonly registerChallengeRoute: boolean }): void {
  router.get('/auth/providers', async (): Promise<ApiResponse> => json(200, await signin.providers(), noStore));

  router.post('/auth/email-link', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(202, await signin.email.request(clientKey(req), b['email']), noStore);
  });
  router.post('/auth/email-link/verify', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(201, await signin.email.verify(clientKey(req), b['token']), noStore);
  });

  router.post('/auth/oauth/start', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(
      201,
      await signin.oauth.start(clientKey(req), { provider: b['provider'], redirectUri: b['redirectUri'], email: b['email'] }),
      noStore,
    );
  });
  router.post('/auth/oauth/complete', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(201, await signin.oauth.complete(clientKey(req), { state: b['state'], code: b['code'] }), noStore);
  });

  // S8: the browser arrives here from the identity provider, with a form post (not JSON): a page for a person, not an API answer
  router.post('/auth/saml/:connectionId/acs', async (req): Promise<ApiResponse> => {
    const raw =
      req.rawBodyLimited !== undefined ? await req.rawBodyLimited(MAX_SAML_POST_BYTES).catch(() => undefined) : await req.rawBody();
    if (raw === undefined || raw.length > MAX_SAML_POST_BYTES) return page(413, 'The sign-in response was too large.');
    const form = new URLSearchParams(raw.toString('utf8'));
    try {
      const { location } = await signin.oauth.samlAcs(clientKey(req), req.params['connectionId'] ?? '', {
        SAMLResponse: form.get('SAMLResponse') ?? undefined,
        RelayState: form.get('RelayState') ?? undefined,
      });
      return { status: 303, headers: { location, ...noStore } };
    } catch (e) {
      if (e instanceof XoError && e.code === ErrorCode.AUTH_RATE_LIMITED)
        return page(429, 'Too many sign-ins from here. Wait a minute and try again.');
      if (e instanceof XoError && e.code === ErrorCode.AUTH_CHALLENGE_INVALID)
        return page(400, 'This sign-in has expired, was already used, or was not started from XO. Go back to XO and sign in again.');
      throw e;
    }
  });
  router.get('/auth/saml/:connectionId/metadata', async (req): Promise<ApiResponse> => {
    const c = await signin.sso.get(req.params['connectionId'] ?? '');
    if (c === undefined || c.protocol !== 'saml') throw new XoError(ErrorCode.NOT_FOUND, 'no SAML connection by that id');
    return {
      status: 200,
      headers: { 'content-type': 'application/samlmetadata+xml; charset=utf-8', ...noStore },
      body: Buffer.from(signin.saml.metadata(c), 'utf8'),
    };
  });

  // With Google sign-in on, its own route already issues challenges (from the same directory); without it, this one does.
  if (options.registerChallengeRoute) {
    router.post('/auth/login-challenge', async (req): Promise<ApiResponse> => {
      const c = await signin.createChallenge(clientKey(req));
      return json(201, { challengeId: c.challengeId, nonce: c.nonce, expiresAt: c.expiresAt }, noStore);
    });
  }
  router.post('/auth/signing-key/session', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(
      201,
      await signin.keys.signIn(clientKey(req), { challengeId: b['challengeId'], publicKey: b['publicKey'], signature: b['signature'] }),
      noStore,
    );
  });

  router.post('/auth/signing-keys', async (req): Promise<ApiResponse> => {
    const b = await body(req);
    return json(
      201,
      await signin.keys.register(principalId(req), { publicKey: b['publicKey'], publicKeyPem: b['publicKeyPem'], label: b['label'] }),
      noStore,
    );
  });
  router.get('/auth/signing-keys', async (req): Promise<ApiResponse> =>
    json(200, { keys: await signin.keys.list(principalId(req)) }, noStore),
  );
  router.delete('/auth/signing-keys/:fingerprint', async (req): Promise<ApiResponse> => {
    await signin.keys.revoke(principalId(req), req.params['fingerprint'] ?? '');
    return { status: 204, headers: noStore };
  });
}
