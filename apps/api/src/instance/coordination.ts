/**
 * O2 — high availability as an active instance and a standby, on one shared data folder.
 *
 * Everything XO keeps is in its data folder: run journals, workflow state, the hash-chained audit logs. Those files have one writer
 * at a time by design, so two instances writing them at once would be wrong whatever storage holds them. High availability is
 * therefore one ACTIVE instance and one or more STANDBY instances pointed at the same folder (shared storage) and the same
 * coordination database:
 *
 *   - the active holds a lease in the coordination database (PostgreSQL), renewed every third of its time; expiry is by the
 *     database's clock, so the machines' clocks do not decide who is active;
 *   - a standby answers `/health` (alive) and `/readyz` with 503, so a load balancer sends it nothing, and tries for the lease every
 *     third of its time;
 *   - when the active stops (crash, machine lost, network cut), its lease lapses and a standby takes it, becomes the active, and
 *     picks up the runs the old active was driving (its run leases are released at once: the database lease proves it is gone);
 *   - an active that cannot renew its lease before the lease would lapse stops itself (self-fencing), so it never writes once a
 *     standby may have taken over.
 *
 * The recovery time is the lease's time, plus the standby's next try, plus the start-up: `takeoverWithinMs` below.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { hostname } from 'node:os';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { Lease, LeaseStore } from '@xo/automation';

/** A lease store that can also say who holds a lease now (for status) and be closed. */
export interface CoordinationStore extends LeaseStore {
  readonly kind: 'postgres' | 'memory';
  current(name: string): Promise<Lease | undefined>;
  close(): Promise<void>;
}

const TABLE = 'xo_coordination_leases';

/**
 * Leases in one PostgreSQL table. `acquire` is one statement: it takes a free or lapsed lease, extends our own, and returns nothing
 * while another holder's lease is live. Expiry is by the database's clock (`clock_timestamp()`); the caller's `nowMs` is ignored, so
 * machines with skewed clocks still agree. A change of holder increases the fence.
 */
export class PostgresLeaseStore implements CoordinationStore {
  readonly kind = 'postgres' as const;
  private ready: Promise<void> | undefined;
  private constructor(private readonly pool: pg.Pool) {}

  static connect(connectionString: string, opts: { readonly max?: number } = {}): PostgresLeaseStore {
    const pool = new pg.Pool({ connectionString, max: opts.max ?? 2, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 });
    // a dropped idle connection is reported here instead of crashing the process; the next query opens a new one
    pool.on('error', () => undefined);
    return new PostgresLeaseStore(pool);
  }

  private schema(): Promise<void> {
    this.ready ??= (async () => {
      const c = await this.pool.connect();
      try {
        // two instances starting together: the advisory lock makes the creation happen once
        await c.query('SELECT pg_advisory_lock(hashtext($1))', [TABLE]);
        try {
          await c.query(
            `CREATE TABLE IF NOT EXISTS ${TABLE} (name text PRIMARY KEY, holder text NOT NULL, fence bigint NOT NULL, expires_at timestamptz NOT NULL)`,
          );
        } finally {
          await c.query('SELECT pg_advisory_unlock(hashtext($1))', [TABLE]);
        }
      } finally {
        c.release();
      }
    })().catch((cause: unknown) => {
      this.ready = undefined;
      throw cause;
    });
    return this.ready;
  }

  async acquire(name: string, holder: string, ttlMs: number): Promise<Lease | undefined> {
    await this.schema();
    const r = await this.pool.query<{ holder: string; fence: string; exp: number }>(
      `INSERT INTO ${TABLE} AS l (name, holder, fence, expires_at)
         VALUES ($1, $2, 1, clock_timestamp() + make_interval(secs => $3::float8 / 1000))
       ON CONFLICT (name) DO UPDATE
         SET holder = EXCLUDED.holder,
             fence = CASE WHEN l.holder = EXCLUDED.holder THEN l.fence ELSE l.fence + 1 END,
             expires_at = EXCLUDED.expires_at
         WHERE l.holder = EXCLUDED.holder OR l.expires_at <= clock_timestamp()
       RETURNING holder, fence::text AS fence, (extract(epoch FROM expires_at) * 1000)::float8 AS exp`,
      [name, holder, ttlMs],
    );
    const row = r.rows[0];
    return row === undefined ? undefined : { name, holder: row.holder, fence: Number(row.fence), expiresAtMs: row.exp };
  }

  async release(name: string, holder: string): Promise<void> {
    await this.schema();
    // the row stays (with its fence), lapsed: the next holder's fence is still larger
    await this.pool.query(`UPDATE ${TABLE} SET expires_at = clock_timestamp() - interval '1 millisecond' WHERE name = $1 AND holder = $2`, [
      name,
      holder,
    ]);
  }

  async current(name: string): Promise<Lease | undefined> {
    await this.schema();
    const r = await this.pool.query<{ holder: string; fence: string; exp: number }>(
      `SELECT holder, fence::text AS fence, (extract(epoch FROM expires_at) * 1000)::float8 AS exp FROM ${TABLE}
        WHERE name = $1 AND expires_at > clock_timestamp()`,
      [name],
    );
    const row = r.rows[0];
    return row === undefined ? undefined : { name, holder: row.holder, fence: Number(row.fence), expiresAtMs: row.exp };
  }

  async close(): Promise<void> {
    await this.pool.end().catch(() => undefined);
  }
}

/** For tests: the same contract in memory, with the caller's clock. */
export class MemoryCoordinationStore implements CoordinationStore {
  readonly kind = 'memory' as const;
  private readonly rows = new Map<string, Lease>();
  constructor(private readonly clock: () => number = Date.now) {}
  async acquire(name: string, holder: string, ttlMs: number): Promise<Lease | undefined> {
    const now = this.clock();
    const cur = this.rows.get(name);
    if (cur !== undefined && cur.holder !== holder && cur.expiresAtMs > now) return undefined;
    const lease = {
      name,
      holder,
      fence: cur === undefined ? 1 : cur.holder === holder ? cur.fence : cur.fence + 1,
      expiresAtMs: now + ttlMs,
    };
    this.rows.set(name, lease);
    return lease;
  }
  async release(name: string, holder: string): Promise<void> {
    const cur = this.rows.get(name);
    if (cur?.holder === holder) this.rows.set(name, { ...cur, expiresAtMs: this.clock() - 1 });
  }
  async current(name: string): Promise<Lease | undefined> {
    const cur = this.rows.get(name);
    return cur !== undefined && cur.expiresAtMs > this.clock() ? cur : undefined;
  }
  async close(): Promise<void> {}
}

export interface FailoverSettings {
  readonly group: string;
  readonly leaseMs: number;
  readonly instanceName: string;
  readonly connectionString: string;
}

/** The failover settings, when `XO_FAILOVER=on` (the settings check has already refused an incomplete set). */
export function failoverSettings(env: Readonly<Record<string, string | undefined>>): FailoverSettings | undefined {
  if (env['XO_FAILOVER'] !== 'on') return undefined;
  const url =
    (env['XO_COORDINATION_DATABASE_URL'] ?? '').trim() ||
    (env['XO_KNOWLEDGE_STORE'] === 'postgres' ? (env['XO_KNOWLEDGE_DATABASE_URL'] ?? '').trim() : '');
  const group = (env['XO_FAILOVER_GROUP'] ?? '').trim();
  if (url === '' || group === '') throw new Error('XO_FAILOVER=on needs XO_FAILOVER_GROUP and a coordination database');
  const seconds = Number(env['XO_FAILOVER_LEASE_SECONDS'] ?? '15');
  return {
    group,
    leaseMs: Math.round((Number.isFinite(seconds) ? Math.min(120, Math.max(5, seconds)) : 15) * 1000),
    instanceName: (env['XO_INSTANCE_NAME'] ?? '').trim() || hostname(),
    connectionString: url,
  };
}

/** How long, at most, from the active stopping to a standby being active: the lease lapses, then the standby's next try. */
export const takeoverWithinMs = (leaseMs: number): number => leaseMs + Math.ceil(leaseMs / 3);

export type FailoverRole = 'standby' | 'active' | 'stopped';

export interface FailoverStatus {
  readonly role: FailoverRole;
  readonly group: string;
  readonly instance: string;
  readonly holder: string;
  readonly since?: string;
  readonly fence?: number;
  readonly leaseMs: number;
  readonly takeoverWithinMs: number;
  /** When the active last renewed its lease. */
  readonly renewedAt?: string;
}

/**
 * The lease that decides which instance is active. `becomeActive` waits as a standby until it holds the lease; `keepActive` renews
 * it, and calls `onLost` (once) the moment this instance may no longer act: another holder took it, or renewals failed for longer
 * than the lease allows (by this process's own monotonic clock, measured from the start of the last renewal that succeeded, less a
 * third of the lease as margin).
 */
export class FailoverLease {
  readonly holder: string;
  private role: FailoverRole = 'standby';
  private lease: Lease | undefined;
  private since: string | undefined;
  private renewedAt: string | undefined;
  private renewTimer: NodeJS.Timeout | undefined;
  private stopped = false;
  private lostCalled = false;

  constructor(
    private readonly store: CoordinationStore,
    private readonly opts: {
      readonly group: string;
      readonly instanceName: string;
      readonly leaseMs: number;
      readonly log?: (line: string, fields?: Record<string, unknown>) => void;
      /** Monotonic milliseconds (default `performance.now`). */
      readonly monotonic?: () => number;
      readonly sleep?: (ms: number) => Promise<void>;
    },
  ) {
    this.holder = `${opts.instanceName.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 60)}:${process.pid}:${randomBytes(4).toString('hex')}`;
  }

  get name(): string {
    return `xo-active:${this.opts.group}`;
  }
  private get every(): number {
    return Math.max(250, Math.floor(this.opts.leaseMs / 3));
  }
  private now(): number {
    return (this.opts.monotonic ?? (() => performance.now()))();
  }
  private sleep(ms: number): Promise<void> {
    // a standby is waiting for this: the timer keeps the process alive (the renewal timers do not)
    return (this.opts.sleep ?? ((t: number) => new Promise((r) => setTimeout(r, t))))(ms);
  }

  /** Waits, as a standby, until this instance holds the lease. Rejects if `stop()` is called first. */
  async becomeActive(): Promise<Lease> {
    let reported = '';
    while (!this.stopped) {
      try {
        const got = await this.store.acquire(this.name, this.holder, this.opts.leaseMs, Date.now());
        if (got !== undefined) {
          this.lease = got;
          this.role = 'active';
          this.since = new Date().toISOString();
          this.renewedAt = this.since;
          this.opts.log?.('failover: this instance is now the active one', { group: this.opts.group, fence: got.fence });
          return got;
        }
        const holder = (await this.store.current(this.name))?.holder ?? 'unknown';
        if (holder !== reported) this.opts.log?.('failover: standing by', { group: this.opts.group, active: holder });
        reported = holder;
      } catch (cause) {
        const why = `the coordination database: ${cause instanceof Error ? cause.message : String(cause)}`;
        if (why !== reported) this.opts.log?.(`failover: standing by, cannot reach ${why}`);
        reported = why;
      }
      await this.sleep(this.every);
    }
    throw new Error('failover: stopped before this instance became active');
  }

  /** Renews the lease until stopped; `onLost` is called at most once, and renewing stops with it. */
  keepActive(onLost: (why: string) => void): void {
    if (this.role !== 'active' || this.lease === undefined) throw new Error('failover: not the active instance');
    let lastGood = this.now();
    const deadline = () => lastGood + this.opts.leaseMs - Math.ceil(this.opts.leaseMs / 3);
    const lose = (why: string) => {
      if (this.lostCalled) return;
      this.lostCalled = true;
      this.role = 'stopped';
      this.opts.log?.(`failover: this instance must stop: ${why}`, { group: this.opts.group });
      onLost(why);
    };
    const tick = async () => {
      if (this.stopped || this.lostCalled) return;
      const started = this.now();
      try {
        const got = await this.store.acquire(this.name, this.holder, this.opts.leaseMs, Date.now());
        if (got === undefined || (this.lease !== undefined && got.fence !== this.lease.fence))
          return lose('another instance holds the lease');
        this.lease = got;
        lastGood = started;
        this.renewedAt = new Date().toISOString();
      } catch (cause) {
        this.opts.log?.(`failover: could not renew the lease: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
      if (this.now() >= deadline()) return lose('the lease could not be renewed in time');
      if (!this.stopped && !this.lostCalled) {
        // renew on the usual beat; after a failure, try again sooner while the margin lasts
        const wait = lastGood === started ? this.every : Math.min(1_000, Math.max(50, deadline() - this.now()));
        this.renewTimer = setTimeout(() => void tick(), wait);
        this.renewTimer.unref();
      }
    };
    this.renewTimer = setTimeout(() => void tick(), this.every);
    this.renewTimer.unref();
  }

  status(): FailoverStatus {
    return {
      role: this.role,
      group: this.opts.group,
      instance: this.opts.instanceName,
      holder: this.holder,
      ...(this.since !== undefined ? { since: this.since } : {}),
      ...(this.lease !== undefined ? { fence: this.lease.fence } : {}),
      leaseMs: this.opts.leaseMs,
      takeoverWithinMs: takeoverWithinMs(this.opts.leaseMs),
      ...(this.renewedAt !== undefined ? { renewedAt: this.renewedAt } : {}),
    };
  }

  /** Stops renewing and gives the lease up, so a standby takes over at once (a clean shutdown). */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.renewTimer !== undefined) clearTimeout(this.renewTimer);
    if (this.role === 'active') await this.store.release(this.name, this.holder).catch(() => undefined);
    this.role = 'stopped';
  }
}

/**
 * What a standby serves while it waits: `/health` says it is alive, `/readyz` and `/ready` say it is not ready (503) so a load
 * balancer sends it nothing, and every other path answers 503 with a Retry-After.
 */
export function standbyServer(status: () => FailoverStatus): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? '/').split('?')[0];
    const send = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
      res.end(JSON.stringify(body));
    };
    const s = status();
    if (path === '/health' || path === '/healthz') return send(200, { status: 'ok', role: s.role });
    if (path === '/readyz' || path === '/ready')
      return send(503, { status: 'not_ready', checks: [{ name: 'failover', ok: false, detail: `standby in group ${s.group}` }] });
    return send(
      503,
      { error: { code: 'XO_UNAVAILABLE', message: 'This instance is the standby; the active instance answers.' } },
      { 'retry-after': String(Math.max(1, Math.ceil(s.takeoverWithinMs / 1000))) },
    );
  });
}
