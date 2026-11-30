/**
 * P-2 — self-serve sign-up by email, for a hosted instance: `XO_API_SELF_SIGNUP=1`, password sign-in on, and a system mail adapter.
 *
 *   POST /signup/email          { email }                                  202 always (whether or not it has an account)
 *   POST /signup/email/verify   { email, code, password, organizationName? }  201 a session, and the first organization if named
 *
 * The code is six digits, valid 15 minutes, five tries, stored only as a digest. The account it makes is a password account bound
 * to a new personal identity (`usr_…`), counted against the same daily cap as Google self sign-up. No organization is implied:
 * one is made only if the person names it (or, later, as their personal organization on their first workspace).
 */
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthError, ErrorCode, XoError } from '@xo/errors';
import type { PasswordAuthService } from '../auth/password/service.js';
import type { IdentityBindingStore } from '../auth/oidc/binding-store.interface.js';
import { createRateLimiter, type RateLimiter } from '../auth/session/rate-limiter.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import { errorToResponse } from '../http/error-mapping.js';
import { organizationStoreFor } from '../organizations/organization.js';
import { organizationAuditLog } from '../routes/organization-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { SystemMail } from './system-mail.js';

export const SIGNUP_PUBLIC_PATHS: readonly string[] = ['/signup/email', '/signup/email/verify'];

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const CODE_TTL_MS = 15 * 60_000;
const MAX_TRIES = 5;
const DAY_MS = 86_400_000;

interface Pending {
  readonly codeHash: string;
  readonly expiresAt: number;
  readonly tries: number;
}

const digest = (s: string): string => createHash('sha256').update(s).digest('hex');
const noStore = { 'cache-control': 'no-store' };

export function registerEmailSignupRoutes(
  router: Router,
  deps: {
    readonly dataConfig: WorkspaceDataConfig;
    readonly password: PasswordAuthService;
    readonly bindings: IdentityBindingStore;
    readonly mail: SystemMail | undefined;
    readonly maxPerDay?: number;
    readonly now?: () => number;
    readonly limiter?: RateLimiter;
  },
): void {
  const now = deps.now ?? (() => Date.now());
  const limiter = deps.limiter ?? createRateLimiter({ windowMs: 60_000, max: 10, now });
  const dir = join(deps.dataConfig.dataRootDir, '_signup');
  const file = (email: string) => join(dir, `${digest(email)}.json`);

  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };

  async function body(req: ApiRequest): Promise<Record<string, unknown>> {
    const b = await req.json();
    if (!b.ok) throw b.error;
    if (typeof b.value !== 'object' || b.value === null || Array.isArray(b.value))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, 'request body must be a JSON object');
    return b.value as Record<string, unknown>;
  }

  const emailOf = (v: unknown): string => {
    const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
    if (!EMAIL.test(e) || e.length > 254) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"email" must be an email address');
    return e;
  };

  function available(req: ApiRequest): SystemMail {
    if (deps.mail === undefined)
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'email sign-up is not available here: this instance has no mail service');
    if (!limiter.allow(req.remoteAddress ?? 'unknown'))
      throw new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many attempts; try again shortly');
    return deps.mail;
  }

  router.post(
    '/signup/email',
    guarded(async (req) => {
      const mail = available(req);
      const email = emailOf((await body(req))['email']);
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const p: Pending = { codeHash: digest(`${email}:${code}`), expiresAt: now() + CODE_TTL_MS, tries: 0 };
      const tmp = `${file(email)}.${randomBytes(4).toString('hex')}`;
      await writeFile(tmp, JSON.stringify(p), { mode: 0o600 });
      await rename(tmp, file(email));
      await mail.send({
        to: email,
        subject: 'Your XO sign-up code',
        text: `Your code is ${code}. It works for 15 minutes. If you did not ask to sign up for XO, ignore this message.`,
      });
      // the same answer whether or not the address already has an account
      return json(202, { sent: true, expiresInMinutes: 15 }, noStore);
    }),
  );

  router.post(
    '/signup/email/verify',
    guarded(async (req) => {
      available(req);
      const b = await body(req);
      const email = emailOf(b['email']);
      const code = typeof b['code'] === 'string' ? b['code'].trim() : '';
      const orgName = b['organizationName'];
      if (orgName !== undefined && (typeof orgName !== 'string' || orgName.trim() === '' || orgName.length > 120))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"organizationName" must be 1-120 characters');
      const bad = () => new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this code is not valid or has expired');
      let p: Pending;
      try {
        p = JSON.parse(await readFile(file(email), 'utf8')) as Pending;
      } catch {
        throw bad();
      }
      if (p.expiresAt < now() || p.tries >= MAX_TRIES) {
        await rm(file(email), { force: true });
        throw bad();
      }
      const want = Buffer.from(p.codeHash, 'hex');
      const got = Buffer.from(digest(`${email}:${code}`), 'hex');
      if (!/^\d{6}$/.test(code) || !timingSafeEqual(want, got)) {
        await writeFile(file(email), JSON.stringify({ ...p, tries: p.tries + 1 }), { mode: 0o600 });
        throw bad();
      }
      await rm(file(email), { force: true });
      // the same daily cap as Google self sign-up (counts usr_ identities made in the last 24 hours)
      if (deps.maxPerDay !== undefined) {
        const all = await deps.bindings.list();
        if (!all.ok) throw new AuthError(ErrorCode.AUTH_PROVIDER_UNAVAILABLE, 'sign-up cannot be completed right now; try again shortly');
        const recent = all.value.filter((x) => x.identityId.startsWith('usr_') && Date.parse(x.createdAt) >= now() - DAY_MS).length;
        if (recent >= deps.maxPerDay)
          throw new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'new sign-ups are paused for the moment; try again later');
      }
      const identityId = `usr_${randomBytes(12).toString('hex')}`;
      let created;
      try {
        created = await deps.password.createAccount({ loginName: email, identityId, operator: 'self-signup' });
      } catch (e) {
        if (e instanceof XoError && e.code === ErrorCode.ALREADY_EXISTS)
          throw new XoError(ErrorCode.ALREADY_EXISTS, 'this address already has an account: sign in instead');
        throw e;
      }
      await deps.password.redeemToken(req.remoteAddress ?? 'unknown', created.setupToken, b['password']);
      const session = await deps.password.login(req.remoteAddress ?? 'unknown', email, b['password']);
      let orgId: string | undefined;
      if (typeof orgName === 'string') {
        const org = await organizationStoreFor(deps.dataConfig.dataRootDir).create({ name: orgName.trim(), createdBy: identityId });
        orgId = org.orgId;
        await organizationAuditLog(deps.dataConfig, org.orgId).append({
          event: 'organization.created',
          result: 'succeeded',
          actor: { identityId, kind: 'user', role: 'owner' },
          target: { kind: 'organization', id: org.orgId },
          detail: { through: 'signup' },
        });
      }
      return json(201, { ...session, identityId, ...(orgId !== undefined ? { orgId } : {}) }, noStore);
    }),
  );
}
