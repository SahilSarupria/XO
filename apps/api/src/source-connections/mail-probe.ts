/**
 * Testing a mailbox against its real server, and finding where a domain's mail is delivered. Both exist so the first connection to a
 * real provider is a check a person runs and reads, not a sync that fails later.
 */
import { Resolver } from 'node:dns/promises';
import type { MailboxPort } from '@xo/connect';

export type ProbeResult =
  | {
      readonly ok: true;
      /** Messages from the last seven days (at most 50 counted). */
      readonly messages: number;
      readonly more: boolean;
      readonly newest?: string;
      readonly elapsedMs: number;
    }
  | {
      readonly ok: false;
      /** What went wrong, in words a person can act on. */
      readonly problem: string;
      readonly kind: 'sign_in' | 'not_reachable' | 'timeout' | 'refused' | 'other';
      readonly elapsedMs: number;
    };

export async function probeMailbox(port: () => Promise<MailboxPort>, now: Date, timeoutMs = 60_000): Promise<ProbeResult> {
  const started = Date.now();
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const listed = await Promise.race([
      port().then((p) => p.list(since, 50)),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('timeout'), { probeTimeout: true })), timeoutMs);
      }),
    ]);
    const newest = listed.messages.at(-1)?.receivedAt;
    return {
      ok: true,
      messages: listed.messages.length,
      more: listed.truncated,
      ...(newest !== undefined ? { newest } : {}),
      elapsedMs: Date.now() - started,
    };
  } catch (e) {
    return { ok: false, ...explain(e), elapsedMs: Date.now() - started };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

type ProblemKind = 'sign_in' | 'not_reachable' | 'timeout' | 'refused' | 'other';

export function explain(e: unknown): { problem: string; kind: ProblemKind } {
  const err = e as { message?: string; code?: string; probeTimeout?: boolean };
  const m = (err.message ?? String(e)).slice(0, 300);
  if (err.probeTimeout === true) return { kind: 'timeout', problem: 'the server did not answer within a minute' };
  if (err.code === 'DENIED' || /refused the sign-in|authenticat|login|credential/i.test(m))
    return {
      kind: 'sign_in',
      problem: `the server refused the sign-in (${m}). Check the password and that POP3 or IMAP is switched on for the account. Outlook.com, Hotmail and Gmail need a sign-in with the provider instead of a password`,
    };
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|resolve|could not be found|could not be reached|ETIMEDOUT/i.test(m))
    return { kind: 'not_reachable', problem: `the server could not be reached (${m}). Check the server name and port` };
  if (/private|this machine|not allowed|refuses/i.test(m)) return { kind: 'refused', problem: m };
  return { kind: 'other', problem: m };
}

/** The domain's mail-exchanger hosts, or none when they cannot be found within three seconds. `XO_MAIL_MX_LOOKUP=off` skips it. */
export async function mailHostsOf(domain: string, env: Readonly<Record<string, string | undefined>>): Promise<string[]> {
  if (env['XO_MAIL_MX_LOOKUP'] === 'off') return [];
  const resolver = new Resolver({ timeout: 3000, tries: 1 });
  try {
    return (await resolver.resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((r) => r.exchange);
  } catch {
    return [];
  } finally {
    resolver.cancel();
  }
}
