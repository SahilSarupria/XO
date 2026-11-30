/**
 * Verified company domains (docs/studio/SELF_ONBOARDING.md, step 3; ADR 0077). An organization proves it owns a domain by
 * publishing a value XO gives it as a DNS TXT record; people who then sign in with a verified address at that domain join the
 * organization as members, without an operator binding each one.
 *
 * - Never for consumer mail domains: no one can claim "everyone at Gmail".
 * - One organization per domain at a time.
 * - Verification lapses: a claim is checked again every day, and auto-join stops while the record is missing.
 * - Joining needs the identity provider to say the address is verified, and for Google Workspace that the account belongs to
 *   that Workspace (`hd`). The address is used for this decision only: it is never stored or logged.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { Resolver } from 'node:dns/promises';
import { join } from 'node:path';

export interface DomainClaim {
  readonly orgId: string;
  readonly domain: string;
  /** The value the organization publishes at `_xo-verify.<domain>`. Not a secret: it proves control, not identity. */
  readonly token: string;
  readonly claimedBy: string;
  readonly claimedAt: string;
  readonly verifiedAt?: string;
  readonly lastCheckedAt?: string;
  /** The last check could not find the record: auto-join is paused until it is found again. */
  readonly lapsed?: boolean;
}

/** Consumer and free mail domains: never claimable. */
export const CONSUMER_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.in',
  'hotmail.com',
  'hotmail.co.uk',
  'hotmail.in',
  'live.com',
  'live.in',
  'msn.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.in',
  'ymail.com',
  'rocketmail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'zoho.com',
  'zohomail.in',
  'rediffmail.com',
  'rediff.com',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'yandex.com',
  'yandex.ru',
  'qq.com',
  '163.com',
  'tutanota.com',
  'fastmail.com',
]);

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const TXT_PREFIX = '_xo-verify';

export function normalizeDomain(d: string): string {
  return d.trim().toLowerCase().replace(/\.$/, '');
}

/** Why a domain cannot be claimed, or undefined when it can. */
export function unclaimable(domain: string): string | undefined {
  if (!DOMAIN.test(domain)) return 'that is not a domain name';
  if (CONSUMER_DOMAINS.has(domain)) return 'a public mail domain cannot be claimed by an organization';
  return undefined;
}

export type TxtResolver = (name: string) => Promise<string[][]>;
export const dnsTxt: TxtResolver = async (name) => {
  const r = new Resolver({ timeout: 4000, tries: 2 });
  try {
    return await r.resolveTxt(name);
  } finally {
    r.cancel();
  }
};

/** Whether the domain publishes the claim's value now. A lookup that fails reads as "not found", never as found. */
export async function publishes(claim: Pick<DomainClaim, 'domain' | 'token'>, resolveTxt: TxtResolver): Promise<boolean> {
  try {
    const records = await resolveTxt(`${TXT_PREFIX}.${claim.domain}`);
    return records.some((chunks) => chunks.join('').trim() === claim.token);
  } catch {
    return false;
  }
}

/** All claims on this instance, in one file (a domain belongs to one organization at a time). Writes are serialized. */
export class FsDomainClaims {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly dataRootDir: string) {}
  private get file(): string {
    return join(this.dataRootDir, '_instance', 'org-domains.json');
  }
  async list(): Promise<DomainClaim[]> {
    try {
      return (JSON.parse(await readFile(this.file, 'utf8')) as { claims: DomainClaim[] }).claims;
    } catch {
      return [];
    }
  }
  /** Read-modify-write; `change` may throw to refuse. */
  change<T>(fn: (claims: DomainClaim[]) => { claims: DomainClaim[]; result: T }): Promise<T> {
    const run = this.queue.then(async () => {
      const { claims, result } = fn(await this.list());
      await mkdir(join(this.dataRootDir, '_instance'), { recursive: true });
      const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify({ claims }, null, 2), { mode: 0o600 });
      await rename(tmp, this.file);
      return result;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
}

const stores = new Map<string, FsDomainClaims>();
export function domainClaimsFor(dataRootDir: string): FsDomainClaims {
  let s = stores.get(dataRootDir);
  if (s === undefined) stores.set(dataRootDir, (s = new FsDomainClaims(dataRootDir)));
  return s;
}

export const newDomainToken = (): string => `xo-domain-${randomBytes(16).toString('hex')}`;

/** What a sign-in says about the person's address, for this decision only. */
export interface SignInAddress {
  readonly issuer: string;
  readonly email?: string;
  readonly emailVerified?: boolean;
  /** Google Workspace's hosted domain claim. */
  readonly hostedDomain?: string;
}

/** The organization a verified address joins, if any: a verified, current claim on the address's domain. */
export function joinFor(claims: readonly DomainClaim[], a: SignInAddress): DomainClaim | undefined {
  if (a.emailVerified !== true || a.email === undefined) return undefined;
  const at = a.email.lastIndexOf('@');
  if (at < 1) return undefined;
  const domain = normalizeDomain(a.email.slice(at + 1));
  const claim = claims.find((c) => c.domain === domain && c.verifiedAt !== undefined && c.lapsed !== true);
  if (claim === undefined) return undefined;
  // Google: the account must belong to that Workspace, not merely carry an address at the domain.
  if (a.issuer === 'https://accounts.google.com' && normalizeDomain(a.hostedDomain ?? '') !== domain) return undefined;
  return claim;
}

/** Checks every verified claim once a day; a missing record pauses auto-join, a found one resumes it. */
export async function recheckDomainClaims(dataRootDir: string, now: Date, resolveTxt: TxtResolver = dnsTxt): Promise<number> {
  const store = domainClaimsFor(dataRootDir);
  const due = (await store.list()).filter(
    (c) => c.verifiedAt !== undefined && (c.lastCheckedAt === undefined || now.getTime() - Date.parse(c.lastCheckedAt) >= 86_400_000),
  );
  const found = new Map<string, boolean>();
  for (const c of due) found.set(c.domain, await publishes(c, resolveTxt));
  if (found.size === 0) return 0;
  await store.change((claims) => ({
    claims: claims.map((c) => (found.has(c.domain) ? { ...c, lastCheckedAt: now.toISOString(), lapsed: found.get(c.domain) !== true } : c)),
    result: undefined,
  }));
  return found.size;
}
