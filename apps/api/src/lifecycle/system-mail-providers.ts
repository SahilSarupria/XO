/**
 * O7 — XO's own mail in production: sign-up codes, sign-in links, invitations, approval and alert notifications. Never a workflow's
 * email (that goes through a connector and a person's approval).
 *
 * `XO_SYSTEM_MAIL` chooses the provider:
 *   - `smtp`      any SMTP relay (Amazon SES, Postmark, Zoho, Google Workspace relay) over implicit TLS (465) or STARTTLS (587):
 *                 XO_SYSTEM_MAIL_SMTP_HOST, XO_SYSTEM_MAIL_SMTP_PORT, XO_SYSTEM_MAIL_SMTP_USER, XO_SYSTEM_MAIL_SMTP_PASSWORD;
 *   - `postmark`  the Postmark API (XO_SYSTEM_MAIL_API_KEY, the server token);
 *   - `resend`    the Resend API (XO_SYSTEM_MAIL_API_KEY);
 *   - `sendgrid`  the Twilio SendGrid v3 API (XO_SYSTEM_MAIL_API_KEY);
 *   - unset       no system mail: features that need it say so (development, or a self-hosted instance without mail).
 * Always: XO_SYSTEM_MAIL_FROM (the sender, on a domain with SPF and DKIM set up for the provider).
 *
 * Every send goes through the pinned egress (C8): the provider's address is vetted and connected to once. An address that
 * hard-bounced or complained is on the instance's suppression list and is never sent to again (the provider's webhook, below).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { egress, nodeSmtpTransport, type EgressPolicy, type SmtpTransport } from '@xo/connectors';
import { ErrorCode, XoError } from '@xo/errors';
import type { SystemMail, SystemMessage } from './system-mail.js';

export type SystemMailProvider = 'smtp' | 'postmark' | 'resend' | 'sendgrid';

export interface SystemMailConfig {
  readonly provider: SystemMailProvider;
  readonly from: string;
  readonly smtp?: { readonly host: string; readonly port: number; readonly user?: string; readonly password?: string };
  readonly apiKey?: string;
  /** A regional or proxied API address (https), for example SendGrid's EU endpoint. Absent: the provider's own. */
  readonly apiUrl?: string;
  /** Shared secret the provider's event webhook signs with (bounces and complaints). */
  readonly webhookSecret?: string;
}

const ADDRESS = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,253}\.[A-Za-z]{2,}$/;

export function systemMailConfig(env: Readonly<Record<string, string | undefined>>): SystemMailConfig | undefined {
  const provider = (env['XO_SYSTEM_MAIL'] ?? '').trim().toLowerCase();
  if (provider === '') return undefined;
  if (!['smtp', 'postmark', 'resend', 'sendgrid'].includes(provider))
    throw new Error(`XO_SYSTEM_MAIL must be smtp, postmark, resend or sendgrid (got "${provider}")`);
  const from = (env['XO_SYSTEM_MAIL_FROM'] ?? '').trim();
  if (!ADDRESS.test(from)) throw new Error('XO_SYSTEM_MAIL_FROM must be the sender address (on a domain set up with the provider)');
  const webhookSecret = (env['XO_SYSTEM_MAIL_WEBHOOK_SECRET'] ?? '').trim();
  if (webhookSecret !== '' && webhookSecret.length < 24) throw new Error('XO_SYSTEM_MAIL_WEBHOOK_SECRET must be at least 24 characters');
  const base = { provider: provider as SystemMailProvider, from, ...(webhookSecret !== '' ? { webhookSecret } : {}) };
  if (provider === 'smtp') {
    const host = (env['XO_SYSTEM_MAIL_SMTP_HOST'] ?? '').trim();
    const port = Number((env['XO_SYSTEM_MAIL_SMTP_PORT'] ?? '587').trim());
    if (host === '' || !/^[A-Za-z0-9.-]{1,253}$/.test(host)) throw new Error('XO_SYSTEM_MAIL_SMTP_HOST must be the relay host name');
    if (port !== 465 && port !== 587) throw new Error('XO_SYSTEM_MAIL_SMTP_PORT must be 465 (TLS) or 587 (STARTTLS)');
    const user = (env['XO_SYSTEM_MAIL_SMTP_USER'] ?? '').trim();
    const password = env['XO_SYSTEM_MAIL_SMTP_PASSWORD'] ?? '';
    return { ...base, smtp: { host, port, ...(user !== '' ? { user, password } : {}) } };
  }
  const apiKey = (env['XO_SYSTEM_MAIL_API_KEY'] ?? '').trim();
  if (apiKey.length < 8) throw new Error(`XO_SYSTEM_MAIL_API_KEY is required for ${provider}`);
  const apiUrl = (env['XO_SYSTEM_MAIL_API_URL'] ?? '').trim();
  if (apiUrl !== '' && !/^https:\/\/[A-Za-z0-9.-]+(?::\d+)?\/[^\s]*$/.test(apiUrl))
    throw new Error('XO_SYSTEM_MAIL_API_URL must be an https address');
  return { ...base, apiKey, ...(apiUrl !== '' ? { apiUrl } : {}) };
}

// ---- suppression (bounces and complaints) -----------------------------------------------------------------------------------

const hashOf = (address: string) => createHash('sha256').update(address.trim().toLowerCase()).digest('hex');

export class MailSuppressions {
  private readonly file: string;
  constructor(dataRootDir: string) {
    this.file = join(dataRootDir, '_instance', 'mail-suppressions.json');
  }
  private async read(): Promise<Record<string, { reason: string; at: string }>> {
    try {
      return (JSON.parse(await readFile(this.file, 'utf8')) as { entries: Record<string, { reason: string; at: string }> }).entries;
    } catch {
      return {};
    }
  }
  async has(address: string): Promise<boolean> {
    return (await this.read())[hashOf(address)] !== undefined;
  }
  async add(address: string, reason: 'hard_bounce' | 'complaint' | 'unsubscribed'): Promise<boolean> {
    const all = await this.read();
    const h = hashOf(address);
    if (all[h] !== undefined) return false;
    all[h] = { reason, at: new Date().toISOString() };
    await mkdir(join(this.file, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify({ entries: all }), { mode: 0o600 });
    await rename(tmp, this.file);
    return true;
  }
  async remove(address: string): Promise<boolean> {
    const all = await this.read();
    const h = hashOf(address);
    if (all[h] === undefined) return false;
    delete all[h];
    await writeFile(this.file, JSON.stringify({ entries: all }), { mode: 0o600 });
    return true;
  }
}

// ---- the adapters ------------------------------------------------------------------------------------------------------------

export class SystemMailRefused extends XoError {
  constructor(message: string) {
    super(ErrorCode.PRECONDITION_FAILED, message);
  }
}

interface Deps {
  readonly suppressions: MailSuppressions;
  /** Tests: provider endpoints on loopback (and the egress policy that lets XO reach them). */
  readonly endpoints?: { readonly api?: string; readonly egress?: Partial<EgressPolicy> };
  readonly smtpTransport?: SmtpTransport;
  readonly onSent?: (e: { readonly provider: SystemMailProvider; readonly messageId: string }) => void;
}

const API: Readonly<Record<Exclude<SystemMailProvider, 'smtp'>, string>> = {
  postmark: 'https://api.postmarkapp.com/email',
  resend: 'https://api.resend.com/emails',
  sendgrid: 'https://api.sendgrid.com/v3/mail/send',
};

function check(m: SystemMessage): void {
  if (!ADDRESS.test(m.to)) throw new SystemMailRefused('not a valid recipient address');
  if (/[\r\n]/.test(m.subject) || m.subject.length > 200)
    throw new SystemMailRefused('the subject must be one line of at most 200 characters');
  if (m.text.length > 100_000) throw new SystemMailRefused('the message is too long');
}

export function createSystemMail(cfg: SystemMailConfig, deps: Deps): SystemMail {
  const send = async (m: SystemMessage): Promise<void> => {
    check(m);
    if (await deps.suppressions.has(m.to))
      throw new SystemMailRefused('this address bounced or complained before; XO does not send to it (an operator can lift this)');
    const messageId = `xo.${randomBytes(12).toString('hex')}@${cfg.from.split('@')[1]}`;
    if (cfg.provider === 'smtp') {
      const s = cfg.smtp!;
      const transport =
        deps.smtpTransport ??
        nodeSmtpTransport({
          host: s.host,
          port: s.port,
          security: s.port === 465 ? 'tls' : 'starttls',
          from: cfg.from,
          allowedRecipientDomains: [m.to.split('@')[1]!],
          maxBodyBytes: 200_000,
          ...(deps.endpoints?.egress?.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
        });
      await transport.send(
        { from: cfg.from, to: [m.to], subject: m.subject, body: m.text, messageId, messageIdHeader: `<${messageId}>` },
        s.user !== undefined ? { user: s.user, ...(s.password !== undefined ? { password: s.password } : {}) } : undefined,
        AbortSignal.timeout(30_000),
      );
      deps.onSent?.({ provider: 'smtp', messageId });
      return;
    }
    const url = new URL(deps.endpoints?.api ?? cfg.apiUrl ?? API[cfg.provider]);
    const { headers, body } =
      cfg.provider === 'postmark'
        ? {
            headers: { 'x-postmark-server-token': cfg.apiKey!, 'content-type': 'application/json', accept: 'application/json' },
            body: {
              From: cfg.from,
              To: m.to,
              Subject: m.subject,
              TextBody: m.text,
              MessageStream: 'outbound',
              Headers: [{ Name: 'Message-ID', Value: `<${messageId}>` }],
            },
          }
        : cfg.provider === 'resend'
          ? {
              headers: { authorization: `Bearer ${cfg.apiKey!}`, 'content-type': 'application/json', 'idempotency-key': messageId },
              body: { from: cfg.from, to: [m.to], subject: m.subject, text: m.text, headers: { 'Message-ID': `<${messageId}>` } },
            }
          : {
              headers: { authorization: `Bearer ${cfg.apiKey!}`, 'content-type': 'application/json' },
              body: {
                personalizations: [{ to: [{ email: m.to }] }],
                from: { email: cfg.from },
                subject: m.subject,
                content: [{ type: 'text/plain', value: m.text }],
                headers: { 'Message-ID': `<${messageId}>` },
              },
            };
    const r = await egress(
      { url: url.toString(), method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) },
      {
        allowedHosts: [url.hostname],
        ...(url.port !== '' ? { allowedPorts: [Number(url.port)] } : {}),
        maxRequestBytes: 300_000,
        maxResponseBytes: 65_536,
        ...(deps.endpoints?.egress ?? {}),
      },
    );
    if (r.status >= 400) throw new XoError(ErrorCode.IO_ERROR, `the mail provider refused the message (${r.status})`);
    deps.onSent?.({ provider: cfg.provider, messageId });
  };
  return { send };
}

// ---- the provider's event webhook (bounces, complaints) ---------------------------------------------------------------------

export interface MailEvent {
  readonly address: string;
  readonly kind: 'hard_bounce' | 'soft_bounce' | 'complaint' | 'delivered' | 'other';
}

/**
 * Reads the events a provider posts, in its own shape: Postmark (RecordType Bounce / SpamComplaint), Resend (type email.bounced /
 * email.complained), SendGrid (an array of { event: bounce | spamreport | dropped }), or XO's own `{ events: [{ address, kind }] }`.
 */
export function parseMailEvents(body: unknown): MailEvent[] {
  const out: MailEvent[] = [];
  const push = (address: unknown, kind: MailEvent['kind']) => {
    if (typeof address === 'string' && ADDRESS.test(address)) out.push({ address, kind });
  };
  const one = (e: Record<string, unknown>) => {
    if (typeof e['RecordType'] === 'string') {
      const t = e['RecordType'];
      const hard = typeof e['Type'] === 'string' && /HardBounce|BadEmailAddress|Blocked|ManuallyDeactivated/.test(e['Type']);
      push(
        e['Email'],
        t === 'SpamComplaint'
          ? 'complaint'
          : t === 'Bounce'
            ? hard
              ? 'hard_bounce'
              : 'soft_bounce'
            : t === 'Delivery'
              ? 'delivered'
              : 'other',
      );
    } else if (typeof e['type'] === 'string' && typeof e['data'] === 'object' && e['data'] !== null) {
      const d = e['data'] as Record<string, unknown>;
      const to = Array.isArray(d['to']) ? d['to'][0] : d['to'];
      const t = e['type'];
      push(
        to,
        t === 'email.bounced' ? 'hard_bounce' : t === 'email.complained' ? 'complaint' : t === 'email.delivered' ? 'delivered' : 'other',
      );
    } else if (typeof e['event'] === 'string') {
      const t = e['event'];
      push(
        e['email'],
        t === 'bounce' || t === 'dropped'
          ? 'hard_bounce'
          : t === 'spamreport'
            ? 'complaint'
            : t === 'delivered'
              ? 'delivered'
              : t === 'deferred'
                ? 'soft_bounce'
                : 'other',
      );
    } else if (typeof e['address'] === 'string' && typeof e['kind'] === 'string') {
      push(
        e['address'],
        (['hard_bounce', 'soft_bounce', 'complaint', 'delivered'].includes(e['kind']) ? e['kind'] : 'other') as MailEvent['kind'],
      );
    }
  };
  const list = Array.isArray(body)
    ? body
    : typeof body === 'object' && body !== null && Array.isArray((body as { events?: unknown }).events)
      ? (body as { events: unknown[] }).events
      : [body];
  for (const e of list) if (typeof e === 'object' && e !== null) one(e as Record<string, unknown>);
  return out;
}

/** HMAC-SHA256 over `<timestamp>.<raw body>`, hex, in `x-xo-signature: t=<unix seconds>,v1=<hex>`; at most 5 minutes old. */
export function verifyWebhookSignature(secret: string, header: string | undefined, raw: string, now = Date.now()): boolean {
  if (header === undefined) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.trim().split('=', 2) as [string, string]));
  const t = Number(parts['t']);
  const v = parts['v1'];
  if (!Number.isInteger(t) || typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) return false;
  if (Math.abs(now / 1000 - t) > 300) return false;
  const want = createHmac('sha256', secret).update(`${t}.${raw}`).digest();
  return timingSafeEqual(want, Buffer.from(v, 'hex'));
}

export function signWebhook(secret: string, raw: string, now = Date.now()): string {
  const t = Math.floor(now / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
}

/**
 * Svix-style signatures (Resend's webhooks): `svix-id`, `svix-timestamp`, `svix-signature: v1,<base64>` over `id.timestamp.body`
 * with the secret `whsec_<base64>`; at most 5 minutes old.
 */
export function verifySvixSignature(
  secret: string,
  headers: { readonly id: string | undefined; readonly timestamp: string | undefined; readonly signature: string | undefined },
  raw: string,
  now = Date.now(),
): boolean {
  if (headers.id === undefined || headers.timestamp === undefined || headers.signature === undefined) return false;
  const t = Number(headers.timestamp);
  if (!Number.isInteger(t) || Math.abs(now / 1000 - t) > 300) return false;
  const key = Buffer.from(secret.startsWith('whsec_') ? secret.slice(6) : secret, 'base64');
  const want = createHmac('sha256', key).update(`${headers.id}.${headers.timestamp}.${raw}`).digest();
  return headers.signature
    .split(' ')
    .map((x) => x.split(',', 2))
    .some(([v, sig]) => {
      if (v !== 'v1' || sig === undefined) return false;
      const got = Buffer.from(sig, 'base64');
      return got.length === want.length && timingSafeEqual(got, want);
    });
}

/** HTTP Basic with the webhook secret as the password (Postmark's webhooks carry credentials this way). */
export function verifyBasic(secret: string, header: string | undefined): boolean {
  if (header === undefined || !header.startsWith('Basic ')) return false;
  const [, pass = ''] = Buffer.from(header.slice(6), 'base64').toString('utf8').split(':', 2);
  const a = Buffer.from(pass);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
