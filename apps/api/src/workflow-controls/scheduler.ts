import type { WorkspaceRecord } from '../workspace/workspace.js';
import { withWorkspaceProtection } from '../protection/data-protection.js';
import { recheckDomainClaims } from '../organizations/domains.js';
import { readdir } from 'node:fs/promises';
import type { EgressPolicy } from '@xo/connectors';
import { listApplications, markApplicationTried, syncApplication, syncEveryMs } from '../capabilities/applications.js';
import { sweepTokenVaults } from '../protection/data-protection.js';
import {
  effectiveRetention,
  instanceRetention,
  recordSweep,
  sweepWorkspaceRetention,
  sweptRecently,
  type SweepReport,
} from '../protection/retention.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { sweepSupportGrants } from '../routes/support-routes.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import { readerFor } from '../source-connections/readers.js';
import { syncConnection } from '../source-connections/sync.js';
import { keepChannels, toldSince } from '../source-connections/notifications.js';
import type { AuditAnchorSink } from '../audit/anchor.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { LocalFsBlobStore } from '@xo/storage';
import { establishAuthenticatedPrincipal, type PermissionManager } from '@xo/permissions';
import type { PackageTrustPolicy } from '@xo/package-sdk';
import { newCorrelationId, type AuditService } from '../audit/audit-service.js';
import { FsWorkspaceStore } from '../workspace/fs-workspace-store.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { FsControlsStore } from './fs-controls-store.js';
import { scheduleDue } from './model.js';
import { StartRefusedError } from './service.js';
import {
  AutomationEngine,
  EngineLockedError,
  SqliteLeaseStore,
  TickTrigger,
  missedSlotPlan,
  type LeaseStore,
  type MissedSlotPolicy,
} from '@xo/automation';
import { startCertifiedTrigger } from './certified-trigger.js';
import { ErrorCode, XoError } from '@xo/errors';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { knowledgeStoreConfig } from '../knowledge/knowledge-store-config.js';

/**
 * Starts runs for workflows that have an "every N minutes" schedule and are practising or live.
 *
 * What it does and does not promise (stated here and in the docs, because "scheduler" invites assumptions):
 *  - Only ONE API process ticks at a time: a lease in the data directory (UW-15, ADR 0044). A second process waits and takes over
 *    if the first stops renewing it. Each slot is also the run's idempotency key, so a takeover cannot start a slot twice.
 *  - After downtime it does not catch up a run per missed slot. `missedSlots` decides: `run_latest` (default) runs only the most
 *    recent missed slot, if it ended within 24 hours, and records the others as `skipped: missed`; `skip` runs none of them.
 *  - Timing is "at least N minutes since the last slot", checked every tick (default 30 s), not wall-clock cron.
 *  - A scheduled run starts with the fixed input stored on the schedule (empty if none). A workflow whose required
 *    fields are missing cannot start; that is recorded as `could not start` (`lastOutcome`), never retried in a loop.
 *  - Every start goes through the same gate as a manual one: the workspace pause, the workflow's pause and its daily
 *    limit all apply. A refused slot is skipped and recorded, not queued.
 */
export interface SchedulerDeps {
  readonly workspaceStore: WorkspaceStore;
  readonly dataConfig: WorkspaceDataConfig;
  /** The SAME kind of policy decision point the API uses. A scheduled run is initiated by the `trigger-schedule` service principal and is authorized per step; with the default deny-all policy a step that declares permissions is refused. */
  readonly permissionManager: PermissionManager;
  /** Audit service for the run's start/step/completion evidence. */
  readonly audit: AuditService;
  /** Environment for the workflow runtime's connectors and signing (default: the process environment). */
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly log?: (line: string) => void;
  /** UW-15: what to do about slots that passed while nothing was running (default `run_latest`). */
  readonly missedSlots?: MissedSlotPolicy;
  /** ADR 0094: the outbound policy for fetching attached applications' manifests (as the API's). */
  readonly egress?: Partial<EgressPolicy>;
  /** UW-15: who may fire schedules. Absent: a lease in `<data directory>/scheduler-lease.sqlite`. */
  readonly lease?: { readonly store: LeaseStore; readonly holder: string; readonly ttlMs?: number };
  /**
   * O2: run-lease owners known to have stopped. The active instance of a failover group passes the other API processes' owners:
   * holding the failover lease proves they are gone, so their runs are picked up at once instead of when their leases lapse.
   */
  readonly stoppedOwner?: (owner: string) => boolean;
}

/** S12: one workspace's retention sweep, unless it ran in the last day. Exported for the route that runs it on request. */
export async function enforceRetention(
  workspace: WorkspaceRecord,
  deps: Pick<SchedulerDeps, 'dataConfig' | 'env'>,
  now: Date,
  opts: { readonly force?: boolean; readonly dryRun?: boolean } = {},
): Promise<SweepReport | undefined> {
  const root = deps.dataConfig.dataRootDir;
  if (opts.force !== true && (await sweptRecently(root, workspace.workspaceId, now))) return undefined;
  const settings = await new FsSettingsStore(workspaceStateStore(workspace, deps.dataConfig), workspace.workspaceId).get();
  const limits = effectiveRetention(instanceRetention(deps.env ?? process.env), settings.retention);
  const report = await sweepWorkspaceRetention(root, workspace.workspaceId, limits, now, opts.dryRun === true);
  if (opts.dryRun === true) return report;
  await recordSweep(root, workspace.workspaceId, report);
  const total = Object.values(report.removed).reduce((a, r) => a + r.items, 0);
  if (total > 0)
    await openWorkspaceAuditLog(workspace, deps.dataConfig).append({
      event: 'retention.swept',
      result: 'succeeded',
      actor: { identityId: 'retention', kind: 'system' },
      target: { kind: 'workspace', id: workspace.workspaceId },
      detail: {
        runs: report.removed.runs.items,
        previews: report.removed.previews.items,
        conversations: report.removed.conversations.items,
        keptUnfinished: report.keptUnfinished,
      },
    });
  return report;
}

/** C14: when each workspace's change notifications were last kept (in this process). */
const channelsKeptAt = new Map<string, number>();
const CHANNELS_EVERY_MS = 10 * 60_000;

export async function runDueSchedules(deps: SchedulerDeps, now: Date): Promise<{ started: number; skipped: number }> {
  let started = 0;
  let skipped = 0;
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return { started, skipped }; // no data yet
  }
  // ADR 0077: company domains are checked again once a day; a missing DNS record pauses joining until it is back.
  await recheckDomainClaims(deps.dataConfig.dataRootDir, now).catch((cause: unknown) =>
    deps.log?.(`scheduler: cannot check company domains: ${cause instanceof Error ? cause.message : String(cause)}`),
  );
  // O9: support grants past their time leave every workspace (access already ended at expiry; this tidies the records)
  await sweepSupportGrants(deps.workspaceStore, deps.dataConfig.dataRootDir, now).catch((cause: unknown) =>
    deps.log?.(`scheduler: cannot sweep support grants: ${cause instanceof Error ? cause.message : String(cause)}`),
  );
  const principalResult = establishAuthenticatedPrincipal({ kind: 'service', id: 'trigger-schedule' });
  if (!principalResult.ok) throw principalResult.error;
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    // UW-12a: source connections that sync on an interval are synced when due (a failure is recorded on the connection).
    try {
      let arrived = 0;
      for (const c of await new FsSourceConnectionStore(ws.value, deps.dataConfig).list()) {
        // An agent's folder is synced by the agent on that computer, never from here.
        if (c.retiredAt !== undefined || c.paused || c.kind === 'agent_folder') continue;
        // C14: a connection told of a change it has not synced since is synced now (another instance was told, or XO restarted)
        const told = await toldSince({ workspace: ws.value, dataConfig: deps.dataConfig }, c).catch(() => false);
        if (!told) {
          if (c.sync.mode !== 'interval') continue;
          const last = c.lastSync !== undefined ? Date.parse(c.lastSync.at) : 0;
          if (now.getTime() - last < c.sync.everyMinutes * 60_000) continue;
        }
        let synced;
        try {
          synced = await syncConnection(
            {
              workspace: ws.value,
              dataConfig: deps.dataConfig,
              readerFor: (x) => readerFor({ workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env }, x),
              actor: { identityId: 'source-sync', kind: 'system' },
            },
            c.connectionId,
            now,
          );
        } catch (cause) {
          // K15: another process is syncing it now: its turn comes at the next tick; other connections go on
          deps.log?.(`scheduler: ${c.connectionId} in ${id} not synced: ${cause instanceof Error ? cause.message : String(cause)}`);
          continue;
        }
        arrived += (synced.lastSync?.added ?? 0) + (synced.lastSync?.changed ?? 0);
      }
      // Phase 2.1 (ADR 0075): new documents arrived, so every installed extension takes them in (route, read, record, match,
      // follow up). Agent folders arrive through the agent's own route, which does the same.
      if (arrived > 0) await runExtensionsAfterSync(ws.value, deps, now);
    } catch (cause) {
      deps.log?.(`scheduler: cannot sync source connections in ${id}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    // C14: each connection's change notifications are kept open and renewed before they end (every 10 minutes at most)
    if (now.getTime() - (channelsKeptAt.get(id) ?? 0) >= CHANNELS_EVERY_MS) {
      channelsKeptAt.set(id, now.getTime());
      await keepChannels(
        { workspaceStore: deps.workspaceStore, dataConfig: deps.dataConfig, env: deps.env ?? process.env },
        ws.value,
        now,
      ).catch((cause: unknown) =>
        deps.log?.(`scheduler: change notifications not kept in ${id}: ${cause instanceof Error ? cause.message : String(cause)}`),
      );
    }
    // UW-14d: token vaults past their retention are erased here, whether or not anything opens them again.
    try {
      const erased = await sweepTokenVaults(deps.dataConfig.dataRootDir, id, now);
      if (erased > 0) deps.log?.(`scheduler: erased ${erased} expired token vault(s) in ${id}`);
    } catch (cause) {
      deps.log?.(`scheduler: cannot sweep token vaults in ${id}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    // S12: what is past its retention is removed, at most once a day per workspace (ids and counts go to the audit log).
    try {
      await enforceRetention(ws.value, deps, now);
    } catch (cause) {
      deps.log?.(`scheduler: cannot sweep retention in ${id}: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
    const store = new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id);
    let due;
    try {
      due = (await store.listDeployments()).filter((d) => scheduleDue(d, now));
    } catch (cause) {
      deps.log?.(`scheduler: cannot read controls for ${id}: ${cause instanceof Error ? cause.message : String(cause)}`);
      continue;
    }
    const fires: ScheduleFire[] = [];
    for (const d of due) {
      // UW-15: slots that passed unfired. `run_latest` runs the latest recent one (its slot is the idempotency key); the rest are recorded.
      const everyMs = (d.triggers.schedule?.everyMinutes ?? 1) * 60_000;
      const plan = missedSlotPlan({
        lastFiredMs: Date.parse(d.triggers.schedule?.lastFiredAt ?? ''),
        nowMs: now.getTime(),
        everyMs,
        policy: deps.missedSlots ?? 'run_latest',
      });
      fires.push({
        workspaceId: id,
        compilationId: d.compilationId,
        workflowId: d.workflowId,
        everyMinutes: d.triggers.schedule?.everyMinutes ?? 1,
        // null: only missed slots to record, nothing to run.
        slot: plan.skipped.length > 0 && plan.run === undefined ? null : (plan.run ?? Math.floor(now.getTime() / everyMs)),
        skippedSlots: plan.skipped.length,
        at: now.toISOString(),
      });
    }
    if (fires.length === 0) continue;
    // UW-15 (ADR 0044 amended): every due slot is an event in the automation engine: at most once per key (across restarts, from its
    // ledger), recorded in its hash-chained ledger, bounded, and recovered if the process stopped mid-fire.
    const entry = await engineFor(deps);
    if (entry === undefined) {
      deps.log?.('scheduler: another process holds the schedule engine; nothing fired');
      return { started, skipped };
    }
    const keys = fires.map(
      (f) =>
        `${f.workspaceId}/${f.compilationId}/${f.workflowId}@${f.everyMinutes}m:${f.slot ?? `missed-${Math.floor(now.getTime() / (f.everyMinutes * 60_000))}`}`,
    );
    const emitted = await entry.trigger.fire(
      fires.map((f, i) => ({ source: 'schedule' as const, idempotencyKey: keys[i]!, receivedAt: f.at, payload: f })),
    );
    await entry.engine.idle();
    for (const [i, key] of keys.entries()) {
      const r = entry.results.get(key);
      entry.results.delete(key);
      if (emitted[i]?.accepted !== true) {
        if (emitted[i]?.duplicate !== true)
          deps.log?.(`scheduler: slot not accepted (${emitted[i]?.reason ?? 'unknown'}); it is offered again next tick`);
        continue;
      }
      if (r === 'started') started += 1;
      else if (r === 'skipped') skipped += 1;
    }
  }
  return { started, skipped };
}

/** One due slot, as the engine records it: ids and counts only. */
interface ScheduleFire {
  readonly workspaceId: string;
  readonly compilationId: string;
  readonly workflowId: string;
  readonly everyMinutes: number;
  /** The slot to run (its idempotency key), or null when only missed slots are recorded. */
  readonly slot: number | null;
  readonly skippedSlots: number;
  readonly at: string;
}

interface EngineEntry {
  readonly engine: AutomationEngine;
  readonly trigger: TickTrigger;
  /** The latest caller's dependencies: a slot recovered after a restart fires with the current ones. */
  deps: SchedulerDeps;
  readonly results: Map<string, 'started' | 'skipped' | 'none'>;
}

const engines = new Map<string, EngineEntry>();
const engineDir = (deps: SchedulerDeps): string => join(deps.dataConfig.dataRootDir, 'automation', 'schedules');

/** The engine for this data directory, started on first use. Undefined when another live process holds its directory lock. */
async function engineFor(deps: SchedulerDeps): Promise<EngineEntry | undefined> {
  const dir = engineDir(deps);
  const existing = engines.get(dir);
  if (existing !== undefined) {
    existing.deps = deps;
    return existing;
  }
  const trigger = new TickTrigger('api-schedules');
  const results = new Map<string, 'started' | 'skipped' | 'none'>();
  const entry: EngineEntry = {
    trigger,
    deps,
    results,
    engine: new AutomationEngine({
      dir,
      outbox: false, // outcomes are recorded on the deployment and in the workspace audit log
      concurrency: 1, // one slot at a time, in order, as before
      workflows: [
        {
          id: 'schedule',
          triggers: [trigger],
          maxAttempts: 1, // a failed start is recorded, never retried in a loop
          run: async (event) => {
            const r = await fireScheduled(entry.deps, event.payload as ScheduleFire);
            results.set(event.idempotencyKey, r);
            return { disposition: 'completed', lane: 'schedule', summary: r };
          },
        },
      ],
    }),
  };
  engines.set(dir, entry);
  try {
    await entry.engine.start();
  } catch (cause) {
    engines.delete(dir);
    if (cause instanceof EngineLockedError) return undefined;
    throw cause;
  }
  return entry;
}

/** Stops this data directory's engine (in-flight slots finish first) and frees its lock for another process. */
export async function releaseEngine(deps: SchedulerDeps): Promise<void> {
  const dir = engineDir(deps);
  const entry = engines.get(dir);
  if (entry === undefined) return;
  engines.delete(dir);
  await entry.engine.stop();
}

/** Fires one due slot: records missed slots, or starts the run through the same gates as a manual start. */
async function fireScheduled(deps: SchedulerDeps, f: ScheduleFire): Promise<'started' | 'skipped' | 'none'> {
  // A10: a scheduled run's model calls are checked against this workspace's own values, as a request's are
  const ws = await deps.workspaceStore.get(f.workspaceId);
  if (!ws.ok) return 'none';
  return withWorkspaceProtection(ws.value, deps.dataConfig, () => fireScheduledIn(deps, f));
}

async function fireScheduledIn(deps: SchedulerDeps, f: ScheduleFire): Promise<'started' | 'skipped' | 'none'> {
  const id = f.workspaceId;
  const now = new Date(f.at);
  const ws = await deps.workspaceStore.get(id);
  if (!ws.ok) return 'none';
  const principalResult = establishAuthenticatedPrincipal({ kind: 'service', id: 'trigger-schedule' });
  if (!principalResult.ok) throw principalResult.error;
  const store = new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id);
  const d = (await store.listDeployments()).find((x) => x.compilationId === f.compilationId && x.workflowId === f.workflowId);
  if (d === undefined || d.triggers.schedule === undefined) return 'none'; // removed since the slot was accepted
  const plan = { skipped: { length: f.skippedSlots }, run: f.slot ?? undefined };
  const slot = f.slot;
  if (plan.skipped.length > 0 && plan.run === undefined) {
    const text = `skipped: missed ${plan.skipped.length} slot${plan.skipped.length === 1 ? '' : 's'} while nothing was running`;
    try {
      await store.mutate(d.compilationId, d.workflowId, 'trigger-schedule', now.toISOString(), (cur) =>
        cur.triggers.schedule === undefined
          ? cur
          : {
              ...cur,
              triggers: { ...cur.triggers, schedule: { ...cur.triggers.schedule, lastFiredAt: now.toISOString(), lastOutcome: text } },
            },
      );
      await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
        event: 'workflow.triggered',
        actor: { identityId: 'trigger-schedule', kind: 'system' },
        result: 'denied',
        target: { kind: 'workflow', id: d.workflowId },
        detail: { compilationId: d.compilationId, trigger: 'schedule', outcome: text, missedSlots: plan.skipped.length },
      });
    } catch (cause) {
      deps.log?.(
        `scheduler: could not record missed slots for ${id}/${d.workflowId}: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
    return 'skipped';
  }
  let outcome: string;
  let result: 'succeeded' | 'failed' | 'denied' = 'succeeded';
  let fired = false;
  let runId: string | undefined;
  try {
    const sched = d.triggers.schedule;
    if (sched?.certificateId !== undefined && sched.startsAs !== undefined) {
      // ADR 0035: a certified schedule runs on the workflow runtime, as the person who set it (re-authorized at every
      // effect). The slot is the idempotency key, so two instances firing the same slot start one run.
      const as = establishAuthenticatedPrincipal({
        kind: sched.startsAs.kind === 'service' ? 'service' : 'human',
        id: sched.startsAs.id,
      });
      if (!as.ok) throw as.error;
      const r = await startCertifiedTrigger(
        {
          workspaceStore: deps.workspaceStore,
          dataConfig: deps.dataConfig,
          permissionManager: deps.permissionManager,
          env: deps.env ?? process.env,
          audit: deps.audit,
        },
        {
          workspace: ws.value,
          actor: as.value,
          compilationId: d.compilationId,
          workflowId: d.workflowId,
          certificateId: sched.certificateId,
          input: { ...(sched.input ?? {}) },
          idempotencyKey: `schedule:${sched.everyMinutes}:${slot}`,
          correlationId: newCorrelationId(),
          trigger: 'schedule',
          now,
          ...(sched.items !== undefined ? { items: sched.items } : {}),
          slotKey: `schedule:${sched.everyMinutes}:${slot}`,
          ...(sched.standingApprovalId !== undefined ? { standingApprovalId: sched.standingApprovalId } : {}),
        },
      );
      runId = typeof r.body['runId'] === 'string' ? r.body['runId'] : undefined;
      const state = String(r.body['state'] ?? '');
      outcome =
        r.body['fallback'] === true
          ? typeof r.body['previewId'] === 'string'
            ? `fell back to a batch approval (${(r.body['reasons'] as string[]).join(', ')}): preview ${r.body['previewId']} waits in the Inbox`
            : `nothing to do under the standing approval (${(r.body['reasons'] as string[]).join(', ')})`
          : r.body['preview'] === true
            ? r.body['created'] === false
              ? `preview already prepared (${String(r.body['previewId'])}): waits for approval in the Inbox`
              : `preview prepared (${String(r.body['previewId'])}): waits for approval in the Inbox`
            : state === 'failed'
              ? 'started on the workflow runtime, but the run failed (check its input)'
              : 'started on the workflow runtime';
      if (plan.skipped.length > 0)
        outcome += `; skipped: missed ${plan.skipped.length} earlier slot${plan.skipped.length === 1 ? '' : 's'}`;
      if (state === 'failed') result = 'failed';
    } else {
      // ADR 0052: the composed runner is removed; a schedule with no certificate (one set before it was removed) has nowhere to run.
      result = 'denied';
      outcome = 'skipped: this schedule needs a readiness certificate';
      await store.mutate(d.compilationId, d.workflowId, 'trigger-schedule', now.toISOString(), (cur) =>
        cur.triggers.schedule === undefined
          ? cur
          : {
              ...cur,
              triggers: { ...cur.triggers, schedule: { ...cur.triggers.schedule, lastFiredAt: now.toISOString(), lastOutcome: outcome } },
            },
      );
      await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
        event: 'workflow.triggered',
        actor: { identityId: 'trigger-schedule', kind: 'system' },
        result,
        target: { kind: 'workflow', id: d.workflowId },
        detail: { compilationId: d.compilationId, trigger: 'schedule', outcome },
      });
      return 'skipped';
    }
    fired = true;
  } catch (cause) {
    const refused =
      cause instanceof StartRefusedError ||
      (cause instanceof XoError &&
        (cause.code === ErrorCode.WORKFLOW_REQUIRES_IR_RUNTIME ||
          cause.code === ErrorCode.READINESS_CERTIFICATE_REFUSED ||
          cause.code === ErrorCode.READINESS_CERTIFICATE_REQUIRED));
    result = refused ? 'denied' : 'failed';
    outcome =
      cause instanceof StartRefusedError
        ? `skipped: ${cause.reason}`
        : refused && cause instanceof XoError
          ? `skipped: ${cause.code === ErrorCode.WORKFLOW_REQUIRES_IR_RUNTIME ? 'this workspace requires a readiness certificate; set one on the schedule' : cause.message.slice(0, 160)}`
          : `could not start: ${(cause instanceof Error ? cause.message : 'unknown error').slice(0, 120)}`;
  }
  try {
    await store.mutate(d.compilationId, d.workflowId, 'trigger-schedule', now.toISOString(), (cur) =>
      cur.triggers.schedule === undefined
        ? cur
        : {
            ...cur,
            triggers: { ...cur.triggers, schedule: { ...cur.triggers.schedule, lastFiredAt: now.toISOString(), lastOutcome: outcome } },
          },
    );
    await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
      event: 'workflow.triggered',
      actor: { identityId: 'trigger-schedule', kind: 'system' },
      result,
      target: { kind: runId !== undefined ? 'workflow_run' : 'workflow', id: runId ?? d.workflowId },
      detail: { compilationId: d.compilationId, trigger: 'schedule', outcome },
    });
  } catch (cause) {
    deps.log?.(`scheduler: could not record slot for ${id}/${d.workflowId}: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
  return fired ? 'started' : 'skipped';
}

/**
 * One tick, under the lease: only the holder fires. Returns undefined when another process holds the lease. The lease outlives a
 * tick (three times the interval by default) so a busy tick does not lose it; a stopped process stops renewing and another takes over.
 */
export async function tickWithLease(
  deps: SchedulerDeps,
  now: Date,
  intervalMs: number,
): Promise<{ started: number; skipped: number } | undefined> {
  const lease = deps.lease ?? defaultLease(deps);
  const held = await lease.store.acquire('scheduler', lease.holder, lease.ttlMs ?? intervalMs * 3, now.getTime());
  if (held === undefined) {
    await releaseEngine(deps); // not the holder: free the engine's directory for the process that is
    return undefined;
  }
  const r = await runDueSchedules(deps, now);
  // ADR 0090: plans built from a goal that run on a schedule or when new documents arrive
  const plans = await runDuePlans(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: plans not checked: ${cause instanceof Error ? cause.message : String(cause)}`);
    return 0;
  });
  // ADR 0094: attached applications are checked for a changed manifest once a day; a change is proposed, never applied
  await syncDueApplications(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: applications not checked: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // L6: catalogues' trust lists the workspaces rely on are read again at half their interval; a revoked key stops counting
  await refreshDueTrustAnchors(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: trust lists not read: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // D4: events waiting for a subscriber (retries included) are delivered, and old outbox segments swept
  await deliverEvents(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: events not delivered: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // K9: connected directories are refreshed (every six hours) and waiting approvals reach the person their rule means
  await routeByDirectoryDue(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: approvals not routed by the directory: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // V2: approvals waiting past their workflow's due time are escalated (every 10 minutes)
  await escalateDue(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: approvals not escalated: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // A9: daily briefs whose hour has come are mailed (checked every five minutes)
  await dailyBriefsDue(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: daily briefs not sent: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // X11: each XO's agreement with people, checked once a day; a 10-point drop raises an alert
  await checkQualityDue(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: XO quality not checked: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // D7: sandboxes past their expiry are erased, with a deletion certificate (once an hour)
  await import('../sandbox/expire.js')
    .then(({ expireSandboxes }) => expireSandboxes(deps, now))
    .catch((cause: unknown) => {
      deps.log?.(`scheduler: sandboxes not expired: ${cause instanceof Error ? cause.message : String(cause)}`);
    });
  // RT7: once a day, previews and approvals nothing can use any more are swept
  await housekeeping(deps, now).catch((cause: unknown) => {
    deps.log?.(`scheduler: housekeeping not done: ${cause instanceof Error ? cause.message : String(cause)}`);
  });
  // ADR 0097: constructed runs nobody is driving (a process ended mid-step) are picked up, on the first tick this process holds
  // the lease and every few minutes after; in the background, so a long run being picked up never holds back a schedule
  recoverInBackground(deps, lease.holder, now);
  return { started: r.started + plans, skipped: r.skipped };
}

/**
 * RT7: housekeeping, once a day per data directory: every generated workflow's batch previews and approvals that nothing can
 * use any more (`BatchStore.sweep`: a used approval and its preview are evidence and stay). Returns what was removed.
 */
const lastHousekeeping = new Map<string, number>();
export async function housekeeping(
  deps: Pick<SchedulerDeps, 'dataConfig' | 'log'>,
  now: Date,
  force = false,
): Promise<{ previews: number; approvals: number; scratch: number } | undefined> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (lastHousekeeping.get(root) ?? 0) < 86_400_000) return undefined;
  lastHousekeeping.set(root, now.getTime());
  const { BatchStore, batchDir } = await import('../approvals/batch-approval.js');
  const total = { previews: 0, approvals: 0, scratch: 0 };
  const dirs = await readdir(root).catch(() => [] as string[]);
  const { FsLedgerStore, LEDGER_ID } = await import('../ledgers/store.js');
  const { FileDecisionLedger } = await import('@xo/decision-ledger');
  const today = now.toISOString().slice(0, 10);
  for (const id of dirs.filter(isValidWorkspaceId)) {
    // RT14: each standing ledger keeps a snapshot of its log up to yesterday (when a thousand events have come since the last);
    // the decision ledger moves what is older than a day into a compressed segment per year
    const ledgers = new FsLedgerStore(join(root, id, 'ledgers'));
    for (const l of (await readdir(join(root, id, 'ledgers')).catch(() => [] as string[])).filter((x) => LEDGER_ID.test(x)))
      await ledgers.compact(l, today).catch((cause: unknown) => {
        deps.log?.(`housekeeping: ledger ${id}/${l}: ${cause instanceof Error ? cause.message : String(cause)}`);
      });
    await new FileDecisionLedger(join(root, id, 'learning', 'decisions.jsonl'))
      .compact(new Date(now.getTime() - 86_400_000).toISOString(), now.getTime())
      .catch((cause: unknown) => {
        deps.log?.(`housekeeping: decisions ${id}: ${cause instanceof Error ? cause.message : String(cause)}`);
      });
    const base = join(root, id, 'generated-runs');
    for (const def of await readdir(base).catch(() => [] as string[])) {
      try {
        const r = await new BatchStore(batchDir(join(base, def))).sweep(now);
        total.previews += r.previews;
        total.approvals += r.approvals;
        total.scratch += r.scratch;
      } catch (cause) {
        deps.log?.(`housekeeping: ${id}/${def}: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }
  return total;
}

/** D4: each workspace with an event subscription: deliver what is due, then sweep its outbox once an hour. */
const lastEventSweep = new Map<string, number>();
export async function deliverEvents(deps: SchedulerDeps, now: Date): Promise<number> {
  const { deliverDue, sweepOutbox } = await import('../events/outbound.js');
  const { access } = await import('node:fs/promises');
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return 0;
  }
  const env = deps.env ?? process.env;
  let delivered = 0;
  for (const id of dirs.filter(isValidWorkspaceId)) {
    try {
      await access(join(deps.dataConfig.dataRootDir, id, 'state', 'events'));
    } catch {
      continue; // never subscribed
    }
    try {
      delivered += await deliverDue({ workspace: { workspaceId: id }, dataConfig: deps.dataConfig, env });
      const k = `${deps.dataConfig.dataRootDir}:${id}`;
      if (now.getTime() - (lastEventSweep.get(k) ?? 0) > 3_600_000) {
        lastEventSweep.set(k, now.getTime());
        await sweepOutbox({ dataRootDir: deps.dataConfig.dataRootDir, workspaceId: id }, now);
      }
    } catch (cause) {
      deps.log?.(`scheduler: events of ${id} not delivered: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  return delivered;
}

/** ADR 0097: how often the lease holder looks for constructed runs that nobody is driving. */
export const RECOVERY_EVERY_MS = 5 * 60_000;
const lastRecovery = new Map<string, number>();
const recovering = new Set<string>();

function recoverInBackground(deps: SchedulerDeps, holder: string, now: Date): void {
  const key = `${deps.dataConfig.dataRootDir}\u0000${holder}`;
  const last = lastRecovery.get(key);
  if (recovering.has(key) || (last !== undefined && now.getTime() - last < RECOVERY_EVERY_MS)) return;
  lastRecovery.set(key, now.getTime());
  recovering.add(key);
  void recoverConstructedRuns(deps)
    .catch((cause: unknown) =>
      deps.log?.(`scheduler: interrupted runs not checked: ${cause instanceof Error ? cause.message : String(cause)}`),
    )
    .finally(() => recovering.delete(key));
}

/**
 * ADR 0097: every constructed workflow's runs that are not finished, not held by an emergency stop and not driven by anyone (no
 * live lease) are resumed by the engine. A run that had stopped in the middle of a step is recorded as interrupted, with what it
 * became, and audited. Returns the runs picked up.
 */
export async function recoverConstructedRuns(
  deps: SchedulerDeps,
): Promise<{ workspaceId: string; workflowId: string; runId: string; interrupted: boolean; state: string }[]> {
  const { constructedWorkflowsStore, constructedEngine } = await import('../routes/constructed-workflow-routes.js');
  const { recoverRuns } = await import('../constructed/run-control.js');
  const { EmergencyStops } = await import('./emergency-stops.js');
  const { resolveResidency } = await import('@xo/ai-core');
  const { envProviderFactory, guardedFactory } = await import('../chat/model-provider.js');
  const env = deps.env ?? process.env;
  const residency = resolveResidency(env);
  const providerFor = guardedFactory(envProviderFactory(env, residency), residency);
  const out: { workspaceId: string; workflowId: string; runId: string; interrupted: boolean; state: string }[] = [];
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return out;
  }
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    let workflows;
    try {
      workflows = await constructedWorkflowsStore(ws.value, deps.dataConfig).list();
    } catch {
      continue;
    }
    if (workflows.length === 0) continue;
    const stops = await EmergencyStops.load(deps.dataConfig.dataRootDir, id);
    for (const wf of workflows) {
      try {
        const engine = await constructedEngine(
          { dataConfig: deps.dataConfig, env, audit: deps.audit, providerFor },
          ws.value,
          wf,
          'run-recovery',
        );
        const recovered = await recoverRuns({
          ctx: { workspace: ws.value, dataConfig: deps.dataConfig, env },
          workflowId: wf.workflowId,
          component: wf.component,
          runner: engine.runner,
          store: engine.store,
          authority: engine.authority,
          held: async () => (await stops.checkNow({ definitionId: wf.workflowId })) !== undefined,
          ...(deps.stoppedOwner !== undefined ? { stoppedOwner: deps.stoppedOwner } : {}),
        });
        for (const r of recovered) {
          out.push({ workspaceId: id, workflowId: wf.workflowId, runId: r.runId, interrupted: r.interrupted, state: r.state });
          if (!r.interrupted) continue;
          await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
            event: 'constructed_workflow.run_interrupted',
            actor: { identityId: 'run-recovery', kind: 'system' },
            result: r.state === 'not_resumed' ? 'failed' : 'succeeded',
            target: { kind: 'constructed-workflow', id: wf.workflowId },
            detail: { runId: r.runId, steps: r.steps.length, state: r.state },
          });
        }
      } catch (cause) {
        deps.log?.(`scheduler: runs of ${wf.workflowId} in ${id} not checked: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }
  return out;
}

/** ADR 0094: how long an attached application goes before XO fetches its manifest again on its own. */
/**
 * ADR 0094, C9: fetches the manifest of every attached application whose interval has passed (an hour unless a manager set 15
 * minutes to a day). A changed manifest is kept as a proposed upgrade for a manager (as when a manager or the application asks);
 * nothing else changes. An application that cannot be reached is tried again at its next interval. The audit log says each change
 * found, and when an application stops or starts answering, not every check that found nothing new.
 */
export async function syncDueApplications(deps: SchedulerDeps, now: Date): Promise<number> {
  let synced = 0;
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return 0;
  }
  const env = deps.env ?? process.env;
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c = { workspace: ws.value, dataConfig: deps.dataConfig, env };
    for (const a of await listApplications(c).catch(() => [])) {
      if (now.getTime() - Date.parse(a.syncedAt) < syncEveryMs(a)) continue;
      let outcome: string;
      let worth: boolean;
      try {
        const known = a.pending?.digest;
        const r = await syncApplication(c, a.applicationId, deps.egress);
        outcome = r.changed ? `changed: ${r.application.pending?.manifest.version ?? ''} proposed` : 'unchanged';
        // a new change, or answering again after it did not: said; the same change found again, or nothing new: not
        worth = (r.changed && r.application.pending?.digest !== known) || a.reachable === false;
        synced++;
      } catch (cause) {
        outcome = `not reached: ${cause instanceof Error ? cause.message : String(cause)}`;
        worth = a.reachable !== false;
        await markApplicationTried(c, a.applicationId, now).catch(() => undefined);
      }
      if (!worth) continue;
      await openWorkspaceAuditLog(ws.value, deps.dataConfig)
        .append({
          event: 'application.synced',
          result: outcome.startsWith('not reached') ? 'failed' : 'succeeded',
          actor: { identityId: 'trigger-schedule', kind: 'system' },
          target: { kind: 'application', id: a.applicationId, label: `${a.name}@${a.version}` },
          detail: { outcome: outcome.slice(0, 200) },
        })
        .catch(() => undefined);
    }
  }
  return synced;
}

/**
 * L6: each workspace's trust anchors due a read (half their list's interval since the last), read again. What a read changed
 * (keys revoked or added) and a read that failed after one that worked are recorded in the workspace's audit log.
 */
export async function refreshDueTrustAnchors(deps: SchedulerDeps, now: Date): Promise<number> {
  const { refreshDueAnchors } = await import('../capabilities/trust-anchors.js');
  let read = 0;
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return 0;
  }
  const env = deps.env ?? process.env;
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    for (const r of await refreshDueAnchors({ workspace: ws.value, dataConfig: deps.dataConfig, env }, now.getTime()).catch(() => [])) {
      const changed = 'result' in r && (r.result.revoked.length > 0 || r.result.added > 0);
      const newlyFailing = 'error' in r && r.anchor.lastError === undefined;
      if ('result' in r) read++;
      if (!changed && !newlyFailing) continue;
      await openWorkspaceAuditLog(ws.value, deps.dataConfig)
        .append({
          event: 'error' in r ? 'trust_anchor.refresh_failed' : 'trust_anchor.refreshed',
          result: 'error' in r ? 'failed' : 'succeeded',
          actor: { identityId: 'trigger-schedule', kind: 'system' },
          target: { kind: 'trust-anchor', id: r.anchor.anchorId, label: r.anchor.catalogue.name },
          detail:
            'error' in r
              ? { error: r.error.slice(0, 200) }
              : {
                  sequence: r.result.anchor.sequence,
                  added: r.result.added,
                  revoked: r.result.revoked
                    .map((k) => `${k.signerDid} (${k.reason})`)
                    .join(', ')
                    .slice(0, 300),
                },
        })
        .catch(() => undefined);
    }
  }
  return read;
}

/**
 * ADR 0090: starts the runs of plans that are due (their schedule's slot, or new documents). A plan whose last run is still waiting
 * for a person or running does not start another: RT10 queues the trigger (up to `XO_EVENT_QUEUE_MAX`) and starts it, in order,
 * once that run has finished. Each start is recorded on the plan and in the workspace's audit log.
 */
export async function runDuePlans(deps: SchedulerDeps, now: Date): Promise<number> {
  const { constructedWorkflowsStore } = await import('../routes/constructed-workflow-routes.js');
  const { duePlan, planRunner, recentRuns, startPlanRun, writeTriggerState } = await import('../goals/runs.js');
  const { resolveResidency } = await import('@xo/ai-core');
  const { envProviderFactory, guardedFactory } = await import('../chat/model-provider.js');
  const env = deps.env ?? process.env;
  const residency = resolveResidency(env);
  const providerFor = guardedFactory(envProviderFactory(env, residency), residency);
  let started = 0;
  let dirs: string[];
  try {
    dirs = (await readdir(deps.dataConfig.dataRootDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return 0;
  }
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    let workflows;
    try {
      workflows = await constructedWorkflowsStore(ws.value, deps.dataConfig).list();
    } catch {
      continue;
    }
    for (const wf of workflows) {
      if (wf.trace.kind !== 'plan' || wf.trace.plan === undefined) continue;
      // G6: a replaced version runs on no schedule and takes no event; its changed version does
      if (wf.replacedBy !== undefined) continue;
      const ctx = { workspace: ws.value, dataConfig: deps.dataConfig, env, by: 'trigger-schedule', providerFor };
      try {
        const { enqueueEvent, requeueFront, takeNextEvent } = await import('../goals/event-queue.js');
        const { enforceStartChecks } = await import('./emergency-stops.js');
        // one run at a time: is the last one still waiting for a person (or running)?
        const lastOpen = async (): Promise<boolean> => {
          const last = (await recentRuns(ctx, wf.workflowId))[0];
          if (last === undefined) return false;
          const st = await (await planRunner(ctx, wf)).status(last.runId).catch(() => undefined);
          return st !== undefined && !['completed', 'failed', 'cancelled', 'escalated'].includes(st.state);
        };
        const audited = (runId: string, trigger: string, state: string, extra: Record<string, unknown> = {}) =>
          openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
            event: 'constructed_workflow.triggered',
            actor: { identityId: 'trigger-schedule', kind: 'system' },
            result: 'succeeded',
            target: { kind: 'constructed-workflow', id: wf.workflowId },
            detail: { runId, trigger, state, ...extra },
          });
        let open = await lastOpen();
        // RT10: the last run has finished: the oldest event that waited for it starts now, in the order they came
        if (!open) {
          const queued = await takeNextEvent(ctx, wf.workflowId);
          if (queued !== undefined) {
            try {
              await enforceStartChecks(deps.dataConfig.dataRootDir, id, wf);
              const r = await startPlanRun(
                { ...ctx, by: queued.by },
                wf,
                queued.trigger,
                now.toISOString().slice(0, 10),
                queued.focus,
                undefined,
                queued.started,
              );
              started++;
              open = !['completed', 'failed', 'cancelled', 'escalated'].includes(r.state);
              await audited(r.runId, queued.trigger, r.state, { queued: true });
            } catch (e) {
              // a stop or a full day of sending: it stays first in line
              await requeueFront(ctx, wf.workflowId, queued);
              open = true;
              void e;
            }
          }
        }
        const { due, next } = await duePlan(ctx, wf, now, deps.missedSlots ?? 'run_latest');
        if (due === undefined) {
          await writeTriggerState(ctx, wf.workflowId, next);
          continue;
        }
        if (open) {
          // RT10: queued behind the run that is still open, up to the limit; one past it is refused with the reason
          const q = await enqueueEvent(ctx, wf.workflowId, {
            trigger: due === 'new_documents' ? 'new_documents' : 'schedule',
            by: 'trigger-schedule',
          });
          await writeTriggerState(ctx, wf.workflowId, {
            ...next,
            lastOutcome: q.queued ? `queued (${q.position} waiting): the last run is still waiting or running` : `refused: ${q.why}`,
          });
          continue;
        }
        // G14: a stop or a full day of sending skips this slot with the reason (the next due slot tries again)
        try {
          await enforceStartChecks(deps.dataConfig.dataRootDir, id, wf);
        } catch (e) {
          const why = e instanceof Error ? e.message : String(e);
          await writeTriggerState(ctx, wf.workflowId, { ...next, lastOutcome: `skipped: ${why}` });
          continue;
        }
        const r = await startPlanRun(ctx, wf, due, now.toISOString().slice(0, 10));
        started++;
        const late = due === 'schedule' && next.missed?.ran === next.lastSlot && next.missed?.at === now.toISOString();
        await writeTriggerState(ctx, wf.workflowId, {
          ...next,
          lastFiredAt: now.toISOString(),
          lastRunId: r.runId,
          lastOutcome: `${due === 'schedule' ? (late ? `late, for the slot missed at ${next.lastSlot}` : 'on schedule') : 'new documents'}: ${r.state}`,
        });
        // G15: a slot run late, and the slots passed over, are recorded with the run
        await audited(r.runId, due, r.state, late ? { missedSlot: true, missedSlots: next.missed?.slots ?? 0 } : {});
      } catch (cause) {
        deps.log?.(`scheduler: plan ${wf.workflowId} in ${id} did not start: ${cause instanceof Error ? cause.message : String(cause)}`);
      }
    }
  }
  return started;
}

const defaultStores = new Map<string, LeaseStore>();
function defaultLease(deps: SchedulerDeps): NonNullable<SchedulerDeps['lease']> {
  const path = join(deps.dataConfig.dataRootDir, 'scheduler-lease.sqlite');
  let store = defaultStores.get(path);
  if (store === undefined) {
    store = new SqliteLeaseStore(path);
    defaultStores.set(path, store);
  }
  return { store, holder: `${process.pid}:${randomUUID().slice(0, 8)}` };
}

/** Checks on an interval until stopped. A failed tick is logged and the timer carries on. */
export function startScheduler(deps: SchedulerDeps, intervalMs = 30_000, opts: { readonly firstTickNow?: boolean } = {}): () => void {
  const lease = deps.lease ?? defaultLease(deps);
  const withLease: SchedulerDeps = { ...deps, lease };
  let running = false;
  const tick = () => {
    if (running) return; // never overlap two ticks
    running = true;
    tickWithLease(withLease, new Date(), intervalMs)
      .catch((cause) => deps.log?.(`scheduler tick failed: ${cause instanceof Error ? cause.message : String(cause)}`))
      .finally(() => {
        running = false;
      });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  // O2: an instance that has just taken over picks up what the old one left straight away, not one interval later
  if (opts.firstTickNow === true) setImmediate(tick);
  return () => {
    clearInterval(timer);
    void releaseEngine(withLease)
      .catch(() => undefined)
      .finally(() => lease.store.release('scheduler', lease.holder).catch(() => undefined));
  };
}

export function schedulerDepsFrom(
  workspacesDir: string,
  dataRootDir: string,
  enforcement: {
    readonly permissionManager: PermissionManager;
    readonly audit: AuditService;
    readonly packageTrustPolicy: PackageTrustPolicy;
    readonly auditAnchor?: AuditAnchorSink;
    /** UW-16a: the configuration the API runs with, when the scheduler shares its process (adapters, certificate and approval policy). */
    readonly dataConfig?: SchedulerDeps['dataConfig'];
  },
  log?: (line: string) => void,
): SchedulerDeps {
  return {
    workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(workspacesDir)),
    dataConfig: enforcement.dataConfig ?? {
      dataRootDir,
      packageTrustPolicy: enforcement.packageTrustPolicy,
      // O3: the knowledge base the API keeps (a PostgreSQL one too), so certificates are checked against the same knowledge
      knowledgeStore: knowledgeStoreConfig(process.env),
      ...(enforcement.auditAnchor !== undefined ? { auditAnchor: enforcement.auditAnchor } : {}),
    },
    permissionManager: enforcement.permissionManager,
    audit: enforcement.audit,
    ...(log !== undefined ? { log } : {}),
  };
}

/** Runs every installed extension of a workspace on what it has not processed yet. A failure is logged, never fatal to the sweep. */
export async function runExtensionsAfterSync(
  ws: WorkspaceRecord,
  deps: Pick<SchedulerDeps, 'dataConfig' | 'env' | 'log'>,
  now: Date,
): Promise<number> {
  const { extensionStore } = await import('../extensions/extensions.js');
  const { runExtension, runCounts } = await import('../routes/composition-routes.js');
  const { lifecycleOf, runJournal, trackedRun, activeRunOf } = await import('../extensions/lifecycle.js');
  let ran = 0;
  for (const e of await extensionStore(ws, deps.dataConfig).list()) {
    // ADR 0088: a paused, archived or unpublished workflow is not run on the schedule; one already running is left to finish
    if (lifecycleOf(e).state !== 'live' || activeRunOf(e.extensionId) !== undefined) continue;
    try {
      const asOf = now.toISOString().slice(0, 10);
      await trackedRun(
        runJournal(ws, deps.dataConfig),
        e,
        { trigger: 'schedule', by: 'extension-runner', asOf },
        (shouldStop) =>
          runExtension(
            { workspace: ws, dataConfig: deps.dataConfig, env: deps.env ?? process.env, by: 'extension-runner', shouldStop },
            e.extensionId,
            asOf,
          ),
        runCounts,
      );
      ran++;
    } catch (cause) {
      deps.log?.(
        `scheduler: extension ${e.extensionId} in ${ws.workspaceId} did not run: ${cause instanceof Error ? cause.message : String(cause)}`,
      );
    }
  }
  return ran;
}

const lastDirectoryPass = new Map<string, number>();
/**
 * K9: every 10 minutes, each workspace's connected directory is refreshed when due (every six hours; a failure keeps the last copy
 * and says why), then the approvals waiting in its constructed workflows are routed by it. A workspace with no directory, and no
 * SCIM provisioning in its organization, is passed over at once.
 */
export async function routeByDirectoryDue(deps: SchedulerDeps, now: Date, force = false): Promise<number> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (lastDirectoryPass.get(root) ?? 0) < 600_000) return 0;
  lastDirectoryPass.set(root, now.getTime());
  const { directoryDue, directoryFor, syncDirectory } = await import('../people/directory-connection.js');
  const { routeApprovalsByDirectory } = await import('../approvals/directory-routing.js');
  const { constructedWorkflowsStore, constructedEngine } = await import('../routes/constructed-workflow-routes.js');
  const { resolveResidency } = await import('@xo/ai-core');
  const { envProviderFactory, guardedFactory } = await import('../chat/model-provider.js');
  const env = deps.env ?? process.env;
  const residency = resolveResidency(env);
  const providerFor = guardedFactory(envProviderFactory(env, residency), residency);
  let routed = 0;
  const dirs = await readdir(root).catch(() => [] as string[]);
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const w = ws.value;
    if (await directoryDue(deps.dataConfig, w, now))
      await syncDirectory(
        { workspace: w, dataConfig: deps.dataConfig, ...(deps.audit !== undefined ? { audit: deps.audit } : {}) },
        now,
      ).catch((cause: unknown) =>
        deps.log?.(`scheduler: directory of ${w.workspaceId} not refreshed: ${cause instanceof Error ? cause.message : String(cause)}`),
      );
    if ((await directoryFor(deps.dataConfig, w, now)) === undefined) continue;
    for (const wf of await constructedWorkflowsStore(w, deps.dataConfig)
      .list()
      .catch(() => [])) {
      if (wf.trace.kind !== 'approval') continue;
      const engine = await constructedEngine({ dataConfig: deps.dataConfig, env, audit: deps.audit, providerFor }, w, wf, 'directory');
      routed += await routeApprovalsByDirectory(deps.dataConfig, w, wf.workflowId, await engine.runner.listApprovals(), now);
    }
  }
  return routed;
}

/** V2: the escalation sweep over every workspace's constructed workflows. */
const briefSwept = new Map<string, number>();
/** A9: every five minutes, the briefs that are due go out; `force` sweeps now (tests and the operator's check). */
export async function dailyBriefsDue(deps: SchedulerDeps, now: Date, force = false): Promise<number> {
  const last = briefSwept.get(deps.dataConfig.dataRootDir);
  if (!force && last !== undefined && now.getTime() - last < 5 * 60_000) return 0;
  briefSwept.set(deps.dataConfig.dataRootDir, now.getTime());
  const { sendDailyBriefsDue } = await import('../notifications/daily-brief-service.js');
  return sendDailyBriefsDue(
    {
      dataConfig: deps.dataConfig,
      env: deps.env ?? process.env,
      audit: deps.audit,
      workspaceStore: deps.workspaceStore,
      ...(deps.log !== undefined ? { log: deps.log } : {}),
    },
    now,
  );
}

export async function escalateDue(deps: SchedulerDeps, now: Date, force = false): Promise<number> {
  const { escalateOverdueApprovals } = await import('../approvals/approval-policy.js');
  const { constructedWorkflowsStore, constructedEngine } = await import('../routes/constructed-workflow-routes.js');
  const { resolveResidency } = await import('@xo/ai-core');
  const { envProviderFactory, guardedFactory } = await import('../chat/model-provider.js');
  const env = deps.env ?? process.env;
  const residency = resolveResidency(env);
  const providerFor = guardedFactory(envProviderFactory(env, residency), residency);
  return escalateOverdueApprovals(
    {
      dataConfig: deps.dataConfig,
      workspaces: async () => {
        const out: WorkspaceRecord[] = [];
        const dirs = await readdir(deps.dataConfig.dataRootDir).catch(() => [] as string[]);
        for (const id of dirs.filter(isValidWorkspaceId)) {
          const ws = await deps.workspaceStore.get(id);
          if (ws.ok) out.push(ws.value);
        }
        return out;
      },
      workflows: (w) => constructedWorkflowsStore(w, deps.dataConfig).list(),
      pending: async (w, workflowId) => {
        const wf = await constructedWorkflowsStore(w, deps.dataConfig).get(workflowId);
        const engine = await constructedEngine({ dataConfig: deps.dataConfig, env, audit: deps.audit, providerFor }, w, wf, 'escalation');
        return engine.runner.listApprovals();
      },
      record: async (w, e) => {
        await openWorkspaceAuditLog(w, deps.dataConfig).append({
          event: 'approval.escalated',
          actor: { identityId: 'escalation', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'run', id: e.runId },
          detail: { to: e.to, approvalId: e.approvalId, workflowId: e.workflowId, hours: e.hours },
        });
      },
      remind: async (w, e) => {
        await openWorkspaceAuditLog(w, deps.dataConfig).append({
          event: 'approval.reminded',
          actor: { identityId: 'reminder', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'run', id: e.runId },
          detail: { to: e.to, approvalId: e.approvalId, workflowId: e.workflowId, dueAt: e.dueAt },
        });
      },
    },
    now,
    force,
  );
}

let lastQualityCheck = 0;
/** X11: the daily XO quality check over every workspace. */
export async function checkQualityDue(deps: SchedulerDeps, now: Date, force = false): Promise<number> {
  if (!force && now.getTime() - lastQualityCheck < 86_400_000) return 0;
  lastQualityCheck = now.getTime();
  const { checkXoQuality, qualityDropDetail } = await import('../learning/xo-quality.js');
  let n = 0;
  const dirs = await readdir(deps.dataConfig.dataRootDir).catch(() => [] as string[]);
  for (const id of dirs.filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const alerted = await checkXoQuality(ws.value, deps.dataConfig, now, async (q) => {
      await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
        event: 'xo.quality_dropped',
        actor: { identityId: 'quality', kind: 'system' },
        result: 'escalated',
        target: { kind: 'xo', id: q.xo },
        detail: qualityDropDetail(q),
      });
    });
    n += alerted.length;
  }
  return n;
}
