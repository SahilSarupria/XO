/**
 * P-4 — two middlewares for a public-internet API:
 *
 * - `securityHeaders`: every response, refusals included, carries `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy:
 *   no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, a `default-src 'none'` CSP unless the route set its own (Studio's
 *   pages do), and HSTS when the instance says TLS is in front (`XO_API_HSTS=1`).
 * - `clientRateLimit`: a per-credential request limit, after authentication: per session family for a session, per API key (or
 *   OIDC token) otherwise. The per-address limits before authentication stay; this one stops one client spending everyone's share.
 */
import { createHash } from 'node:crypto';
import { ErrorCode } from '@xo/errors';
import type { ApiRequest, ApiResponse, Middleware } from './types.js';

/** Adds the security headers to a response, keeping any the route set itself (Studio's pages set their own CSP). */
export function withSecurityHeaders(res: ApiResponse, hsts: boolean): ApiResponse {
  const h: Record<string, string> = { ...(res.headers ?? {}) };
  const have = new Set(Object.keys(h).map((k) => k.toLowerCase()));
  const set = (k: string, v: string) => {
    if (!have.has(k)) h[k] = v;
  };
  set('x-content-type-options', 'nosniff');
  set('x-frame-options', 'DENY');
  set('referrer-policy', 'no-referrer');
  set('cross-origin-resource-policy', 'same-origin');
  set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  if (hsts) set('strict-transport-security', 'max-age=63072000; includeSubDomains');
  return { ...res, headers: h };
}

export const parseHsts = (raw: string | undefined): boolean => /^(1|true)$/i.test((raw ?? '').trim());

export function parseClientRateLimit(raw: string | undefined): number {
  const v = (raw ?? '').trim();
  if (v === '') return 1200;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000)
    throw new Error(`XO_API_CLIENT_RATE_LIMIT_PER_MINUTE must be 0 (off) or a whole number up to 1000000 (got "${v}")`);
  return n;
}

/** The credential a request authenticated with, as a key for its limit; undefined for a public route. */
function clientKey(req: ApiRequest): string | undefined {
  if (req.principal === undefined) return undefined;
  if (req.session !== undefined) return `s:${req.session.familyId}`;
  const auth = req.headers['authorization'];
  const v = Array.isArray(auth) ? auth[0] : auth;
  return v === undefined ? `p:${req.principal.id}` : `c:${createHash('sha256').update(v).digest('hex').slice(0, 32)}`;
}

export function clientRateLimit(perMinute: number, now: () => number = Date.now, maxKeys = 50_000): Middleware {
  const windows = new Map<string, { start: number; n: number }>();
  return async (req, next) => {
    if (perMinute === 0) return next();
    const key = clientKey(req);
    if (key === undefined) return next();
    const t = now();
    let w = windows.get(key);
    if (w === undefined || t - w.start >= 60_000) {
      if (windows.size >= maxKeys) for (const [k, x] of windows) if (t - x.start >= 60_000) windows.delete(k);
      if (windows.size >= maxKeys) windows.clear(); // never unbounded: forgetting is safer than refusing everyone
      w = { start: t, n: 0 };
      windows.set(key, w);
    }
    w.n++;
    if (w.n > perMinute) {
      const retry = Math.max(1, Math.ceil((w.start + 60_000 - t) / 1000));
      return {
        status: 429,
        headers: { 'retry-after': String(retry) },
        body: {
          error: {
            code: ErrorCode.CLIENT_RATE_LIMITED,
            message: `too many requests with this credential: at most ${perMinute} a minute; try again in ${retry} s`,
          },
        },
      } satisfies ApiResponse;
    }
    return next();
  };
}
