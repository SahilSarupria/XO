import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { ConsoleLogger, type Logger, type LogLevel } from '@xo/logger';
import { shutdownPdfium, shutdownTesseract } from '@xo/compiler';
import { resolveResidency, sealTemplates } from '@xo/ai-core';
import { assertTrustPolicyAllowedHere, loadOperatorTrustPolicy } from '@xo/package-sdk';
import { FileAuditStore, NonProductionAuditSink, resolveAuditConfig, type AuditSink } from '@xo/audit';

/** S7: `XO_AUDIT_INTEGRITY_KEY` (base64, at least 32 bytes) keys the platform log's hash chain. */
export function platformAuditKey(env: Readonly<Record<string, string | undefined>>): Uint8Array | undefined {
  const raw = (env['XO_AUDIT_INTEGRITY_KEY'] ?? '').trim();
  if (raw === '') return undefined;
  const k = Buffer.from(raw, 'base64');
  if (k.length < 32) throw new Error('XO_AUDIT_INTEGRITY_KEY must be at least 32 bytes, base64');
  return k;
}
import { EI_AUDIT_EXTENSION_SCHEMAS } from '@xo/connect';
import { applySettingsToEnv, loadSettings, openInstance, SettingsInvalidError, type OpenedInstance } from '@xo/instance';
import { MemoryLeaseStore } from '@xo/automation';
import { FailoverLease, PostgresLeaseStore, failoverSettings, standbyServer, type FailoverSettings } from './coordination.js';
import { ENGINE_OWNER } from '../constructed/engine.js';
import { loadConfig } from '../config.js';
import { createHttpServer, knowledgeStoreConfig } from '../server.js';
import { checkInstanceLocation, type LocationCheck } from '../residency/instance-location.js';
import { residencyMode, residencyProblems, setInstanceLocation } from '../residency/residency.js';
import { closeKnowledgeStores, DEFAULT_KNOWLEDGE_POOL, knowledgeStoreCheck, prepareKnowledgeStore } from '../routes/knowledge-routes.js';
import { createAuthorizationPoint } from '../auth/authorization-point.js';
import { auditAnchorSinkFromEnv } from '../audit/anchor.js';
import { AuditService } from '../audit/audit-service.js';
import { schedulerDepsFrom, startScheduler } from '../workflow-controls/scheduler.js';
import { InstanceMetrics } from './metrics.js';
import { offsitePlanFromEnv, registerRecoveryGauges, startOffsiteSchedule } from './offsite-schedule.js';
import { instanceReadiness } from './readiness.js';
import { StudioStatic } from './studio-static.js';

/**
 * UW-17 (ADR 0023) — the one way an XO instance starts, whoever starts it (`xo up`, `node apps/api/dist/index.js`, the container,
 * `npm run dev`). Settings are validated first and every problem is reported at once; the instance is locked, created on first start
 * and migrated; audit storage, package trust and the authorization point are resolved before the socket opens; then the API (and,
 * when configured, Studio on the same port) and the schedule triggers start. `stop()` undoes it in reverse.
 */
export interface StartInstanceOptions {
  /** The environment read and then completed with resolved values (default `process.env`, which every module reads). */
  readonly env?: NodeJS.ProcessEnv;
  readonly xoVersion?: string;
  readonly cwd?: string;
  readonly logger?: Logger;
  /** Overrides PORT/HOST (tests use port 0). */
  readonly listen?: { readonly port: number; readonly host: string };
  /** S5, tests: where the machine is, instead of asking the cloud metadata services. */
  readonly locate?: () => Promise<LocationCheck>;
  /**
   * O2: what happens when this instance, the active one of a failover group, can no longer prove it is (its lease was taken or could
   * not be renewed in time). Default: the process exits at once (code 75) so it never writes after a standby may have taken over;
   * the service manager starts it again, as a standby.
   */
  readonly onFenced?: (why: string) => void;
}

export interface RunningInstance {
  /** Where the socket is bound. */
  readonly url: string;
  /** What people should open: `XO_PUBLIC_BASE_URL`, or the bound address. */
  readonly publicUrl: string;
  readonly server: Server;
  readonly opened: OpenedInstance;
  readonly servesStudio: boolean;
  stop(): Promise<void>;
}

export const XO_VERSION = '0.1.0';

const LEVELS = new Set(['debug', 'info', 'warn', 'error']);

export async function startInstance(opts: StartInstanceOptions = {}): Promise<RunningInstance> {
  const env = opts.env ?? process.env;
  const xoVersion = opts.xoVersion ?? XO_VERSION;
  // O2: an instance of a failover group stands by (answering /health, not ready) until it holds the active lease
  const pre = await loadSettings(env, opts.cwd !== undefined ? { cwd: opts.cwd } : {});
  if (pre.errors.length > 0) throw new SettingsInvalidError(pre.errors);
  const resolved = { ...pre.env, ...env };
  const preLevel = resolved['XO_LOG_LEVEL'] ?? 'info';
  const earlyLogger = opts.logger ?? new ConsoleLogger({ name: 'xo', level: (LEVELS.has(preLevel) ? preLevel : 'info') as LogLevel });
  const fo = failoverSettings(resolved);
  const failover = fo !== undefined ? await standBy(fo, resolved, opts, earlyLogger) : undefined;
  let opened: OpenedInstance;
  try {
    opened = await openInstance(env, {
      xoVersion,
      purpose: 'instance',
      ...(opts.cwd !== undefined ? { cwd: opts.cwd } : {}),
      // the old active's lock is replaced: holding the failover lease proves it stopped (a backup, restore or erasure never is)
      ...(failover !== undefined ? { lock: { supersede: (h: { purpose: string }) => h.purpose === 'instance' } } : {}),
    });
  } catch (cause) {
    await failover?.lease.stop();
    await failover?.store.close();
    throw cause;
  }
  const cleanups: (() => void | Promise<void>)[] = [
    // the failover lease is given up last, once this instance has stopped writing, so a standby takes over at once
    async () => {
      await failover?.lease.stop();
      await failover?.store.close();
    },
    async () => opened.lock?.release(),
  ];
  const stop = async () => {
    for (const c of cleanups.splice(0).reverse()) await Promise.resolve(c()).catch(() => undefined);
  };
  try {
    applySettingsToEnv(opened.settings, env);
    const logger = earlyLogger;
    if (failover !== undefined && opened.dataDir !== undefined) {
      await checkFailoverGroup(opened.dataDir, failover.settings.group);
      failover.lease.keepActive((why) => {
        logger.error(`failover: stopping this instance at once: ${why}`);
        (opts.onFenced ?? (() => process.exit(75)))(why);
      });
    }
    for (const w of opened.settings.warnings) logger.warn(`setting ${w.name} ${w.message}`);
    if (opened.created) logger.info('instance created', { instanceId: opened.meta?.instanceId, dataDir: opened.dataDir });
    if (opened.migration !== undefined && opened.migration.applied.length > 0)
      logger.info('instance data migrated', { from: opened.migration.from, to: opened.migration.to });
    if (opened.dataDir === undefined)
      logger.warn(
        'XO_DATA_DIR is not set: state is spread over separate folders, with no instance lock, migrations or backups (set XO_DATA_DIR)',
      );

    const config = loadConfig(env);
    await mkdir(config.workspaceDataDir, { recursive: true });
    // P1.0 M4 — audit storage is resolved BEFORE the socket opens. Production without an explicit retention policy, or a half-configured
    // store, aborts startup instead of running unaudited / retaining indefinitely by accident.
    const audit = resolveAuditConfig(env);
    if (!audit.ok) throw audit.error;
    let auditSink: AuditSink | undefined;
    if (audit.value.mode === 'durable') {
      // S7: the platform log is hash-chained (HMAC with XO_AUDIT_INTEGRITY_KEY when set) and its head anchored outside
      const anchorSink = auditAnchorSinkFromEnv(env);
      const key = platformAuditKey(env);
      auditSink = await FileAuditStore.open({
        dir: audit.value.dir,
        retention: { defaultRetentionMs: audit.value.defaultRetentionMs, minimumRetentionMs: audit.value.minimumRetentionMs },
        ...(key !== undefined ? { integrityKey: key } : {}),
        ...(anchorSink !== undefined
          ? {
              anchor: (h) =>
                anchorSink.publish({
                  scope: 'platform:instance',
                  seq: h.seq,
                  hash: h.hash,
                  entryAt: h.recordedAt,
                  anchoredAt: new Date().toISOString(),
                }),
              onAnchorError: (e) => logger.warn(`platform audit anchor failed: ${String((e as Error)?.message ?? e).slice(0, 200)}`),
            }
          : {}),
      });
    } else logger.warn('platform audit is in non-production mode (set XO_AUDIT_RETENTION_DAYS and XO_AUDIT_MIN_RETENTION_DAYS to keep it)');
    // Invalid or incomplete authentication or trust configuration stops start-up visibly, never degrades silently. The server and the
    // schedule trigger share exactly the same enforcement inputs (one authorization point, one audit sink, one package trust).
    const trust = loadOperatorTrustPolicy(env);
    if (!trust.ok) throw trust.error;
    const allowed = assertTrustPolicyAllowedHere(trust.value, env);
    if (!allowed.ok) throw allowed.error;
    const sink = auditSink ?? new NonProductionAuditSink(undefined, { extensionSchemas: EI_AUDIT_EXTENSION_SCHEMAS });
    const authorization = createAuthorizationPoint({ dataRootDir: config.workspaceDataDir, onError: (message) => logger.error(message) });
    cleanups.push(() => authorization.stop());
    const auditAnchor = auditAnchorSinkFromEnv(env);
    if (auditAnchor === undefined && opened.dataDir !== undefined)
      logger.warn('XO_AUDIT_ANCHOR_DIR is not set: audit verification cannot detect a complete rewrite of a workspace log');

    let studio: StudioStatic | undefined;
    if (env['XO_STUDIO_DIR'] !== undefined) {
      studio = new StudioStatic({ dir: env['XO_STUDIO_DIR'], devSignIn: !['0', 'false'].includes(env['XO_DEV_SIGN_IN'] ?? '1') });
      await studio.check();
    }
    const schedulerOn = env['XO_SCHEDULER'] !== 'off';
    const metrics = new InstanceMetrics({
      version: xoVersion,
      ...(opened.meta !== undefined ? { instanceId: opened.meta.instanceId } : {}),
    });
    // P-5: off-site backups and the restore drill. A configuration that cannot work stops start-up here, before the socket opens.
    const offsite = offsitePlanFromEnv(env);
    if (offsite !== undefined && opened.dataDir === undefined)
      throw new Error('XO_BACKUP_STORE needs XO_DATA_DIR (an instance data folder to back up)');
    const refreshRecovery = opened.dataDir !== undefined ? registerRecoveryGauges(metrics, opened.dataDir) : undefined;
    await refreshRecovery?.();
    // S5: with a declared region, where this machine is (asked of its cloud) and, with enforce, a refusal to start outside it
    if (residencyMode(env) !== 'none') {
      const check = await (opts.locate ?? checkInstanceLocation)();
      setInstanceLocation(check);
      logger.info(
        'instance location',
        check.verified
          ? { cloud: check.cloud, region: check.cloudRegion, country: check.country ?? 'unknown' }
          : { verified: false, reason: check.reason },
      );
      const problems = residencyProblems(env, check);
      if (problems.length > 0) throw new Error(`data residency (XO_DATA_RESIDENCY=enforce) stops start-up:\n - ${problems.join('\n - ')}`);
    }
    // O3: a knowledge database is reached, and its schema made current, before the socket opens; its pool closes with the instance
    // (after the server, since cleanups run in reverse).
    const knowledge = knowledgeStoreConfig(env);
    cleanups.push(() => closeKnowledgeStores());
    await prepareKnowledgeStore(knowledge);
    if (knowledge.kind === 'postgres')
      logger.info('knowledge base in PostgreSQL', { poolSize: knowledge.poolSize ?? DEFAULT_KNOWLEDGE_POOL });
    let apiDataConfig: Parameters<typeof schedulerDepsFrom>[2]['dataConfig'];
    // ADR 0094: for trying applications and integrations that run on this machine or this network (development only). It lets
    // XO call private addresses and plain HTTP to them; it is refused in production, where every system is a public HTTPS host.
    const allowPrivate = env['XO_ALLOW_PRIVATE_SYSTEMS'] === 'true';
    if (allowPrivate && env['NODE_ENV'] === 'production')
      throw new Error('XO_ALLOW_PRIVATE_SYSTEMS=true is for development only and is refused when NODE_ENV=production');
    if (allowPrivate) logger.warn('XO_ALLOW_PRIVATE_SYSTEMS=true: XO may call systems on private addresses (development only)');
    const server = createHttpServer({
      ...(allowPrivate ? { emailEndpoints: { egress: { allowPrivateNetwork: true } } } : {}),
      onDataConfig: (c) => (apiDataConfig = c),
      logger,
      env,
      apiKeysDir: config.apiKeysDir,
      auditSink: sink,
      packageTrustPolicy: trust.value,
      authorization,
      ...(auditAnchor !== undefined ? { auditAnchor } : {}),
      ...(studio !== undefined ? { studio } : {}),
      metrics,
      ...(env['XO_METRICS_TOKEN'] !== undefined ? { metricsToken: env['XO_METRICS_TOKEN'] } : {}),
      readiness: instanceReadiness({
        workspaceDataDir: config.workspaceDataDir,
        ...(opened.dataDir !== undefined ? { dataDir: opened.dataDir } : {}),
        scheduler: schedulerOn ? 'on' : 'off',
        ...(knowledge.kind === 'postgres' ? { knowledge: () => knowledgeStoreCheck(knowledge) } : {}),
        ...(failover !== undefined ? { failover: () => failover.lease.status() } : {}),
      }),
      ...(failover !== undefined ? { failover: () => failover.lease.status() } : {}),
    });
    // UW-14b: every prompt template has been defined by now (they are module-level constants). From here on, nothing arriving while
    // the instance serves can become a template, so it can never be sent as one.
    sealTemplates();
    const residency = resolveResidency(env);
    if (residency.mode === 'open')
      logger.warn('XO_RESIDENCY=open: any provider may receive any data (development only; refused in production)');
    else if (residency.mode === 'masked_hosted')
      logger.warn(
        `XO_RESIDENCY=masked_hosted: ${residency.contractedProviders.join(', ')} may receive typed requests (schemas, synthetic records, filtered intent), each checked by the leak guard against the workspace's own values and the identifier patterns before it leaves.`,
      );
    const port = opts.listen?.port ?? config.port;
    const host = opts.listen?.host ?? config.host;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    cleanups.push(
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    );
    // UW-3: local OCR workers and the PDF renderer hold native resources; release them with the instance.
    cleanups.push(async () => {
      await shutdownTesseract().catch(() => undefined);
      await shutdownPdfium().catch(() => undefined);
    });
    // Schedule triggers fire from this process. XO_SCHEDULER=off turns them off (for example on a second instance).
    if (schedulerOn) {
      const missedSlots = env['XO_SCHEDULE_MISSED_SLOTS'] === 'skip' ? ('skip' as const) : ('run_latest' as const);
      const stopScheduler = startScheduler(
        {
          ...schedulerDepsFrom(
            config.workspacesDir,
            config.workspaceDataDir,
            {
              permissionManager: authorization.permissionManager,
              audit: new AuditService(sink, (info) => logger.error(`audit write failed (${info.phase}): ${info.code}`)),
              packageTrustPolicy: trust.value,
              ...(auditAnchor !== undefined ? { auditAnchor } : {}),
              ...(apiDataConfig !== undefined ? { dataConfig: apiDataConfig } : {}),
            },
            (line) => logger.warn(line),
          ),
          ...(allowPrivate ? { egress: { allowPrivateNetwork: true } } : {}),
          missedSlots,
          // O2: only the active instance runs at all, so its scheduler needs no lease of its own; the runs another API process was
          // driving are picked up at once (that process has stopped: this one holds the failover lease)
          ...(failover !== undefined
            ? {
                lease: { store: new MemoryLeaseStore(), holder: failover.lease.holder },
                stoppedOwner: (owner: string) => owner.startsWith('api-') && !owner.startsWith(`${ENGINE_OWNER}-`),
              }
            : {}),
        },
        undefined,
        failover !== undefined ? { firstTickNow: true } : {},
      );
      cleanups.push(stopScheduler);
    }
    if (offsite !== undefined && opened.dataDir !== undefined && refreshRecovery !== undefined) {
      cleanups.push(startOffsiteSchedule({ plan: offsite, dataDir: opened.dataDir, xoVersion, logger, refresh: refreshRecovery }));
      logger.info('off-site backups on', {
        store: offsite.store.describe,
        encrypted: offsite.encryptionKey !== undefined,
        everyHours: offsite.backupEveryMs / 3_600_000,
        drillEveryHours: offsite.drillEveryMs / 3_600_000,
      });
    } else if (env['NODE_ENV'] === 'production' && opened.dataDir !== undefined)
      logger.warn('XO_BACKUP_STORE is not set: backups stay on this machine (see docs/operations/SLO.md)');
    const address = server.address() as AddressInfo;
    const bound = `http://${address.family === 'IPv6' ? `[${address.address}]` : address.address}:${address.port}`;
    const local = host === '0.0.0.0' || host === '::' ? `http://127.0.0.1:${address.port}` : bound;
    const publicUrl = env['XO_PUBLIC_BASE_URL']?.replace(/\/+$/, '') ?? local;
    logger.info(`listening on ${bound}`, {
      publicUrl,
      studio: studio !== undefined,
      scheduler: schedulerOn ? 'on' : 'off',
      residency: residency.mode,
      ...(failover !== undefined ? { failover: 'active', group: failover.settings.group } : {}),
    });
    return { url: bound, publicUrl, server, opened, servesStudio: studio !== undefined, stop };
  } catch (cause) {
    await stop();
    throw cause;
  }
}

/**
 * O2: serves as a standby on the instance's own port until this instance holds the failover group's lease, then frees the port for
 * the real server. A standby answers `/health` (alive), and `/readyz` with 503 so a load balancer sends it nothing.
 */
async function standBy(
  settings: FailoverSettings,
  env: Readonly<Record<string, string | undefined>>,
  opts: StartInstanceOptions,
  logger: Logger,
): Promise<{ lease: FailoverLease; store: PostgresLeaseStore; settings: FailoverSettings }> {
  const store = PostgresLeaseStore.connect(settings.connectionString);
  const lease = new FailoverLease(store, {
    group: settings.group,
    instanceName: settings.instanceName,
    leaseMs: settings.leaseMs,
    log: (line, fields) => logger.info(line, fields),
  });
  const cfg = loadConfig(env);
  const port = opts.listen?.port ?? cfg.port;
  const host = opts.listen?.host ?? cfg.host;
  const standby = standbyServer(() => lease.status());
  try {
    await new Promise<void>((resolve, reject) => {
      standby.once('error', reject);
      standby.listen(port, host, () => {
        standby.off('error', reject);
        resolve();
      });
    });
    logger.info(`standing by on ${host}:${port}`, { group: settings.group, instance: settings.instanceName });
    await lease.becomeActive();
  } catch (cause) {
    await lease.stop();
    await store.close();
    throw cause;
  } finally {
    await new Promise<void>((resolve) => {
      standby.close(() => resolve());
      standby.closeAllConnections();
    });
  }
  return { lease, store, settings };
}

/** O2: the data folder belongs to one failover group; an instance of another group pointed at it by mistake is refused. */
async function checkFailoverGroup(dataDir: string, group: string): Promise<void> {
  const file = join(dataDir, 'failover.json');
  let known: string | undefined;
  try {
    known = (JSON.parse(await readFile(file, 'utf8')) as { group?: string }).group;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') throw cause;
  }
  if (known === undefined) await writeFile(file, `${JSON.stringify({ group, since: new Date().toISOString() })}\n`, { mode: 0o600 });
  else if (known !== group)
    throw new Error(`this data folder belongs to failover group "${known}", not "${group}": check XO_FAILOVER_GROUP and XO_DATA_DIR`);
}
