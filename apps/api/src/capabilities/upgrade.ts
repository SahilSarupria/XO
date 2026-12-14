/**
 * X10 — the upgrade assistant: before a person moves a workflow to a new version of an installed XO, they see exactly what changes.
 *
 * For every workflow built from a goal that decides with the XO at another version:
 *   - whether the new version can stand in: the decision is still there, it asks for no fact the workflow does not give it, and
 *     every answer the workflow uses (a column, a condition) is still answered;
 *   - a dry run of up to 100 of the workflow's most recent rows on both versions, under the organisation's rules as they are now,
 *     with every decision that changes (its answers, or whether it is given or withheld).
 * The report has a digest; upgrading a workflow names it, so what was looked at is what is applied. Nothing is sent or changed by a
 * dry run, and a model-run judgment is not dry-run (it would call a model): it is listed for a person to check.
 */
import { createHash } from 'node:crypto';
import type { CapabilityUse } from '@xo/capability-registry';
import { decide, installedVersion, type LoadedPackage } from './packages.js';
import { inputsOf, readCapabilityRun } from './operations.js';
import { listRunBatches, type PlanContext } from '../goals/operations.js';
import type { Policy } from '../organisation/policies.js';

export interface UpgradeUse {
  readonly use: string;
  readonly title: string;
  readonly from: string;
  readonly to: string;
  /** Why the new version cannot stand in for this step; empty when it can. */
  readonly blockers: readonly string[];
  readonly dryRun?: {
    readonly rows: number;
    readonly same: number;
    readonly changed: number;
    readonly newlyWithheld: number;
    readonly noLongerWithheld: number;
    /** Up to 20 rows whose decision changes: the row, and the answers before and after. */
    readonly examples: readonly {
      readonly row: string;
      readonly before: Readonly<Record<string, string>>;
      readonly after: Readonly<Record<string, string>>;
    }[];
  };
  readonly note?: string;
}

export interface WorkflowUpgrade {
  readonly workflowId: string;
  readonly name: string;
  readonly package: string;
  readonly from: string;
  readonly to: string;
  readonly uses: readonly UpgradeUse[];
  readonly canUpgrade: boolean;
  /** Names this report; an upgrade gives it back. */
  readonly digest: string;
}

type Wf = {
  readonly workflowId: string;
  readonly name: string;
  readonly trace: { readonly capabilities?: { readonly uses: readonly CapabilityUse[] } };
};

const shown = (o: Readonly<Record<string, string>>) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'Decided by'));
const same = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) =>
  JSON.stringify(Object.entries(shown(a)).sort()) === JSON.stringify(Object.entries(shown(b)).sort());

/** The workflows that decide with `candidate`'s package at another version, and what moving them to it changes. */
export async function upgradeReports(
  c: PlanContext,
  candidate: LoadedPackage,
  workflows: readonly Wf[],
  policies: readonly Policy[],
  opts: { readonly rows?: number; readonly now?: Date } = {},
): Promise<WorkflowUpgrade[]> {
  const out: WorkflowUpgrade[] = [];
  for (const wf of workflows) {
    const pinned = (wf.trace.capabilities?.uses ?? []).filter(
      (u) => u.means.package?.name === candidate.name && u.means.package.version !== candidate.version,
    );
    if (pinned.length === 0) continue;
    const from = pinned[0]!.means.package!.version;
    const rows = await recentRows(c, wf.workflowId, opts.rows ?? 100, opts.now);
    const uses: UpgradeUse[] = [];
    for (const u of pinned) uses.push(await compareUse(c, u, candidate, rows, policies));
    const report = {
      workflowId: wf.workflowId,
      name: wf.name,
      package: candidate.name,
      from,
      to: candidate.version,
      uses,
      canUpgrade: uses.every((u) => u.blockers.length === 0),
    };
    out.push({ ...report, digest: createHash('sha256').update(JSON.stringify(report)).digest('hex') });
  }
  return out;
}

type Row = { readonly label: string; readonly values: Readonly<Record<string, string>>; readonly asOf: string };

/** Up to `max` rows of the workflow's most recent runs, newest first, as the runs read them (with the columns reads added). */
async function recentRows(c: PlanContext, workflowId: string, max: number, now = new Date()): Promise<Row[]> {
  const out: Row[] = [];
  const since = new Date(now.getTime() - 365 * 86_400_000).toISOString();
  for (const b of await listRunBatches(c, workflowId, since, 50)) {
    const run = await readCapabilityRun(c, workflowId, b.runId);
    for (let k = 0; k < b.batch.items.length && out.length < max; k++) {
      const item = b.batch.items[k]!;
      out.push({ label: item.label, values: { ...item.values, ...(run.added[String(k)] ?? {}) }, asOf: b.asOf });
    }
    if (out.length >= max) break;
  }
  return out;
}

async function compareUse(
  c: PlanContext,
  u: CapabilityUse,
  candidate: LoadedPackage,
  rows: readonly Row[],
  policies: readonly Policy[],
): Promise<UpgradeUse> {
  const ref = u.means.package!;
  const base = { use: u.id, title: u.title, from: ref.version, to: candidate.version };
  const blockers: string[] = [];
  const newTree = candidate.trees.find((t) => t.id === ref.tree);
  const newJudgment = candidate.judgments.find((j) => j.id === ref.tree);
  if (newTree === undefined && newJudgment === undefined) {
    return { ...base, blockers: [`${candidate.version} no longer has the decision “${ref.tree}” this step uses`] };
  }
  // every fact the new version asks for, the workflow gives it
  const given = new Set(Object.keys(u.inputs));
  const asked = newTree !== undefined ? newTree.inputs.map((i) => i.name) : newJudgment!.inputs.map((i) => i.name);
  for (const a of asked) if (!given.has(a)) blockers.push(`${candidate.version} asks for “${a}”, which this workflow does not give it`);
  // every answer the workflow uses is still answered
  const contract = candidate.capabilities.contracts.find((x) => candidate.capabilities.trees[x.id] === ref.tree);
  const answered = new Set((contract?.outputs ?? []).map((o) => o.name));
  if (contract !== undefined)
    for (const o of Object.keys(u.outputs))
      if (!answered.has(o)) blockers.push(`${candidate.version} no longer answers “${o}” (the column “${u.outputs[o]}”)`);
  if (newTree === undefined)
    return { ...base, blockers, note: 'a model-run judgment: not dry-run, since that would call a model; check a few rows by hand' };
  const old = await installedVersion(c, ref.name, ref.version);
  if (old === undefined)
    return { ...base, blockers, note: `${ref.version} is no longer installed, so there is nothing to compare the new version with` };
  if (blockers.length > 0) return { ...base, blockers };
  // the dry run: both versions over the same rows; the columns this step added are left out, so neither reads its own answers
  const own = new Set(Object.values(u.outputs));
  let sameN = 0;
  let changed = 0;
  let newlyWithheld = 0;
  let noLongerWithheld = 0;
  const examples: { row: string; before: Record<string, string>; after: Record<string, string> }[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const values = Object.fromEntries(Object.entries(r.values).filter(([k]) => !own.has(k)));
    const inputs = inputsOf(u, values, r.asOf);
    const opts = { policies, row: values, today: r.asOf };
    const before = decide(old, ref.tree, inputs, opts);
    const after = decide(candidate, ref.tree, inputs, opts);
    const wasGiven = before.withheld === undefined;
    const isGiven = after.withheld === undefined;
    if (wasGiven && !isGiven) newlyWithheld++;
    if (!wasGiven && isGiven) noLongerWithheld++;
    if (wasGiven === isGiven && same(before.outputs, after.outputs)) {
      sameN++;
      continue;
    }
    changed++;
    // the same row in several recent runs, changed the same way, is shown once
    const key = JSON.stringify([r.label, before.outputs, after.outputs]);
    if (seen.has(key)) continue;
    seen.add(key);
    if (examples.length < 20)
      examples.push({
        row: r.label,
        before: wasGiven ? shown(before.outputs) : { withheld: before.withheld! },
        after: isGiven ? shown(after.outputs) : { withheld: after.withheld! },
      });
  }
  return { ...base, blockers, dryRun: { rows: rows.length, same: sameN, changed, newlyWithheld, noLongerWithheld, examples } };
}

/** The workflow's uses moved to the new version (the trace is otherwise as approved). */
export function repinned<T extends Wf>(wf: T, pkg: string, to: string): T {
  const uses = (wf.trace.capabilities?.uses ?? []).map((u) =>
    u.means.package?.name === pkg ? { ...u, means: { ...u.means, package: { ...u.means.package, version: to } } } : u,
  );
  return { ...wf, trace: { ...wf.trace, capabilities: { ...wf.trace.capabilities!, uses } } };
}
