/**
 * ADR 0090 — starting a plan's runs: by a person, on its schedule, or when new documents arrive.
 *
 * A scheduled or arrival run is the same run a person starts: it gathers, prepares, and waits for a person before anything leaves
 * the workspace. A plan whose last run is still waiting or running does not start another on its own. Automatic runs can be paused
 * per workflow. Each slot of a schedule fires once; arrivals are noticed by comparing the newest document with the last one seen.
 */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { asPipeline, dueSlot, type AnyBoundPlan } from '@xo/understanding';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { engineDir, engineRunner, serially } from '../constructed/engine.js';
import { currentSources } from './workspace-view.js';
import type { CapabilityUse } from '@xo/capability-registry';
import { capabilityRuntime } from '../capabilities/operations.js';
import { randomBytes } from 'node:crypto';
import { planOperations, writeFocus, type PlanContext, type RunFocus } from './operations.js';

export interface PlanWorkflowRef {
  readonly workflowId: string;
  readonly component: WorkflowComponent;
  readonly trace: {
    readonly kind: string;
    readonly plan?: AnyBoundPlan;
    readonly capabilities?: { readonly uses: readonly CapabilityUse[] };
  };
}

export type RunTrigger = 'person' | 'schedule' | 'new_documents' | 'application_event';

export interface TriggerState {
  readonly paused?: boolean;
  readonly lastSlot?: string;
  /** The newest document (its arrival time) when the plan last looked. */
  readonly lastSeenAt?: string;
  readonly lastFiredAt?: string;
  readonly lastOutcome?: string;
  readonly lastRunId?: string;
}

const dir = (c: PlanContext, workflowId: string) =>
  engineDir({ workspace: c.workspace, dataConfig: c.dataConfig, env: c.env }, `constructed/${workflowId}`);

export async function readTriggerState(c: PlanContext, workflowId: string): Promise<TriggerState | undefined> {
  try {
    return JSON.parse(await readFile(join(dir(c, workflowId), 'triggers.json'), 'utf8')) as TriggerState;
  } catch {
    return undefined;
  }
}
export async function writeTriggerState(c: PlanContext, workflowId: string, s: TriggerState): Promise<void> {
  await mkdir(dir(c, workflowId), { recursive: true });
  await writeFile(join(dir(c, workflowId), 'triggers.json'), JSON.stringify(s));
}

export async function recentRuns(
  c: PlanContext,
  workflowId: string,
): Promise<{ runId: string; at: string; trigger: RunTrigger; by: string }[]> {
  return (await readFile(join(dir(c, workflowId), 'runs.jsonl'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as { runId: string; at: string; trigger: RunTrigger; by: string })
    .slice(-20)
    .reverse();
}

export async function planRunner(c: PlanContext, wf: PlanWorkflowRef, reviewer?: { id: string }) {
  // ADR 0092: the plan's capability steps, each declared integration its own connector
  const caps = capabilityRuntime(c, wf.workflowId, wf.trace.capabilities?.uses ?? [], {
    ...(c.endpoints?.egress !== undefined ? { egress: c.endpoints.egress } : {}),
  });
  return (
    await engineRunner(
      { workspace: c.workspace, dataConfig: c.dataConfig, env: c.env },
      {
        scope: `constructed/${wf.workflowId}`,
        definitionId: wf.workflowId,
        component: wf.component,
        operations: { ...planOperations(c, wf.workflowId, wf.trace.plan!), ...caps.xo },
        connectors: caps.connectors,
        ...(reviewer !== undefined ? { reviewer } : {}),
      },
    )
  ).runner;
}

/** Starts a run of a plan and records who or what started it. */
export async function startPlanRun(c: PlanContext, wf: PlanWorkflowRef, trigger: RunTrigger, asOf: string, focus?: RunFocus) {
  const runner = await planRunner(c, wf);
  // ADR 0094: a focused run is told its rows before it starts, under the id it will run as
  const runId = focus !== undefined ? `run_${randomBytes(16).toString('hex')}` : undefined;
  if (runId !== undefined) await writeFocus(c, wf.workflowId, runId, focus!);
  const r = await serially(`cwf:${wf.workflowId}`, () => runner.start({ inputs: { asOf }, ...(runId !== undefined ? { runId } : {}) }));
  await mkdir(dir(c, wf.workflowId), { recursive: true });
  await appendFile(
    join(dir(c, wf.workflowId), 'runs.jsonl'),
    `${JSON.stringify({ runId: r.runId, at: new Date().toISOString(), trigger, by: c.by, ...(focus !== undefined ? { focus: focus.because } : {}) })}\n`,
  );
  return { runner, runId: r.runId, state: r.state };
}

/**
 * Whether a plan is due to run on its own now, and why. The first look only records where things stand (no run fires for a slot
 * or documents that were already there when the plan was set up).
 */
export async function duePlan(c: PlanContext, wf: PlanWorkflowRef, now: Date): Promise<{ due?: RunTrigger; next: TriggerState }> {
  const plan = asPipeline(wf.trace.plan!);
  const t = plan.triggers;
  const prev = await readTriggerState(c, wf.workflowId);
  const slot = t?.schedule !== undefined ? dueSlot(t.schedule, now) : undefined;
  const newest =
    t?.onNew === true
      ? (await currentSources(c.workspace, c.dataConfig)).reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '')
      : undefined;
  if (prev === undefined)
    return { next: { ...(slot !== undefined ? { lastSlot: slot } : {}), ...(newest !== undefined ? { lastSeenAt: newest } : {}) } };
  if (prev.paused === true) return { next: prev };
  if (slot !== undefined && slot !== prev.lastSlot)
    return { due: 'schedule', next: { ...prev, lastSlot: slot, ...(newest !== undefined ? { lastSeenAt: newest } : {}) } };
  if (newest !== undefined && newest !== '' && newest > (prev.lastSeenAt ?? ''))
    return { due: 'new_documents', next: { ...prev, lastSeenAt: newest } };
  return { next: prev };
}
