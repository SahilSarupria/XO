import { join } from 'node:path';
import { AuthError, ErrorCode, XoError } from '@xo/errors';
import type { SystemMail } from '../../lifecycle/system-mail.js';
import type { RateLimiter } from '../session/rate-limiter.js';
import type { SessionResponse } from '../session/service.js';
import { ensureDir, readJson, sha256Hex, writeJsonAtomic } from '../session/fs-util.js';
import { FsVault, VaultFull } from './vault.js';
import type { LoginCompleter } from './types.js';

/**
 * Sign in with only an email address. XO emails ONE link (never a code to type). The link carries a 256-bit token in the URL
 * fragment, so it never reaches a server log or a Referer header; it works once and expires after 15 minutes. Opening the link
 * changes nothing by itself (mail scanners open links): the Studio page it lands on posts the token to `verify`, which spends it.
 *
 *  - `request` answers the same whether or not the address has an account, and while the resend cooldown is running (nothing is
 *    sent then), so it cannot be used to find out who has an account or to flood a mailbox.
 *  - The person who clicks the link becomes whoever controls the mailbox: the identity is `(xo:email, address)`, a first-time
 *    address gets its own personal account only when self sign-up is on, and a verified company-domain address joins its
 *    organization exactly as Google sign-in does.
 */
export const EMAIL_ISSUER = 'xo:email';
export const EMAIL_LINK_TTL_MS = 15 * 60 * 1000;
export const EMAIL_RESEND_MS = 60 * 1000;

const EMAIL = /^[^\s@<>()\\,;:"[\]\x00-\x1f]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$/;

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"email" must be an email address');
  const v = raw.trim().toLowerCase();
  if (v.length > 254 || !EMAIL.test(v)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"email" must be an email address');
  return v;
}

export interface EmailLinkRequested {
  readonly sent: true;
  readonly expiresInMinutes: number;
  readonly resendAfterSeconds: number;
}

interface LinkRecord {
  readonly email: string;
}

export interface EmailLinkDeps {
  readonly dir: string;
  readonly completer: LoginCompleter;
  /** Absent = this instance cannot send mail; `request` then says so. */
  readonly mail: SystemMail | undefined;
  /** `https://studio.example.com`; absent = links cannot be built; `request` then says so. */
  readonly publicBaseUrl: string | undefined;
  readonly requestLimit: RateLimiter;
  /** Per address, per hour. */
  readonly perAddressLimit: RateLimiter;
  readonly verifyLimit: RateLimiter;
  readonly now?: () => number;
}

const rateLimited = (): AuthError => new AuthError(ErrorCode.AUTH_RATE_LIMITED, 'too many requests; try again shortly');

export class EmailLinkService {
  private readonly vault: FsVault<LinkRecord>;
  private readonly cooldownDir: string;
  private readonly now: () => number;

  constructor(private readonly deps: EmailLinkDeps) {
    this.now = deps.now ?? ((): number => Date.now());
    this.vault = new FsVault<LinkRecord>(deps.dir, 'email-links', { ttlMs: EMAIL_LINK_TTL_MS, now: this.now });
    this.cooldownDir = join(deps.dir, 'email-link-cooldown');
  }

  get available(): boolean {
    return this.deps.mail !== undefined && this.deps.publicBaseUrl !== undefined;
  }

  async request(clientKey: string, rawEmail: unknown): Promise<EmailLinkRequested> {
    if (!this.deps.requestLimit.allow(clientKey)) throw rateLimited();
    const email = normalizeEmail(rawEmail);
    const { mail, publicBaseUrl } = this.deps;
    if (mail === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this instance has no mail service, so it cannot send sign-in links');
    if (publicBaseUrl === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'XO_PUBLIC_BASE_URL is not set, so sign-in links cannot be built');
    const answer: EmailLinkRequested = {
      sent: true,
      expiresInMinutes: EMAIL_LINK_TTL_MS / 60_000,
      resendAfterSeconds: EMAIL_RESEND_MS / 1000,
    };

    // One link per address per cooldown, and a small hourly allowance, answered exactly like a send.
    const name = `${sha256Hex(email)}.json`;
    const last = await readJson<{ at: number }>(join(this.cooldownDir, name)).catch(() => undefined);
    if (last !== undefined && typeof last.at === 'number' && this.now() - last.at < EMAIL_RESEND_MS) return answer;
    if (!this.deps.perAddressLimit.allow(email)) return answer;
    await ensureDir(this.cooldownDir);
    await writeJsonAtomic(this.cooldownDir, name, { at: this.now() });

    let issued: { token: string };
    try {
      issued = await this.vault.put({ email });
    } catch (cause) {
      if (cause instanceof VaultFull) throw rateLimited();
      throw cause;
    }
    try {
      await mail.send({
        to: email,
        subject: 'Your XO Forge sign-in link',
        text: [
          'Open this link to sign in to XO Forge:',
          '',
          `${publicBaseUrl}/auth/email#token=${issued.token}`,
          '',
          `It works once and expires in ${answer.expiresInMinutes} minutes.`,
          "If you didn't ask for it, you can ignore this email: nothing happens unless the link is opened.",
        ].join('\n'),
      });
    } catch {
      await writeJsonAtomic(this.cooldownDir, name, { at: 0 }).catch(() => undefined); // a failed send must not lock the address out
      throw new AuthError(ErrorCode.AUTH_PROVIDER_UNAVAILABLE, 'the sign-in link could not be sent right now; try again shortly');
    }
    return answer;
  }

  async verify(clientKey: string, token: unknown): Promise<SessionResponse> {
    if (!this.deps.verifyLimit.allow(clientKey)) throw rateLimited();
    if (typeof token !== 'string') throw new XoError(ErrorCode.INVALID_ARGUMENT, '"token" must be a string');
    const record = await this.vault.take(token);
    if (record === undefined) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'this sign-in link is not valid or has expired');
    return this.deps.completer.completeLogin({
      issuer: EMAIL_ISSUER,
      subject: record.email,
      address: { email: record.email, emailVerified: true },
    });
  }
}
