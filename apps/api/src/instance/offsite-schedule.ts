/**
 * P-5 — the instance takes its own off-site backups and runs its own restore drill, on a schedule, and exports how old the last
 * good one of each is at `/metrics`. Configuration is read once at start; a configuration that cannot work (a store without
 * credentials, an unencrypted s3:// store in production, a bad key) stops start-up instead of failing silently at 3 a.m.
 */
import type { Logger } from '@xo/logger';
import {
  objectStoreFromEnv,
  parseBackupKey,
  pushBackup,
  readOpsStatusSync,
  restoreDrill,
  type ObjectStore,
  type OpsStatus,
} from '@xo/instance';
import type { InstanceMetrics } from './metrics.js';

export interface OffsitePlan {
  readonly store: ObjectStore;
  readonly encryptionKey?: Buffer;
  readonly backupEveryMs: number;
  readonly drillEveryMs: number;
  readonly keep: number;
}

const hours = (raw: string | undefined, def: number, max: number, name: string): number => {
  const v = (raw ?? '').trim();
  if (v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new Error(`${name} must be a whole number from 0 to ${max} (got "${v}")`);
  return n;
};

/** Undefined when no store is configured. Throws on a configuration that cannot work. */
export function offsitePlanFromEnv(env: Readonly<Record<string, string | undefined>>): OffsitePlan | undefined {
  const store = objectStoreFromEnv(env);
  if (store === undefined) return undefined;
  const key = parseBackupKey(env['XO_BACKUP_ENCRYPTION_KEY']);
  const production = env['NODE_ENV'] === 'production' || env['XO_ENV'] === 'production';
  if (production && key === undefined && (env['XO_BACKUP_STORE'] ?? '').trim().startsWith('s3://'))
    throw new Error(
      'an s3:// backup store needs XO_BACKUP_ENCRYPTION_KEY in production: backups leave the machine encrypted or not at all',
    );
  const keepRaw = (env['XO_BACKUP_KEEP'] ?? '').trim();
  const keep = keepRaw === '' ? 14 : Number(keepRaw);
  if (!Number.isInteger(keep) || keep < 1 || keep > 1000)
    throw new Error(`XO_BACKUP_KEEP must be a whole number from 1 to 1000 (got "${keepRaw}")`);
  return {
    store,
    ...(key !== undefined ? { encryptionKey: key } : {}),
    backupEveryMs: hours(env['XO_BACKUP_INTERVAL_HOURS'], 24, 720, 'XO_BACKUP_INTERVAL_HOURS') * 3_600_000,
    drillEveryMs: hours(env['XO_RESTORE_DRILL_INTERVAL_HOURS'], 168, 2160, 'XO_RESTORE_DRILL_INTERVAL_HOURS') * 3_600_000,
    keep,
  };
}

/**
 * The four recovery gauges, read from `<data>/_ops/` (at most every 5 s) so a restart, or a backup or drill run by hand with the
 * CLI, shows at the next scrape. Returns a function that forgets the cached reading.
 */
export function registerRecoveryGauges(metrics: InstanceMetrics, dataDir: string, now: () => number = Date.now): () => Promise<void> {
  let at = -Infinity;
  let backup: { last?: OpsStatus; lastOk?: OpsStatus } = {};
  let drill: { last?: OpsStatus; lastOk?: OpsStatus } = {};
  const read = () => {
    if (now() - at < 5_000) return;
    at = now();
    backup = readOpsStatusSync(dataDir, 'offsite-backup');
    drill = readOpsStatusSync(dataDir, 'restore-drill');
  };
  const seconds = (s?: OpsStatus) => (s !== undefined ? Math.round(Date.parse(s.at) / 1000) : undefined);
  const ok = (s?: OpsStatus) => (s !== undefined ? (s.ok ? 1 : 0) : undefined);
  const g = (name: string, help: string, f: () => number | undefined) =>
    metrics.gauge(name, help, () => {
      read();
      return f();
    });
  g('xo_backup_last_success_timestamp_seconds', 'When the last off-site backup succeeded (Unix seconds).', () => seconds(backup.lastOk));
  g('xo_backup_last_attempt_ok', '1 if the last off-site backup attempt succeeded, 0 if it failed.', () => ok(backup.last));
  g('xo_restore_drill_last_success_timestamp_seconds', 'When the last restore drill succeeded (Unix seconds).', () =>
    seconds(drill.lastOk),
  );
  g('xo_restore_drill_last_attempt_ok', '1 if the last restore drill restored the newest backup, 0 if not.', () => ok(drill.last));
  return async () => {
    at = -Infinity;
  };
}

export interface OffsiteScheduleDeps {
  readonly plan: OffsitePlan;
  readonly dataDir: string;
  readonly xoVersion: string;
  readonly logger?: Logger;
  readonly refresh: () => Promise<void>;
  /** First backup after start (default 10 minutes, so a crash loop does not upload a backup a minute). */
  readonly firstBackupAfterMs?: number;
  /** First drill after start (default one hour after the first backup). */
  readonly firstDrillAfterMs?: number;
}

/** Starts the timers; returns a stop function. Runs never overlap: a slow upload delays the next run instead of doubling up. */
export function startOffsiteSchedule(d: OffsiteScheduleDeps): () => void {
  const timers: NodeJS.Timeout[] = [];
  let busy = false;
  let stopped = false;
  const runExclusive = async (what: string, job: () => Promise<void>) => {
    if (busy || stopped) return;
    busy = true;
    try {
      await job();
    } catch (e) {
      d.logger?.error(`${what} failed`, { reason: (e as Error).message.slice(0, 300) });
    } finally {
      busy = false;
      await d.refresh().catch(() => undefined);
    }
  };
  const backup = () =>
    runExclusive('off-site backup', async () => {
      const r = await pushBackup({
        dataDir: d.dataDir,
        store: d.plan.store,
        xoVersion: d.xoVersion,
        keep: d.plan.keep,
        ...(d.plan.encryptionKey !== undefined ? { encryptionKey: d.plan.encryptionKey } : {}),
      });
      d.logger?.info('off-site backup stored', {
        key: r.key,
        bytes: r.archiveBytes,
        files: r.files,
        encrypted: r.encrypted,
        pruned: r.pruned.length,
      });
    });
  const drill = () =>
    runExclusive('restore drill', async () => {
      const r = await restoreDrill({
        store: d.plan.store,
        recordIn: d.dataDir,
        ...(d.plan.encryptionKey !== undefined ? { encryptionKey: d.plan.encryptionKey } : {}),
      });
      if (r.ok) d.logger?.info('restore drill passed', { key: r.key, files: r.files, ms: r.durationMs });
      else d.logger?.error('restore drill failed', { key: r.key, problems: r.problems.join('; ').slice(0, 500) });
    });
  const every = (first: number, period: number, job: () => Promise<void>) => {
    if (period <= 0) return;
    const t = setTimeout(() => {
      void job();
      const i = setInterval(() => void job(), period);
      i.unref();
      timers.push(i);
    }, first);
    t.unref();
    timers.push(t);
  };
  const firstBackup = d.firstBackupAfterMs ?? 10 * 60_000;
  every(firstBackup, d.plan.backupEveryMs, backup);
  every(d.firstDrillAfterMs ?? firstBackup + 3_600_000, d.plan.drillEveryMs, drill);
  return () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
  };
}
