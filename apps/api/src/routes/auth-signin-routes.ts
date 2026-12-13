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
