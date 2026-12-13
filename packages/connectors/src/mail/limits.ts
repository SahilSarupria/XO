import { ConnectorError } from '../types.js';

/**
 * UW-10: pacing and a per-day cap for one connection; the cap's day is UTC. In memory per connector instance unless a `ledger` is
 * given (C7): then the count, the pacing slot and a provider's "daily limit" live in the ledger, shared by every process and kept
 * across restarts.
 */
export interface SendLimits {
  /** Minimum milliseconds between sends (tier 2: 1000, tier 3: 5000). */
  readonly pacingMs: number;
  /** Sends per UTC day (default 400). */
  readonly dailyCap: number;
}

export interface LimitDeps {
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** C7: the durable, shared record of this connection's sends (see `SendLedger`). */
  readonly ledger?: SendLedger;
}

/** C7: one connection's sending today, as a ledger keeps it. */
export interface SendDay {
  readonly day: string;
  readonly count: number;
  readonly providerLimited: boolean;
  /** Epoch ms of the latest claimed pacing slot. */
  readonly lastSlotAt: number;
  /** The cap that applied at the latest send (so a reader knows when the connection is full without its settings). */
  readonly cap?: number;
}

/**
 * C7: a durable, shared count of one connection's sends. `reserve` is atomic across processes: it refuses when the cap or a
 * provider limit is reached, and otherwise counts the send and claims the next pacing slot (the caller waits until it).
 */
export interface SendLedger {
  reserve(
    now: number,
    limits: SendLimits,
  ): Promise<{ readonly ok: true; readonly slotAt: number } | { readonly ok: false; readonly reason: 'cap' | 'provider' }>;
  markProviderLimited(now: number): Promise<void>;
  /** A counted send that was refused before anything left gives its place back (never below zero; only on the same day). */
  refund(now: number): Promise<void>;
  today(now: number): Promise<SendDay>;
}

export const utcDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** C7: the ledger rule, for any store that can read and replace one record atomically. */
export function reserveIn(
  cur: SendDay | undefined,
  now: number,
  limits: SendLimits,
): { next: SendDay; result: { ok: true; slotAt: number } | { ok: false; reason: 'cap' | 'provider' } } {
  const day = utcDay(now);
  const d: SendDay =
    cur !== undefined && cur.day === day ? cur : { day, count: 0, providerLimited: false, lastSlotAt: cur?.lastSlotAt ?? 0 };
  if (d.providerLimited) return { next: d, result: { ok: false, reason: 'provider' } };
  if (d.count >= limits.dailyCap) return { next: d, result: { ok: false, reason: 'cap' } };
  const slotAt = Math.max(now, d.lastSlotAt + limits.pacingMs);
  return { next: { ...d, count: d.count + 1, lastSlotAt: slotAt, cap: limits.dailyCap }, result: { ok: true, slotAt } };
}

const realSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), reject(new ConnectorError('TIMEOUT', 'cancelled while pacing', 'none'))));
  });

export class SendGovernor {
  private last = 0;
  private day = '';
  private count = 0;
  private providerLimited = false;
  private queue: Promise<void> = Promise.resolve();
  constructor(
    private readonly limits: SendLimits,
    private readonly deps: LimitDeps = {},
  ) {}
  private now(): number {
    return (this.deps.now ?? Date.now)();
  }
  /** Waits for the pacing slot and counts the send. Refuses (effect none) once the cap or a provider limit is reached. */
  async take(signal: AbortSignal): Promise<void> {
    const ledger = this.deps.ledger;
    if (ledger !== undefined) {
      const run = this.queue.then(async () => {
        if (this.providerLimited && utcDay(this.now()) === this.day)
          throw new ConnectorError('DENIED', 'the provider daily limit was reached; this send was not made', 'none');
        const r = await ledger.reserve(this.now(), this.limits);
        if (!r.ok)
          throw new ConnectorError(
            'DENIED',
            r.reason === 'provider'
              ? 'the provider daily limit was reached; this send was not made'
              : 'the daily send cap was reached; this send was not made',
            'none',
          );
        const wait = r.slotAt - this.now();
        if (wait > 0) await (this.deps.sleep ?? realSleep)(wait, signal);
      });
      this.queue = run.catch(() => undefined);
      return run;
    }
    const run = this.queue.then(async () => {
      const today = new Date(this.now()).toISOString().slice(0, 10);
      if (today !== this.day) {
        this.day = today;
        this.count = 0;
        this.providerLimited = false;
      }
      if (this.providerLimited) throw new ConnectorError('DENIED', 'the provider daily limit was reached; this send was not made', 'none');
      if (this.count >= this.limits.dailyCap)
        throw new ConnectorError('DENIED', 'the daily send cap was reached; this send was not made', 'none');
      const wait = this.last + this.limits.pacingMs - this.now();
      if (wait > 0) await (this.deps.sleep ?? realSleep)(wait, signal);
      this.last = this.now();
      this.count++;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }
  /** C7: a send refused before anything left (an error with effect `none`) does not use up the day's cap. */
  async refundIfNotSent(e: unknown): Promise<void> {
    if (!(e instanceof ConnectorError) || e.effect !== 'none') return;
    if (this.deps.ledger !== undefined) await this.deps.ledger.refund(this.now()).catch(() => undefined);
    else if (this.count > 0 && utcDay(this.now()) === this.day) this.count--;
  }
  /** A provider said "daily limit": every later send today is refused without being tried. Never retried automatically. */
  markProviderLimited(): void {
    this.providerLimited = true;
    this.day = utcDay(this.now());
    // C7: kept in the ledger, so every process and a restart know it too (best effort: the in-memory flag holds regardless)
    void this.deps.ledger?.markProviderLimited(this.now()).catch(() => undefined);
  }
}

export interface EmailLimits {
  readonly maxAttachmentBytes: number;
  readonly limits: SendLimits;
}

/** The email limits for a tier from the instance settings (`XO_EMAIL_*`, see docs/CONFIGURATION.md). Tier 1 is not paced by XO (the provider is). */
export function emailLimitsFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  tier: 'native_api' | 'smtp_imap' | 'send_only',
): EmailLimits {
  const int = (name: string, fallback: number): number => {
    const n = Number(env[name]);
    return Number.isInteger(n) && n >= 0 && env[name] !== undefined && env[name] !== '' ? n : fallback;
  };
  const pacingMs =
    tier === 'send_only' ? int('XO_EMAIL_PACING_SEND_ONLY_MS', 5000) : tier === 'smtp_imap' ? int('XO_EMAIL_PACING_SMTP_IMAP_MS', 1000) : 0;
  return {
    maxAttachmentBytes: int('XO_EMAIL_MAX_ATTACHMENT_MB', 20) * 1024 * 1024,
    limits: { pacingMs, dailyCap: int('XO_EMAIL_DAILY_CAP', 400) },
  };
}
